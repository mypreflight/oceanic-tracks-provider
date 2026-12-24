import type { EndedNotam, Notam, NotamClassification, NotamRecord } from "./notam";

const CLASSIFICATIONS: Record<string, NotamClassification> = {
  INTL: "international",
  DOM: "domestic",
  FDC: "fdc",
};

const PERMANENT = "PERM";

const REFERENCE = /\bNOTAM[CR] ([A-Z]\d{4}\/\d{2})\b/;

/** One snow report arrives as "SWEF1428/26", "SWEF1428" and "1428". */
const SNOW_REPORT = /^S?W([A-Z]{2})(\d{4}) [\s\S]*?\(SNOWTAM/;

/** The FAA flags an estimated end on some NOTAMs and writes it only in the message of others. */
const ESTIMATED_END = /\d{10} ?EST\b/;

const DAY = "(?:DLY|DAILY|(?:MON|TUE|WED|THU|FRI|SAT|SUN)(?:-(?:MON|TUE|WED|THU|FRI|SAT|SUN))?)";

const HOURS = "(?:\\d{4}|SR|SS)-(?:\\d{4}|SR|SS)";

/** "RWY 09/27 CLSD MON-FRI 0500-1000, SAT 0600-1200": a US NOTAM ends with its hours. */
const CLOSING_HOURS = new RegExp(`\\b${DAY}(?:,? (?:AND )?${DAY})*,? ${HOURS}(?:,? (?:AND )?(?:${DAY}|${HOURS}))*$`);

const ESTIMATED_END_GRACE_MS = 7 * 24 * 60 * 60 * 1000;

const US_PREFIX = /^![A-Z0-9]+ \S+ [A-Z0-9]+ /;

export type NotamReading = {
  notams: Notam[];
  ended: EndedNotam[];
  unreadable: number;
};

/**
 * What is in force at the locations, and what ended there. The FAA marks most
 * cancelled and replaced NOTAMs itself, but some are only named by the one that
 * cancels or replaces them, so both count.
 */
export function readNotams(records: NotamRecord[], locations: string[], now: Date): NotamReading {
  const wanted = new Set(locations);
  const here = records.filter(
    (record) => record.location !== null && wanted.has(record.location) && CLASSIFICATIONS[record.classification],
  );
  const read = latestOfEach(here.filter((record) => record.type !== "C")).map((record) => ({
    record,
    notam: toNotam(record),
  }));
  const named = new Set(here.map(referenceOf).filter((key) => key !== null));
  const ended = new Set(named);
  const notams: Notam[] = [];

  for (const { record, notam } of read) {
    const key = keyOf(record);

    if (isCancelled(record, now)) {
      ended.add(key);
    } else if (notam !== null && !named.has(key) && !hasExpired(notam, now)) {
      notams.push(notam);
    }
  }

  return {
    notams,
    ended: [...ended].map(toEnded),
    unreadable: read.filter(({ record, notam }) => notam === null && !isCancelled(record, now)).length,
  };
}

/** On a tie the live copy wins, because a duplicate may be withdrawn alone. */
function latestOfEach(records: NotamRecord[]): NotamRecord[] {
  const latest = new Map<string, NotamRecord>();

  for (const record of records) {
    const known = latest.get(keyOf(record));
    const difference = known ? Date.parse(record.updatedAt) - Date.parse(known.updatedAt) : 1;

    if (difference > 0 || (difference === 0 && record.cancelledAt === null)) {
      latest.set(keyOf(record), record);
    }
  }

  return [...latest.values()];
}

function toNotam(record: NotamRecord): Notam | null {
  const issuedAt = toIso(record.issuedAt);
  const updatedAt = toIso(record.updatedAt);
  const validFrom = toIso(record.validFrom);
  const validTo = record.validTo === PERMANENT ? null : toIso(record.validTo);
  const text = record.text.replace(US_PREFIX, "").trim();

  if (
    issuedAt === null ||
    updatedAt === null ||
    validFrom === null ||
    (validTo === null && record.validTo !== PERMANENT) ||
    text === ""
  ) {
    return null;
  }

  const closingHours = record.classification === "INTL" ? null : CLOSING_HOURS.exec(text);

  return {
    location: record.location ?? "",
    number: numberOf(record),
    classification: CLASSIFICATIONS[record.classification],
    type: record.type === "R" ? "replacement" : "new",
    qcode: record.qcode,
    issuedAt,
    updatedAt,
    validFrom,
    validTo,
    isEndEstimated: record.isEndEstimated || ESTIMATED_END.test(record.message),
    schedule: closingHours?.[0] ?? record.schedule,
    text,
    message: record.message.trim() || text,
  };
}

function numberOf(record: NotamRecord): string {
  const [, state, serial] = SNOW_REPORT.exec(record.text.trim()) ?? [];

  return state === undefined ? record.number : `SW${state}${serial}/${record.year.slice(-2)}`;
}

function keyOf(record: NotamRecord): string {
  return `${record.location} ${numberOf(record)}`;
}

function toEnded(key: string): EndedNotam {
  const [location, number] = key.split(" ");

  return { location, number };
}

function referenceOf(record: NotamRecord): string | null {
  if (record.type !== "C" && record.type !== "R") {
    return null;
  }

  const number = (REFERENCE.exec(record.message) ?? REFERENCE.exec(record.text))?.[1];

  return number === undefined ? null : `${record.location} ${number}`;
}

function isCancelled(record: NotamRecord, now: Date): boolean {
  return record.cancelledAt !== null && Date.parse(record.cancelledAt) <= now.getTime();
}

/**
 * An estimated end leaves the NOTAM in force until it is cancelled. The FAA
 * still lists some from years ago, so one is given up a week after its estimate.
 */
function hasExpired(notam: Notam, now: Date): boolean {
  const grace = notam.isEndEstimated ? ESTIMATED_END_GRACE_MS : 0;

  return notam.validTo !== null && Date.parse(notam.validTo) + grace <= now.getTime();
}

function toIso(value: string): string | null {
  const time = Date.parse(value);

  return Number.isNaN(time) ? null : new Date(time).toISOString();
}

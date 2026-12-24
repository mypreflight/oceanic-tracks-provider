import type { NotamRecord } from "../../domain/notam";

const MEMBER_END = "</wfs:member>";

const FAA_TIME = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})/;

const ESTIMATED_END = /EST$/;

const US_NUMBER = /^!\w+ (\d{1,2}\/\d+) /;

const PERMANENT = "PERM";

const ENTITIES: Record<string, string> = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };

/**
 * Reads the FAA's full download, about 180 MB of AIXM once unpacked, one NOTAM
 * at a time, so only the airports asked for are ever held in memory.
 */
export async function readNotamDownload(
  chunks: AsyncIterable<Uint8Array>,
  locations: string[],
): Promise<NotamRecord[]> {
  const wanted = new Set(locations);
  const decoder = new TextDecoder();
  const records: NotamRecord[] = [];
  let unread = "";

  for await (const chunk of chunks) {
    unread += decoder.decode(chunk, { stream: true });

    const members = unread.split(MEMBER_END);
    unread = members.pop() ?? "";

    for (const member of members) {
      const location = field(member, "icaoLocation");

      if (location !== null && wanted.has(location)) {
        records.push(toRecord(member, location));
      }
    }
  }

  if (!unread.includes("</wfs:FeatureCollection>")) {
    throw new Error("The NOTAM download ended early.");
  }

  return records;
}

function toRecord(member: string, location: string): NotamRecord {
  const issuedAt = field(member, "issued") ?? "";
  const year = field(member, "year") ?? issuedAt.slice(0, 4);
  const message = messageOf(member);
  const end = field(member, "effectiveEnd") ?? "";

  return {
    number: numberOf(field(member, "series"), field(member, "number") ?? "", year, message),
    year,
    classification: field(member, "classification") ?? "",
    type: field(member, "type"),
    location,
    qcode: field(member, "selectionCode"),
    issuedAt,
    updatedAt: field(member, "lastUpdated") ?? "",
    validFrom: toIso(field(member, "effectiveStart") ?? ""),
    validTo: end.startsWith(PERMANENT) ? PERMANENT : toIso(end),
    cancelledAt: null,
    isEndEstimated: ESTIMATED_END.test(end),
    schedule: field(member, "schedule"),
    text: field(member, "text") ?? "",
    message,
  };
}

/**
 * The download splits a number: "A" and "273" of 2001 are "A0273/01" in the
 * FAA's other answers. A US one loses its month or year, "07/491" becoming
 * "491", which is only unique together with what the message says.
 */
function numberOf(series: string | null, number: string, year: string, message: string): string {
  return series === null
    ? (US_NUMBER.exec(message)?.[1] ?? number)
    : `${series}${number.padStart(4, "0")}/${year.slice(-2)}`;
}

function messageOf(member: string): string {
  const [, translated] =
    /<event:(?:formattedText|simpleText)>([\s\S]*?)<\/event:(?:formattedText|simpleText)>/.exec(member) ?? [];

  return decodeEntities((translated ?? "").replace(/<[^>]+>/g, ""))
    .replace(/<\/?pre>/g, "")
    .trim();
}

function field(member: string, name: string): string | null {
  const [, value] = new RegExp(`<(?:event|fnse):${name}(?: [^>]*)?>([^<]*)<`).exec(member) ?? [];

  return value === undefined ? null : decodeEntities(value).trim() || null;
}

function toIso(value: string): string {
  return value.replace(FAA_TIME, "$1-$2-$3T$4:$5:00Z").replace(ESTIMATED_END, "").trim();
}

function decodeEntities(value: string): string {
  return value.replace(
    /&(?:#x([0-9A-Fa-f]+)|#(\d+)|(\w+));/g,
    (entity, hex?: string, decimal?: string, name?: string) => {
      if (name !== undefined) {
        return ENTITIES[name] ?? entity;
      }

      return String.fromCodePoint(hex === undefined ? Number(decimal) : Number.parseInt(hex, 16));
    },
  );
}

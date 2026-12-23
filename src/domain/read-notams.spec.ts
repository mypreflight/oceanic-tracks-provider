import type { NotamRecord } from "./notam";
import { readNotams } from "./read-notams";

const NOW = new Date("2026-12-23T18:45:00.000Z");

function record(overrides: Partial<NotamRecord> = {}): NotamRecord {
  return {
    number: "A5465/26",
    year: "2026",
    classification: "INTL",
    type: "N",
    location: "KBOS",
    qcode: "QXXXX",
    issuedAt: "2026-12-22T15:13:00Z",
    updatedAt: "2026-12-22T15:13:00Z",
    validFrom: "2026-12-22T15:13:00Z",
    validTo: "2026-12-30T21:00:00Z",
    cancelledAt: null,
    isEndEstimated: false,
    schedule: null,
    text: "RWY 15L/33R CLSD",
    message: "A5465/26 NOTAMN\nQ) KZBW/QXXXX////000/999/4221N07100W005\nA) KBOS\nE) RWY 15L/33R CLSD",
    ...overrides,
  };
}

const cancellation = record({
  number: "A5490/26",
  type: "C",
  updatedAt: "2026-12-23T17:21:00Z",
  text: "A5490/26 NOTAMC A5465/26\nE) RWY 15L/33R CLSD\nCANCELED",
  message: "A5490/26 NOTAMC A5465/26\nE) RWY 15L/33R CLSD\nCANCELED",
});

const target = { location: "KBOS", number: "A5465/26" };

describe("readNotams", () => {
  it("reads a NOTAM in force with its times in full", () => {
    expect(readNotams([record()], ["KBOS"], NOW)).toEqual({
      notams: [
        {
          location: "KBOS",
          number: "A5465/26",
          classification: "international",
          type: "new",
          qcode: "QXXXX",
          issuedAt: "2026-12-22T15:13:00.000Z",
          updatedAt: "2026-12-22T15:13:00.000Z",
          validFrom: "2026-12-22T15:13:00.000Z",
          validTo: "2026-12-30T21:00:00.000Z",
          isEndEstimated: false,
          schedule: null,
          text: "RWY 15L/33R CLSD",
          message: record().message,
        },
      ],
      ended: [],
      unreadable: 0,
    });
  });

  it("ends a NOTAM the FAA marks as cancelled", () => {
    const reading = readNotams([record({ cancelledAt: "2026-12-23T17:21:00Z" })], ["KBOS"], NOW);

    expect(reading).toEqual({ notams: [], ended: [target], unreadable: 0 });
  });

  it("ends a NOTAM only its cancellation names, and never serves the cancellation", () => {
    expect(readNotams([cancellation], ["KBOS"], NOW)).toEqual({ notams: [], ended: [target], unreadable: 0 });
  });

  it("ends the NOTAM a replacement names and serves the replacement", () => {
    const replacement = record({ number: "A5500/26", type: "R", message: "A5500/26 NOTAMR A5465/26\nE) ..." });
    const reading = readNotams([record(), replacement], ["KBOS"], NOW);

    expect(reading.notams).toEqual([expect.objectContaining({ number: "A5500/26", type: "replacement" })]);
    expect(reading.ended).toEqual([target]);
  });

  it("ends a NOTAM at the airport of its cancellation only", () => {
    const elsewhere = record({ location: "KJFK" });
    const reading = readNotams([elsewhere, cancellation], ["KBOS", "KJFK"], NOW);

    expect(reading.notams).toEqual([expect.objectContaining({ location: "KJFK" })]);
    expect(reading.ended).toEqual([target]);
  });

  it("keeps the latest copy of a NOTAM sent twice, and the live one of two equally old", () => {
    const older = record({ text: "OLD", updatedAt: "2026-12-22T15:00:00Z" });
    const withdrawn = record({ cancelledAt: "2026-12-23T17:00:00Z" });
    const reading = readNotams([older, withdrawn, record()], ["KBOS"], NOW);

    expect(reading.notams).toEqual([expect.objectContaining({ text: "RWY 15L/33R CLSD" })]);
    expect(reading.ended).toEqual([]);
  });

  it("reads the spellings of one snow report as one", () => {
    const text = (heading: string) => `${heading} EFKU 12231312\r\n(SNOWTAM 1428\r\nEFKU\r\n12231312 15 5/5/5`;
    const spellings = [
      record({ location: "EFKU", type: null, number: "SWEF1428/26", text: text("WEF1428") }),
      record({ location: "EFKU", type: null, number: "SWEF1428", text: text("SWEF1428") }),
      record({ location: "EFKU", type: null, number: "1428", text: text("SWEF1428") }),
    ];

    expect(readNotams(spellings, ["EFKU"], NOW).notams).toEqual([
      expect.objectContaining({ number: "SWEF1428/26", type: "new" }),
    ]);
  });

  it("strips the prefix of a US NOTAM and takes its estimated end from the message", () => {
    const domestic = record({
      number: "12/406",
      classification: "DOM",
      text: "!BOS 12/406 BOS RWY 15L/33R CLSD",
      message: "!BOS 12/406 BOS RWY 15L/33R CLSD 2612221513-2612302100EST",
    });

    expect(readNotams([domestic], ["KBOS"], NOW).notams).toEqual([
      expect.objectContaining({
        number: "12/406",
        classification: "domestic",
        text: "RWY 15L/33R CLSD",
        isEndEstimated: true,
      }),
    ]);
  });

  it.each([
    ["RWY 09/27 CLSD DLY 0300-1100", "Daily:0300-1100~DLY 0300-1100", "DLY 0300-1100"],
    ["TWY B CLSD MON-FRI 1000-0100", "MON TUE WED THU FRI", "MON-FRI 1000-0100"],
    ["TWY NORTH TWY CLSD TO TAX DLY 1700-1100", null, "DLY 1700-1100"],
    ["AD AP CLSD EXC 3HR PPR 413-593-5543 SAT 2200-2359, SUN 0000-1800", null, "SAT 2200-2359, SUN 0000-1800"],
    ["SVC FSS CLSD DLY 1500-1715 AND 2100-2200", null, "DLY 1500-1715 AND 2100-2200"],
    ["AD AP CLSD SUN MON WED 0600-1200", null, "SUN MON WED 0600-1200"],
    ["RWY 07L/25R CLSD", "DAILY 2200-0330", "DAILY 2200-0330"],
    ["RWY 07L/25R CLSD", null, null],
  ])("takes the hours of %p from its end, then from the FAA's %p", (text, schedule, expected) => {
    const us = record({ classification: "DOM", text, schedule });

    expect(readNotams([us], ["KBOS"], NOW).notams[0].schedule).toBe(expected);
  });

  it("leaves the hours that end an international NOTAM alone, which may be opening hours", () => {
    const text = "TWR CLSD. HOURS OF SERVICE ARE NOW SUN 1930-2200";

    expect(readNotams([record({ text })], ["KBOS"], NOW).notams[0].schedule).toBeNull();
  });

  it.each([
    [true, "2026-12-17T21:00:00Z", 1],
    [true, "2026-12-16T12:00:00Z", 0],
    [false, "2026-12-23T12:00:00Z", 0],
  ])("keeps a NOTAM a week past its end only when that is an estimate (%p, %p)", (isEndEstimated, validTo, count) => {
    const past = record({ validFrom: "2026-12-01T00:00:00Z", isEndEstimated, validTo });

    expect(readNotams([past], ["KBOS"], NOW).notams).toHaveLength(count);
  });

  it("reads a permanent NOTAM as one without an end", () => {
    const [notam] = readNotams([record({ validTo: "PERM" })], ["KBOS"], NOW).notams;

    expect(notam.validTo).toBeNull();
  });

  it.each([
    ["an expired NOTAM", { validTo: "2026-12-23T18:00:00Z" }],
    ["another airport's NOTAM", { location: "KJFK" }],
    ["a NOTAM without an airport", { location: null }],
    ["a military NOTAM", { classification: "MIL" }],
  ])("leaves out %s", (_, overrides) => {
    expect(readNotams([record(overrides)], ["KBOS"], NOW)).toEqual({ notams: [], ended: [], unreadable: 0 });
  });

  it.each([{ validFrom: "" }, { validTo: "soon" }, { text: " " }])(
    "counts a NOTAM with %p as unreadable",
    (overrides) => {
      expect(readNotams([record(overrides)], ["KBOS"], NOW)).toEqual({ notams: [], ended: [], unreadable: 1 });
    },
  );
});

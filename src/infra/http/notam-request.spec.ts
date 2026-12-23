import { InvalidNotamRequestError } from "../../application/errors";
import { readClassification, readLocation, readLocations, readSince } from "./notam-request";

const NOW = new Date("2026-12-23T18:45:00.000Z");

describe("NOTAM requests", () => {
  it("reads each location once", () => {
    expect(readLocations({ locations: "KBOS,EDDF,KBOS" })).toEqual(["KBOS", "EDDF"]);
  });

  it("reads a time within the last hours", () => {
    expect(readSince({ since: "2026-12-23T16:00:00Z" }, NOW)).toEqual(new Date("2026-12-23T16:00:00Z"));
  });

  it.each<[string, () => unknown]>([
    ["no locations", () => readLocations({})],
    ["a location that is no ICAO code", () => readLocations({ locations: "KBOS,bos" })],
    ["two locations where one is asked for", () => readLocation({ location: "KBOS,EDDF" })],
    ["an unknown classification", () => readClassification({ classification: "military" })],
    ["no time", () => readSince({}, NOW)],
    ["a time ahead", () => readSince({ since: "2026-12-23T19:00:00Z" }, NOW)],
    ["a time too long ago", () => readSince({ since: "2026-12-23T15:00:00Z" }, NOW)],
  ])("refuses %s", (_, read) => {
    expect(read).toThrow(InvalidNotamRequestError);
  });
});

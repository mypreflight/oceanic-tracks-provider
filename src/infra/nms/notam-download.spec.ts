import type { ReadableStream } from "node:stream/web";
import { gzipSync } from "node:zlib";
import { unpacked } from "./gzip";
import { readNotamDownload } from "./notam-download";

function member(location: string, notam: string): string {
  return `<wfs:member><AIXMBasicMessage><event:textNOTAM><event:NOTAM gml:id="1">${notam}</event:NOTAM></event:textNOTAM><fnse:classification>INTL</fnse:classification><fnse:lastUpdated>2026-12-21T20:00:00.000Z</fnse:lastUpdated><fnse:icaoLocation>${location}</fnse:icaoLocation></AIXMBasicMessage></wfs:member>`;
}

const FRANKFURT = member(
  "EDDF",
  `<event:series>A</event:series><event:number>428</event:number><event:year>2026</event:year><event:type>N</event:type><event:issued>2026-12-21T20:00:00.000Z</event:issued><event:selectionCode>QMRLC</event:selectionCode><event:effectiveStart>202612212200</event:effectiveStart><event:effectiveEnd>202612260330EST</event:effectiveEnd><event:schedule>DAILY 2200-0330</event:schedule><event:text>RWY 07L/25R &#xD;&#xA;CLSD &amp; UNLIT</event:text><event:formattedText><html:div xmlns:html="x">&lt;pre&gt;\nA0428/26 NOTAMN&#xD;\nE) RWY 07L/25R CLSD\n&lt;/pre&gt;</html:div></event:formattedText>`,
);

const PERMANENT = member(
  "EPWA",
  "<event:number>406</event:number><event:issued>2026-11-20T15:16:00.000Z</event:issued><event:effectiveStart>202611201516</event:effectiveStart><event:effectiveEnd>PERM</event:effectiveEnd><event:text>TWY A CLSD</event:text><event:simpleText>!WAW 12/406 WAW TWY A CLSD 2611201516-PERM</event:simpleText>",
);

const DOWNLOAD = `<wfs:FeatureCollection>${FRANKFURT}${PERMANENT}${member("KJFK", "")}</wfs:FeatureCollection>`;

async function* inPieces(text: string, size: number): AsyncGenerator<Uint8Array> {
  const bytes = Buffer.from(text);

  for (let start = 0; start < bytes.length; start += size) {
    yield bytes.subarray(start, start + size);
  }
}

describe("readNotamDownload", () => {
  it.each([7, 100_000])("reads the NOTAMs of the airports asked for from pieces of %i bytes", async (size) => {
    expect(await readNotamDownload(inPieces(DOWNLOAD, size), ["EDDF", "EPWA"])).toEqual([
      {
        number: "A0428/26",
        year: "2026",
        classification: "INTL",
        type: "N",
        location: "EDDF",
        qcode: "QMRLC",
        issuedAt: "2026-12-21T20:00:00.000Z",
        updatedAt: "2026-12-21T20:00:00.000Z",
        validFrom: "2026-12-21T22:00:00Z",
        validTo: "2026-12-26T03:30:00Z",
        cancelledAt: null,
        isEndEstimated: true,
        schedule: "DAILY 2200-0330",
        text: "RWY 07L/25R \r\nCLSD & UNLIT",
        message: "A0428/26 NOTAMN\r\nE) RWY 07L/25R CLSD",
      },
      expect.objectContaining({ number: "12/406", year: "2026", type: null, validTo: "PERM", isEndEstimated: false }),
    ]);
  });

  it("refuses a download that ends early, which would read as airports without NOTAMs", async () => {
    await expect(readNotamDownload(inPieces(DOWNLOAD.slice(0, -10), 100), ["EDDF"])).rejects.toThrow("ended early");
  });
});

describe("unpacked", () => {
  it.each([
    ["a gzipped body", gzipSync(DOWNLOAD)],
    ["a body the HTTP client unpacked", Buffer.from(DOWNLOAD)],
  ])("reads %s", async (_, bytes) => {
    const body = new Response(new Uint8Array(bytes)).body as ReadableStream<Uint8Array>;

    expect(await readNotamDownload(unpacked(body), ["EDDF"])).toHaveLength(1);
  });

  it("reports a gzipped body cut short", async () => {
    const bytes = gzipSync(DOWNLOAD);
    const body = new Response(new Uint8Array(bytes.subarray(0, bytes.length - 20))).body as ReadableStream<Uint8Array>;

    await expect(readNotamDownload(unpacked(body), ["EDDF"])).rejects.toThrow();
  });
});

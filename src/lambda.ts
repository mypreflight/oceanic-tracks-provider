import { timingSafeEqual } from "node:crypto";
import { gzipSync } from "node:zlib";
import { TrackSourceNotConfiguredError } from "./application/errors";
import { ListAirportNotams } from "./application/list-airport-notams";
import { ListAllNotams } from "./application/list-all-notams";
import { ListCurrentTracks } from "./application/list-current-tracks";
import { ListNotamChanges } from "./application/list-notam-changes";
import { NatMessages } from "./application/nat-messages";
import { PacotsMessages } from "./application/pacots-messages";
import { FixDirectoryClient } from "./infra/fix-directory/fix-directory.client";
import { handleRequest } from "./infra/http/handler";
import {
  type QueryParameters,
  readClassification,
  readLocation,
  readLocations,
  readSince,
} from "./infra/http/notam-request";
import { NatFeedClient } from "./infra/nat/nat-feed.client";
import { NmsClient } from "./infra/nms/nms.client";
import { Logger } from "./shared/logger";

export type FunctionUrlEvent = {
  rawPath: string;
  headers?: Record<string, string | undefined>;
  queryStringParameters?: Record<string, string | undefined>;
  requestContext: { http: { method: string } };
};

export type FunctionUrlResult = {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
  isBase64Encoded?: boolean;
};

type UseCases = {
  tracks: ListCurrentTracks;
  airportNotams: ListAirportNotams;
  allNotams: ListAllNotams;
  changes: ListNotamChanges;
};

const ROUTES: Record<string, (query: QueryParameters) => Promise<unknown>> = {
  "/tracks": () => resolveUseCases().tracks.execute(),
  "/notams": (query) => resolveUseCases().airportNotams.execute(readLocation(query)),
  "/notams/all": (query) => resolveUseCases().allNotams.execute(readClassification(query), readLocations(query)),
  "/notams/changes": (query) => resolveUseCases().changes.execute(readSince(query, new Date()), readLocations(query)),
};

const UNCOMPRESSED_LIMIT = 1_000_000;

const BEARER = /^Bearer +(.+)$/i;

const JSON_HEADERS = { "Content-Type": "application/json" };

const DEFAULT_NMS_HOST = "https://api-nms.aim.faa.gov";

const DEFAULT_NAT_FEED_HOST = "https://nms.aim.faa.gov";

const DEFAULT_FIX_DIRECTORY_HOST = "https://services6.arcgis.com/ssFJjBXIUyZDrSYZ/arcgis/rest/services";

const DEFAULT_USER_AGENT = "MyPreflight/1.0 (+https://mypreflight.io)";

const logger = new Logger("TracksLambda");

let useCases: UseCases | undefined;

function resolveUseCases(): UseCases {
  if (!useCases) {
    const clientId = process.env.NMS_CLIENT_ID;
    const clientSecret = process.env.NMS_CLIENT_SECRET;

    if (!clientId || !clientSecret) {
      throw new TrackSourceNotConfiguredError();
    }

    const nmsHost = process.env.NMS_API_HOST || DEFAULT_NMS_HOST;
    const natFeedHost = process.env.NAT_FEED_HOST || DEFAULT_NAT_FEED_HOST;
    const fixDirectoryHost = process.env.FIX_DIRECTORY_HOST || DEFAULT_FIX_DIRECTORY_HOST;
    const userAgent = process.env.OCEANIC_TRACKS_USER_AGENT || DEFAULT_USER_AGENT;

    /** One client, so tracks and NOTAMs share the token and the spacing between requests. */
    const nms = new NmsClient({ host: nmsHost, clientId, clientSecret, userAgent });

    useCases = {
      tracks: new ListCurrentTracks(
        new PacotsMessages(nms),
        new NatMessages(new NatFeedClient({ host: natFeedHost, userAgent })),
        new FixDirectoryClient({ host: fixDirectoryHost, userAgent }),
      ),
      airportNotams: new ListAirportNotams(nms),
      allNotams: new ListAllNotams(nms),
      changes: new ListNotamChanges(nms),
    };

    logger.log(
      `Cold start. Reading NOTAMs from ${nmsHost}, North Atlantic tracks from ${natFeedHost} and fixes from ${fixDirectoryHost}.`,
    );
  }

  return useCases;
}

export function resetUseCase(): void {
  useCases = undefined;
}

function errorResponse(
  status: number,
  code: string,
  message: string,
  headers: Record<string, string> = {},
): FunctionUrlResult {
  return {
    statusCode: status,
    headers: { ...JSON_HEADERS, ...headers },
    body: JSON.stringify({ error: { code, message, status } }),
  };
}

function authorised(authorization: string | undefined): boolean {
  const secret = process.env.OCEANIC_TRACKS_FUNCTION_SECRET;

  if (!secret) {
    logger.warn("Refused a request: OCEANIC_TRACKS_FUNCTION_SECRET is not set.");

    return false;
  }

  const token = authorization === undefined ? undefined : BEARER.exec(authorization)?.[1];

  if (token === undefined) {
    return false;
  }

  const expected = Buffer.from(secret);
  const actual = Buffer.from(token);

  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

/** Lambda refuses an answer above 6 MB, which every NOTAM at our airports comes close to. */
function compressed(result: FunctionUrlResult): FunctionUrlResult {
  return {
    ...result,
    headers: { ...result.headers, "Content-Encoding": "gzip" },
    body: gzipSync(result.body).toString("base64"),
    isBase64Encoded: true,
  };
}

export async function handler(event: FunctionUrlEvent): Promise<FunctionUrlResult> {
  if (!authorised(event.headers?.authorization)) {
    return errorResponse(401, "UNAUTHORIZED", "The Authorization header is missing or wrong.", {
      "WWW-Authenticate": "Bearer",
    });
  }

  const answer = Object.hasOwn(ROUTES, event.rawPath) ? ROUTES[event.rawPath] : undefined;

  if (!answer) {
    return errorResponse(404, "NOT_FOUND", `The function answers on ${Object.keys(ROUTES).join(", ")} only.`);
  }

  const { statusCode, body } = await handleRequest(async () => answer(event.queryStringParameters ?? {}));

  const result = { statusCode, headers: JSON_HEADERS, body: JSON.stringify(body) };

  return result.body.length > UNCOMPRESSED_LIMIT && event.headers?.["accept-encoding"]?.includes("gzip")
    ? compressed(result)
    : result;
}

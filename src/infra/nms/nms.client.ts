import type { ReadableStream } from "node:stream/web";
import { TrackSourceUnavailableError } from "../../application/errors";
import type { NotamSource } from "../../application/port/notam-source";
import type { TrackMessage, TrackMessageSource } from "../../application/port/track-message-source";
import type { NotamClassification, NotamRecord } from "../../domain/notam";
import { describeError, Logger } from "../../shared/logger";
import { delay, fetchWithRetry } from "../http/fetch-with-retry";
import { unpacked } from "./gzip";
import { readNotamDownload } from "./notam-download";

const REQUEST_SPACING_MS = 1_100;

const TOKEN_RENEWAL_MARGIN_MS = 60_000;

const DEFAULT_TOKEN_LIFETIME_S = 1_799;

const DOWNLOADS: Record<NotamClassification, string> = {
  international: "INTERNATIONAL",
  domestic: "DOMESTIC",
  fdc: "FDC",
};

export type NmsClientOptions = {
  host: string;
  clientId: string;
  clientSecret: string;
  userAgent: string;
};

type TokenResponse = {
  access_token?: string;
  expires_in?: string | number;
};

type NmsNotam = {
  number?: string;
  year?: string;
  classification?: string;
  type?: string;
  icaoLocation?: string;
  selectionCode?: string;
  issued?: string;
  lastUpdated?: string;
  effectiveStart?: string;
  effectiveEnd?: string;
  cancelationDate?: string;
  estimated?: string;
  schedule?: string;
  text?: string;
};

type NmsTranslation = {
  formattedText?: string;
  simpleText?: string;
};

type NmsFeature = {
  properties?: {
    coreNOTAMData?: {
      notam?: NmsNotam;
      notamTranslation?: NmsTranslation[];
    };
  };
};

type DownloadResponse = {
  data?: { url?: string };
};

type NotamsResponse = {
  status?: string;
  errors?: { code?: string; message?: string }[];
  data?: { geojson?: NmsFeature[] };
};

export class NmsClient implements TrackMessageSource, NotamSource {
  private readonly logger = new Logger(NmsClient.name);
  private readonly host: string;
  private token: { value: string; expiresAt: number } | null = null;
  private lastRequestAt = 0;

  constructor(private readonly options: NmsClientOptions) {
    this.host = options.host.replace(/\/+$/, "");
  }

  async find(location: string, keyword: string): Promise<TrackMessage[]> {
    const features = await this.listFeatures({ location, freeText: keyword }, location);
    const notams = features.flatMap((feature) => {
      const notam = feature.properties?.coreNOTAMData?.notam;

      if (!notam?.number || !notam.text || !notam.effectiveStart || !notam.effectiveEnd) {
        return [];
      }

      return [
        {
          number: notam.number,
          type: notam.type ?? "N",
          validFrom: notam.effectiveStart,
          validTo: notam.effectiveEnd,
          text: notam.text,
        },
      ];
    });

    this.logger.debug(`Read ${notams.length} NOTAMs for ${location} matching "${keyword}".`);

    return notams;
  }

  async listAt(location: string): Promise<NotamRecord[]> {
    const features = await this.listFeatures({ location }, location);

    return features.flatMap(toRecord);
  }

  async download(classification: NotamClassification, locations: string[]): Promise<NotamRecord[]> {
    const name = DOWNLOADS[classification];
    const response = await this.requestAuthorised(`${this.host}/nmsapi/v1/notams/il/${name}?allowRedirect=false`, name);
    const link = (await response.json().catch(() => null)) as DownloadResponse | null;
    const url = this.downloadUrl(link?.data?.url);

    if (!response.ok || url === null) {
      this.logger.warn(`The NOTAM service answered ${response.status} without a ${name} download.`);

      throw new TrackSourceUnavailableError();
    }

    const content = await this.requestAuthorised(url, `the ${name} download`);

    if (!content.ok || content.body === null) {
      this.logger.warn(`The NOTAM service answered ${content.status} for the ${name} download.`);

      throw new TrackSourceUnavailableError();
    }

    try {
      return await readNotamDownload(unpacked(content.body as ReadableStream<Uint8Array>), locations);
    } catch (error) {
      this.logger.warn(`Could not read the ${name} download: ${describeError(error)}`);

      throw new TrackSourceUnavailableError();
    }
  }

  async listChangedSince(since: Date): Promise<NotamRecord[]> {
    const lastUpdatedDate = `${since.toISOString().slice(0, 19)}Z`;
    const features = await this.listFeatures({ lastUpdatedDate }, `changes since ${lastUpdatedDate}`);

    return features.flatMap(toRecord);
  }

  private async listFeatures(parameters: Record<string, string>, subject: string): Promise<NmsFeature[]> {
    const url = `${this.host}/nmsapi/v1/notams?${new URLSearchParams(parameters).toString()}`;
    const response = await this.requestAuthorised(url, subject);
    const body = (await response.json().catch(() => null)) as NotamsResponse | null;

    if (response.status === 400 && body?.errors?.some((error) => error.message?.startsWith("No data found"))) {
      return [];
    }

    if (!response.ok || body === null) {
      const reason = response.status === 429 ? "rate limited the request" : `answered ${response.status}`;
      this.logger.warn(`The NOTAM service ${reason} for ${subject}.`);

      throw new TrackSourceUnavailableError();
    }

    return body.data?.geojson ?? [];
  }

  /** The token goes to the FAA's own host only, wherever the answer points. */
  private downloadUrl(link: string | undefined): string | null {
    if (!link) {
      return null;
    }

    const path = link.startsWith("/") && !link.startsWith("/nmsapi/") ? `/nmsapi${link}` : link;
    const url = new URL(path, this.host);

    return url.origin === new URL(this.host).origin ? url.toString() : null;
  }

  private async requestAuthorised(url: string, subject: string): Promise<Response> {
    const response = await this.requestNotams(url, await this.accessToken());

    if (response.status !== 401) {
      return response;
    }

    this.logger.warn(`The NOTAM service refused the access token for ${subject}. Renewing it once.`);
    this.token = null;

    return this.requestNotams(url, await this.accessToken());
  }

  private async requestNotams(url: string, accessToken: string): Promise<Response> {
    await delay(Math.max(0, this.lastRequestAt + REQUEST_SPACING_MS - Date.now()));
    this.lastRequestAt = Date.now();

    return fetchWithRetry(
      url,
      {
        headers: {
          Accept: "application/json",
          Authorization: `Bearer ${accessToken}`,
          nmsResponseFormat: "GEOJSON",
          "User-Agent": this.options.userAgent,
        },
      },
      this.logger,
      () => new TrackSourceUnavailableError(),
    );
  }

  private async accessToken(): Promise<string> {
    if (this.token && this.token.expiresAt > Date.now()) {
      return this.token.value;
    }

    const credentials = Buffer.from(`${this.options.clientId}:${this.options.clientSecret}`).toString("base64");
    const response = await fetchWithRetry(
      `${this.host}/v1/auth/token`,
      {
        method: "POST",
        headers: {
          Accept: "application/json",
          Authorization: `Basic ${credentials}`,
          "Content-Type": "application/x-www-form-urlencoded",
          "User-Agent": this.options.userAgent,
        },
        body: "grant_type=client_credentials",
      },
      this.logger,
      () => new TrackSourceUnavailableError(),
    );
    const body = (await response.json().catch((error: unknown) => {
      this.logger.warn(`Could not read the token response: ${describeError(error)}`);

      return null;
    })) as (TokenResponse & { ErrorCode?: string }) | null;

    if (!response.ok || !body?.access_token) {
      this.logger.warn(`The NOTAM service refused a token with ${response.status} ${body?.ErrorCode ?? "unknown"}.`);

      throw new TrackSourceUnavailableError();
    }

    const lifetimeS = Number(body.expires_in ?? DEFAULT_TOKEN_LIFETIME_S);
    const lifetimeMs = (Number.isFinite(lifetimeS) ? lifetimeS : DEFAULT_TOKEN_LIFETIME_S) * 1000;

    this.token = {
      value: body.access_token,
      expiresAt: Date.now() + Math.max(0, lifetimeMs - TOKEN_RENEWAL_MARGIN_MS),
    };

    return this.token.value;
  }
}

function toRecord(feature: NmsFeature): NotamRecord[] {
  const { notam, notamTranslation = [] } = feature.properties?.coreNOTAMData ?? {};

  if (!notam?.number || !notam.classification) {
    return [];
  }

  return [
    {
      number: notam.number,
      year: notam.year ?? "",
      classification: notam.classification,
      type: notam.type ?? null,
      location: notam.icaoLocation ?? null,
      qcode: notam.selectionCode ?? null,
      issuedAt: notam.issued ?? "",
      updatedAt: notam.lastUpdated ?? "",
      validFrom: notam.effectiveStart ?? "",
      validTo: notam.effectiveEnd ?? "",
      cancelledAt: notam.cancelationDate ?? null,
      isEndEstimated: notam.estimated?.toLowerCase() === "true",
      schedule: notam.schedule?.trim() || null,
      text: notam.text ?? "",
      message:
        notamTranslation.map(({ formattedText, simpleText }) => formattedText || simpleText || "").find(Boolean) ?? "",
    },
  ];
}

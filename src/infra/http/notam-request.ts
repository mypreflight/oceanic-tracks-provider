import { InvalidNotamRequestError } from "../../application/errors";
import { NOTAM_CLASSIFICATIONS, type NotamClassification } from "../../domain/notam";

export type QueryParameters = Record<string, string | undefined>;

const LOCATION = /^[A-Z]{4}$/;

/** A few hours of changes are tens of megabytes, so an older reader loads its airports again. */
const MOST_HOURS_OF_CHANGES = 3;

const HOUR_MS = 3_600_000;

export function readLocation(query: QueryParameters): string {
  if (!LOCATION.test(query.location ?? "")) {
    throw new InvalidNotamRequestError("The location parameter must be an ICAO code.");
  }

  return query.location as string;
}

export function readClassification(query: QueryParameters): NotamClassification {
  const classification = NOTAM_CLASSIFICATIONS.find((known) => known === query.classification);

  if (classification === undefined) {
    throw new InvalidNotamRequestError(
      `The classification parameter must be one of ${NOTAM_CLASSIFICATIONS.join(", ")}.`,
    );
  }

  return classification;
}

export function readLocations(query: QueryParameters): string[] {
  const locations = [...new Set((query.locations ?? "").split(",").filter(Boolean))];

  if (locations.length === 0 || !locations.every((location) => LOCATION.test(location))) {
    throw new InvalidNotamRequestError("The locations parameter must list ICAO codes separated by commas.");
  }

  return locations;
}

export function readSince(query: QueryParameters, now: Date): Date {
  const since = new Date(query.since ?? "");
  const age = now.getTime() - since.getTime();

  if (Number.isNaN(age) || age < 0 || age > MOST_HOURS_OF_CHANGES * HOUR_MS) {
    throw new InvalidNotamRequestError(
      `The since parameter must be a time within the last ${MOST_HOURS_OF_CHANGES} hours.`,
    );
  }

  return since;
}

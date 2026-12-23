export const NOTAM_CLASSIFICATIONS = ["international", "domestic", "fdc"] as const;

export type NotamClassification = (typeof NOTAM_CLASSIFICATIONS)[number];

export type NotamType = "new" | "replacement";

export type Notam = {
  location: string;
  number: string;
  classification: NotamClassification;
  type: NotamType;
  qcode: string | null;
  issuedAt: string;
  updatedAt: string;
  validFrom: string;
  validTo: string | null;
  isEndEstimated: boolean;
  schedule: string | null;
  text: string;
  message: string;
};

export type EndedNotam = Pick<Notam, "location" | "number">;

export type NotamSet = {
  fetchedAt: string;
  notams: Notam[];
};

export type NotamChanges = NotamSet & {
  readUpTo: string;
  ended: EndedNotam[];
};

/** A NOTAM as the FAA sends it. */
export type NotamRecord = {
  number: string;
  year: string;
  classification: string;
  type: string | null;
  location: string | null;
  qcode: string | null;
  issuedAt: string;
  updatedAt: string;
  validFrom: string;
  validTo: string;
  cancelledAt: string | null;
  isEndEstimated: boolean;
  schedule: string | null;
  text: string;
  message: string;
};

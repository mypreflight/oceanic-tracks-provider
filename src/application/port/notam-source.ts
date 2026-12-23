import type { NotamClassification, NotamRecord } from "../../domain/notam";

export interface NotamSource {
  listAt(location: string): Promise<NotamRecord[]>;
  download(classification: NotamClassification, locations: string[]): Promise<NotamRecord[]>;
  listChangedSince(since: Date): Promise<NotamRecord[]>;
}

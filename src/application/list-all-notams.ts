import type { NotamClassification, NotamSet } from "../domain/notam";
import { readNotams } from "../domain/read-notams";
import { Logger } from "../shared/logger";
import type { NotamSource } from "./port/notam-source";

export class ListAllNotams {
  private readonly logger = new Logger(ListAllNotams.name);

  constructor(private readonly source: NotamSource) {}

  async execute(classification: NotamClassification, locations: string[]): Promise<NotamSet> {
    const fetchedAt = new Date();
    const records = await this.source.download(classification, locations);
    const { notams, unreadable } = readNotams(records, locations, fetchedAt);

    this.logger.log(
      `Read ${notams.length} ${classification} NOTAMs at ${locations.length} airports, ${unreadable} unreadable.`,
    );

    return { fetchedAt: fetchedAt.toISOString(), notams };
  }
}

import type { NotamChanges } from "../domain/notam";
import { readNotams } from "../domain/read-notams";
import { Logger } from "../shared/logger";
import type { NotamSource } from "./port/notam-source";

export class ListNotamChanges {
  private readonly logger = new Logger(ListNotamChanges.name);

  constructor(private readonly source: NotamSource) {}

  async execute(since: Date, locations: string[]): Promise<NotamChanges> {
    const fetchedAt = new Date();
    const records = await this.source.listChangedSince(since);
    const { notams, ended, unreadable } = readNotams(records, locations, fetchedAt);
    const updates = records.map(({ updatedAt }) => Date.parse(updatedAt)).filter((time) => !Number.isNaN(time));
    const readUpTo = new Date(updates.reduce((latest, time) => Math.max(latest, time), since.getTime()));

    this.logger.log(
      `Of ${records.length} changes since ${since.toISOString()}, ${notams.length} are NOTAMs in force at the airports asked for and ${ended.length} ended there, ${unreadable} unreadable.`,
    );

    return { fetchedAt: fetchedAt.toISOString(), readUpTo: readUpTo.toISOString(), notams, ended };
  }
}

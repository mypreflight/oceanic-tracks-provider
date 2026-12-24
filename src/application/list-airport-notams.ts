import type { NotamSet } from "../domain/notam";
import { readNotams } from "../domain/read-notams";
import { Logger } from "../shared/logger";
import type { NotamSource } from "./port/notam-source";

export class ListAirportNotams {
  private readonly logger = new Logger(ListAirportNotams.name);

  constructor(private readonly source: NotamSource) {}

  async execute(location: string): Promise<NotamSet> {
    const fetchedAt = new Date();
    const { notams, unreadable } = readNotams(await this.source.listAt(location), [location], fetchedAt);

    this.logger.log(`Read ${notams.length} NOTAMs at ${location}, ${unreadable} unreadable.`);

    return { fetchedAt: fetchedAt.toISOString(), notams };
  }
}

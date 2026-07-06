import type { DatabaseSync } from 'node:sqlite'
export class RegionRepository {
  constructor(private readonly db: DatabaseSync) {}
  upsert(regionKey: string, regionName: string, now: string): void {
    this.db.prepare(`INSERT INTO regions(region_key, region_name, first_seen_at, last_seen_at)
      VALUES (?, ?, ?, ?) ON CONFLICT(region_key) DO UPDATE SET region_name = excluded.region_name, last_seen_at = excluded.last_seen_at`).run(regionKey, regionName, now, now)
  }
}

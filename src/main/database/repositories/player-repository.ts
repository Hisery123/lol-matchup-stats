import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'

import type { NormalizedSummoner } from '../../client/types'

export interface UpsertedPlayerProfile {
  id: string
  exactNameKey: string
}

function buildExactNameKey(gameName: string, tagLine: string): string {
  return `${gameName.trim().toLocaleLowerCase()}#${tagLine.trim().toLocaleLowerCase()}`
}

export class PlayerRepository {
  constructor(private readonly db: DatabaseSync) {}

  upsertExactProfile(
    regionKey: string,
    summoner: NormalizedSummoner,
    now: string
  ): UpsertedPlayerProfile {
    const exactNameKey = buildExactNameKey(summoner.gameName, summoner.tagLine)
    const existing = this.db
      .prepare(
        `
          SELECT id
          FROM player_profiles
          WHERE region_key = ? AND exact_name_key = ?
        `
      )
      .get(regionKey, exactNameKey) as { id: string } | undefined

    const id = existing?.id ?? randomUUID()

    this.db
      .prepare(
        `
          INSERT INTO player_profiles(
            id,
            region_key,
            exact_name_key,
            game_name,
            tag_line,
            puuid_candidate,
            summoner_id_candidate,
            account_id_candidate,
            profile_icon_id,
            summoner_level,
            first_seen_at,
            last_seen_at
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(region_key, exact_name_key) DO UPDATE SET
            game_name = excluded.game_name,
            tag_line = excluded.tag_line,
            puuid_candidate = excluded.puuid_candidate,
            summoner_id_candidate = excluded.summoner_id_candidate,
            account_id_candidate = excluded.account_id_candidate,
            profile_icon_id = excluded.profile_icon_id,
            summoner_level = excluded.summoner_level,
            last_seen_at = excluded.last_seen_at
        `
      )
      .run(
        id,
        regionKey,
        exactNameKey,
        summoner.gameName,
        summoner.tagLine,
        summoner.puuidCandidate ?? null,
        summoner.summonerIdCandidate ?? null,
        summoner.accountIdCandidate ?? null,
        summoner.profileIconId ?? null,
        summoner.summonerLevel ?? null,
        now,
        now
      )

    return { id, exactNameKey }
  }
}

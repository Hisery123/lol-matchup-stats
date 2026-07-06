import type { DatabaseSync } from 'node:sqlite'

import type { RankedScope } from '../../../shared/ranked-scope'

interface PreferenceRow {
  ranked_scope: string
}

function normalizeScope(value: string | undefined): RankedScope {
  return value === 'SOLO_DUO_AND_FLEX' ? 'SOLO_DUO_AND_FLEX' : 'SOLO_DUO'
}

export class PlayerPreferencesRepository {
  constructor(private readonly db: DatabaseSync) {}

  getRankedScope(playerProfileId: string): RankedScope {
    const row = this.db
      .prepare(
        `
          SELECT ranked_scope
          FROM player_preferences
          WHERE player_profile_id = ?
        `
      )
      .get(playerProfileId) as PreferenceRow | undefined

    return normalizeScope(row?.ranked_scope)
  }

  setRankedScope(playerProfileId: string, rankedScope: RankedScope, now: string): void {
    this.db
      .prepare(
        `
          INSERT INTO player_preferences(player_profile_id, ranked_scope, updated_at)
          VALUES (?, ?, ?)
          ON CONFLICT(player_profile_id) DO UPDATE SET
            ranked_scope = excluded.ranked_scope,
            updated_at = excluded.updated_at
        `
      )
      .run(playerProfileId, rankedScope, now)
  }
}

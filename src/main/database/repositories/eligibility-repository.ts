import type { DatabaseSync } from 'node:sqlite'

import type { PlayerMatchEligibility } from '../../domain/match-fact'

export class EligibilityRepository {
  constructor(private readonly db: DatabaseSync) {}

  upsert(
    playerProfileId: string,
    eligibility: PlayerMatchEligibility,
    now: string
  ): void {
    this.db
      .prepare(
        `
          INSERT INTO player_match_eligibility(
            player_profile_id,
            match_key,
            rule_version,
            state,
            exclusion_reason,
            computed_at,
            fact_data_version,
            player_position,
            player_champion_id,
            player_champion_name,
            player_won
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(player_profile_id, match_key) DO UPDATE SET
            rule_version = excluded.rule_version,
            state = excluded.state,
            exclusion_reason = excluded.exclusion_reason,
            computed_at = excluded.computed_at,
            fact_data_version = excluded.fact_data_version,
            player_position = excluded.player_position,
            player_champion_id = excluded.player_champion_id,
            player_champion_name = excluded.player_champion_name,
            player_won = excluded.player_won
        `
      )
      .run(
        playerProfileId,
        eligibility.matchKey,
        eligibility.ruleVersion,
        eligibility.status,
        eligibility.exclusionReason,
        now,
        eligibility.factDataVersion,
        eligibility.playerPosition,
        eligibility.playerChampionId,
        eligibility.playerChampionName,
        eligibility.playerWon === null ? null : eligibility.playerWon ? 1 : 0
      )

    this.db
      .prepare(
        `
          DELETE FROM player_matchup_opponents
          WHERE player_profile_id = ? AND match_key = ?
        `
      )
      .run(playerProfileId, eligibility.matchKey)

    if (eligibility.status !== 'eligible') return

    const insertOpponent = this.db.prepare(
      `
        INSERT INTO player_matchup_opponents(
          player_profile_id,
          match_key,
          enemy_position,
          enemy_champion_id,
          enemy_champion_name,
          enemy_puuid
        )
        VALUES (?, ?, ?, ?, ?, ?)
      `
    )

    for (const opponent of eligibility.matchupOpponents) {
      insertOpponent.run(
        playerProfileId,
        eligibility.matchKey,
        opponent.enemyPosition,
        opponent.enemyChampionId,
        opponent.enemyChampionName,
        opponent.enemyPuuid
      )
    }
  }
}

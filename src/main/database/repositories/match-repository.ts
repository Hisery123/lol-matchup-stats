import type { DatabaseSync } from 'node:sqlite'

import { buildMatchKey, type MatchFact } from '../../domain/match-fact'

export interface MatchStorageCounts {
  matches: number
  participants: number
}

interface ExistingMatchRow {
  fact_data_version: number
  season_id: number | null
}

export class MatchRepository {
  constructor(private readonly db: DatabaseSync) {}

  saveCompletedFact(fact: MatchFact, now: string): boolean {
    const existing = this.db
      .prepare(
        `
          SELECT fact_data_version, season_id
          FROM matches
          WHERE match_key = ?
        `
      )
      .get(fact.matchKey) as ExistingMatchRow | undefined

    const shouldRewriteFact =
      !existing ||
      Number(existing.fact_data_version) < fact.factDataVersion ||
      (fact.seasonId !== null && existing.season_id === null)

    if (!existing) {
      this.db
        .prepare(
          `
            INSERT INTO matches(
              match_key,
              region_key,
              game_id,
              queue_id,
              fact_data_version,
              game_creation,
              game_duration,
              game_version,
              inserted_at,
              game_start_timestamp,
              game_end_timestamp,
              end_of_game_result,
              potential_remake,
              season_id
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `
        )
        .run(
          fact.matchKey,
          fact.platformId,
          fact.gameId,
          fact.queueId,
          fact.factDataVersion,
          fact.gameCreationMs,
          fact.gameDurationSeconds,
          fact.gameVersion,
          now,
          fact.gameStartTimestampMs,
          fact.gameEndTimestampMs,
          fact.endOfGameResult,
          fact.potentialRemake ? 1 : 0,
          fact.seasonId
        )
    } else if (shouldRewriteFact) {
      this.db
        .prepare(
          `
            UPDATE matches
            SET
              queue_id = ?,
              fact_data_version = ?,
              game_creation = ?,
              game_duration = ?,
              game_version = ?,
              game_start_timestamp = ?,
              game_end_timestamp = ?,
              end_of_game_result = ?,
              potential_remake = ?,
              season_id = ?
            WHERE match_key = ?
          `
        )
        .run(
          fact.queueId,
          fact.factDataVersion,
          fact.gameCreationMs,
          fact.gameDurationSeconds,
          fact.gameVersion,
          fact.gameStartTimestampMs,
          fact.gameEndTimestampMs,
          fact.endOfGameResult,
          fact.potentialRemake ? 1 : 0,
          fact.seasonId,
          fact.matchKey
        )
    }

    if (shouldRewriteFact) {
      this.db.prepare('DELETE FROM participants WHERE match_key = ?').run(fact.matchKey)

      const insertParticipant = this.db.prepare(
        `
          INSERT INTO participants(
            match_key,
            slot_index,
            participant_id,
            puuid,
            champion_id,
            champion_name,
            team_id,
            team_position,
            individual_position,
            win,
            game_ended_in_early_surrender,
            eligible_for_progression
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `
      )

      for (const [index, participant] of fact.participants.entries()) {
        insertParticipant.run(
          fact.matchKey,
          index,
          participant.participantId,
          participant.puuid,
          participant.championId,
          participant.championName,
          participant.teamId,
          participant.teamPosition,
          participant.individualPosition,
          participant.win ? 1 : 0,
          participant.gameEndedInEarlySurrender === null
            ? null
            : participant.gameEndedInEarlySurrender
              ? 1
              : 0,
          participant.eligibleForProgression === null
            ? null
            : participant.eligibleForProgression
              ? 1
              : 0
        )
      }
    }

    this.db
      .prepare(
        `
          INSERT INTO match_acquisition(
            region_key,
            match_key_candidate,
            acquisition_state,
            source,
            attempt_count,
            last_error_code,
            updated_at
          )
          VALUES (?, ?, 'completed', 'TENCENT_SGP_SUMMARY', 1, NULL, ?)
          ON CONFLICT(region_key, match_key_candidate) DO UPDATE SET
            acquisition_state = 'completed',
            source = excluded.source,
            attempt_count = match_acquisition.attempt_count + 1,
            last_error_code = NULL,
            updated_at = excluded.updated_at
        `
      )
      .run(fact.platformId, fact.matchKey, now)

    return !existing
  }

  recordRetryPending(
    regionKey: string,
    gameIdCandidate: string,
    errorCode: string,
    now: string
  ): void {
    const matchKeyCandidate = buildMatchKey(regionKey, gameIdCandidate)

    this.db
      .prepare(
        `
          INSERT INTO match_acquisition(
            region_key,
            match_key_candidate,
            acquisition_state,
            source,
            attempt_count,
            last_error_code,
            updated_at
          )
          VALUES (?, ?, 'retry_pending', 'TENCENT_SGP_SUMMARY', 1, ?, ?)
          ON CONFLICT(region_key, match_key_candidate) DO UPDATE SET
            acquisition_state = 'retry_pending',
            source = excluded.source,
            attempt_count = match_acquisition.attempt_count + 1,
            last_error_code = excluded.last_error_code,
            updated_at = excluded.updated_at
        `
      )
      .run(regionKey, matchKeyCandidate, errorCode, now)
  }

  getStorageCounts(): MatchStorageCounts {
    const matchRow = this.db
      .prepare('SELECT COUNT(*) AS count FROM matches')
      .get() as { count: number }

    const participantRow = this.db
      .prepare('SELECT COUNT(*) AS count FROM participants')
      .get() as { count: number }

    return {
      matches: Number(matchRow.count),
      participants: Number(participantRow.count)
    }
  }
}

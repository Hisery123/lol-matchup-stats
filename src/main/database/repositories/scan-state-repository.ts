import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'

import {
  scanStageKeyForRankedScope,
  type RankedScope
} from '../../../shared/ranked-scope'

export interface SeasonScanCheckpoint {
  currentSeasonId: number | null
  seasonKey: string | null
  nextStartIndex: number
  pageSize: number
  pageCount: number
  sourceEntryCount: number
  rankedEntryCount: number
  parsedFactCount: number
  parseFailureCount: number
  newMatchCount: number
  existingMatchCount: number
  eligibleCount: number
  excludedCount: number
  boundaryActive: boolean
  boundaryConfirmationEntries: number
  boundaryConfirmationTarget: number
  lastPageFingerprint: string | null
  startedAt: string
}

export interface StoredSeasonScanState {
  id: string
  playerProfileId: string
  seasonKey: string
  stageKey: string
  status: string
  checkpoint: SeasonScanCheckpoint
  completenessReason: string | null
  newestCheckedAt: string | null
  updatedAt: string
}

interface ScanStateRow {
  id: string
  player_profile_id: string
  season_key: string
  stage_key: string
  status: string
  history_checkpoint: string | null
  completeness_reason: string | null
  newest_checked_at: string | null
  updated_at: string
}

function parseCheckpoint(value: string | null): SeasonScanCheckpoint | null {
  if (!value) return null

  try {
    const parsed = JSON.parse(value) as Partial<SeasonScanCheckpoint> & {
      soloDuoEntryCount?: number
    }

    if (
      typeof parsed.nextStartIndex !== 'number' ||
      typeof parsed.pageSize !== 'number' ||
      typeof parsed.pageCount !== 'number' ||
      typeof parsed.startedAt !== 'string'
    ) {
      return null
    }

    return {
      currentSeasonId:
        typeof parsed.currentSeasonId === 'number' ? parsed.currentSeasonId : null,
      seasonKey: typeof parsed.seasonKey === 'string' ? parsed.seasonKey : null,
      nextStartIndex: parsed.nextStartIndex,
      pageSize: parsed.pageSize,
      pageCount: parsed.pageCount,
      sourceEntryCount: Number(parsed.sourceEntryCount ?? 0),
      rankedEntryCount: Number(
        parsed.rankedEntryCount ?? parsed.soloDuoEntryCount ?? 0
      ),
      parsedFactCount: Number(parsed.parsedFactCount ?? 0),
      parseFailureCount: Number(parsed.parseFailureCount ?? 0),
      newMatchCount: Number(parsed.newMatchCount ?? 0),
      existingMatchCount: Number(parsed.existingMatchCount ?? 0),
      eligibleCount: Number(parsed.eligibleCount ?? 0),
      excludedCount: Number(parsed.excludedCount ?? 0),
      boundaryActive: Boolean(parsed.boundaryActive),
      boundaryConfirmationEntries: Number(parsed.boundaryConfirmationEntries ?? 0),
      boundaryConfirmationTarget: Number(parsed.boundaryConfirmationTarget ?? 40),
      lastPageFingerprint:
        typeof parsed.lastPageFingerprint === 'string' ? parsed.lastPageFingerprint : null,
      startedAt: parsed.startedAt
    }
  } catch {
    return null
  }
}

function toStoredState(row: ScanStateRow | undefined): StoredSeasonScanState | null {
  if (!row) return null
  const checkpoint = parseCheckpoint(row.history_checkpoint)
  if (!checkpoint) return null

  return {
    id: row.id,
    playerProfileId: row.player_profile_id,
    seasonKey: row.season_key,
    stageKey: row.stage_key,
    status: row.status,
    checkpoint,
    completenessReason: row.completeness_reason,
    newestCheckedAt: row.newest_checked_at,
    updatedAt: row.updated_at
  }
}

export class ScanStateRepository {
  constructor(private readonly db: DatabaseSync) {}

  getLatestForPlayer(
    playerProfileId: string,
    rankedScope: RankedScope
  ): StoredSeasonScanState | null {
    const stageKey = scanStageKeyForRankedScope(rankedScope)
    const legacySoloStage = rankedScope === 'SOLO_DUO' ? 'ALL' : '__NO_LEGACY__'

    const row = this.db
      .prepare(
        `
          SELECT
            id,
            player_profile_id,
            season_key,
            stage_key,
            status,
            history_checkpoint,
            completeness_reason,
            newest_checked_at,
            updated_at
          FROM player_scan_state
          WHERE
            player_profile_id = ?
            AND stage_key IN (?, ?)
          ORDER BY
            CASE WHEN stage_key = ? THEN 0 ELSE 1 END,
            updated_at DESC
          LIMIT 1
        `
      )
      .get(playerProfileId, stageKey, legacySoloStage, stageKey) as
      | ScanStateRow
      | undefined

    return toStoredState(row)
  }

  getLatestKnownSeasonForPlayer(
    playerProfileId: string
  ): { seasonKey: string; seasonId: number | null } | null {
    const rows = this.db
      .prepare(
        `
          SELECT
            id,
            player_profile_id,
            season_key,
            stage_key,
            status,
            history_checkpoint,
            completeness_reason,
            newest_checked_at,
            updated_at
          FROM player_scan_state
          WHERE player_profile_id = ?
          ORDER BY updated_at DESC
        `
      )
      .all(playerProfileId) as unknown as ScanStateRow[]

    for (const row of rows) {
      const stored = toStoredState(row)
      if (!stored) continue
      const seasonKey = stored.checkpoint.seasonKey
      if (!seasonKey || seasonKey === 'CURRENT_PENDING') continue
      return {
        seasonKey,
        seasonId: stored.checkpoint.currentSeasonId
      }
    }

    return null
  }

  upsert(
    playerProfileId: string,
    seasonKey: string,
    rankedScope: RankedScope,
    status: string,
    checkpoint: SeasonScanCheckpoint,
    completenessReason: string | null,
    now: string
  ): void {
    const stageKey = scanStageKeyForRankedScope(rankedScope)
    const existing = this.db
      .prepare(
        `
          SELECT id
          FROM player_scan_state
          WHERE player_profile_id = ? AND season_key = ? AND stage_key = ?
        `
      )
      .get(playerProfileId, seasonKey, stageKey) as { id: string } | undefined

    const id = existing?.id ?? randomUUID()

    this.db
      .prepare(
        `
          INSERT INTO player_scan_state(
            id,
            player_profile_id,
            season_key,
            stage_key,
            status,
            history_checkpoint,
            completeness_reason,
            newest_checked_at,
            updated_at
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(player_profile_id, season_key, stage_key) DO UPDATE SET
            status = excluded.status,
            history_checkpoint = excluded.history_checkpoint,
            completeness_reason = excluded.completeness_reason,
            newest_checked_at = excluded.newest_checked_at,
            updated_at = excluded.updated_at
        `
      )
      .run(
        id,
        playerProfileId,
        seasonKey,
        stageKey,
        status,
        JSON.stringify(checkpoint),
        completenessReason,
        now,
        now
      )
  }

  deleteState(
    playerProfileId: string,
    seasonKey: string,
    rankedScope: RankedScope
  ): void {
    const stageKey = scanStageKeyForRankedScope(rankedScope)
    const legacySoloStage = rankedScope === 'SOLO_DUO' ? 'ALL' : '__NO_LEGACY__'

    this.db
      .prepare(
        `
          DELETE FROM player_scan_state
          WHERE
            player_profile_id = ?
            AND season_key = ?
            AND stage_key IN (?, ?)
        `
      )
      .run(playerProfileId, seasonKey, stageKey, legacySoloStage)
  }

  recordDiscovery(
    playerProfileId: string,
    seasonKey: string,
    matchKeyCandidate: string,
    now: string
  ): void {
    this.db
      .prepare(
        `
          INSERT INTO player_match_discoveries(
            player_profile_id,
            season_key,
            match_key_candidate,
            discovered_at
          )
          VALUES (?, ?, ?, ?)
          ON CONFLICT(player_profile_id, season_key, match_key_candidate) DO NOTHING
        `
      )
      .run(playerProfileId, seasonKey, matchKeyCandidate, now)
  }
}

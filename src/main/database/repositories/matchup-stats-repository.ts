import type { DatabaseSync, SQLInputValue } from 'node:sqlite'

import {
  queueIdsForRankedScope,
  rankedScopeLabel,
  type RankedScope
} from '../../../shared/ranked-scope'
import type {
  ExclusionReasonCount,
  MatchupMatchListItem,
  MatchupMatchListSnapshot,
  MatchupMatchesRequest,
  MatchupMode,
  MatchupPreviewGroup,
  MatchupPreviewSnapshot
} from '../../../shared/contracts'

interface CountRow {
  state: string
  count: number
}

interface ExclusionRow {
  reason: string
  count: number
}

interface GroupRow {
  player_position: string
  player_champion_id: number
  player_champion_name: string | null
  games: number
}

interface MatchupRow {
  player_position: string
  player_champion_id: number
  enemy_position: string
  enemy_champion_id: number
  enemy_champion_name: string | null
  games: number
  wins: number
}

interface MatchDetailRow {
  game_id: string
  played_at: number
  game_duration: number
  game_version: string
  player_won: number
  queue_id: number
}

function groupKey(position: string, championId: number): string {
  return `${position}:${championId}`
}

function normalizePatch(gameVersion: string): string {
  const parts = gameVersion.split('.').filter(Boolean)
  if (parts.length >= 2) return `${parts[0]}.${parts[1]}`
  return gameVersion || '未知'
}

function seasonJoin(seasonKey: string | null): string {
  return seasonKey
    ? `INNER JOIN player_match_discoveries d
         ON d.player_profile_id = e.player_profile_id
         AND d.match_key_candidate = e.match_key`
    : ''
}

function seasonWhere(seasonKey: string | null): string {
  return seasonKey ? 'AND d.season_key = ?' : ''
}

function queueWhere(queueIds: readonly number[]): string {
  return `AND m.queue_id IN (${queueIds.map(() => '?').join(', ')})`
}

function baseParams(
  playerProfileId: string,
  seasonKey: string | null,
  queueIds: readonly number[]
): SQLInputValue[] {
  return [playerProfileId, ...(seasonKey ? [seasonKey] : []), ...queueIds]
}

function queueLabel(queueId: number): '单双排' | '灵活排位' {
  return queueId === 440 ? '灵活排位' : '单双排'
}

function matchupModeLabel(matchupMode: MatchupMode): string {
  return matchupMode === 'ALL_ENEMY_CHAMPIONS' ? '敌方全部英雄视角' : '常规分路对位'
}

export class MatchupStatsRepository {
  constructor(private readonly db: DatabaseSync) {}

  getPreview(
    playerProfileId: string,
    seasonKey: string | null = null,
    rankedScope: RankedScope = 'SOLO_DUO',
    matchupMode: MatchupMode = 'POSITIONAL'
  ): MatchupPreviewSnapshot {
    const join = seasonJoin(seasonKey)
    const seasonFilter = seasonWhere(seasonKey)
    const queueIds = queueIdsForRankedScope(rankedScope)
    const queueFilter = queueWhere(queueIds)
    const queryParams = baseParams(playerProfileId, seasonKey, queueIds)

    const countRows = this.db
      .prepare(
        `
          SELECT e.state, COUNT(*) AS count
          FROM player_match_eligibility e
          INNER JOIN matches m ON m.match_key = e.match_key
          ${join}
          WHERE e.player_profile_id = ?
          ${seasonFilter}
          ${queueFilter}
          GROUP BY e.state
        `
      )
      .all(...queryParams) as unknown as CountRow[]

    const eligibleMatchCount = Number(
      countRows.find((row) => row.state === 'eligible')?.count ?? 0
    )
    const excludedMatchCount = Number(
      countRows.find((row) => row.state === 'excluded')?.count ?? 0
    )

    const exclusionReasons = (
      this.db
        .prepare(
          `
            SELECT COALESCE(e.exclusion_reason, 'UNKNOWN') AS reason, COUNT(*) AS count
            FROM player_match_eligibility e
            INNER JOIN matches m ON m.match_key = e.match_key
            ${join}
            WHERE e.player_profile_id = ? AND e.state = 'excluded'
            ${seasonFilter}
            ${queueFilter}
            GROUP BY COALESCE(e.exclusion_reason, 'UNKNOWN')
            ORDER BY count DESC, reason ASC
          `
        )
        .all(...queryParams) as unknown as ExclusionRow[]
    ).map<ExclusionReasonCount>((row) => ({
      reason: row.reason,
      count: Number(row.count)
    }))

    const groupRows = this.db
      .prepare(
        `
          SELECT
            e.player_position,
            e.player_champion_id,
            e.player_champion_name,
            COUNT(*) AS games
          FROM player_match_eligibility e
          INNER JOIN matches m ON m.match_key = e.match_key
          ${join}
          WHERE
            e.player_profile_id = ?
            ${seasonFilter}
            ${queueFilter}
            AND e.state = 'eligible'
            AND e.player_position IS NOT NULL
            AND e.player_champion_id IS NOT NULL
          GROUP BY
            e.player_position,
            e.player_champion_id,
            e.player_champion_name
          ORDER BY games DESC, e.player_position ASC, e.player_champion_id ASC
        `
      )
      .all(...queryParams) as unknown as GroupRow[]

    const matchupRows =
      matchupMode === 'ALL_ENEMY_CHAMPIONS'
        ? this.getAllEnemyChampionRows(join, seasonFilter, queueFilter, queryParams)
        : this.getPositionalMatchupRows(join, seasonFilter, queueFilter, queryParams)

    const groups = new Map<string, MatchupPreviewGroup>()

    for (const row of groupRows) {
      groups.set(groupKey(row.player_position, Number(row.player_champion_id)), {
        playerPosition: row.player_position,
        playerChampionId: Number(row.player_champion_id),
        playerChampionName: row.player_champion_name,
        games: Number(row.games),
        matchups: []
      })
    }

    for (const row of matchupRows) {
      const group = groups.get(
        groupKey(row.player_position, Number(row.player_champion_id))
      )
      if (!group) continue

      const games = Number(row.games)
      const wins = Number(row.wins)

      group.matchups.push({
        enemyPosition: row.enemy_position,
        enemyChampionId: Number(row.enemy_champion_id),
        enemyChampionName: row.enemy_champion_name,
        games,
        wins,
        losses: games - wins,
        winRate: games > 0 ? wins / games : 0
      })
    }

    const cachedMatchCount = eligibleMatchCount + excludedMatchCount
    const scopeLabel = rankedScopeLabel(rankedScope)
    const modeLabel = matchupModeLabel(matchupMode)

    return {
      matchupMode,
      cachedMatchCount,
      eligibleMatchCount,
      excludedMatchCount,
      groups: [...groups.values()],
      exclusionReasons,
      message:
        cachedMatchCount === 0
          ? seasonKey
            ? `当前赛季扫描尚未发现可用的${scopeLabel}统计数据。`
            : `当前玩家还没有本地缓存的${scopeLabel}统计数据。`
          : seasonKey
            ? `当前仅展示 ${seasonKey} 的${scopeLabel}本地数据 · ${modeLabel}。`
            : `当前${scopeLabel}统计仅基于本地缓存 · ${modeLabel}。`
    }
  }

  private getPositionalMatchupRows(
    join: string,
    seasonFilter: string,
    queueFilter: string,
    queryParams: SQLInputValue[]
  ): MatchupRow[] {
    return this.db
      .prepare(
        `
          SELECT
            e.player_position,
            e.player_champion_id,
            o.enemy_position,
            o.enemy_champion_id,
            o.enemy_champion_name,
            COUNT(*) AS games,
            SUM(CASE WHEN e.player_won = 1 THEN 1 ELSE 0 END) AS wins
          FROM player_match_eligibility e
          INNER JOIN player_matchup_opponents o
            ON o.player_profile_id = e.player_profile_id
            AND o.match_key = e.match_key
          INNER JOIN matches m ON m.match_key = e.match_key
          ${join}
          WHERE
            e.player_profile_id = ?
            ${seasonFilter}
            ${queueFilter}
            AND e.state = 'eligible'
            AND e.player_position IS NOT NULL
            AND e.player_champion_id IS NOT NULL
          GROUP BY
            e.player_position,
            e.player_champion_id,
            o.enemy_position,
            o.enemy_champion_id,
            o.enemy_champion_name
          ORDER BY games DESC, o.enemy_position ASC, o.enemy_champion_id ASC
        `
      )
      .all(...queryParams) as unknown as MatchupRow[]
  }

  private getAllEnemyChampionRows(
    join: string,
    seasonFilter: string,
    queueFilter: string,
    queryParams: SQLInputValue[]
  ): MatchupRow[] {
    return this.db
      .prepare(
        `
          SELECT
            player_position,
            player_champion_id,
            'ALL' AS enemy_position,
            enemy_champion_id,
            enemy_champion_name,
            COUNT(*) AS games,
            SUM(player_won) AS wins
          FROM (
            SELECT DISTINCT
              e.match_key,
              e.player_position,
              e.player_champion_id,
              p_enemy.champion_id AS enemy_champion_id,
              p_enemy.champion_name AS enemy_champion_name,
              CASE WHEN e.player_won = 1 THEN 1 ELSE 0 END AS player_won
            FROM player_match_eligibility e
            INNER JOIN player_profiles profile
              ON profile.id = e.player_profile_id
            INNER JOIN participants p_target
              ON p_target.match_key = e.match_key
              AND p_target.puuid = profile.puuid_candidate
            INNER JOIN participants p_enemy
              ON p_enemy.match_key = e.match_key
              AND p_enemy.team_id != p_target.team_id
            INNER JOIN matches m ON m.match_key = e.match_key
            ${join}
            WHERE
              e.player_profile_id = ?
              ${seasonFilter}
              ${queueFilter}
              AND e.state = 'eligible'
              AND e.player_position IS NOT NULL
              AND e.player_champion_id IS NOT NULL
              AND profile.puuid_candidate IS NOT NULL
          ) enemy_rows
          GROUP BY
            player_position,
            player_champion_id,
            enemy_champion_id,
            enemy_champion_name
          ORDER BY games DESC, enemy_champion_id ASC
        `
      )
      .all(...queryParams) as unknown as MatchupRow[]
  }

  getMatchupMatches(
    playerProfileId: string,
    request: MatchupMatchesRequest,
    seasonKey: string | null = null,
    rankedScope: RankedScope = 'SOLO_DUO',
    _matchupMode: MatchupMode = 'POSITIONAL'
  ): MatchupMatchListSnapshot {
    const join = seasonJoin(seasonKey)
    const seasonFilter = seasonWhere(seasonKey)
    const queueIds = queueIdsForRankedScope(rankedScope)
    const queueFilter = queueWhere(queueIds)

    const rows =
      request.enemyPosition === 'ALL'
        ? this.getAllEnemyChampionMatchDetails(
            playerProfileId,
            request,
            join,
            seasonFilter,
            queueFilter,
            seasonKey,
            queueIds
          )
        : this.getPositionalMatchDetails(
            playerProfileId,
            request,
            join,
            seasonFilter,
            queueFilter,
            seasonKey,
            queueIds
          )

    const matches = rows.map<MatchupMatchListItem>((row) => ({
      gameId: String(row.game_id),
      playedAtMs: Number(row.played_at),
      result: Number(row.player_won) === 1 ? 'WIN' : 'LOSS',
      stageLabel: null,
      patch: normalizePatch(row.game_version),
      durationSeconds: Number(row.game_duration),
      queueId: Number(row.queue_id),
      queueLabel: queueLabel(Number(row.queue_id))
    }))

    return {
      playerPosition: request.playerPosition,
      playerChampionId: request.playerChampionId,
      enemyPosition: request.enemyPosition,
      enemyChampionId: request.enemyChampionId,
      total: matches.length,
      matches,
      message:
        matches.length === 0
          ? '没有找到组成这条统计的比赛。'
          : `共找到 ${matches.length} 场组成该统计的比赛。`
    }
  }

  private getPositionalMatchDetails(
    playerProfileId: string,
    request: MatchupMatchesRequest,
    join: string,
    seasonFilter: string,
    queueFilter: string,
    seasonKey: string | null,
    queueIds: readonly number[]
  ): MatchDetailRow[] {
    const queryParams: SQLInputValue[] = [
      playerProfileId,
      ...(seasonKey ? [seasonKey] : []),
      ...queueIds,
      request.playerPosition,
      request.playerChampionId,
      request.enemyPosition,
      request.enemyChampionId
    ]

    return this.db
      .prepare(
        `
          SELECT DISTINCT
            m.game_id,
            COALESCE(m.game_start_timestamp, m.game_creation) AS played_at,
            m.game_duration,
            m.game_version,
            m.queue_id,
            e.player_won
          FROM player_match_eligibility e
          INNER JOIN player_matchup_opponents o
            ON o.player_profile_id = e.player_profile_id
            AND o.match_key = e.match_key
          INNER JOIN matches m
            ON m.match_key = e.match_key
          ${join}
          WHERE
            e.player_profile_id = ?
            ${seasonFilter}
            ${queueFilter}
            AND e.state = 'eligible'
            AND e.player_position = ?
            AND e.player_champion_id = ?
            AND o.enemy_position = ?
            AND o.enemy_champion_id = ?
          ORDER BY played_at DESC
        `
      )
      .all(...queryParams) as unknown as MatchDetailRow[]
  }

  private getAllEnemyChampionMatchDetails(
    playerProfileId: string,
    request: MatchupMatchesRequest,
    join: string,
    seasonFilter: string,
    queueFilter: string,
    seasonKey: string | null,
    queueIds: readonly number[]
  ): MatchDetailRow[] {
    const queryParams: SQLInputValue[] = [
      playerProfileId,
      ...(seasonKey ? [seasonKey] : []),
      ...queueIds,
      request.playerPosition,
      request.playerChampionId,
      request.enemyChampionId
    ]

    return this.db
      .prepare(
        `
          SELECT DISTINCT
            m.game_id,
            COALESCE(m.game_start_timestamp, m.game_creation) AS played_at,
            m.game_duration,
            m.game_version,
            m.queue_id,
            e.player_won
          FROM player_match_eligibility e
          INNER JOIN player_profiles profile
            ON profile.id = e.player_profile_id
          INNER JOIN participants p_target
            ON p_target.match_key = e.match_key
            AND p_target.puuid = profile.puuid_candidate
          INNER JOIN participants p_enemy
            ON p_enemy.match_key = e.match_key
            AND p_enemy.team_id != p_target.team_id
          INNER JOIN matches m
            ON m.match_key = e.match_key
          ${join}
          WHERE
            e.player_profile_id = ?
            ${seasonFilter}
            ${queueFilter}
            AND e.state = 'eligible'
            AND e.player_position = ?
            AND e.player_champion_id = ?
            AND p_enemy.champion_id = ?
          ORDER BY played_at DESC
        `
      )
      .all(...queryParams) as unknown as MatchDetailRow[]
  }
}

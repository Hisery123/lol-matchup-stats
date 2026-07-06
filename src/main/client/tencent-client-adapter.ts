import { z } from 'zod'

import {
  extractGames,
  getGameIdCandidate,
  getQueueIdCandidate,
  getSeasonIdCandidate,
  getSeasonMarkerCandidate
} from '../domain/match-history'
import {
  parseMatchFact,
  type MatchFact,
  type MatchFactParseFailure
} from '../domain/match-fact'
import { lcuGetJson, LcuRequestError } from './lcu-http'
import {
  ClientDiscoveryError,
  discoverTencentClientSession
} from './process-discovery'
import { sgpGetMatchHistoryPage, SgpRequestError } from './sgp-http'
import { queueIdsForRankedScope, type RankedScope } from '../../shared/ranked-scope'

import type {
  ClientProbeResult,
  ExactPlayerLookupResult,
  HistoryPageFetchResult,
  NormalizedHistoryPageEntry,
  NormalizedSummoner,
  RecentRankedFetchResult
} from './types'

const idCandidate = z.union([z.string(), z.number()]).transform(String).optional()

const currentSummonerSchema = z.object({
  gameName: z.string().min(1),
  tagLine: z.string().min(1),
  summonerId: idCandidate,
  accountId: idCandidate,
  puuid: z.string().min(1).optional(),
  profileIconId: z.number().int().optional(),
  summonerLevel: z.number().int().optional()
})

const entitlementsSchema = z.object({
  accessToken: z.string().min(1)
})


function normalizeSummoner(raw: unknown): NormalizedSummoner {
  const parsed = currentSummonerSchema.parse(raw)

  return {
    gameName: parsed.gameName,
    tagLine: parsed.tagLine,
    ...(parsed.summonerId
      ? { summonerIdCandidate: parsed.summonerId }
      : {}),
    ...(parsed.accountId
      ? { accountIdCandidate: parsed.accountId }
      : {}),
    ...(parsed.puuid ? { puuidCandidate: parsed.puuid } : {}),
    ...(parsed.profileIconId !== undefined
      ? { profileIconId: parsed.profileIconId }
      : {}),
    ...(parsed.summonerLevel !== undefined
      ? { summonerLevel: parsed.summonerLevel }
      : {})
  }
}

function normalizeExactPlayerQuery(value: string): string | null {
  const query = value.trim()
  const separatorIndex = query.lastIndexOf('#')
  if (separatorIndex <= 0 || separatorIndex === query.length - 1) return null
  return query
}

function classifyPlayerLookupError(error: unknown): { code: string; message: string } {
  if (error instanceof LcuRequestError) {
    if (error.code === 'HTTP_404') {
      return {
        code: 'PLAYER_NOT_FOUND',
        message: '当前大区没有找到这个精确玩家。请检查完整名字和 #编号。'
      }
    }
    if (error.code === 'HTTP_422' || error.code === 'HTTP_400') {
      return {
        code: 'EXACT_PLAYER_NAME_INVALID',
        message: '玩家标识格式无效。请输入完整的 gameName#tagLine。'
      }
    }
    if (error.code === 'TIMEOUT') {
      return {
        code: 'PLAYER_LOOKUP_TIMEOUT',
        message: '查询玩家超时，请稍后重试。'
      }
    }
    return {
      code: error.code,
      message: `国服客户端玩家查询失败：${error.message}`
    }
  }

  if (error instanceof z.ZodError) {
    return {
      code: 'PLAYER_RESPONSE_SHAPE_INVALID',
      message: '客户端返回了无法识别的玩家数据结构。'
    }
  }

  if (error instanceof ClientDiscoveryError) {
    return { code: error.code, message: error.message }
  }

  return {
    code: 'PLAYER_LOOKUP_FAILED',
    message: error instanceof Error ? error.message : '玩家查询发生未知错误。'
  }
}

function classifyFetchError(error: unknown): { code: string; message: string } {
  const code =
    error instanceof ClientDiscoveryError
      ? error.code
      : error instanceof LcuRequestError
        ? error.code
        : error instanceof SgpRequestError
          ? error.code
          : error instanceof z.ZodError
            ? 'TOKEN_SHAPE_INVALID'
            : 'HISTORY_FETCH_FAILED'

  return {
    code,
    message: error instanceof Error ? error.message : '历史战绩读取失败。'
  }
}

export class TencentClientAdapter {
  async probeCurrentPlayer(): Promise<ClientProbeResult> {
    if (process.platform !== 'win32') {
      return {
        ok: false,
        status: 'UNSUPPORTED_PLATFORM',
        code: 'WINDOWS_ONLY',
        message: '当前版本仅支持 Windows 10/11 64 位。'
      }
    }

    let session

    try {
      session = await discoverTencentClientSession()
    } catch (error) {
      return {
        ok: false,
        status: 'ERROR',
        code:
          error instanceof ClientDiscoveryError
            ? error.code
            : 'PROCESS_DISCOVERY_FAILED',
        message:
          error instanceof Error ? error.message : '读取国服客户端进程失败。'
      }
    }

    if (!session) {
      return {
        ok: false,
        status: 'DISCONNECTED',
        code: 'CLIENT_NOT_FOUND',
        message: '没有发现已登录的国服 LeagueClientUx.exe。'
      }
    }

    try {
      const raw = await lcuGetJson(session, '/lol-summoner/v1/current-summoner')
      return { ok: true, session, summoner: normalizeSummoner(raw) }
    } catch (error) {
      const code =
        error instanceof LcuRequestError
          ? error.code
          : error instanceof z.ZodError
            ? 'CURRENT_SUMMONER_SHAPE_INVALID'
            : 'CURRENT_SUMMONER_FAILED'

      return {
        ok: false,
        status: 'ERROR',
        code,
        message: error instanceof Error ? error.message : '读取当前玩家失败。'
      }
    }
  }

  async lookupExactPlayer(exactName: string): Promise<ExactPlayerLookupResult> {
    const query = normalizeExactPlayerQuery(exactName)
    if (!query) {
      return {
        ok: false,
        code: 'EXACT_PLAYER_NAME_INVALID',
        message: '请输入完整的 gameName#tagLine，例如 黑色荣耀#24967。'
      }
    }

    try {
      const session = await discoverTencentClientSession()
      if (!session) {
        return {
          ok: false,
          code: 'CLIENT_NOT_FOUND',
          message: '没有发现已登录的国服客户端。'
        }
      }

      const raw = await lcuGetJson(
        session,
        `/lol-summoner/v1/summoners?name=${encodeURIComponent(query)}`
      )

      const summoner = normalizeSummoner(raw)
      const returnedExactName = `${summoner.gameName}#${summoner.tagLine}`

      if (returnedExactName.toLocaleLowerCase() !== query.toLocaleLowerCase()) {
        return {
          ok: false,
          code: 'PLAYER_LOOKUP_NOT_EXACT',
          message: `客户端返回了 ${returnedExactName}，与输入的精确玩家不一致。`
        }
      }

      return { ok: true, session, summoner }
    } catch (error) {
      return { ok: false, ...classifyPlayerLookupError(error) }
    }
  }

  async fetchHistoryPage(
    targetPuuid: string,
    expectedPlatformId: string,
    startIndex: number,
    count: number
  ): Promise<HistoryPageFetchResult> {
    try {
      const session = await discoverTencentClientSession()

      if (!session) {
        return {
          ok: false,
          code: 'CLIENT_NOT_FOUND',
          message: '扫描过程中没有发现已登录的国服客户端。'
        }
      }

      if (session.platformId !== expectedPlatformId.toUpperCase()) {
        return {
          ok: false,
          code: 'ACTIVE_REGION_CHANGED',
          message: `当前客户端大区已变为 ${session.platformId}，与扫描所属大区 ${expectedPlatformId} 不一致。`
        }
      }

      const entitlements = entitlementsSchema.parse(
        await lcuGetJson(session, '/entitlements/v1/token')
      )

      const payload = await sgpGetMatchHistoryPage(
        session.platformId,
        entitlements.accessToken,
        targetPuuid,
        startIndex,
        count
      )

      const games = extractGames(payload)
      const entries: NormalizedHistoryPageEntry[] = []
      const fingerprintParts: string[] = []

      for (const [sourceIndex, game] of games.entries()) {
        const queueId = getQueueIdCandidate(game)
        const seasonId = getSeasonIdCandidate(game)
        const seasonMarker = getSeasonMarkerCandidate(game)
        const gameIdCandidate = getGameIdCandidate(game)
        fingerprintParts.push(
          gameIdCandidate ??
            `q${queueId ?? 'x'}:s${seasonMarker?.key ?? 'x'}:i${sourceIndex}`
        )

        if (queueId !== 420 && queueId !== 440) {
          entries.push({
            sourceIndex,
            queueId,
            seasonId,
            seasonKeyCandidate: seasonMarker?.key ?? null,
            seasonDisplayIdCandidate: seasonMarker?.displayId ?? null,
            seasonMarkerSource: seasonMarker?.source ?? null,
            fact: null,
            failure: null
          })
          continue
        }

        const parsed = parseMatchFact(game)
        if (!parsed.ok) {
          entries.push({
            sourceIndex,
            queueId,
            seasonId,
            seasonKeyCandidate: seasonMarker?.key ?? null,
            seasonDisplayIdCandidate: seasonMarker?.displayId ?? null,
            seasonMarkerSource: seasonMarker?.source ?? null,
            fact: null,
            failure: parsed
          })
          continue
        }

        if (parsed.fact.platformId !== session.platformId) {
          entries.push({
            sourceIndex,
            queueId,
            seasonId,
            seasonKeyCandidate: seasonMarker?.key ?? null,
            seasonDisplayIdCandidate: seasonMarker?.displayId ?? null,
            seasonMarkerSource: seasonMarker?.source ?? null,
            fact: null,
            failure: {
              ok: false,
              code: 'PLATFORM_ID_MISMATCH',
              message: `比赛 platformId=${parsed.fact.platformId} 与当前大区 ${session.platformId} 不一致。`,
              gameIdCandidate: parsed.fact.gameId
            }
          })
          continue
        }

        entries.push({
          sourceIndex,
          queueId,
          seasonId,
          seasonKeyCandidate: seasonMarker?.key ?? null,
          seasonDisplayIdCandidate: seasonMarker?.displayId ?? null,
          seasonMarkerSource: seasonMarker?.source ?? null,
          fact: parsed.fact,
          failure: null
        })
      }

      return {
        ok: true,
        platformId: session.platformId,
        targetPuuid,
        data: {
          startIndex,
          requestedCount: count,
          sourceEntryCount: games.length,
          entries,
          pageFingerprint: fingerprintParts.join('|')
        }
      }
    } catch (error) {
      return {
        ok: false,
        ...classifyFetchError(error)
      }
    }
  }

  async fetchRecentRankedFacts(
    targetPuuid: string,
    expectedPlatformId: string,
    rankedScope: RankedScope,
    count = 20
  ): Promise<RecentRankedFetchResult> {
    const page = await this.fetchHistoryPage(
      targetPuuid,
      expectedPlatformId,
      0,
      count
    )

    if (!page.ok) return page

    const failures: MatchFactParseFailure[] = []
    const factsByKey = new Map<string, MatchFact>()
    const selectedQueueIds = new Set(queueIdsForRankedScope(rankedScope))
    let rankedEntryCount = 0

    for (const entry of page.data.entries) {
      if (entry.queueId === null || !selectedQueueIds.has(entry.queueId)) continue
      rankedEntryCount += 1
      if (entry.failure) failures.push(entry.failure)
      if (entry.fact) factsByKey.set(entry.fact.matchKey, entry.fact)
    }

    return {
      ok: true,
      platformId: page.platformId,
      targetPuuid: page.targetPuuid,
      data: {
        sourceEntryCount: page.data.sourceEntryCount,
        rankedEntryCount,
        facts: [...factsByKey.values()],
        failures
      }
    }
  }
}

import type { MatchFact, MatchFactParseFailure } from '../domain/match-fact'

export interface TencentClientSession {
  processId: number
  appPort: number
  remotingAuthToken: string
  region: string
  platformId: string
  tencentLocation?: string
}

export interface NormalizedSummoner {
  gameName: string
  tagLine: string
  summonerIdCandidate?: string
  accountIdCandidate?: string
  puuidCandidate?: string
  profileIconId?: number
  summonerLevel?: number
}

export type ClientProbeResult =
  | {
      ok: true
      session: TencentClientSession
      summoner: NormalizedSummoner
    }
  | {
      ok: false
      status: 'DISCONNECTED' | 'ERROR' | 'UNSUPPORTED_PLATFORM'
      code: string
      message: string
    }


export type ExactPlayerLookupResult =
  | {
      ok: true
      session: TencentClientSession
      summoner: NormalizedSummoner
    }
  | {
      ok: false
      code: string
      message: string
    }

export interface RecentRankedFacts {
  sourceEntryCount: number
  rankedEntryCount: number
  facts: readonly MatchFact[]
  failures: readonly MatchFactParseFailure[]
}

export type RecentRankedFetchResult =
  | {
      ok: true
      platformId: string
      targetPuuid: string
      data: RecentRankedFacts
    }
  | {
      ok: false
      code: string
      message: string
    }

export interface NormalizedHistoryPageEntry {
  sourceIndex: number
  queueId: number | null
  seasonId: number | null
  seasonKeyCandidate: string | null
  seasonDisplayIdCandidate: number | null
  seasonMarkerSource: 'SGP_SEASON_ID' | 'GAME_VERSION_MAJOR' | null
  fact: MatchFact | null
  failure: MatchFactParseFailure | null
}

export interface NormalizedHistoryPage {
  startIndex: number
  requestedCount: number
  sourceEntryCount: number
  entries: readonly NormalizedHistoryPageEntry[]
  pageFingerprint: string
}

export type HistoryPageFetchResult =
  | {
      ok: true
      platformId: string
      targetPuuid: string
      data: NormalizedHistoryPage
    }
  | {
      ok: false
      code: string
      message: string
    }

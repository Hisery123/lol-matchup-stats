import type { RankedScope } from './ranked-scope'
export type { RankedScope } from './ranked-scope'

export type MatchupMode = 'POSITIONAL' | 'ALL_ENEMY_CHAMPIONS'

export type ClientConnectionStatus =
  | 'CONNECTED'
  | 'DISCONNECTED'
  | 'ERROR'
  | 'UNSUPPORTED_PLATFORM'

export interface ClientConnectionSnapshot {
  status: ClientConnectionStatus
  checkedAt: string
  processId?: number
  region?: string
  platformId?: string
  tencentLocation?: string
  errorCode?: string
  message?: string
}

export interface CurrentPlayerSnapshot {
  gameName: string
  tagLine: string
  exactName: string
  summonerIdCandidate?: string
  accountIdCandidate?: string
  puuidCandidate?: string
  profileIconId?: number
  summonerLevel?: number
}



export type ActivePlayerSource = 'LOGGED_IN' | 'SEARCHED'

export type PlayerLookupStatus = 'IDLE' | 'SUCCESS' | 'ERROR'

export interface PlayerLookupSnapshot {
  status: PlayerLookupStatus
  query: string
  errorCode?: string
  message: string
}

export type StaticDataStatus = 'IDLE' | 'LOADING' | 'READY' | 'ERROR'

export interface ChampionStaticData {
  championId: number
  ddragonId: string
  name: string
  imageUrl: string
}

export interface StaticDataSnapshot {
  status: StaticDataStatus
  version: string | null
  locale: string
  championCount: number
  champions: ChampionStaticData[]
  profileIconBaseUrl: string | null
  message: string
}

export interface DatabaseSnapshot {
  ready: boolean
  path: string
  schemaVersion: number
  storedMatchCount: number
  storedParticipantCount: number
}

export type RecentScanStatus = 'IDLE' | 'RUNNING' | 'SUCCESS' | 'ERROR'

export interface RecentScanSnapshot {
  status: RecentScanStatus
  requestedEntries: number
  startedAt?: string
  completedAt?: string
  sourceEntryCount: number
  rankedEntryCount: number
  parsedFactCount: number
  parseFailureCount: number
  newMatchCount: number
  existingMatchCount: number
  eligibleCount: number
  excludedCount: number
  errorCode?: string
  message: string
}

export type SeasonScanStatus =
  | 'IDLE'
  | 'RUNNING'
  | 'PAUSED'
  | 'COMPLETE'
  | 'INCOMPLETE'
  | 'ERROR'

export interface SeasonScanSnapshot {
  status: SeasonScanStatus
  seasonId: number | null
  seasonKey: string | null
  pageSize: number
  nextStartIndex: number
  pageCount: number
  sourceEntryCount: number
  rankedEntryCount: number
  parsedFactCount: number
  parseFailureCount: number
  newMatchCount: number
  existingMatchCount: number
  eligibleCount: number
  excludedCount: number
  boundaryConfirmationEntries: number
  boundaryConfirmationTarget: number
  startedAt?: string
  updatedAt?: string
  completedAt?: string
  completenessReason?: string
  errorCode?: string
  message: string
}

export interface MatchupPreviewRow {
  enemyPosition: string
  enemyChampionId: number
  enemyChampionName: string | null
  games: number
  wins: number
  losses: number
  winRate: number
}

export interface MatchupPreviewGroup {
  playerPosition: string
  playerChampionId: number
  playerChampionName: string | null
  games: number
  matchups: MatchupPreviewRow[]
}

export interface ExclusionReasonCount {
  reason: string
  count: number
}

export interface MatchupPreviewSnapshot {
  matchupMode: MatchupMode
  cachedMatchCount: number
  eligibleMatchCount: number
  excludedMatchCount: number
  groups: MatchupPreviewGroup[]
  exclusionReasons: ExclusionReasonCount[]
  message: string
}

export interface MatchupMatchesRequest {
  playerPosition: string
  playerChampionId: number
  enemyPosition: string
  enemyChampionId: number
}

export interface MatchupMatchListItem {
  gameId: string
  playedAtMs: number
  result: 'WIN' | 'LOSS'
  stageLabel: string | null
  patch: string
  durationSeconds: number
  queueId: number
  queueLabel: '单双排' | '灵活排位'
}

export interface MatchupMatchListSnapshot {
  playerPosition: string
  playerChampionId: number
  enemyPosition: string
  enemyChampionId: number
  total: number
  matches: MatchupMatchListItem[]
  message: string
}

export interface AppSnapshot {
  client: ClientConnectionSnapshot
  loggedInPlayer: CurrentPlayerSnapshot | null
  currentPlayer: CurrentPlayerSnapshot | null
  activePlayerSource: ActivePlayerSource
  rankedScope: RankedScope
  matchupMode: MatchupMode
  playerLookup: PlayerLookupSnapshot
  database: DatabaseSnapshot
  recentScan: RecentScanSnapshot
  seasonScan: SeasonScanSnapshot
  matchupPreview: MatchupPreviewSnapshot
  staticData: StaticDataSnapshot
}

export interface AppBridge {
  getSnapshot(): Promise<AppSnapshot>
  refreshClient(): Promise<AppSnapshot>
  selectPlayerByExactName(exactName: string): Promise<AppSnapshot>
  selectLoggedInPlayer(): Promise<AppSnapshot>
  setRankedScope(scope: RankedScope): Promise<AppSnapshot>
  setMatchupMode(mode: MatchupMode): Promise<AppSnapshot>
  refreshStaticData(): Promise<AppSnapshot>
  scanRecentMatches(): Promise<AppSnapshot>
  startOrResumeSeasonScan(): Promise<AppSnapshot>
  pauseSeasonScan(): Promise<AppSnapshot>
  getMatchupMatches(request: MatchupMatchesRequest): Promise<MatchupMatchListSnapshot>
  onSnapshotChanged(listener: (snapshot: AppSnapshot) => void): () => void
}

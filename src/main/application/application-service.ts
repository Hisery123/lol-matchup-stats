import type {
  AppSnapshot,
  CurrentPlayerSnapshot,
  MatchupMatchListSnapshot,
  MatchupMatchesRequest,
  MatchupMode,
  MatchupPreviewSnapshot,
  SeasonScanSnapshot,
  SeasonScanStatus
} from '../../shared/contracts'
import {
  queueIdsForRankedScope,
  rankedScopeLabel,
  type RankedScope
} from '../../shared/ranked-scope'
import { TencentClientAdapter } from '../client/tencent-client-adapter'
import { DataDragonService } from '../static-data/data-dragon-service'
import { derivePlayerMatchEligibility } from '../domain/match-fact'
import { AppDatabase } from '../database/database'
import { EligibilityRepository } from '../database/repositories/eligibility-repository'
import { MatchRepository } from '../database/repositories/match-repository'
import { MatchupStatsRepository } from '../database/repositories/matchup-stats-repository'
import { PlayerRepository } from '../database/repositories/player-repository'
import { PlayerPreferencesRepository } from '../database/repositories/player-preferences-repository'
import { RegionRepository } from '../database/repositories/region-repository'
import {
  ScanStateRepository,
  type SeasonScanCheckpoint,
  type StoredSeasonScanState
} from '../database/repositories/scan-state-repository'

const SEASON_SCAN_PAGE_SIZE = 20
const SEASON_BOUNDARY_CONFIRMATION_ENTRIES = 40
const MAX_SEASON_SCAN_PAGES = 500
const PENDING_SEASON_KEY = 'CURRENT_PENDING'

type SnapshotPublisher = (snapshot: AppSnapshot) => void

function emptyMatchupPreview(
  rankedScope: RankedScope = 'SOLO_DUO',
  matchupMode: MatchupMode = 'POSITIONAL'
): MatchupPreviewSnapshot {
  return {
    matchupMode,
    cachedMatchCount: 0,
    eligibleMatchCount: 0,
    excludedMatchCount: 0,
    groups: [],
    exclusionReasons: [],
    message: `当前玩家还没有本地缓存的${rankedScopeLabel(rankedScope)}统计数据。`
  }
}


function emptyRecentScan() {
  return {
    status: 'IDLE' as const,
    requestedEntries: 20,
    sourceEntryCount: 0,
    rankedEntryCount: 0,
    parsedFactCount: 0,
    parseFailureCount: 0,
    newMatchCount: 0,
    existingMatchCount: 0,
    eligibleCount: 0,
    excludedCount: 0,
    message: '尚未扫描。只有点击按钮后才会读取最近战绩。'
  }
}

function toPlayerSnapshot(summoner: {
  gameName: string
  tagLine: string
  summonerIdCandidate?: string
  accountIdCandidate?: string
  puuidCandidate?: string
  profileIconId?: number
  summonerLevel?: number
}): CurrentPlayerSnapshot {
  return {
    gameName: summoner.gameName,
    tagLine: summoner.tagLine,
    exactName: `${summoner.gameName}#${summoner.tagLine}`,
    ...(summoner.summonerIdCandidate
      ? { summonerIdCandidate: summoner.summonerIdCandidate }
      : {}),
    ...(summoner.accountIdCandidate
      ? { accountIdCandidate: summoner.accountIdCandidate }
      : {}),
    ...(summoner.puuidCandidate
      ? { puuidCandidate: summoner.puuidCandidate }
      : {}),
    ...(summoner.profileIconId !== undefined
      ? { profileIconId: summoner.profileIconId }
      : {}),
    ...(summoner.summonerLevel !== undefined
      ? { summonerLevel: summoner.summonerLevel }
      : {})
  }
}

function emptySeasonScan(): SeasonScanSnapshot {
  return {
    status: 'IDLE',
    seasonId: null,
    seasonKey: null,
    pageSize: SEASON_SCAN_PAGE_SIZE,
    nextStartIndex: 0,
    pageCount: 0,
    sourceEntryCount: 0,
    rankedEntryCount: 0,
    parsedFactCount: 0,
    parseFailureCount: 0,
    newMatchCount: 0,
    existingMatchCount: 0,
    eligibleCount: 0,
    excludedCount: 0,
    boundaryConfirmationEntries: 0,
    boundaryConfirmationTarget: SEASON_BOUNDARY_CONFIRMATION_ENTRIES,
    message: '尚未开始本赛季历史扫描。'
  }
}

function createCheckpoint(seed?: { seasonKey: string | null; seasonId: number | null }): SeasonScanCheckpoint {
  return {
    currentSeasonId: seed?.seasonId ?? null,
    seasonKey: seed?.seasonKey ?? null,
    nextStartIndex: 0,
    pageSize: SEASON_SCAN_PAGE_SIZE,
    pageCount: 0,
    sourceEntryCount: 0,
    rankedEntryCount: 0,
    parsedFactCount: 0,
    parseFailureCount: 0,
    newMatchCount: 0,
    existingMatchCount: 0,
    eligibleCount: 0,
    excludedCount: 0,
    boundaryActive: false,
    boundaryConfirmationEntries: 0,
    boundaryConfirmationTarget: SEASON_BOUNDARY_CONFIRMATION_ENTRIES,
    lastPageFingerprint: null,
    startedAt: new Date().toISOString()
  }
}

function scanMessage(status: SeasonScanStatus, checkpoint: SeasonScanCheckpoint): string {
  if (status === 'RUNNING') {
    return checkpoint.seasonKey === null
      ? '正在向旧历史分页，并识别当前赛季范围。'
      : `正在扫描 ${checkpoint.seasonKey}；统计会随着每页入库实时更新。`
  }
  if (status === 'PAUSED') return '扫描已安全暂停，断点已保存，可以继续。'
  if (status === 'COMPLETE') return '本赛季历史扫描已完成，并通过边界/历史终点确认。'
  if (status === 'INCOMPLETE') return '历史范围已扫描，但仍有未解决的数据失败，因此统计继续标记为不完整。'
  if (status === 'ERROR') return '扫描发生错误，已保存最近断点。'
  return '尚未开始本赛季历史扫描。'
}

function checkpointToSnapshot(
  checkpoint: SeasonScanCheckpoint,
  status: SeasonScanStatus,
  completenessReason: string | null,
  updatedAt: string,
  errorCode?: string
): SeasonScanSnapshot {
  return {
    status,
    seasonId: checkpoint.currentSeasonId,
    seasonKey: checkpoint.seasonKey,
    pageSize: checkpoint.pageSize,
    nextStartIndex: checkpoint.nextStartIndex,
    pageCount: checkpoint.pageCount,
    sourceEntryCount: checkpoint.sourceEntryCount,
    rankedEntryCount: checkpoint.rankedEntryCount,
    parsedFactCount: checkpoint.parsedFactCount,
    parseFailureCount: checkpoint.parseFailureCount,
    newMatchCount: checkpoint.newMatchCount,
    existingMatchCount: checkpoint.existingMatchCount,
    eligibleCount: checkpoint.eligibleCount,
    excludedCount: checkpoint.excludedCount,
    boundaryConfirmationEntries: checkpoint.boundaryConfirmationEntries,
    boundaryConfirmationTarget: checkpoint.boundaryConfirmationTarget,
    startedAt: checkpoint.startedAt,
    updatedAt,
    ...(status === 'COMPLETE' || status === 'INCOMPLETE'
      ? { completedAt: updatedAt }
      : {}),
    ...(completenessReason ? { completenessReason } : {}),
    ...(errorCode ? { errorCode } : {}),
    message: scanMessage(status, checkpoint)
  }
}

function storedStateStatus(value: string): SeasonScanStatus {
  if (value === 'RUNNING') return 'PAUSED'
  if (
    value === 'IDLE' ||
    value === 'PAUSED' ||
    value === 'COMPLETE' ||
    value === 'INCOMPLETE' ||
    value === 'ERROR'
  ) {
    return value
  }
  return 'ERROR'
}

export class ApplicationService {
  private snapshot: AppSnapshot
  private activePlayerProfileId: string | null = null
  private loggedInPlayerProfileId: string | null = null
  private scanRunning = false
  private seasonPauseRequested = false

  constructor(
    private readonly adapter: TencentClientAdapter,
    private readonly database: AppDatabase,
    private readonly regionRepository: RegionRepository,
    private readonly playerRepository: PlayerRepository,
    private readonly playerPreferencesRepository: PlayerPreferencesRepository,
    private readonly matchRepository: MatchRepository,
    private readonly eligibilityRepository: EligibilityRepository,
    private readonly matchupStatsRepository: MatchupStatsRepository,
    private readonly scanStateRepository: ScanStateRepository,
    private readonly dataDragonService: DataDragonService
  ) {
    const counts = this.matchRepository.getStorageCounts()

    this.snapshot = {
      client: {
        status: 'DISCONNECTED',
        checkedAt: new Date(0).toISOString(),
        message: '尚未检查客户端。'
      },
      loggedInPlayer: null,
      currentPlayer: null,
      activePlayerSource: 'LOGGED_IN',
      rankedScope: 'SOLO_DUO',
      matchupMode: 'POSITIONAL',
      playerLookup: {
        status: 'IDLE',
        query: '',
        message: '输入完整 gameName#tagLine，可查询当前客户端大区的其他玩家。'
      },
      database: {
        ready: true,
        path: database.path,
        schemaVersion: database.schemaVersion,
        storedMatchCount: counts.matches,
        storedParticipantCount: counts.participants
      },
      recentScan: emptyRecentScan(),
      seasonScan: emptySeasonScan(),
      matchupPreview: emptyMatchupPreview('SOLO_DUO', 'POSITIONAL'),
      staticData: {
        status: 'IDLE',
        version: null,
        locale: 'zh_CN',
        championCount: 0,
        champions: [],
        profileIconBaseUrl: null,
        message: '尚未加载 Data Dragon 静态资源。'
      }
    }
  }

  async refreshStaticData(): Promise<AppSnapshot> {
    this.snapshot = {
      ...this.snapshot,
      staticData: {
        ...this.snapshot.staticData,
        status: 'LOADING',
        message: '正在从 Riot Data Dragon 加载英雄头像与中文名称。'
      }
    }

    const staticData = await this.dataDragonService.load('zh_CN')
    this.snapshot = { ...this.snapshot, staticData }
    return this.getSnapshot()
  }

  getSnapshot(): AppSnapshot {
    return structuredClone(this.snapshot)
  }

  getMatchupMatches(request: MatchupMatchesRequest): MatchupMatchListSnapshot {
    if (!this.activePlayerProfileId) {
      return {
        playerPosition: request.playerPosition,
        playerChampionId: request.playerChampionId,
        enemyPosition: request.enemyPosition,
        enemyChampionId: request.enemyChampionId,
        total: 0,
        matches: [],
        message: '当前没有已连接并激活的玩家。'
      }
    }

    return this.matchupStatsRepository.getMatchupMatches(
      this.activePlayerProfileId,
      request,
      this.activeSeasonKey(),
      this.snapshot.rankedScope,
      this.snapshot.matchupMode
    )
  }

  setRankedScope(rankedScope: RankedScope): AppSnapshot {
    const playerProfileId = this.activePlayerProfileId
    if (!playerProfileId) return this.getSnapshot()

    if (this.scanRunning || this.snapshot.seasonScan.status === 'RUNNING') {
      this.snapshot = {
        ...this.snapshot,
        seasonScan: {
          ...this.snapshot.seasonScan,
          message: '扫描进行中不能切换统计范围，请先安全暂停。'
        }
      }
      return this.getSnapshot()
    }

    if (this.snapshot.rankedScope === rankedScope) return this.getSnapshot()

    this.playerPreferencesRepository.setRankedScope(
      playerProfileId,
      rankedScope,
      new Date().toISOString()
    )

    this.snapshot = {
      ...this.snapshot,
      rankedScope,
      recentScan: emptyRecentScan()
    }

    this.restoreSeasonScan(playerProfileId, rankedScope)
    this.refreshMatchupPreview()
    return this.getSnapshot()
  }

  setMatchupMode(matchupMode: MatchupMode): AppSnapshot {
    if (this.snapshot.matchupMode === matchupMode) return this.getSnapshot()

    this.snapshot = {
      ...this.snapshot,
      matchupMode
    }

    this.refreshMatchupPreview()
    return this.getSnapshot()
  }

  private activeSeasonKey(): string | null {
    const key = this.snapshot.seasonScan.seasonKey
    return key && key !== PENDING_SEASON_KEY ? key : null
  }

  private publish(publisher?: SnapshotPublisher): void {
    publisher?.(this.getSnapshot())
  }

  private refreshMatchupPreview(): void {
    if (!this.activePlayerProfileId) {
      this.snapshot = {
        ...this.snapshot,
        matchupPreview: emptyMatchupPreview(this.snapshot.rankedScope, this.snapshot.matchupMode)
      }
      return
    }

    const preview = this.matchupStatsRepository.getPreview(
      this.activePlayerProfileId,
      this.activeSeasonKey(),
      this.snapshot.rankedScope,
      this.snapshot.matchupMode
    )

    const status = this.snapshot.seasonScan.status
    const scopeLabel = rankedScopeLabel(this.snapshot.rankedScope)
    const message =
      status === 'COMPLETE'
        ? `本赛季${scopeLabel}扫描已完成；当前统计基于已确认完整的赛季范围。`
        : status === 'RUNNING'
          ? `⚠ 本赛季${scopeLabel}扫描进行中；当前结果只基于已经获取并成功标准化的比赛。`
          : status === 'PAUSED'
            ? `⚠ 本赛季${scopeLabel}扫描已暂停；当前结果只基于断点之前已获取的比赛。`
            : status === 'INCOMPLETE' || status === 'ERROR'
              ? `⚠ 当前${scopeLabel}统计不完整；仍有未解决的数据或扫描错误。`
              : preview.message

    this.snapshot = {
      ...this.snapshot,
      matchupPreview: { ...preview, message }
    }
  }

  private activatePlayer(
    playerProfileId: string,
    player: CurrentPlayerSnapshot,
    source: 'LOGGED_IN' | 'SEARCHED'
  ): void {
    this.activePlayerProfileId = playerProfileId
    const rankedScope = this.playerPreferencesRepository.getRankedScope(playerProfileId)

    this.snapshot = {
      ...this.snapshot,
      currentPlayer: player,
      activePlayerSource: source,
      rankedScope,
      recentScan: emptyRecentScan()
    }
    this.restoreSeasonScan(playerProfileId, rankedScope)
    this.refreshMatchupPreview()
  }

  private restoreSeasonScan(
    playerProfileId: string,
    rankedScope: RankedScope = this.snapshot.rankedScope
  ): void {
    const stored = this.scanStateRepository.getLatestForPlayer(
      playerProfileId,
      rankedScope
    )

    if (!stored) {
      const knownSeason = this.scanStateRepository.getLatestKnownSeasonForPlayer(
        playerProfileId
      )
      const blank = emptySeasonScan()
      this.snapshot = {
        ...this.snapshot,
        seasonScan: knownSeason
          ? {
              ...blank,
              seasonId: knownSeason.seasonId,
              seasonKey: knownSeason.seasonKey,
              message: `已识别当前赛季 ${knownSeason.seasonKey}；${rankedScopeLabel(rankedScope)}尚未扫描。`
            }
          : blank
      }
      return
    }

    const status = storedStateStatus(stored.status)
    const snapshot = checkpointToSnapshot(
      stored.checkpoint,
      status,
      stored.completenessReason,
      stored.updatedAt,
      stored.status === 'RUNNING' ? 'RECOVERED_INTERRUPTED_SCAN' : undefined
    )

    this.snapshot = {
      ...this.snapshot,
      seasonScan: {
        ...snapshot,
        message:
          stored.status === 'RUNNING'
            ? '上次扫描在运行中被中断，断点已保留；点击继续即可恢复。'
            : snapshot.message
      }
    }
  }

  private async prepareForPlayerSwitch(): Promise<boolean> {
    if (!this.scanRunning) return true

    if (this.snapshot.seasonScan.status === 'RUNNING') {
      this.seasonPauseRequested = true
    }

    const deadline = Date.now() + 30_000
    while (this.scanRunning && Date.now() < deadline) {
      await new Promise<void>((resolve) => setTimeout(resolve, 50))
    }

    return !this.scanRunning
  }

  async refreshClient(): Promise<AppSnapshot> {
    const checkedAt = new Date().toISOString()
    const result = await this.adapter.probeCurrentPlayer()

    if (!result.ok) {
      this.activePlayerProfileId = null
      this.loggedInPlayerProfileId = null
      this.snapshot = {
        ...this.snapshot,
        client: {
          status: result.status,
          checkedAt,
          errorCode: result.code,
          message: result.message
        },
        loggedInPlayer: null,
        currentPlayer: null,
        activePlayerSource: 'LOGGED_IN',
        rankedScope: 'SOLO_DUO',
        seasonScan: emptySeasonScan(),
        recentScan: emptyRecentScan(),
        matchupPreview: emptyMatchupPreview('SOLO_DUO', this.snapshot.matchupMode)
      }
      return this.getSnapshot()
    }

    const now = new Date().toISOString()
    const profile = this.database.transaction(() => {
      this.regionRepository.upsert(
        result.session.platformId,
        `${result.session.region}:${result.session.platformId}`,
        now
      )

      return this.playerRepository.upsertExactProfile(
        result.session.platformId,
        result.summoner,
        now
      )
    })

    const loggedInPlayer = toPlayerSnapshot(result.summoner)
    this.loggedInPlayerProfileId = profile.id

    this.snapshot = {
      ...this.snapshot,
      client: {
        status: 'CONNECTED',
        checkedAt,
        processId: result.session.processId,
        region: result.session.region,
        platformId: result.session.platformId,
        ...(result.session.tencentLocation
          ? { tencentLocation: result.session.tencentLocation }
          : {}),
        message: '国服客户端连接正常。'
      },
      loggedInPlayer,
      playerLookup: {
        status: 'IDLE',
        query: '',
        message: `当前可查询 ${result.session.platformId} 大区的精确玩家。`
      }
    }

    this.activatePlayer(profile.id, loggedInPlayer, 'LOGGED_IN')
    return this.getSnapshot()
  }

  async selectPlayerByExactName(exactName: string): Promise<AppSnapshot> {
    const query = exactName.trim()

    if (!(await this.prepareForPlayerSwitch())) {
      this.snapshot = {
        ...this.snapshot,
        playerLookup: {
          status: 'ERROR',
          query,
          errorCode: 'PLAYER_SWITCH_TIMEOUT',
          message: '等待当前扫描安全暂停超时，尚未切换玩家。'
        }
      }
      return this.getSnapshot()
    }

    const platformId = this.snapshot.client.platformId
    if (this.snapshot.client.status !== 'CONNECTED' || !platformId) {
      this.snapshot = {
        ...this.snapshot,
        playerLookup: {
          status: 'ERROR',
          query,
          errorCode: 'CLIENT_NOT_READY',
          message: '请先连接并登录国服客户端。'
        }
      }
      return this.getSnapshot()
    }

    const result = await this.adapter.lookupExactPlayer(query)
    if (!result.ok) {
      this.snapshot = {
        ...this.snapshot,
        playerLookup: {
          status: 'ERROR',
          query,
          errorCode: result.code,
          message: result.message
        }
      }
      return this.getSnapshot()
    }

    if (result.session.platformId !== platformId) {
      this.snapshot = {
        ...this.snapshot,
        playerLookup: {
          status: 'ERROR',
          query,
          errorCode: 'ACTIVE_REGION_CHANGED',
          message: `当前客户端大区已变为 ${result.session.platformId}，请重新检查客户端。`
        }
      }
      return this.getSnapshot()
    }

    const now = new Date().toISOString()
    const profile = this.database.transaction(() => {
      this.regionRepository.upsert(
        result.session.platformId,
        `${result.session.region}:${result.session.platformId}`,
        now
      )
      return this.playerRepository.upsertExactProfile(
        result.session.platformId,
        result.summoner,
        now
      )
    })

    const player = toPlayerSnapshot(result.summoner)
    this.snapshot = {
      ...this.snapshot,
      playerLookup: {
        status: 'SUCCESS',
        query,
        message: `已切换到 ${player.exactName}。统计与缓存严格限定在 ${platformId} 大区。`
      }
    }
    this.activatePlayer(profile.id, player, 'SEARCHED')
    return this.getSnapshot()
  }

  async selectLoggedInPlayer(): Promise<AppSnapshot> {
    if (!(await this.prepareForPlayerSwitch())) {
      this.snapshot = {
        ...this.snapshot,
        playerLookup: {
          status: 'ERROR',
          query: '',
          errorCode: 'PLAYER_SWITCH_TIMEOUT',
          message: '等待当前扫描安全暂停超时，尚未返回登录账号。'
        }
      }
      return this.getSnapshot()
    }

    const player = this.snapshot.loggedInPlayer
    const profileId = this.loggedInPlayerProfileId

    if (!player || !profileId) {
      this.snapshot = {
        ...this.snapshot,
        playerLookup: {
          status: 'ERROR',
          query: '',
          errorCode: 'LOGGED_IN_PLAYER_NOT_READY',
          message: '当前没有可返回的登录账号，请重新检查客户端。'
        }
      }
      return this.getSnapshot()
    }

    this.snapshot = {
      ...this.snapshot,
      playerLookup: {
        status: 'SUCCESS',
        query: player.exactName,
        message: `已返回登录账号 ${player.exactName}。`
      }
    }
    this.activatePlayer(profileId, player, 'LOGGED_IN')
    return this.getSnapshot()
  }

  async scanRecentMatches(): Promise<AppSnapshot> {
    if (this.scanRunning) return this.getSnapshot()

    const player = this.snapshot.currentPlayer
    const platformId = this.snapshot.client.platformId
    const playerProfileId = this.activePlayerProfileId

    if (
      this.snapshot.client.status !== 'CONNECTED' ||
      !player ||
      !platformId ||
      !playerProfileId ||
      !player.puuidCandidate
    ) {
      this.snapshot = {
        ...this.snapshot,
        recentScan: {
          ...this.snapshot.recentScan,
          status: 'ERROR',
          completedAt: new Date().toISOString(),
          errorCode: 'CLIENT_NOT_READY',
          message: '请先连接国服客户端并识别当前玩家。'
        }
      }
      return this.getSnapshot()
    }

    this.scanRunning = true
    const startedAt = new Date().toISOString()

    this.snapshot = {
      ...this.snapshot,
      recentScan: {
        status: 'RUNNING',
        requestedEntries: 20,
        startedAt,
        sourceEntryCount: 0,
        rankedEntryCount: 0,
        parsedFactCount: 0,
        parseFailureCount: 0,
        newMatchCount: 0,
        existingMatchCount: 0,
        eligibleCount: 0,
        excludedCount: 0,
        message: '正在读取腾讯 SGP 最近 20 条战绩并标准化。'
      }
    }

    try {
      const fetched = await this.adapter.fetchRecentRankedFacts(
        player.puuidCandidate,
        platformId,
        this.snapshot.rankedScope,
        20
      )

      if (!fetched.ok) {
        this.snapshot = {
          ...this.snapshot,
          recentScan: {
            ...this.snapshot.recentScan,
            status: 'ERROR',
            completedAt: new Date().toISOString(),
            errorCode: fetched.code,
            message: fetched.message
          }
        }
        return this.getSnapshot()
      }

      let newMatchCount = 0
      let existingMatchCount = 0
      let eligibleCount = 0
      let excludedCount = 0

      for (const fact of fetched.data.facts) {
        const eligibility = derivePlayerMatchEligibility(
          fact,
          player.puuidCandidate
        )
        const now = new Date().toISOString()

        const inserted = this.database.transaction(() => {
          const wasInserted = this.matchRepository.saveCompletedFact(fact, now)
          this.eligibilityRepository.upsert(playerProfileId, eligibility, now)
          return wasInserted
        })

        if (inserted) newMatchCount += 1
        else existingMatchCount += 1

        if (eligibility.status === 'eligible') eligibleCount += 1
        else excludedCount += 1
      }

      const counts = this.matchRepository.getStorageCounts()

      this.snapshot = {
        ...this.snapshot,
        database: {
          ...this.snapshot.database,
          storedMatchCount: counts.matches,
          storedParticipantCount: counts.participants
        },
        recentScan: {
          status: 'SUCCESS',
          requestedEntries: 20,
          startedAt,
          completedAt: new Date().toISOString(),
          sourceEntryCount: fetched.data.sourceEntryCount,
          rankedEntryCount: fetched.data.rankedEntryCount,
          parsedFactCount: fetched.data.facts.length,
          parseFailureCount: fetched.data.failures.length,
          newMatchCount,
          existingMatchCount,
          eligibleCount,
          excludedCount,
          message:
            fetched.data.failures.length === 0
              ? `最近战绩扫描完成，所有发现的${rankedScopeLabel(this.snapshot.rankedScope)}比赛都成功标准化。`
              : `扫描完成，但有 ${fetched.data.failures.length} 场${rankedScopeLabel(this.snapshot.rankedScope)}比赛未通过事实验证。`
        }
      }

      this.refreshMatchupPreview()
      return this.getSnapshot()
    } catch (error) {
      this.snapshot = {
        ...this.snapshot,
        recentScan: {
          ...this.snapshot.recentScan,
          status: 'ERROR',
          completedAt: new Date().toISOString(),
          errorCode: 'RECENT_SCAN_UNEXPECTED_ERROR',
          message:
            error instanceof Error ? error.message : '最近战绩扫描发生未知错误。'
        }
      }

      return this.getSnapshot()
    } finally {
      this.scanRunning = false
    }
  }

  pauseSeasonScan(): AppSnapshot {
    if (this.snapshot.seasonScan.status === 'RUNNING') {
      this.seasonPauseRequested = true
      this.snapshot = {
        ...this.snapshot,
        seasonScan: {
          ...this.snapshot.seasonScan,
          message: '正在安全暂停：完成当前最小处理步骤后保存断点。'
        }
      }
    }

    return this.getSnapshot()
  }

  private persistedSeasonKey(checkpoint: SeasonScanCheckpoint): string {
    return checkpoint.seasonKey ?? PENDING_SEASON_KEY
  }

  private persistSeasonProgress(
    playerProfileId: string,
    status: SeasonScanStatus,
    checkpoint: SeasonScanCheckpoint,
    completenessReason: string | null,
    publisher?: SnapshotPublisher,
    errorCode?: string
  ): void {
    const now = new Date().toISOString()
    const storageKey = this.persistedSeasonKey(checkpoint)

    this.scanStateRepository.upsert(
      playerProfileId,
      storageKey,
      this.snapshot.rankedScope,
      status,
      checkpoint,
      completenessReason,
      now
    )

    this.snapshot = {
      ...this.snapshot,
      seasonScan: checkpointToSnapshot(
        checkpoint,
        status,
        completenessReason,
        now,
        errorCode
      )
    }

    const counts = this.matchRepository.getStorageCounts()
    this.snapshot = {
      ...this.snapshot,
      database: {
        ...this.snapshot.database,
        storedMatchCount: counts.matches,
        storedParticipantCount: counts.participants
      }
    }

    this.refreshMatchupPreview()
    this.publish(publisher)
  }

  private migratePendingScanState(
    playerProfileId: string,
    checkpoint: SeasonScanCheckpoint
  ): void {
    if (!checkpoint.seasonKey) return
    this.scanStateRepository.deleteState(
      playerProfileId,
      PENDING_SEASON_KEY,
      this.snapshot.rankedScope
    )
  }

  private finishSeasonScan(
    playerProfileId: string,
    checkpoint: SeasonScanCheckpoint,
    reason: string,
    publisher?: SnapshotPublisher
  ): AppSnapshot {
    const status: SeasonScanStatus =
      checkpoint.parseFailureCount > 0 ? 'INCOMPLETE' : 'COMPLETE'
    const finalReason =
      checkpoint.parseFailureCount > 0
        ? `UNRESOLVED_PARSE_FAILURES_AFTER_${reason}`
        : reason

    this.persistSeasonProgress(
      playerProfileId,
      status,
      checkpoint,
      finalReason,
      publisher
    )

    return this.getSnapshot()
  }

  async startOrResumeSeasonScan(
    publisher?: SnapshotPublisher
  ): Promise<AppSnapshot> {
    if (this.scanRunning) return this.getSnapshot()

    const player = this.snapshot.currentPlayer
    const platformId = this.snapshot.client.platformId
    const playerProfileId = this.activePlayerProfileId

    if (
      this.snapshot.client.status !== 'CONNECTED' ||
      !player ||
      !platformId ||
      !playerProfileId ||
      !player.puuidCandidate
    ) {
      const checkpoint = createCheckpoint()
      this.snapshot = {
        ...this.snapshot,
        seasonScan: {
          ...checkpointToSnapshot(
            checkpoint,
            'ERROR',
            'CLIENT_NOT_READY',
            new Date().toISOString(),
            'CLIENT_NOT_READY'
          ),
          message: '请先连接国服客户端并识别当前玩家。'
        }
      }
      return this.getSnapshot()
    }

    const stored = this.scanStateRepository.getLatestForPlayer(
      playerProfileId,
      this.snapshot.rankedScope
    )
    const canResume =
      stored !== null &&
      stored.status !== 'COMPLETE' &&
      stored.checkpoint.nextStartIndex >= 0

    let checkpoint = createCheckpoint({
      seasonKey: this.activeSeasonKey(),
      seasonId: this.snapshot.seasonScan.seasonId
    })
    if (canResume && stored) {
      checkpoint = stored.checkpoint
    }

    const selectedQueueIds = new Set(
      queueIdsForRankedScope(this.snapshot.rankedScope)
    )

    this.scanRunning = true
    this.seasonPauseRequested = false

    this.persistSeasonProgress(
      playerProfileId,
      'RUNNING',
      checkpoint,
      null,
      publisher
    )

    try {
      while (checkpoint.pageCount < MAX_SEASON_SCAN_PAGES) {
        if (this.seasonPauseRequested) {
          this.persistSeasonProgress(
            playerProfileId,
            'PAUSED',
            checkpoint,
            'PAUSED_BY_USER',
            publisher
          )
          return this.getSnapshot()
        }

        const pageStart = checkpoint.nextStartIndex
        const fetched = await this.adapter.fetchHistoryPage(
          player.puuidCandidate,
          platformId,
          pageStart,
          checkpoint.pageSize
        )

        if (!fetched.ok) {
          const disconnected =
            fetched.code === 'CLIENT_NOT_FOUND' ||
            fetched.code === 'ACTIVE_REGION_CHANGED'

          this.persistSeasonProgress(
            playerProfileId,
            disconnected ? 'PAUSED' : 'ERROR',
            checkpoint,
            fetched.code,
            publisher,
            fetched.code
          )

          this.snapshot = {
            ...this.snapshot,
            seasonScan: {
              ...this.snapshot.seasonScan,
              message: fetched.message
            }
          }
          this.publish(publisher)
          return this.getSnapshot()
        }

        const page = fetched.data

        if (
          checkpoint.lastPageFingerprint !== null &&
          page.pageFingerprint.length > 0 &&
          checkpoint.lastPageFingerprint === page.pageFingerprint
        ) {
          this.persistSeasonProgress(
            playerProfileId,
            'ERROR',
            checkpoint,
            'PAGINATION_REPEAT',
            publisher,
            'PAGINATION_REPEAT'
          )
          return this.getSnapshot()
        }

        if (page.sourceEntryCount === 0) {
          return this.finishSeasonScan(
            playerProfileId,
            checkpoint,
            'HISTORY_EXHAUSTED',
            publisher
          )
        }

        checkpoint.pageCount += 1
        let boundaryConfirmed = false

        for (const entry of page.entries) {
          if (this.seasonPauseRequested) break

          checkpoint.sourceEntryCount += 1
          checkpoint.nextStartIndex = pageStart + entry.sourceIndex + 1

          if (checkpoint.boundaryActive) {
            checkpoint.boundaryConfirmationEntries += 1
          }

          if (entry.queueId !== null && selectedQueueIds.has(entry.queueId)) {
            checkpoint.rankedEntryCount += 1

            if (checkpoint.seasonKey === null && entry.seasonKeyCandidate !== null) {
              checkpoint.currentSeasonId = entry.seasonDisplayIdCandidate
              checkpoint.seasonKey = entry.seasonKeyCandidate
              this.migratePendingScanState(playerProfileId, checkpoint)
            }

            if (entry.seasonKeyCandidate === null) {
              checkpoint.parseFailureCount += 1
              if (entry.failure?.gameIdCandidate) {
                this.matchRepository.recordRetryPending(
                  platformId,
                  entry.failure.gameIdCandidate,
                  entry.failure.code,
                  new Date().toISOString()
                )
              }
            } else if (checkpoint.seasonKey === entry.seasonKeyCandidate) {
              if (checkpoint.boundaryActive) {
                checkpoint.boundaryActive = false
                checkpoint.boundaryConfirmationEntries = 0
              }

              if (entry.fact) {
                const fact = entry.fact
                const eligibility = derivePlayerMatchEligibility(
                  fact,
                  player.puuidCandidate
                )
                const now = new Date().toISOString()

                const inserted = this.database.transaction(() => {
                  const wasInserted = this.matchRepository.saveCompletedFact(
                    fact,
                    now
                  )
                  this.eligibilityRepository.upsert(
                    playerProfileId,
                    eligibility,
                    now
                  )
                  this.scanStateRepository.recordDiscovery(
                    playerProfileId,
                    checkpoint.seasonKey!,
                    fact.matchKey,
                    now
                  )
                  return wasInserted
                })

                checkpoint.parsedFactCount += 1
                if (inserted) checkpoint.newMatchCount += 1
                else checkpoint.existingMatchCount += 1
                if (eligibility.status === 'eligible') checkpoint.eligibleCount += 1
                else checkpoint.excludedCount += 1
              } else if (entry.failure) {
                checkpoint.parseFailureCount += 1
                if (entry.failure.gameIdCandidate) {
                  this.matchRepository.recordRetryPending(
                    platformId,
                    entry.failure.gameIdCandidate,
                    entry.failure.code,
                    new Date().toISOString()
                  )
                }
              }
            } else if (checkpoint.seasonKey !== null) {
              if (!checkpoint.boundaryActive) {
                checkpoint.boundaryActive = true
                checkpoint.boundaryConfirmationEntries = 0
              }
            }
          }

          if (
            checkpoint.boundaryActive &&
            checkpoint.boundaryConfirmationEntries >=
              checkpoint.boundaryConfirmationTarget
          ) {
            boundaryConfirmed = true
            break
          }
        }

        checkpoint.lastPageFingerprint = page.pageFingerprint

        if (this.seasonPauseRequested) {
          this.persistSeasonProgress(
            playerProfileId,
            'PAUSED',
            checkpoint,
            'PAUSED_BY_USER',
            publisher
          )
          return this.getSnapshot()
        }

        this.persistSeasonProgress(
          playerProfileId,
          'RUNNING',
          checkpoint,
          null,
          publisher
        )

        if (boundaryConfirmed) {
          return this.finishSeasonScan(
            playerProfileId,
            checkpoint,
            'SEASON_BOUNDARY_CONFIRMED',
            publisher
          )
        }

        if (page.sourceEntryCount < checkpoint.pageSize) {
          return this.finishSeasonScan(
            playerProfileId,
            checkpoint,
            'HISTORY_EXHAUSTED',
            publisher
          )
        }
      }

      this.persistSeasonProgress(
        playerProfileId,
        'INCOMPLETE',
        checkpoint,
        'MAX_PAGE_GUARD_REACHED',
        publisher,
        'MAX_PAGE_GUARD_REACHED'
      )
      return this.getSnapshot()
    } catch (error) {
      this.persistSeasonProgress(
        playerProfileId,
        'ERROR',
        checkpoint,
        'UNEXPECTED_SEASON_SCAN_ERROR',
        publisher,
        'UNEXPECTED_SEASON_SCAN_ERROR'
      )

      this.snapshot = {
        ...this.snapshot,
        seasonScan: {
          ...this.snapshot.seasonScan,
          message:
            error instanceof Error ? error.message : '本赛季扫描发生未知错误。'
        }
      }
      this.publish(publisher)
      return this.getSnapshot()
    } finally {
      this.scanRunning = false
      this.seasonPauseRequested = false
    }
  }
}

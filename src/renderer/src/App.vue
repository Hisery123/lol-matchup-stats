<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'

import type {
  AppSnapshot,
  ChampionStaticData,
  MatchupMatchListSnapshot,
  MatchupMode,
  MatchupPreviewGroup,
  MatchupPreviewRow,
  RankedScope
} from '../../shared/contracts'

type SortMode = 'GAMES_DESC' | 'WIN_RATE_DESC' | 'WIN_RATE_ASC'

interface MatchupSection {
  enemyPosition: string
  title: string
  recordCount: number
  matchups: MatchupPreviewRow[]
}

interface DisplayGroup extends Omit<MatchupPreviewGroup, 'matchups'> {
  sections: MatchupSection[]
}

interface SelectedMatchup {
  playerPosition: string
  playerChampionId: number
  playerChampionName: string | null
  enemyPosition: string
  enemyChampionId: number
  enemyChampionName: string | null
}

const snapshot = ref<AppSnapshot | null>(null)
const refreshing = ref(false)
const playerSearchInput = ref('')
const playerSearching = ref(false)
const scanning = ref(false)
const scopeChanging = ref(false)
const seasonCommandPending = ref(false)
const sortMode = ref<SortMode>('GAMES_DESC')
const selectedGroupKey = ref<string | null>(null)
const matchupModeChanging = ref(false)
const detailOpen = ref(false)
const detailLoading = ref(false)
const detailError = ref<string | null>(null)
const selectedMatchup = ref<SelectedMatchup | null>(null)
const matchupMatches = ref<MatchupMatchListSnapshot | null>(null)
let unsubscribe: (() => void) | null = null

const championStaticMap = computed(() => {
  const map = new Map<number, ChampionStaticData>()
  for (const champion of snapshot.value?.staticData.champions ?? []) {
    map.set(champion.championId, champion)
  }
  return map
})

const profileIconUrl = computed(() => {
  const baseUrl = snapshot.value?.staticData.profileIconBaseUrl
  const profileIconId = snapshot.value?.currentPlayer?.profileIconId
  if (!baseUrl || profileIconId === undefined) return null
  return `${baseUrl}/${profileIconId}.png`
})

const statusText = computed(() => {
  const status = snapshot.value?.client.status
  if (!status) return '检查中'

  const labels = {
    CONNECTED: '已连接',
    DISCONNECTED: '未连接',
    ERROR: '连接错误',
    UNSUPPORTED_PLATFORM: '系统不支持'
  } as const

  return labels[status]
})

const scanStatusText = computed(() => {
  const status = snapshot.value?.recentScan.status
  if (!status || status === 'IDLE') return '未扫描'
  if (status === 'RUNNING') return '扫描中'
  if (status === 'SUCCESS') return '已完成'
  return '失败'
})

const seasonScanStatusText = computed(() => {
  const status = snapshot.value?.seasonScan.status
  const labels = {
    IDLE: '未开始',
    RUNNING: '扫描中',
    PAUSED: '已暂停',
    COMPLETE: '已完成',
    INCOMPLETE: '不完整',
    ERROR: '错误'
  } as const
  return status ? labels[status] : '未开始'
})

const seasonScanRunning = computed(
  () => snapshot.value?.seasonScan.status === 'RUNNING'
)


const rankedScopeLabelText = computed(() =>
  snapshot.value?.rankedScope === 'SOLO_DUO_AND_FLEX'
    ? '单双排 + 灵活排位'
    : '仅单双排'
)

const rankedMetricLabel = computed(() =>
  snapshot.value?.rankedScope === 'SOLO_DUO_AND_FLEX' ? '排位发现' : '单双排发现'
)

const rankedRecentMetricLabel = computed(() =>
  snapshot.value?.rankedScope === 'SOLO_DUO_AND_FLEX' ? '排位' : '单双排'
)

const scopeSwitchDisabled = computed(
  () => seasonScanRunning.value || scanning.value || scopeChanging.value
)

const canSearchPlayer = computed(
  () =>
    snapshot.value?.client.status === 'CONNECTED' &&
    playerSearchInput.value.trim().includes('#') &&
    !playerSearching.value
)

const viewingSearchedPlayer = computed(
  () => snapshot.value?.activePlayerSource === 'SEARCHED'
)

const canStartSeasonScan = computed(
  () =>
    snapshot.value?.client.status === 'CONNECTED' &&
    Boolean(snapshot.value.currentPlayer?.puuidCandidate) &&
    !seasonScanRunning.value &&
    !seasonCommandPending.value &&
    !scanning.value
)

const canPauseSeasonScan = computed(() => seasonScanRunning.value)

const seasonStartButtonText = computed(() => {
  const status = snapshot.value?.seasonScan.status
  if (status === 'PAUSED' || status === 'INCOMPLETE' || status === 'ERROR') {
    return '继续扫描'
  }
  if (status === 'COMPLETE') return '重新检查本赛季'
  return '扫描本赛季'
})

const previewComplete = computed(
  () => snapshot.value?.seasonScan.status === 'COMPLETE'
)

const previewTitle = computed(() =>
  previewComplete.value ? '✓ 本赛季统计已完成' : '⚠ 当前是不完整统计'
)

const maskedPuuid = computed(() => {
  const value = snapshot.value?.currentPlayer?.puuidCandidate
  if (!value) return '未返回'
  return value.length <= 12
    ? value
    : `${value.slice(0, 6)}…${value.slice(-6)}`
})

const canScan = computed(
  () =>
    snapshot.value?.client.status === 'CONNECTED' &&
    Boolean(snapshot.value.currentPlayer?.puuidCandidate) &&
    !scanning.value &&
    !seasonScanRunning.value
)

const sortedGroups = computed<DisplayGroup[]>(() => {
  const groups = snapshot.value?.matchupPreview.groups ?? []

  return groups.map((group) => ({
    playerPosition: group.playerPosition,
    playerChampionId: group.playerChampionId,
    playerChampionName: group.playerChampionName,
    games: group.games,
    sections: buildSections(group)
  }))
})

const selectedGroup = computed<DisplayGroup | null>(() => {
  const groups = sortedGroups.value
  if (!groups.length) return null

  const selected = groups.find((group) => groupKeyFor(group) === selectedGroupKey.value)
  return selected ?? groups[0] ?? null
})

const selectedGroupRecordCount = computed(() =>
  selectedGroup.value?.sections.reduce((sum, section) => sum + section.recordCount, 0) ?? 0
)

const matchupModeLabelText = computed(() =>
  snapshot.value?.matchupMode === 'ALL_ENEMY_CHAMPIONS'
    ? '敌方全部英雄'
    : '常规分路对位'
)

function groupKeyFor(group: Pick<DisplayGroup, 'playerPosition' | 'playerChampionId'>): string {
  return `${group.playerPosition}:${group.playerChampionId}`
}

function compareMatchups(left: MatchupPreviewRow, right: MatchupPreviewRow): number {
  if (sortMode.value === 'WIN_RATE_DESC') {
    return right.winRate - left.winRate || right.games - left.games
  }
  if (sortMode.value === 'WIN_RATE_ASC') {
    return left.winRate - right.winRate || right.games - left.games
  }
  return right.games - left.games || right.winRate - left.winRate
}

function enemyPositionOrder(playerPosition: string): string[] {
  if (playerPosition === 'BOTTOM') return ['BOTTOM', 'UTILITY']
  if (playerPosition === 'UTILITY') return ['UTILITY', 'BOTTOM']
  return [playerPosition]
}

function buildSections(group: MatchupPreviewGroup): MatchupSection[] {
  if (snapshot.value?.matchupMode === 'ALL_ENEMY_CHAMPIONS') {
    const matchups = [...group.matchups].sort(compareMatchups)
    return [
      {
        enemyPosition: 'ALL',
        title: '敌方全部英雄',
        recordCount: matchups.reduce((sum, row) => sum + row.games, 0),
        matchups
      }
    ].filter((section) => section.matchups.length > 0)
  }

  const preferredOrder = enemyPositionOrder(group.playerPosition)
  const observedPositions = [...new Set(group.matchups.map((row) => row.enemyPosition))]
  const positions = [
    ...preferredOrder,
    ...observedPositions.filter((position) => !preferredOrder.includes(position))
  ]

  return positions
    .map((enemyPosition) => {
      const matchups = group.matchups
        .filter((row) => row.enemyPosition === enemyPosition)
        .sort(compareMatchups)

      return {
        enemyPosition,
        title: `敌方${positionLabel(enemyPosition)}`,
        recordCount: matchups.reduce((sum, row) => sum + row.games, 0),
        matchups
      }
    })
    .filter((section) => section.matchups.length > 0)
}

function championStatic(id: number): ChampionStaticData | undefined {
  return championStaticMap.value.get(id)
}

function championLabel(name: string | null, id: number): string {
  return championStatic(id)?.name || name?.trim() || `英雄 #${id}`
}

function championImageUrl(id: number): string | null {
  return championStatic(id)?.imageUrl ?? null
}

function hideBrokenImage(event: Event): void {
  const target = event.currentTarget
  if (target instanceof HTMLImageElement) target.style.display = 'none'
}

function positionLabel(position: string): string {
  const labels: Record<string, string> = {
    TOP: '上路',
    JUNGLE: '打野',
    MIDDLE: '中路',
    BOTTOM: 'ADC',
    UTILITY: '辅助',
    ALL: '任意位置'
  }
  return labels[position] ?? position
}

function exclusionLabel(reason: string): string {
  const labels: Record<string, string> = {
    QUEUE_NOT_SOLO_DUO: '非单双排',
    QUEUE_NOT_SUPPORTED_RANKED: '非支持的排位队列',
    POTENTIAL_REMAKE: '潜在重开',
    TARGET_PARTICIPANT_NOT_UNIQUE: '目标玩家身份异常',
    TARGET_POSITION_MISSING: '目标玩家位置缺失',
    POSITION_MATRIX_INVALID: '全局位置矩阵异常',
    OPPONENT_NOT_UNIQUE: '对位对手无法唯一确定',
    UNKNOWN: '未知原因'
  }
  return labels[reason] ?? reason
}

function percent(value: number): string {
  return `${(value * 100).toFixed(1)}%`
}

function formatPlayedAt(value: number): string {
  return new Date(value).toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  })
}

function formatDuration(seconds: number): string {
  const minutes = Math.floor(seconds / 60)
  const remain = seconds % 60
  return `${minutes}分${String(remain).padStart(2, '0')}秒`
}

async function refresh(): Promise<void> {
  refreshing.value = true
  try {
    snapshot.value = await window.lolMatchup.refreshClient()
  } finally {
    refreshing.value = false
  }
}

async function searchPlayer(): Promise<void> {
  if (!canSearchPlayer.value) return
  playerSearching.value = true
  detailOpen.value = false
  try {
    snapshot.value = await window.lolMatchup.selectPlayerByExactName(
      playerSearchInput.value.trim()
    )
  } finally {
    playerSearching.value = false
  }
}

async function selectLoggedInPlayer(): Promise<void> {
  detailOpen.value = false
  snapshot.value = await window.lolMatchup.selectLoggedInPlayer()
  if (snapshot.value.loggedInPlayer) {
    playerSearchInput.value = snapshot.value.loggedInPlayer.exactName
  }
}


async function changeRankedScope(rankedScope: RankedScope): Promise<void> {
  if (scopeSwitchDisabled.value || snapshot.value?.rankedScope === rankedScope) return

  scopeChanging.value = true
  detailOpen.value = false
  try {
    snapshot.value = await window.lolMatchup.setRankedScope(rankedScope)
  } finally {
    scopeChanging.value = false
  }
}

async function changeMatchupMode(matchupMode: MatchupMode): Promise<void> {
  if (matchupModeChanging.value || snapshot.value?.matchupMode === matchupMode) return

  matchupModeChanging.value = true
  detailOpen.value = false
  try {
    snapshot.value = await window.lolMatchup.setMatchupMode(matchupMode)
  } finally {
    matchupModeChanging.value = false
  }
}

async function scanRecent(): Promise<void> {
  const startedFor = snapshot.value?.currentPlayer?.exactName ?? null
  scanning.value = true
  try {
    const next = await window.lolMatchup.scanRecentMatches()
    if (snapshot.value?.currentPlayer?.exactName === startedFor) {
      snapshot.value = next
    }
  } finally {
    scanning.value = false
  }
}

async function startSeasonScan(): Promise<void> {
  const startedFor = snapshot.value?.currentPlayer?.exactName ?? null
  seasonCommandPending.value = true
  try {
    const next = await window.lolMatchup.startOrResumeSeasonScan()
    if (snapshot.value?.currentPlayer?.exactName === startedFor) {
      snapshot.value = next
    }
  } finally {
    seasonCommandPending.value = false
  }
}

async function pauseSeasonScan(): Promise<void> {
  snapshot.value = await window.lolMatchup.pauseSeasonScan()
}

async function openMatchup(group: DisplayGroup, row: MatchupPreviewRow): Promise<void> {
  selectedMatchup.value = {
    playerPosition: group.playerPosition,
    playerChampionId: group.playerChampionId,
    playerChampionName: group.playerChampionName,
    enemyPosition: row.enemyPosition,
    enemyChampionId: row.enemyChampionId,
    enemyChampionName: row.enemyChampionName
  }
  matchupMatches.value = null
  detailError.value = null
  detailOpen.value = true
  detailLoading.value = true

  try {
    matchupMatches.value = await window.lolMatchup.getMatchupMatches({
      playerPosition: group.playerPosition,
      playerChampionId: group.playerChampionId,
      enemyPosition: row.enemyPosition,
      enemyChampionId: row.enemyChampionId
    })
  } catch (error) {
    detailError.value = error instanceof Error ? error.message : '读取组成比赛失败。'
  } finally {
    detailLoading.value = false
  }
}

function closeDetail(): void {
  detailOpen.value = false
}


watch(
  sortedGroups,
  (groups) => {
    if (!groups.length) {
      selectedGroupKey.value = null
      detailOpen.value = false
      return
    }

    if (!selectedGroupKey.value || !groups.some((group) => groupKeyFor(group) === selectedGroupKey.value)) {
      selectedGroupKey.value = groupKeyFor(groups[0]!)
      detailOpen.value = false
    }
  },
  { immediate: true }
)

onMounted(async () => {
  snapshot.value = await window.lolMatchup.getSnapshot()

  unsubscribe = window.lolMatchup.onSnapshotChanged((next) => {
    snapshot.value = next
  })

  await refresh()
  snapshot.value = await window.lolMatchup.refreshStaticData()
})

onBeforeUnmount(() => unsubscribe?.())
</script>

<template>
  <main class="shell">
    <header class="hero">
      <div>
        <p class="eyebrow">v0.10.0 · 群友测试版</p>
        <h1>LOL 个人对位统计</h1>
        <p class="subtitle">
          登录哪个国服大区，就可以精确查询该大区的其他玩家，并为每个玩家独立扫描与缓存统计。
        </p>
      </div>

      <button class="secondary-button" :disabled="refreshing" @click="refresh">
        {{ refreshing ? '检查中…' : '重新检查客户端' }}
      </button>
    </header>

    <section class="grid">
      <article class="card">
        <div class="card-title-row">
          <h2>国服客户端</h2>
          <span class="status" :data-status="snapshot?.client.status">
            {{ statusText }}
          </span>
        </div>

        <dl>
          <div><dt>大区</dt><dd>{{ snapshot?.client.platformId ?? '—' }}</dd></div>
          <div><dt>Region</dt><dd>{{ snapshot?.client.region ?? '—' }}</dd></div>
          <div><dt>进程 PID</dt><dd>{{ snapshot?.client.processId ?? '—' }}</dd></div>
          <div><dt>状态说明</dt><dd>{{ snapshot?.client.message ?? '—' }}</dd></div>
        </dl>
      </article>

      <article class="card player-card">
        <div class="card-title-row">
          <h2>当前查看玩家</h2>
          <span class="status" :data-status="snapshot?.activePlayerSource">
            {{ viewingSearchedPlayer ? '搜索玩家' : '登录账号' }}
          </span>
        </div>

        <div v-if="snapshot?.currentPlayer" class="player-block">
          <div class="player-identity">
            <img
              v-if="profileIconUrl"
              class="profile-icon"
              :src="profileIconUrl"
              alt="当前查看玩家头像"
              @error="hideBrokenImage"
            />
            <div>
              <div class="player-name">{{ snapshot.currentPlayer.exactName }}</div>
              <div class="muted">等级 {{ snapshot.currentPlayer.summonerLevel ?? '—' }}</div>
            </div>
          </div>

          <dl>
            <div><dt>当前大区</dt><dd>{{ snapshot.client.platformId ?? '—' }}</dd></div>
            <div><dt>PUUID 候选</dt><dd>{{ maskedPuuid }}</dd></div>
          </dl>
        </div>

        <p v-else class="empty">当前没有可用玩家。请先连接国服客户端。</p>

        <form class="player-search" @submit.prevent="searchPlayer">
          <label for="exact-player-search">查询当前大区其他玩家</label>
          <div class="player-search-row">
            <input
              id="exact-player-search"
              v-model="playerSearchInput"
              type="text"
              autocomplete="off"
              spellcheck="false"
              :placeholder="`完整名字#编号 · 当前 ${snapshot?.client.platformId ?? '大区'}`"
            />
            <button class="primary-button" type="submit" :disabled="!canSearchPlayer">
              {{ playerSearching ? '查询中…' : '精确查询' }}
            </button>
          </div>
          <p class="muted compact search-hint">
            只查询当前登录客户端的大区；切换玩家时，如有扫描任务会先安全暂停并保存断点。
          </p>
          <p
            class="player-search-message compact"
            :data-status="snapshot?.playerLookup.status"
          >
            {{ snapshot?.playerLookup.message }}
          </p>
          <button
            v-if="viewingSearchedPlayer"
            class="text-button"
            type="button"
            @click="selectLoggedInPlayer"
          >
            ← 返回登录账号 {{ snapshot?.loggedInPlayer?.exactName ?? '' }}
          </button>
        </form>
      </article>

      <article class="card wide scope-card">
        <div class="card-title-row scope-heading">
          <div>
            <h2>排位统计范围</h2>
            <p class="muted compact">
              当前模式：<strong>{{ rankedScopeLabelText }}</strong>。切换只影响当前查看玩家；两个模式的赛季扫描断点独立保存。
            </p>
          </div>

          <div class="scope-toggle" role="group" aria-label="排位统计范围">
            <button
              type="button"
              :class="['scope-option', { active: snapshot?.rankedScope === 'SOLO_DUO' }]"
              :disabled="scopeSwitchDisabled"
              @click="changeRankedScope('SOLO_DUO')"
            >
              仅单双排
              <small>queueId 420</small>
            </button>
            <button
              type="button"
              :class="['scope-option', { active: snapshot?.rankedScope === 'SOLO_DUO_AND_FLEX' }]"
              :disabled="scopeSwitchDisabled"
              @click="changeRankedScope('SOLO_DUO_AND_FLEX')"
            >
              单双排 + 灵活排位
              <small>queueId 420 + 440</small>
            </button>
          </div>
        </div>

        <p class="scope-note">
          组合模式会把两种排位合并计算胜率；首次切换到组合模式时需要单独扫描本赛季，已有单双排比赛会自动去重，不会重复入库。
        </p>
      </article>

      <article class="card wide scan-card">
        <div class="card-title-row scan-heading">
          <div>
            <h2>最近 20 条战绩扫描</h2>
            <p class="muted compact">只在你点击后读取。当前处理：{{ rankedScopeLabelText }}。</p>
          </div>

          <div class="scan-actions">
            <span class="status" :data-status="snapshot?.recentScan.status">{{ scanStatusText }}</span>
            <button class="primary-button" :disabled="!canScan" @click="scanRecent">
              {{ scanning ? '扫描中…' : '扫描最近 20 条' }}
            </button>
          </div>
        </div>

        <p class="scan-message" :data-status="snapshot?.recentScan.status">
          {{ snapshot?.recentScan.message ?? '尚未扫描。' }}
        </p>

        <div class="metrics">
          <div class="metric"><span>SGP 返回</span><strong>{{ snapshot?.recentScan.sourceEntryCount ?? 0 }}</strong></div>
          <div class="metric"><span>{{ rankedRecentMetricLabel }}</span><strong>{{ snapshot?.recentScan.rankedEntryCount ?? 0 }}</strong></div>
          <div class="metric"><span>事实通过</span><strong>{{ snapshot?.recentScan.parsedFactCount ?? 0 }}</strong></div>
          <div class="metric"><span>事实失败</span><strong>{{ snapshot?.recentScan.parseFailureCount ?? 0 }}</strong></div>
          <div class="metric"><span>新入库</span><strong>{{ snapshot?.recentScan.newMatchCount ?? 0 }}</strong></div>
          <div class="metric"><span>已存在</span><strong>{{ snapshot?.recentScan.existingMatchCount ?? 0 }}</strong></div>
          <div class="metric"><span>可统计</span><strong>{{ snapshot?.recentScan.eligibleCount ?? 0 }}</strong></div>
          <div class="metric"><span>被排除</span><strong>{{ snapshot?.recentScan.excludedCount ?? 0 }}</strong></div>
        </div>
      </article>

      <article class="card wide scan-card season-scan-card">
        <div class="card-title-row scan-heading">
          <div>
            <h2>本赛季连续扫描</h2>
            <p class="muted compact">
              每页 20 条，从最新向旧历史扫描当前选择的排位范围。断点每页保存；发现上一赛季后继续检查 40 条历史以确认边界。
            </p>
          </div>

          <div class="scan-actions">
            <span class="status" :data-status="snapshot?.seasonScan.status">
              {{ seasonScanStatusText }}
            </span>
            <button
              v-if="seasonScanRunning"
              class="secondary-button"
              :disabled="!canPauseSeasonScan"
              @click="pauseSeasonScan"
            >
              安全暂停
            </button>
            <button
              v-else
              class="primary-button"
              :disabled="!canStartSeasonScan"
              @click="startSeasonScan"
            >
              {{ seasonCommandPending ? '处理中…' : seasonStartButtonText }}
            </button>
          </div>
        </div>

        <p class="scan-message" :data-status="snapshot?.seasonScan.status">
          {{ snapshot?.seasonScan.message ?? '尚未开始。' }}
        </p>

        <div class="season-summary-line">
          <span>
            赛季范围：
            <strong>{{ snapshot?.seasonScan.seasonKey ?? '识别中' }}</strong>
          </span>
          <span>
            下一断点：
            <strong>startIndex={{ snapshot?.seasonScan.nextStartIndex ?? 0 }}</strong>
          </span>
          <span>
            边界确认：
            <strong>
              {{ snapshot?.seasonScan.boundaryConfirmationEntries ?? 0 }} /
              {{ snapshot?.seasonScan.boundaryConfirmationTarget ?? 40 }}
            </strong>
          </span>
        </div>

        <div class="metrics season-metrics">
          <div class="metric"><span>已请求页</span><strong>{{ snapshot?.seasonScan.pageCount ?? 0 }}</strong></div>
          <div class="metric"><span>检查历史条目</span><strong>{{ snapshot?.seasonScan.sourceEntryCount ?? 0 }}</strong></div>
          <div class="metric"><span>{{ rankedMetricLabel }}</span><strong>{{ snapshot?.seasonScan.rankedEntryCount ?? 0 }}</strong></div>
          <div class="metric"><span>事实通过</span><strong>{{ snapshot?.seasonScan.parsedFactCount ?? 0 }}</strong></div>
          <div class="metric"><span>事实失败</span><strong>{{ snapshot?.seasonScan.parseFailureCount ?? 0 }}</strong></div>
          <div class="metric"><span>新入库</span><strong>{{ snapshot?.seasonScan.newMatchCount ?? 0 }}</strong></div>
          <div class="metric"><span>已存在</span><strong>{{ snapshot?.seasonScan.existingMatchCount ?? 0 }}</strong></div>
          <div class="metric"><span>可统计</span><strong>{{ snapshot?.seasonScan.eligibleCount ?? 0 }}</strong></div>
          <div class="metric"><span>被排除</span><strong>{{ snapshot?.seasonScan.excludedCount ?? 0 }}</strong></div>
        </div>

        <p v-if="snapshot?.seasonScan.completenessReason" class="muted compact scan-reason">
          状态原因：{{ snapshot.seasonScan.completenessReason }}
        </p>
      </article>

      <article class="card wide stats-card">
        <div class="card-title-row stats-heading">
          <div>
            <h2>对位统计 · {{ rankedScopeLabelText }}</h2>
            <p class="muted compact">先选择英雄，再查看该英雄的常规分路对位或敌方全部英雄胜率。</p>
            <p
              class="static-data-status compact"
              :data-status="snapshot?.staticData.status"
            >
              {{ snapshot?.staticData.message ?? 'Data Dragon 尚未加载。' }}
            </p>
          </div>

          <div class="matchup-mode-control">
            <span>统计视角</span>
            <div class="mode-toggle">
              <button
                type="button"
                class="mode-option"
                :class="{ active: snapshot?.matchupMode === 'POSITIONAL' }"
                :disabled="matchupModeChanging"
                @click="changeMatchupMode('POSITIONAL')"
              >
                常规分路对位
              </button>
              <button
                type="button"
                class="mode-option"
                :class="{ active: snapshot?.matchupMode === 'ALL_ENEMY_CHAMPIONS' }"
                :disabled="matchupModeChanging"
                @click="changeMatchupMode('ALL_ENEMY_CHAMPIONS')"
              >
                敌方全部英雄
              </button>
            </div>
          </div>

          <label class="sort-control">
            <span>排序</span>
            <select v-model="sortMode">
              <option value="GAMES_DESC">对位场数最多</option>
              <option value="WIN_RATE_DESC">胜率最高</option>
              <option value="WIN_RATE_ASC">胜率最低</option>
            </select>
          </label>
        </div>

        <div class="preview-warning" :data-complete="previewComplete">
          <strong>{{ previewTitle }}</strong>
          <span>{{ snapshot?.matchupPreview.message }}</span>
          <span>
            当前缓存 {{ snapshot?.matchupPreview.cachedMatchCount ?? 0 }} 场：
            可统计 {{ snapshot?.matchupPreview.eligibleMatchCount ?? 0 }}，
            排除 {{ snapshot?.matchupPreview.excludedMatchCount ?? 0 }}。
          </span>
        </div>

        <div v-if="sortedGroups.length" class="champion-focus-layout">
          <aside class="champion-picker" aria-label="已使用英雄列表">
            <div class="champion-picker-header">
              <strong>已使用英雄</strong>
              <span>{{ sortedGroups.length }} 个英雄/位置</span>
            </div>

            <button
              v-for="group in sortedGroups"
              :key="groupKeyFor(group)"
              class="champion-choice"
              :class="{ active: groupKeyFor(group) === selectedGroupKey }"
              type="button"
              @click="selectedGroupKey = groupKeyFor(group)"
            >
              <img
                v-if="championImageUrl(group.playerChampionId)"
                class="champion-icon"
                loading="lazy"
                :src="championImageUrl(group.playerChampionId) ?? undefined"
                :alt="championLabel(group.playerChampionName, group.playerChampionId)"
                @error="hideBrokenImage"
              />
              <span class="champion-choice-main">
                <strong>{{ championLabel(group.playerChampionName, group.playerChampionId) }}</strong>
                <small>{{ positionLabel(group.playerPosition) }}</small>
              </span>
              <span class="champion-choice-games">{{ group.games }}场</span>
            </button>
          </aside>

          <section v-if="selectedGroup" class="matchup-group focused-matchup-group">
            <header class="matchup-group-header">
              <div class="group-champion">
                <img
                  v-if="championImageUrl(selectedGroup.playerChampionId)"
                  class="champion-icon champion-icon-large"
                  loading="lazy"
                  :src="championImageUrl(selectedGroup.playerChampionId) ?? undefined"
                  :alt="championLabel(selectedGroup.playerChampionName, selectedGroup.playerChampionId)"
                  @error="hideBrokenImage"
                />
                <div>
                  <span class="position-chip">{{ positionLabel(selectedGroup.playerPosition) }}</span>
                  <strong>{{ championLabel(selectedGroup.playerChampionName, selectedGroup.playerChampionId) }}</strong>
                  <small class="selected-mode-note">{{ matchupModeLabelText }} · {{ selectedGroupRecordCount }} 条记录</small>
                </div>
              </div>
              <span class="group-games">{{ selectedGroup.games }} 场</span>
            </header>

            <div class="matchup-sections">
              <section
                v-for="section in selectedGroup.sections"
                :key="section.enemyPosition"
                class="enemy-section"
              >
                <div class="enemy-section-header">
                  <strong>{{ section.title }}</strong>
                  <span>{{ section.recordCount }} 条记录</span>
                </div>

                <div class="matchup-table">
                  <div class="matchup-row matchup-row-head split-row">
                    <span>敌方英雄</span><span>场数</span><span>胜负</span><span>胜率</span>
                  </div>
                  <button
                    v-for="row in section.matchups"
                    :key="`${row.enemyPosition}:${row.enemyChampionId}`"
                    class="matchup-row matchup-row-button split-row"
                    type="button"
                    @click="openMatchup(selectedGroup, row)"
                  >
                    <span class="enemy-name-cell">
                      <img
                        v-if="championImageUrl(row.enemyChampionId)"
                        class="champion-icon"
                        loading="lazy"
                        :src="championImageUrl(row.enemyChampionId) ?? undefined"
                        :alt="championLabel(row.enemyChampionName, row.enemyChampionId)"
                        @error="hideBrokenImage"
                      />
                      <strong>{{ championLabel(row.enemyChampionName, row.enemyChampionId) }}</strong>
                      <small v-if="row.games === 1" class="small-sample">样本不足</small>
                    </span>
                    <span>{{ row.games }}</span>
                    <span>{{ row.wins }}胜 {{ row.losses }}负</span>
                    <strong class="win-rate">{{ percent(row.winRate) }}</strong>
                  </button>
                </div>
              </section>
            </div>
          </section>
        </div>

        <p v-else class="empty preview-empty">扫描至少一场可统计的排位比赛后，这里会出现可选择的英雄列表。</p>

        <div v-if="snapshot?.matchupPreview.exclusionReasons.length" class="exclusions">
          <strong>排除原因：</strong>
          <span
            v-for="item in snapshot.matchupPreview.exclusionReasons"
            :key="item.reason"
            class="exclusion-chip"
          >
            {{ exclusionLabel(item.reason) }} × {{ item.count }}
          </span>
        </div>
      </article>

      <article class="card wide">
        <h2>SQLite</h2>
        <dl>
          <div><dt>状态</dt><dd>{{ snapshot?.database.ready ? '已初始化' : '未初始化' }}</dd></div>
          <div><dt>Schema 版本</dt><dd>{{ snapshot?.database.schemaVersion ?? '—' }}</dd></div>
          <div><dt>已存比赛</dt><dd>{{ snapshot?.database.storedMatchCount ?? 0 }}</dd></div>
          <div><dt>已存参与者</dt><dd>{{ snapshot?.database.storedParticipantCount ?? 0 }}</dd></div>
          <div><dt>数据库路径</dt><dd class="path">{{ snapshot?.database.path ?? '—' }}</dd></div>
        </dl>
      </article>
    </section>

    <section class="next">
      <strong>下一步：</strong>
      同区玩家查询稳定后，下一步做搜索历史、自动增量检查与多玩家扫描任务切换。
    </section>
  </main>

  <div v-if="detailOpen" class="detail-backdrop" @click.self="closeDetail">
    <aside class="detail-drawer">
      <header class="detail-header">
        <div v-if="selectedMatchup">
          <p class="eyebrow detail-eyebrow">组成该统计的比赛</p>
          <div class="detail-matchup-title">
            <img
              v-if="championImageUrl(selectedMatchup.playerChampionId)"
              class="champion-icon champion-icon-detail"
              loading="lazy"
              :src="championImageUrl(selectedMatchup.playerChampionId) ?? undefined"
              :alt="championLabel(selectedMatchup.playerChampionName, selectedMatchup.playerChampionId)"
              @error="hideBrokenImage"
            />
            <h2>
              {{ championLabel(selectedMatchup.playerChampionName, selectedMatchup.playerChampionId) }}
              <span>vs</span>
              {{ championLabel(selectedMatchup.enemyChampionName, selectedMatchup.enemyChampionId) }}
            </h2>
            <img
              v-if="championImageUrl(selectedMatchup.enemyChampionId)"
              class="champion-icon champion-icon-detail"
              loading="lazy"
              :src="championImageUrl(selectedMatchup.enemyChampionId) ?? undefined"
              :alt="championLabel(selectedMatchup.enemyChampionName, selectedMatchup.enemyChampionId)"
              @error="hideBrokenImage"
            />
          </div>
          <p class="muted compact">
            {{ positionLabel(selectedMatchup.playerPosition) }} → 敌方{{ positionLabel(selectedMatchup.enemyPosition) }}
          </p>
        </div>
        <button class="close-button" type="button" aria-label="关闭" @click="closeDetail">×</button>
      </header>

      <div class="detail-body">
        <p v-if="detailLoading" class="empty">正在读取本地比赛事实…</p>
        <p v-else-if="detailError" class="detail-error">{{ detailError }}</p>

        <template v-else-if="matchupMatches">
          <p class="muted detail-message">{{ matchupMatches.message }}</p>

          <div v-if="matchupMatches.matches.length" class="detail-match-list">
            <article
              v-for="match in matchupMatches.matches"
              :key="match.gameId"
              class="detail-match"
              :data-result="match.result"
            >
              <div>
                <strong>{{ formatPlayedAt(match.playedAtMs) }}</strong>
                <span class="result-badge" :data-result="match.result">
                  {{ match.result === 'WIN' ? '胜利' : '失败' }}
                </span>
              </div>
              <dl class="detail-meta">
                <div><dt>队列</dt><dd>{{ match.queueLabel }}</dd></div>
                <div><dt>阶段</dt><dd>{{ match.stageLabel ?? '尚未分类' }}</dd></div>
                <div><dt>版本</dt><dd>{{ match.patch }}</dd></div>
                <div><dt>时长</dt><dd>{{ formatDuration(match.durationSeconds) }}</dd></div>
              </dl>
            </article>
          </div>

          <p v-else class="empty">没有找到比赛。</p>
        </template>
      </div>
    </aside>
  </div>
</template>

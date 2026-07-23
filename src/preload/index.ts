import { contextBridge, ipcRenderer } from 'electron'

import type {
  AppBridge,
  AppSnapshot,
  MatchupMatchListSnapshot,
  MatchupMatchesRequest,
  MatchupMode,
  RankedScope
} from '../shared/contracts'

const CHANNELS = {
  getSnapshot: 'app:get-snapshot',
  refreshClient: 'client:refresh',
  selectPlayerByExactName: 'player:select-exact',
  selectLoggedInPlayer: 'player:select-logged-in',
  setRankedScope: 'ranked-scope:set',
  setMatchupMode: 'matchup-mode:set',
  refreshStaticData: 'static-data:refresh',
  scanRecentMatches: 'matches:scan-recent',
  startOrResumeSeasonScan: 'matches:scan-season-start-resume',
  pauseSeasonScan: 'matches:scan-season-pause',
  getMatchupMatches: 'matchups:get-matches',
  snapshotChanged: 'app:snapshot-changed'
} as const

const api: AppBridge = {
  getSnapshot: () =>
    ipcRenderer.invoke(CHANNELS.getSnapshot) as Promise<AppSnapshot>,

  refreshClient: () =>
    ipcRenderer.invoke(CHANNELS.refreshClient) as Promise<AppSnapshot>,

  selectPlayerByExactName: (exactName: string) =>
    ipcRenderer.invoke(CHANNELS.selectPlayerByExactName, exactName) as Promise<AppSnapshot>,

  selectLoggedInPlayer: () =>
    ipcRenderer.invoke(CHANNELS.selectLoggedInPlayer) as Promise<AppSnapshot>,

  setRankedScope: (rankedScope: RankedScope) =>
    ipcRenderer.invoke(CHANNELS.setRankedScope, rankedScope) as Promise<AppSnapshot>,

  setMatchupMode: (matchupMode: MatchupMode) =>
    ipcRenderer.invoke(CHANNELS.setMatchupMode, matchupMode) as Promise<AppSnapshot>,

  refreshStaticData: () =>
    ipcRenderer.invoke(CHANNELS.refreshStaticData) as Promise<AppSnapshot>,

  scanRecentMatches: () =>
    ipcRenderer.invoke(CHANNELS.scanRecentMatches) as Promise<AppSnapshot>,

  startOrResumeSeasonScan: () =>
    ipcRenderer.invoke(CHANNELS.startOrResumeSeasonScan) as Promise<AppSnapshot>,

  pauseSeasonScan: () =>
    ipcRenderer.invoke(CHANNELS.pauseSeasonScan) as Promise<AppSnapshot>,

  getMatchupMatches: (request: MatchupMatchesRequest) =>
    ipcRenderer.invoke(
      CHANNELS.getMatchupMatches,
      request
    ) as Promise<MatchupMatchListSnapshot>,

  onSnapshotChanged: (listener) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      snapshot: AppSnapshot
    ): void => {
      listener(snapshot)
    }

    ipcRenderer.on(CHANNELS.snapshotChanged, handler)

    return () => {
      ipcRenderer.removeListener(CHANNELS.snapshotChanged, handler)
    }
  }
}

contextBridge.exposeInMainWorld('lolMatchup', api)

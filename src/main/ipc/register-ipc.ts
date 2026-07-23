import { BrowserWindow, ipcMain } from 'electron'
import { z } from 'zod'

import type { AppSnapshot } from '../../shared/contracts'
import type { ApplicationService } from '../application/application-service'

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

const positionSchema = z.enum(['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'])
const enemyPositionSchema = z.enum(['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY', 'ALL'])

const exactPlayerNameSchema = z.string().trim().min(3).max(128)
const rankedScopeSchema = z.enum(['SOLO_DUO', 'SOLO_DUO_AND_FLEX'])
const matchupModeSchema = z.enum(['POSITIONAL', 'ALL_ENEMY_CHAMPIONS'])

const matchupMatchesRequestSchema = z
  .object({
    playerPosition: positionSchema,
    playerChampionId: z.number().int().positive(),
    enemyPosition: enemyPositionSchema,
    enemyChampionId: z.number().int().positive()
  })
  .strict()

function publishSnapshot(snapshot: AppSnapshot): void {
  for (const window of BrowserWindow.getAllWindows()) {
    window.webContents.send(CHANNELS.snapshotChanged, snapshot)
  }
}

export function registerIpc(applicationService: ApplicationService): void {
  ipcMain.handle(CHANNELS.getSnapshot, () => applicationService.getSnapshot())

  ipcMain.handle(CHANNELS.refreshClient, async () => {
    const snapshot = await applicationService.refreshClient()
    publishSnapshot(snapshot)
    return snapshot
  })


  ipcMain.handle(CHANNELS.selectPlayerByExactName, async (_event, rawName: unknown) => {
    const exactName = exactPlayerNameSchema.parse(rawName)
    const snapshot = await applicationService.selectPlayerByExactName(exactName)
    publishSnapshot(snapshot)
    return snapshot
  })

  ipcMain.handle(CHANNELS.selectLoggedInPlayer, async () => {
    const snapshot = await applicationService.selectLoggedInPlayer()
    publishSnapshot(snapshot)
    return snapshot
  })

  ipcMain.handle(CHANNELS.setRankedScope, (_event, rawScope: unknown) => {
    const rankedScope = rankedScopeSchema.parse(rawScope)
    const snapshot = applicationService.setRankedScope(rankedScope)
    publishSnapshot(snapshot)
    return snapshot
  })

  ipcMain.handle(CHANNELS.setMatchupMode, (_event, rawMode: unknown) => {
    const matchupMode = matchupModeSchema.parse(rawMode)
    const snapshot = applicationService.setMatchupMode(matchupMode)
    publishSnapshot(snapshot)
    return snapshot
  })

  ipcMain.handle(CHANNELS.refreshStaticData, async () => {
    const snapshot = await applicationService.refreshStaticData()
    publishSnapshot(snapshot)
    return snapshot
  })

  ipcMain.handle(CHANNELS.scanRecentMatches, async () => {
    const snapshot = await applicationService.scanRecentMatches()
    publishSnapshot(snapshot)
    return snapshot
  })

  ipcMain.handle(CHANNELS.startOrResumeSeasonScan, async () => {
    const snapshot = await applicationService.startOrResumeSeasonScan(publishSnapshot)
    publishSnapshot(snapshot)
    return snapshot
  })

  ipcMain.handle(CHANNELS.pauseSeasonScan, () => {
    const snapshot = applicationService.pauseSeasonScan()
    publishSnapshot(snapshot)
    return snapshot
  })

  ipcMain.handle(CHANNELS.getMatchupMatches, (_event, rawRequest: unknown) => {
    const request = matchupMatchesRequestSchema.parse(rawRequest)
    return applicationService.getMatchupMatches(request)
  })
}

export { CHANNELS }

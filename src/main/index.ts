import { join } from 'node:path'

import { app, BrowserWindow, shell } from 'electron'

import { ApplicationService } from './application/application-service'
import { TencentClientAdapter } from './client/tencent-client-adapter'
import { AppDatabase } from './database/database'
import { EligibilityRepository } from './database/repositories/eligibility-repository'
import { MatchRepository } from './database/repositories/match-repository'
import { MatchupStatsRepository } from './database/repositories/matchup-stats-repository'
import { PlayerRepository } from './database/repositories/player-repository'
import { PlayerPreferencesRepository } from './database/repositories/player-preferences-repository'
import { RegionRepository } from './database/repositories/region-repository'
import { ScanStateRepository } from './database/repositories/scan-state-repository'
import { DataDragonService } from './static-data/data-dragon-service'
import { registerIpc } from './ipc/register-ipc'

let mainWindow: BrowserWindow | null = null
let database: AppDatabase | null = null

// Keep the same data path across dev, portable, and installer builds.
// This preserves the existing scanned database after packaging/upgrades.
app.setPath('userData', join(app.getPath('appData'), 'lol-matchup-stats'))

const hasSingleInstanceLock = app.requestSingleInstanceLock()

function createWindow(): BrowserWindow {
  const window = new BrowserWindow({
    width: 1220,
    height: 900,
    minWidth: 920,
    minHeight: 680,
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })

  window.once('ready-to-show', () => window.show())

  window.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url)
    return { action: 'deny' }
  })

  if (process.env.ELECTRON_RENDERER_URL) {
    void window.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    void window.loadFile(join(__dirname, '../renderer/index.html'))
  }

  return window
}

if (!hasSingleInstanceLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.show()
    mainWindow.focus()
  })

  app.whenReady().then(async () => {
    app.setAppUserModelId('com.lolmatchupstats.desktop')

    const databasePath = join(
      app.getPath('userData'),
      'data',
      'lol-matchup.sqlite3'
    )

    database = new AppDatabase(databasePath)

    const applicationService = new ApplicationService(
      new TencentClientAdapter(),
      database,
      new RegionRepository(database.raw),
      new PlayerRepository(database.raw),
      new PlayerPreferencesRepository(database.raw),
      new MatchRepository(database.raw),
      new EligibilityRepository(database.raw),
      new MatchupStatsRepository(database.raw),
      new ScanStateRepository(database.raw),
      new DataDragonService()
    )

    registerIpc(applicationService)
    mainWindow = createWindow()

    await applicationService.refreshClient()

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        mainWindow = createWindow()
      }
    })
  })
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

app.on('before-quit', () => {
  database?.close()
  database = null
  mainWindow = null
})

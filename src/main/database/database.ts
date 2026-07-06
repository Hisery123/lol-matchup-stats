import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

import { runMigrations } from './migrations'

export class AppDatabase {
  readonly raw: DatabaseSync
  readonly schemaVersion: number

  constructor(readonly path: string) {
    mkdirSync(dirname(path), { recursive: true })

    this.raw = new DatabaseSync(path, {
      enableForeignKeyConstraints: true,
      timeout: 5000
    })

    this.raw.exec('PRAGMA journal_mode = WAL;')
    this.schemaVersion = runMigrations(this.raw)
  }

  transaction<T>(work: () => T): T {
    this.raw.exec('BEGIN IMMEDIATE;')
    try {
      const result = work()
      this.raw.exec('COMMIT;')
      return result
    } catch (error) {
      if (this.raw.isTransaction) {
        this.raw.exec('ROLLBACK;')
      }
      throw error
    }
  }

  close(): void {
    if (this.raw.isOpen) {
      this.raw.close()
    }
  }
}

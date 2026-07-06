import type { DatabaseSync } from 'node:sqlite'

export const LATEST_SCHEMA_VERSION = 5

interface Migration {
  version: number
  sql: string
}

const migrations: Migration[] = [
  {
    version: 1,
    sql: `
      CREATE TABLE IF NOT EXISTS regions (
        region_key TEXT PRIMARY KEY,
        region_name TEXT NOT NULL,
        first_seen_at TEXT NOT NULL,
        last_seen_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS player_profiles (
        id TEXT PRIMARY KEY,
        region_key TEXT NOT NULL REFERENCES regions(region_key) ON DELETE RESTRICT,
        exact_name_key TEXT NOT NULL,
        game_name TEXT NOT NULL,
        tag_line TEXT NOT NULL,
        puuid_candidate TEXT,
        summoner_id_candidate TEXT,
        account_id_candidate TEXT,
        profile_icon_id INTEGER,
        summoner_level INTEGER,
        first_seen_at TEXT NOT NULL,
        last_seen_at TEXT NOT NULL,
        UNIQUE(region_key, exact_name_key)
      );

      CREATE TABLE IF NOT EXISTS match_acquisition (
        region_key TEXT NOT NULL REFERENCES regions(region_key) ON DELETE RESTRICT,
        match_key_candidate TEXT NOT NULL,
        acquisition_state TEXT NOT NULL,
        source TEXT NOT NULL,
        attempt_count INTEGER NOT NULL DEFAULT 0,
        last_error_code TEXT,
        updated_at TEXT NOT NULL,
        PRIMARY KEY(region_key, match_key_candidate)
      );

      CREATE TABLE IF NOT EXISTS matches (
        match_key TEXT PRIMARY KEY,
        region_key TEXT NOT NULL REFERENCES regions(region_key) ON DELETE RESTRICT,
        game_id TEXT NOT NULL,
        queue_id INTEGER NOT NULL,
        fact_data_version INTEGER NOT NULL,
        game_creation INTEGER NOT NULL,
        game_duration INTEGER NOT NULL,
        game_version TEXT NOT NULL,
        inserted_at TEXT NOT NULL,
        UNIQUE(region_key, game_id)
      );

      CREATE TABLE IF NOT EXISTS participants (
        match_key TEXT NOT NULL REFERENCES matches(match_key) ON DELETE CASCADE,
        slot_index INTEGER NOT NULL,
        puuid TEXT NOT NULL,
        champion_id INTEGER NOT NULL,
        champion_name TEXT NOT NULL,
        team_id INTEGER NOT NULL,
        team_position TEXT NOT NULL,
        individual_position TEXT NOT NULL,
        win INTEGER NOT NULL CHECK(win IN (0, 1)),
        PRIMARY KEY(match_key, slot_index)
      );

      CREATE TABLE IF NOT EXISTS player_scan_state (
        id TEXT PRIMARY KEY,
        player_profile_id TEXT NOT NULL REFERENCES player_profiles(id) ON DELETE CASCADE,
        season_key TEXT NOT NULL,
        stage_key TEXT NOT NULL,
        status TEXT NOT NULL,
        history_checkpoint TEXT,
        completeness_reason TEXT,
        newest_checked_at TEXT,
        updated_at TEXT NOT NULL,
        UNIQUE(player_profile_id, season_key, stage_key)
      );

      CREATE TABLE IF NOT EXISTS player_match_discoveries (
        player_profile_id TEXT NOT NULL REFERENCES player_profiles(id) ON DELETE CASCADE,
        season_key TEXT NOT NULL,
        match_key_candidate TEXT NOT NULL,
        discovered_at TEXT NOT NULL,
        PRIMARY KEY(player_profile_id, season_key, match_key_candidate)
      );

      CREATE TABLE IF NOT EXISTS player_match_eligibility (
        player_profile_id TEXT NOT NULL REFERENCES player_profiles(id) ON DELETE CASCADE,
        match_key TEXT NOT NULL REFERENCES matches(match_key) ON DELETE CASCADE,
        rule_version INTEGER NOT NULL,
        state TEXT NOT NULL,
        exclusion_reason TEXT,
        computed_at TEXT NOT NULL,
        PRIMARY KEY(player_profile_id, match_key)
      );

      CREATE INDEX IF NOT EXISTS idx_player_profiles_region
        ON player_profiles(region_key);

      CREATE INDEX IF NOT EXISTS idx_matches_region_queue_creation
        ON matches(region_key, queue_id, game_creation DESC);

      CREATE INDEX IF NOT EXISTS idx_participants_puuid
        ON participants(puuid);
    `
  },
  {
    version: 2,
    sql: `
      ALTER TABLE matches ADD COLUMN game_start_timestamp INTEGER;
      ALTER TABLE matches ADD COLUMN game_end_timestamp INTEGER;
      ALTER TABLE matches ADD COLUMN end_of_game_result TEXT;
      ALTER TABLE matches ADD COLUMN potential_remake INTEGER NOT NULL DEFAULT 0
        CHECK(potential_remake IN (0, 1));

      ALTER TABLE participants RENAME TO participants_v1;

      CREATE TABLE participants (
        match_key TEXT NOT NULL REFERENCES matches(match_key) ON DELETE CASCADE,
        slot_index INTEGER NOT NULL,
        participant_id INTEGER,
        puuid TEXT NOT NULL,
        champion_id INTEGER NOT NULL,
        champion_name TEXT,
        team_id INTEGER NOT NULL,
        team_position TEXT,
        individual_position TEXT,
        win INTEGER NOT NULL CHECK(win IN (0, 1)),
        game_ended_in_early_surrender INTEGER
          CHECK(game_ended_in_early_surrender IN (0, 1) OR game_ended_in_early_surrender IS NULL),
        eligible_for_progression INTEGER
          CHECK(eligible_for_progression IN (0, 1) OR eligible_for_progression IS NULL),
        PRIMARY KEY(match_key, slot_index)
      );

      INSERT INTO participants(
        match_key,
        slot_index,
        participant_id,
        puuid,
        champion_id,
        champion_name,
        team_id,
        team_position,
        individual_position,
        win
      )
      SELECT
        match_key,
        slot_index,
        NULL,
        puuid,
        champion_id,
        champion_name,
        team_id,
        NULLIF(team_position, ''),
        NULLIF(individual_position, ''),
        win
      FROM participants_v1;

      DROP TABLE participants_v1;

      ALTER TABLE player_match_eligibility ADD COLUMN fact_data_version INTEGER NOT NULL DEFAULT 1;
      ALTER TABLE player_match_eligibility ADD COLUMN player_position TEXT;
      ALTER TABLE player_match_eligibility ADD COLUMN player_champion_id INTEGER;
      ALTER TABLE player_match_eligibility ADD COLUMN player_champion_name TEXT;
      ALTER TABLE player_match_eligibility ADD COLUMN player_won INTEGER
        CHECK(player_won IN (0, 1) OR player_won IS NULL);

      CREATE TABLE IF NOT EXISTS player_matchup_opponents (
        player_profile_id TEXT NOT NULL REFERENCES player_profiles(id) ON DELETE CASCADE,
        match_key TEXT NOT NULL REFERENCES matches(match_key) ON DELETE CASCADE,
        enemy_position TEXT NOT NULL,
        enemy_champion_id INTEGER NOT NULL,
        enemy_champion_name TEXT,
        enemy_puuid TEXT NOT NULL,
        PRIMARY KEY(player_profile_id, match_key, enemy_position)
      );

      CREATE INDEX IF NOT EXISTS idx_matchup_opponents_player
        ON player_matchup_opponents(player_profile_id, enemy_position);

      CREATE INDEX IF NOT EXISTS idx_eligibility_player_state
        ON player_match_eligibility(player_profile_id, state);
    `
  },
  {
    version: 3,
    sql: `
      ALTER TABLE matches ADD COLUMN season_id INTEGER;

      CREATE INDEX IF NOT EXISTS idx_matches_region_season_queue_creation
        ON matches(region_key, season_id, queue_id, game_creation DESC);

      CREATE INDEX IF NOT EXISTS idx_scan_state_player_updated
        ON player_scan_state(player_profile_id, updated_at DESC);

      CREATE INDEX IF NOT EXISTS idx_discoveries_player_season
        ON player_match_discoveries(player_profile_id, season_key);
    `
  },
  {
    version: 4,
    sql: `
      DELETE FROM match_acquisition
      WHERE last_error_code = 'SEASON_ID_INVALID';

      DELETE FROM player_match_discoveries
      WHERE season_key IN ('CURRENT_PENDING', 'SGP_SEASON_0');

      DELETE FROM player_scan_state
      WHERE season_key IN ('CURRENT_PENDING', 'SGP_SEASON_0');
    `
  },
  {
    version: 5,
    sql: `
      CREATE TABLE IF NOT EXISTS player_preferences (
        player_profile_id TEXT PRIMARY KEY
          REFERENCES player_profiles(id) ON DELETE CASCADE,
        ranked_scope TEXT NOT NULL DEFAULT 'SOLO_DUO'
          CHECK(ranked_scope IN ('SOLO_DUO', 'SOLO_DUO_AND_FLEX')),
        updated_at TEXT NOT NULL
      );
    `
  }

]

export function runMigrations(db: DatabaseSync): number {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      applied_at TEXT NOT NULL
    );
  `)

  const current =
    (
      db
        .prepare('SELECT MAX(version) AS version FROM schema_migrations')
        .get() as { version: number | null }
    ).version ?? 0

  for (const migration of migrations) {
    if (migration.version <= current) continue

    db.exec('BEGIN IMMEDIATE;')

    try {
      db.exec(migration.sql)
      db.prepare(
        'INSERT INTO schema_migrations(version, applied_at) VALUES (?, ?)'
      ).run(migration.version, new Date().toISOString())
      db.exec('COMMIT;')
    } catch (error) {
      if (db.isTransaction) {
        db.exec('ROLLBACK;')
      }
      throw error
    }
  }

  return LATEST_SCHEMA_VERSION
}

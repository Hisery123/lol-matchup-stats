function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function tryParseEmbeddedJson(value: unknown): unknown {
  if (isRecord(value) || Array.isArray(value)) return value
  if (typeof value !== 'string') return null

  const trimmed = value.trim()
  if (!trimmed) return null

  try {
    return JSON.parse(trimmed) as unknown
  } catch {
    return null
  }
}

export function unwrapGameEntry(game: unknown): unknown {
  if (!isRecord(game) || !Object.prototype.hasOwnProperty.call(game, 'json')) {
    return game
  }

  const decoded = tryParseEmbeddedJson(game.json)
  return decoded ?? game
}

export function extractGames(payload: unknown): readonly unknown[] {
  if (Array.isArray(payload)) return payload
  if (!isRecord(payload)) return []

  if (Array.isArray(payload.games)) return payload.games

  if (isRecord(payload.games) && Array.isArray(payload.games.games)) {
    return payload.games.games
  }

  if (Array.isArray(payload.matches)) return payload.matches

  return []
}

export function getQueueIdCandidate(game: unknown): number | null {
  const normalized = unwrapGameEntry(game)
  if (!isRecord(normalized)) return null

  const value = normalized.queueId ?? normalized.queueID
  if (typeof value === 'number' && Number.isInteger(value)) return value
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value)
    return Number.isInteger(parsed) ? parsed : null
  }

  return null
}

export function getSeasonIdCandidate(game: unknown): number | null {
  const normalized = unwrapGameEntry(game)
  if (!isRecord(normalized)) return null

  const value = normalized.seasonId ?? normalized.seasonID
  const parsed =
    typeof value === 'number' && Number.isInteger(value)
      ? value
      : typeof value === 'string' && value.trim()
        ? Number(value)
        : Number.NaN

  return Number.isInteger(parsed) && parsed > 0 ? parsed : null
}

export function getGameVersionCandidate(game: unknown): string | null {
  const normalized = unwrapGameEntry(game)
  if (!isRecord(normalized)) return null

  const value = normalized.gameVersion ?? normalized.version
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

export interface SeasonMarkerCandidate {
  key: string
  displayId: number
  source: 'SGP_SEASON_ID' | 'GAME_VERSION_MAJOR'
}

export function getSeasonMarkerCandidate(game: unknown): SeasonMarkerCandidate | null {
  const seasonId = getSeasonIdCandidate(game)
  if (seasonId !== null) {
    return {
      key: `SGP_SEASON_${seasonId}`,
      displayId: seasonId,
      source: 'SGP_SEASON_ID'
    }
  }

  const gameVersion = getGameVersionCandidate(game)
  if (!gameVersion) return null

  const majorMatch = gameVersion.match(/^(\d+)/)
  if (!majorMatch) return null

  const major = Number(majorMatch[1])
  if (!Number.isInteger(major) || major <= 0) return null

  return {
    key: `PATCH_MAJOR_${major}`,
    displayId: major,
    source: 'GAME_VERSION_MAJOR'
  }
}

export function getGameIdCandidate(game: unknown): string | null {
  const normalized = unwrapGameEntry(game)
  if (!isRecord(normalized)) return null

  const value = normalized.gameId ?? normalized.gameID ?? normalized.matchId ?? normalized.matchID
  if (typeof value === 'string' && value.trim()) return value.trim()
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  if (typeof value === 'bigint') return value.toString()
  return null
}

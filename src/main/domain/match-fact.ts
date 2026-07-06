import { unwrapGameEntry } from './match-history'

export const MATCH_FACT_DATA_VERSION = 3 as const
export const PLAYER_MATCH_ELIGIBILITY_RULE_VERSION = 1 as const

export const LOL_POSITIONS = ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'] as const
export type LolPosition = (typeof LOL_POSITIONS)[number]

export interface MatchFactParticipant {
  participantId: number | null
  puuid: string
  championId: number
  championName: string | null
  teamId: number
  teamPosition: LolPosition | null
  individualPosition: LolPosition | null
  win: boolean
  gameEndedInEarlySurrender: boolean | null
  eligibleForProgression: boolean | null
}

export interface MatchFact {
  factDataVersion: typeof MATCH_FACT_DATA_VERSION
  matchKey: string
  platformId: string
  gameId: string
  queueId: number
  seasonId: number | null
  gameCreationMs: number
  gameStartTimestampMs: number | null
  gameEndTimestampMs: number | null
  gameDurationSeconds: number
  gameVersion: string
  endOfGameResult: string | null
  participants: readonly MatchFactParticipant[]
  potentialRemake: boolean
}

export type MatchFactParseFailureCode =
  | 'PAYLOAD_NOT_OBJECT'
  | 'MATCH_ID_MISSING'
  | 'PLATFORM_ID_MISSING'
  | 'QUEUE_ID_INVALID'
  | 'GAME_CREATION_INVALID'
  | 'GAME_DURATION_INVALID'
  | 'GAME_VERSION_MISSING'
  | 'PARTICIPANT_COUNT_INVALID'
  | 'PARTICIPANT_INVALID'
  | 'PARTICIPANT_PUUID_DUPLICATE'
  | 'TEAM_SHAPE_INVALID'
  | 'RESULT_SHAPE_INVALID'
  | 'PLATFORM_ID_MISMATCH'

export interface MatchFactParseFailure {
  ok: false
  code: MatchFactParseFailureCode
  message: string
  gameIdCandidate: string | null
}

export interface MatchFactParseSuccess {
  ok: true
  fact: MatchFact
}

export type MatchFactParseResult = MatchFactParseSuccess | MatchFactParseFailure

export type PlayerMatchExclusionReason =
  | 'QUEUE_NOT_SUPPORTED_RANKED'
  | 'POTENTIAL_REMAKE'
  | 'TARGET_PARTICIPANT_NOT_UNIQUE'
  | 'TARGET_POSITION_MISSING'
  | 'POSITION_MATRIX_INVALID'
  | 'OPPONENT_NOT_UNIQUE'

export interface MatchupOpponent {
  enemyPosition: LolPosition
  enemyChampionId: number
  enemyChampionName: string | null
  enemyPuuid: string
}

export interface PlayerMatchEligibility {
  ruleVersion: typeof PLAYER_MATCH_ELIGIBILITY_RULE_VERSION
  factDataVersion: typeof MATCH_FACT_DATA_VERSION
  playerPuuid: string
  matchKey: string
  status: 'eligible' | 'excluded'
  exclusionReason: PlayerMatchExclusionReason | null
  playerPosition: LolPosition | null
  playerChampionId: number | null
  playerChampionName: string | null
  playerWon: boolean | null
  matchupOpponents: readonly MatchupOpponent[]
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function stringValue(value: unknown): string | null {
  if (typeof value === 'string' && value.trim()) return value.trim()
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  if (typeof value === 'bigint') return value.toString()
  return null
}

function numberValue(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value)
    if (Number.isFinite(parsed)) return parsed
  }
  return null
}

function integerValue(value: unknown): number | null {
  const parsed = numberValue(value)
  return parsed !== null && Number.isInteger(parsed) ? parsed : null
}

function booleanValue(value: unknown): boolean | null {
  if (typeof value === 'boolean') return value
  if (value === 1 || value === '1' || value === 'true') return true
  if (value === 0 || value === '0' || value === 'false') return false
  return null
}

function positionValue(value: unknown): LolPosition | null {
  const normalized = stringValue(value)?.toUpperCase() ?? null
  return normalized !== null && (LOL_POSITIONS as readonly string[]).includes(normalized)
    ? (normalized as LolPosition)
    : null
}

function firstString(record: Record<string, unknown>, keys: readonly string[]): string | null {
  for (const key of keys) {
    const value = stringValue(record[key])
    if (value !== null) return value
  }
  return null
}

function firstInteger(record: Record<string, unknown>, keys: readonly string[]): number | null {
  for (const key of keys) {
    const value = integerValue(record[key])
    if (value !== null) return value
  }
  return null
}

function firstNumber(record: Record<string, unknown>, keys: readonly string[]): number | null {
  for (const key of keys) {
    const value = numberValue(record[key])
    if (value !== null) return value
  }
  return null
}

function fail(
  code: MatchFactParseFailureCode,
  message: string,
  gameIdCandidate: string | null
): MatchFactParseFailure {
  return { ok: false, code, message, gameIdCandidate }
}

function parseParticipant(
  value: unknown,
  index: number,
  gameIdCandidate: string | null
): MatchFactParticipant | MatchFactParseFailure {
  if (!isRecord(value)) {
    return fail('PARTICIPANT_INVALID', `Participant ${index} is not an object.`, gameIdCandidate)
  }

  const puuid = firstString(value, ['puuid', 'PUUID', 'playerPuuid'])
  const championId = firstInteger(value, ['championId', 'championID'])
  const teamId = firstInteger(value, ['teamId', 'teamID'])
  const win = booleanValue(value.win)

  if (
    puuid === null ||
    championId === null ||
    championId <= 0 ||
    teamId === null ||
    win === null
  ) {
    return fail(
      'PARTICIPANT_INVALID',
      `Participant ${index} is missing a critical identity/champion/team/result field.`,
      gameIdCandidate
    )
  }

  return {
    participantId: firstInteger(value, ['participantId']),
    puuid,
    championId,
    championName: firstString(value, ['championName']),
    teamId,
    teamPosition: positionValue(value.teamPosition),
    individualPosition: positionValue(value.individualPosition),
    win,
    gameEndedInEarlySurrender: booleanValue(value.gameEndedInEarlySurrender),
    eligibleForProgression: booleanValue(value.eligibleForProgression)
  }
}

export function buildMatchKey(platformId: string, gameId: string): string {
  return `${platformId.trim().toUpperCase()}:${gameId.trim()}`
}

export function parseMatchFact(game: unknown): MatchFactParseResult {
  const normalized = unwrapGameEntry(game)
  if (!isRecord(normalized)) {
    return fail(
      'PAYLOAD_NOT_OBJECT',
      'Game payload is not an object after SGP envelope decoding.',
      null
    )
  }

  const gameId = firstString(normalized, ['gameId', 'gameID', 'matchId', 'matchID'])
  if (gameId === null) {
    return fail('MATCH_ID_MISSING', 'No stable game ID field was found.', null)
  }

  const platformId = firstString(normalized, ['platformId', 'platformID'])
  if (platformId === null) {
    return fail('PLATFORM_ID_MISSING', 'platformId is missing.', gameId)
  }

  const queueId = firstInteger(normalized, ['queueId', 'queueID'])
  if (queueId === null || queueId <= 0) {
    return fail('QUEUE_ID_INVALID', 'queueId is invalid.', gameId)
  }

  const rawSeasonId = firstInteger(normalized, ['seasonId', 'seasonID'])
  const seasonId = rawSeasonId !== null && rawSeasonId > 0 ? rawSeasonId : null

  const gameCreationMs = firstNumber(normalized, ['gameCreation', 'gameStartTimestamp'])
  if (gameCreationMs === null || gameCreationMs <= 0) {
    return fail('GAME_CREATION_INVALID', 'gameCreation/gameStartTimestamp is invalid.', gameId)
  }

  const gameDurationSeconds = firstNumber(normalized, ['gameDuration', 'gameLength'])
  if (gameDurationSeconds === null || gameDurationSeconds < 0) {
    return fail('GAME_DURATION_INVALID', 'gameDuration is invalid.', gameId)
  }

  const gameVersion = firstString(normalized, ['gameVersion'])
  if (gameVersion === null) {
    return fail('GAME_VERSION_MISSING', 'gameVersion is missing.', gameId)
  }

  const rawParticipants = Array.isArray(normalized.participants) ? normalized.participants : []
  if (rawParticipants.length !== 10) {
    return fail(
      'PARTICIPANT_COUNT_INVALID',
      `Expected 10 participants, observed ${rawParticipants.length}.`,
      gameId
    )
  }

  const participants: MatchFactParticipant[] = []
  for (const [index, rawParticipant] of rawParticipants.entries()) {
    const parsed = parseParticipant(rawParticipant, index, gameId)
    if ('ok' in parsed && parsed.ok === false) return parsed
    participants.push(parsed as MatchFactParticipant)
  }

  const puuidSet = new Set(participants.map((participant) => participant.puuid))
  if (puuidSet.size !== participants.length) {
    return fail('PARTICIPANT_PUUID_DUPLICATE', 'Participant PUUIDs are not unique.', gameId)
  }

  const teamCounts = new Map<number, number>()
  for (const participant of participants) {
    teamCounts.set(participant.teamId, (teamCounts.get(participant.teamId) ?? 0) + 1)
  }

  const teamSizes = [...teamCounts.values()].sort((left, right) => left - right)
  if (teamSizes.length !== 2 || teamSizes[0] !== 5 || teamSizes[1] !== 5) {
    return fail(
      'TEAM_SHAPE_INVALID',
      'Participants do not form exactly two 5-player teams.',
      gameId
    )
  }

  const winCount = participants.filter((participant) => participant.win).length
  if (winCount !== 5) {
    return fail(
      'RESULT_SHAPE_INVALID',
      `Expected five winners and five losers, observed ${winCount} winners.`,
      gameId
    )
  }

  return {
    ok: true,
    fact: {
      factDataVersion: MATCH_FACT_DATA_VERSION,
      matchKey: buildMatchKey(platformId, gameId),
      platformId: platformId.toUpperCase(),
      gameId,
      queueId,
      seasonId,
      gameCreationMs,
      gameStartTimestampMs: firstNumber(normalized, ['gameStartTimestamp']),
      gameEndTimestampMs: firstNumber(normalized, ['gameEndTimestamp']),
      gameDurationSeconds,
      gameVersion,
      endOfGameResult: firstString(normalized, ['endOfGameResult']),
      participants,
      potentialRemake: participants.some(
        (participant) => participant.gameEndedInEarlySurrender === true
      )
    }
  }
}

function excluded(
  fact: MatchFact,
  playerPuuid: string,
  reason: PlayerMatchExclusionReason,
  player?: MatchFactParticipant
): PlayerMatchEligibility {
  return {
    ruleVersion: PLAYER_MATCH_ELIGIBILITY_RULE_VERSION,
    factDataVersion: fact.factDataVersion,
    playerPuuid,
    matchKey: fact.matchKey,
    status: 'excluded',
    exclusionReason: reason,
    playerPosition: player?.teamPosition ?? null,
    playerChampionId: player?.championId ?? null,
    playerChampionName: player?.championName ?? null,
    playerWon: player?.win ?? null,
    matchupOpponents: []
  }
}

export function derivePlayerMatchEligibility(
  fact: MatchFact,
  playerPuuid: string
): PlayerMatchEligibility {
  if (fact.queueId !== 420 && fact.queueId !== 440) {
    return excluded(fact, playerPuuid, 'QUEUE_NOT_SUPPORTED_RANKED')
  }

  if (fact.potentialRemake) {
    return excluded(fact, playerPuuid, 'POTENTIAL_REMAKE')
  }

  const targetMatches = fact.participants.filter(
    (participant) => participant.puuid === playerPuuid
  )

  if (targetMatches.length !== 1) {
    return excluded(fact, playerPuuid, 'TARGET_PARTICIPANT_NOT_UNIQUE')
  }

  const player = targetMatches[0]
  if (!player || player.teamPosition === null) {
    return excluded(fact, playerPuuid, 'TARGET_POSITION_MISSING', player)
  }

  const teamIds = [...new Set(fact.participants.map((participant) => participant.teamId))]
  const positionMatrixValid = teamIds.every((teamId) =>
    LOL_POSITIONS.every(
      (position) =>
        fact.participants.filter(
          (participant) =>
            participant.teamId === teamId && participant.teamPosition === position
        ).length === 1
    )
  )

  if (!positionMatrixValid) {
    return excluded(fact, playerPuuid, 'POSITION_MATRIX_INVALID', player)
  }

  const requestedEnemyPositions: readonly LolPosition[] =
    player.teamPosition === 'BOTTOM'
      ? ['BOTTOM', 'UTILITY']
      : player.teamPosition === 'UTILITY'
        ? ['UTILITY', 'BOTTOM']
        : [player.teamPosition]

  const opponents: MatchupOpponent[] = []

  for (const enemyPosition of requestedEnemyPositions) {
    const matches = fact.participants.filter(
      (participant) =>
        participant.teamId !== player.teamId &&
        participant.teamPosition === enemyPosition
    )

    if (matches.length !== 1) {
      return excluded(fact, playerPuuid, 'OPPONENT_NOT_UNIQUE', player)
    }

    const enemy = matches[0]
    if (!enemy) {
      return excluded(fact, playerPuuid, 'OPPONENT_NOT_UNIQUE', player)
    }

    opponents.push({
      enemyPosition,
      enemyChampionId: enemy.championId,
      enemyChampionName: enemy.championName,
      enemyPuuid: enemy.puuid
    })
  }

  return {
    ruleVersion: PLAYER_MATCH_ELIGIBILITY_RULE_VERSION,
    factDataVersion: fact.factDataVersion,
    playerPuuid,
    matchKey: fact.matchKey,
    status: 'eligible',
    exclusionReason: null,
    playerPosition: player.teamPosition,
    playerChampionId: player.championId,
    playerChampionName: player.championName,
    playerWon: player.win,
    matchupOpponents: opponents
  }
}

export const RANKED_SCOPES = ['SOLO_DUO', 'SOLO_DUO_AND_FLEX'] as const
export type RankedScope = (typeof RANKED_SCOPES)[number]

export const SOLO_DUO_QUEUE_ID = 420 as const
export const FLEX_QUEUE_ID = 440 as const

export function queueIdsForRankedScope(scope: RankedScope): readonly number[] {
  return scope === 'SOLO_DUO_AND_FLEX'
    ? [SOLO_DUO_QUEUE_ID, FLEX_QUEUE_ID]
    : [SOLO_DUO_QUEUE_ID]
}

export function rankedScopeLabel(scope: RankedScope): string {
  return scope === 'SOLO_DUO_AND_FLEX' ? '单双排 + 灵活排位' : '仅单双排'
}

export function scanStageKeyForRankedScope(scope: RankedScope): string {
  return scope === 'SOLO_DUO_AND_FLEX'
    ? 'ALL__SOLO_DUO_AND_FLEX'
    : 'ALL__SOLO_DUO'
}

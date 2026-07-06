import https from 'node:https'

export class SgpRequestError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly statusCode: number | null = null
  ) {
    super(message)
    this.name = 'SgpRequestError'
  }
}

const K8S_SGP_PLATFORMS = new Set(['HN1', 'HN10', 'BGP2'])

export function getTencentSgpHostname(platformId: string): string {
  const normalized = platformId.trim().toUpperCase()

  if (!normalized) {
    throw new SgpRequestError('Tencent SGP platform ID must not be empty.', 'PLATFORM_EMPTY')
  }

  const lower = normalized.toLowerCase()
  return K8S_SGP_PLATFORMS.has(normalized)
    ? `${lower}-k8s-sgp.lol.qq.com`
    : `${lower}-sgp.lol.qq.com`
}

function buildMatchHistoryPath(puuid: string, startIndex: number, count: number): string {
  if (!puuid.trim()) {
    throw new SgpRequestError('PUUID must not be empty.', 'PUUID_EMPTY')
  }

  if (!Number.isInteger(startIndex) || startIndex < 0) {
    throw new SgpRequestError(
      'SGP startIndex must be a non-negative integer.',
      'START_INDEX_INVALID'
    )
  }

  if (!Number.isInteger(count) || count <= 0) {
    throw new SgpRequestError('SGP count must be a positive integer.', 'COUNT_INVALID')
  }

  const query = new URLSearchParams({
    startIndex: String(startIndex),
    count: String(count)
  })

  return `/match-history-query/v1/products/lol/player/${encodeURIComponent(puuid)}/SUMMARY?${query.toString()}`
}

export async function sgpGetMatchHistoryPage(
  platformId: string,
  accessToken: string,
  puuid: string,
  startIndex: number,
  count: number
): Promise<unknown> {
  const hostname = getTencentSgpHostname(platformId)
  const path = buildMatchHistoryPath(puuid, startIndex, count)

  if (!accessToken.trim()) {
    throw new SgpRequestError('Tencent SGP access token must not be empty.', 'TOKEN_EMPTY')
  }

  return await new Promise((resolve, reject) => {
    const request = https.request(
      {
        protocol: 'https:',
        hostname,
        port: 21019,
        path,
        method: 'GET',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: 'application/json'
        },
        timeout: 15000
      },
      (response) => {
        const chunks: Buffer[] = []

        response.on('data', (chunk: Buffer) => chunks.push(chunk))
        response.on('end', () => {
          const body = Buffer.concat(chunks).toString('utf8')
          const status = response.statusCode ?? 0

          if (status < 200 || status >= 300) {
            reject(
              new SgpRequestError(
                `Tencent SGP GET failed with HTTP ${status}.`,
                `HTTP_${status || 'UNKNOWN'}`,
                status
              )
            )
            return
          }

          try {
            resolve(body.length > 0 ? (JSON.parse(body) as unknown) : null)
          } catch {
            reject(
              new SgpRequestError(
                'Tencent SGP GET returned invalid JSON.',
                'INVALID_JSON',
                status
              )
            )
          }
        })
      }
    )

    request.on('timeout', () => {
      request.destroy(new SgpRequestError('Tencent SGP request timed out.', 'TIMEOUT'))
    })

    request.on('error', (error) => {
      if (error instanceof SgpRequestError) {
        reject(error)
        return
      }

      reject(
        new SgpRequestError(
          error instanceof Error ? error.message : 'Tencent SGP request failed.',
          'NETWORK_ERROR'
        )
      )
    })

    request.end()
  })
}

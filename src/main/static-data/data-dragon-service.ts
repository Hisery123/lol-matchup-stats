import https from 'node:https'

import type {
  ChampionStaticData,
  StaticDataSnapshot
} from '../../shared/contracts'

const VERSIONS_URL = 'https://ddragon.leagueoflegends.com/api/versions.json'
const CDN_BASE = 'https://ddragon.leagueoflegends.com/cdn'
const DEFAULT_LOCALE = 'zh_CN'
const REQUEST_TIMEOUT_MS = 12000

interface ChampionPayloadEntry {
  id: string
  key: string
  name: string
  image?: {
    full?: string
  }
}

interface ChampionPayload {
  data?: Record<string, ChampionPayloadEntry>
}

function getJson(url: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const request = https.get(
      url,
      {
        headers: {
          Accept: 'application/json',
          'User-Agent': 'lol-matchup-stats/0.7.0'
        }
      },
      (response) => {
        const chunks: Buffer[] = []
        response.on('data', (chunk: Buffer) => chunks.push(chunk))
        response.on('end', () => {
          const status = response.statusCode ?? 0
          const body = Buffer.concat(chunks).toString('utf8')

          if (status < 200 || status >= 300) {
            reject(new Error(`Data Dragon HTTP ${status}`))
            return
          }

          try {
            resolve(JSON.parse(body) as unknown)
          } catch {
            reject(new Error('Data Dragon 返回了无法解析的 JSON。'))
          }
        })
      }
    )

    request.setTimeout(REQUEST_TIMEOUT_MS, () => {
      request.destroy(new Error('Data Dragon 请求超时。'))
    })

    request.on('error', reject)
  })
}

function normalizeVersions(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  return raw.filter((value): value is string => typeof value === 'string' && value.length > 0)
}

function normalizeChampions(raw: unknown, version: string): ChampionStaticData[] {
  if (typeof raw !== 'object' || raw === null) return []
  const data = (raw as ChampionPayload).data
  if (typeof data !== 'object' || data === null) return []

  const champions: ChampionStaticData[] = []

  for (const entry of Object.values(data)) {
    const championId = Number(entry.key)
    const imageFile = entry.image?.full

    if (
      !Number.isInteger(championId) ||
      championId <= 0 ||
      typeof entry.id !== 'string' ||
      !entry.id ||
      typeof entry.name !== 'string' ||
      !entry.name ||
      typeof imageFile !== 'string' ||
      !imageFile
    ) {
      continue
    }

    champions.push({
      championId,
      ddragonId: entry.id,
      name: entry.name,
      imageUrl: `${CDN_BASE}/${encodeURIComponent(version)}/img/champion/${encodeURIComponent(imageFile)}`
    })
  }

  champions.sort((left, right) => left.championId - right.championId)
  return champions
}

export class DataDragonService {
  async load(locale = DEFAULT_LOCALE): Promise<StaticDataSnapshot> {
    try {
      const versions = normalizeVersions(await getJson(VERSIONS_URL))
      const version = versions[0]

      if (!version) {
        throw new Error('Data Dragon 版本列表为空。')
      }

      const championUrl = `${CDN_BASE}/${encodeURIComponent(version)}/data/${encodeURIComponent(locale)}/champion.json`
      const champions = normalizeChampions(await getJson(championUrl), version)

      if (champions.length === 0) {
        throw new Error('Data Dragon 英雄数据为空。')
      }

      return {
        status: 'READY',
        version,
        locale,
        championCount: champions.length,
        champions,
        profileIconBaseUrl: `${CDN_BASE}/${encodeURIComponent(version)}/img/profileicon`,
        message: `Data Dragon ${version} · ${locale} · ${champions.length} 名英雄`
      }
    } catch (error) {
      return {
        status: 'ERROR',
        version: null,
        locale,
        championCount: 0,
        champions: [],
        profileIconBaseUrl: null,
        message:
          error instanceof Error
            ? `Data Dragon 加载失败：${error.message}`
            : 'Data Dragon 加载失败。'
      }
    }
  }
}

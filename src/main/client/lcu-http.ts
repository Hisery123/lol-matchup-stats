import https from 'node:https'
import type { TencentClientSession } from './types'

export class LcuRequestError extends Error {
  constructor(message: string, readonly code: string) {
    super(message)
    this.name = 'LcuRequestError'
  }
}

export async function lcuGetJson(session: TencentClientSession, path: string, timeoutMs = 5000): Promise<unknown> {
  if (!path.startsWith('/')) throw new LcuRequestError('LCU path must start with "/"', 'INVALID_PATH')
  return await new Promise((resolve, reject) => {
    const auth = Buffer.from(`riot:${session.remotingAuthToken}`, 'utf8').toString('base64')
    const request = https.request({
      hostname: '127.0.0.1', port: session.appPort, path, method: 'GET', rejectUnauthorized: false,
      headers: { Accept: 'application/json', Authorization: `Basic ${auth}` }
    }, (response) => {
      const chunks: Buffer[] = []
      response.on('data', (chunk: Buffer) => chunks.push(chunk))
      response.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8')
        const statusCode = response.statusCode ?? 0
        if (statusCode < 200 || statusCode >= 300) {
          reject(new LcuRequestError(`LCU GET failed with HTTP ${statusCode}`, `HTTP_${statusCode || 'UNKNOWN'}`)); return
        }
        try { resolve(body.length ? JSON.parse(body) : null) }
        catch { reject(new LcuRequestError('LCU response was not valid JSON', 'INVALID_JSON')) }
      })
    })
    request.setTimeout(timeoutMs, () => request.destroy(new LcuRequestError('LCU request timed out', 'TIMEOUT')))
    request.on('error', (error) => reject(error instanceof LcuRequestError ? error : new LcuRequestError(error.message, 'NETWORK_ERROR')))
    request.end()
  })
}

import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

import type { TencentClientSession } from './types'

const execFileAsync = promisify(execFile)

interface ProcessRecord {
  ProcessId?: number
  CommandLine?: string | null
}

export class ClientDiscoveryError extends Error {
  constructor(
    message: string,
    readonly code: string
  ) {
    super(message)
    this.name = 'ClientDiscoveryError'
  }
}

function extractFlag(commandLine: string, flagName: string): string | undefined {
  const escaped = flagName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

  // Tencent LeagueClientUx commonly wraps each argument as:
  //   "--app-port=12345"
  // The v0.1.1 parser forgot the optional quote before --flag, so the formal app
  // could see LeagueClientUx.exe but failed to parse every session argument.
  // Keep support for both quoted/unquoted and equals/space forms.
  const pattern = new RegExp(
    `(?:^|\\s)"?--${escaped}(?:=|\\s+)(?:"([^"]*)"|'([^']*)'|([^"\\s]+))"?`,
    'i'
  )

  const match = commandLine.match(pattern)
  return match?.[1] ?? match?.[2] ?? match?.[3]
}

function normalizeProcessPayload(payload: unknown): ProcessRecord[] {
  if (Array.isArray(payload)) {
    return payload.filter(
      (item): item is ProcessRecord => typeof item === 'object' && item !== null
    )
  }

  if (typeof payload === 'object' && payload !== null) {
    return [payload as ProcessRecord]
  }

  return []
}

export async function discoverTencentClientSession(): Promise<TencentClientSession | null> {
  if (process.platform !== 'win32') {
    return null
  }

  const script = [
    '$rows = Get-CimInstance Win32_Process -Filter "Name=\'LeagueClientUx.exe\'" |',
    '  Select-Object ProcessId, CommandLine;',
    'if ($null -eq $rows) { exit 3 };',
    '$rows | ConvertTo-Json -Compress -Depth 3'
  ].join(' ')

  let stdout: string

  try {
    const result = await execFileAsync(
      'powershell.exe',
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script],
      {
        windowsHide: true,
        timeout: 8000,
        maxBuffer: 1024 * 1024
      }
    )
    stdout = result.stdout.trim()
  } catch (error) {
    const code = (error as { code?: string | number }).code

    if (String(code) === '3') {
      return null
    }

    throw new ClientDiscoveryError(
      '读取 LeagueClientUx.exe 进程失败。',
      'PROCESS_QUERY_FAILED'
    )
  }

  if (!stdout) {
    throw new ClientDiscoveryError(
      '发现 LeagueClientUx.exe，但 PowerShell 没有返回进程数据。',
      'PROCESS_DATA_EMPTY'
    )
  }

  let records: ProcessRecord[]
  try {
    records = normalizeProcessPayload(JSON.parse(stdout) as unknown)
  } catch {
    throw new ClientDiscoveryError(
      'PowerShell 返回的进程数据不是有效 JSON。',
      'PROCESS_JSON_INVALID'
    )
  }

  const failures: string[] = []

  for (const record of records) {
    if (!record.ProcessId) {
      failures.push('发现一个 LeagueClientUx.exe，但缺少 PID。')
      continue
    }

    if (!record.CommandLine) {
      failures.push(`PID ${record.ProcessId} 的命令行不可读。`)
      continue
    }

    const commandLine = record.CommandLine
    const appPortRaw = extractFlag(commandLine, 'app-port')
    const token = extractFlag(commandLine, 'remoting-auth-token')
    const region = extractFlag(commandLine, 'region')
    const platformId = extractFlag(commandLine, 'rso_platform_id')
    const tencentLocation =
      extractFlag(commandLine, 't.location') ?? extractFlag(commandLine, 'tencent-location')

    const appPort = Number(appPortRaw)

    const missing: string[] = []
    if (!Number.isInteger(appPort) || appPort <= 0 || appPort > 65535) missing.push('app-port')
    if (!token) missing.push('remoting-auth-token')
    if (!region) missing.push('region')
    if (!platformId) missing.push('rso_platform_id')

    if (missing.length > 0) {
      failures.push(`PID ${record.ProcessId} 缺少或无法解析：${missing.join(', ')}。`)
      continue
    }

    if (!token || !region || !platformId) {
      failures.push(`PID ${record.ProcessId} 的关键会话字段在校验后仍为空。`)
      continue
    }

    if (region.toUpperCase() !== 'TENCENT') {
      failures.push(`PID ${record.ProcessId} 的 region=${region}，不是 TENCENT。`)
      continue
    }

    return {
      processId: record.ProcessId,
      appPort,
      remotingAuthToken: token,
      region: region.toUpperCase(),
      platformId: platformId.toUpperCase(),
      ...(tencentLocation ? { tencentLocation } : {})
    }
  }

  throw new ClientDiscoveryError(
    `发现 LeagueClientUx.exe，但没有解析出可用国服会话。${failures.length ? ` ${failures.join(' ')}` : ''}`,
    'SESSION_ARGUMENTS_INVALID'
  )
}

export const __testOnly = {
  extractFlag
}

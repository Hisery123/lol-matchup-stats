import { createHash } from 'node:crypto'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const releaseDir = fileURLToPath(new URL('../release/', import.meta.url))
const entries = await readdir(releaseDir, { withFileTypes: true })
const exeFiles = entries
  .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith('.exe'))
  .map((entry) => entry.name)
  .sort()

const lines = []
for (const fileName of exeFiles) {
  const bytes = await readFile(join(releaseDir, fileName))
  const hash = createHash('sha256').update(bytes).digest('hex')
  lines.push(`${hash}  ${basename(fileName)}`)
}

await writeFile(join(releaseDir, 'SHA256SUMS.txt'), `${lines.join('\n')}\n`, 'utf8')
console.log(`[release] wrote SHA256SUMS.txt for ${lines.length} executable(s)`)

import { rm } from 'node:fs/promises'

await rm(new URL('../release/', import.meta.url), {
  recursive: true,
  force: true
})

console.log('[release] cleaned')

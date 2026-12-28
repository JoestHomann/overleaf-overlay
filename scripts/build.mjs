import { build } from 'esbuild'
import { cp, mkdir, rm } from 'node:fs/promises'

await rm('dist', { recursive: true, force: true })
await mkdir('dist')
const options = { outdir: 'dist', bundle: true, target: 'chrome111' }
await build({
  ...options,
  entryPoints: ['src/background.ts'],
  format: 'esm',
  external: ['fs'], // only reached when Harper runs in Node
})
await build({
  ...options,
  entryPoints: ['src/bridge.ts', 'src/editor.ts'],
  // These run as plain scripts. Without a function around them, their
  // variables would become globals of Overleaf's page and break it.
  format: 'iife',
})
await cp('static', 'dist', { recursive: true })
await cp(
  'node_modules/harper.js/dist/harper_wasm_slim_bg.wasm',
  'dist/harper.wasm'
)
await cp('node_modules/harper.js/LICENSE', 'dist/HARPER-LICENSE.txt')

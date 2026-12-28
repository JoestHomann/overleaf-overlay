import { build } from 'esbuild'
import { cp, mkdir, rm } from 'node:fs/promises'

await rm('dist', { recursive: true, force: true })
await mkdir('dist')
await build({
  entryPoints: ['src/background.ts', 'src/bridge.ts', 'src/editor.ts'],
  outdir: 'dist',
  bundle: true,
  format: 'esm',
  target: 'chrome111',
  external: ['fs'], // only reached when Harper runs in Node
})
await cp('static', 'dist', { recursive: true })
await cp(
  'node_modules/harper.js/dist/harper_wasm_slim_bg.wasm',
  'dist/harper.wasm'
)
await cp('node_modules/harper.js/LICENSE', 'dist/HARPER-LICENSE.txt')

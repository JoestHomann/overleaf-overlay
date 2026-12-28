/** Loads the built extension in Chromium and checks the marks it draws. */
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { build } from 'esbuild'
import { chromium } from 'playwright'

const here = import.meta.dirname
const extension = resolve(here, '../../dist')
const sample = await readFile(join(here, 'sample.tex'), 'utf8')
const bundle = await build({
  entryPoints: [join(here, 'editor-page.ts')],
  bundle: true,
  write: false,
})
const html = `<!doctype html><meta charset="utf-8"><title>Editor</title>
<style>body{font:16px sans-serif;margin:24px;max-width:800px}</style>
<body>
<script type="text/plain" id="source">${sample}</script>
<script>${bundle.outputFiles[0].text.replaceAll('</script', '<\\/script')}</script>`

const profile = await mkdtemp(join(tmpdir(), 'overleaf-overlay-'))
const context = await chromium.launchPersistentContext(profile, {
  channel: 'chromium',
  executablePath: process.env.CHROMIUM_PATH || undefined,
  args: [
    `--disable-extensions-except=${extension}`,
    `--load-extension=${extension}`,
  ],
})
try {
  await context.route('https://www.overleaf.com/**', route =>
    route.fulfill({
      contentType: 'text/html',
      body: html,
      // The kind of policy that would stop a checker inside the page.
      headers: { 'content-security-policy': "script-src 'unsafe-inline'" },
    })
  )
  for (const worker of context.serviceWorkers()) {
    worker.on('console', message => console.log('background:', message.text()))
  }
  const page = await context.newPage()
  page.on('console', message => console.log('page:', message.text()))
  page.on('pageerror', error => console.log('page error:', error.message))
  const marks = () =>
    page.$$eval('.oo-mark', nodes => nodes.map(node => node.textContent))

  await page.goto('https://www.overleaf.com/project/test')
  await page.waitForSelector('.oo-mark', { timeout: 30_000 })
  const found = await marks()
  console.log('marked:', found)
  for (const word of ['are are', 'recieve', 'teh', 'an', 'a', 'could of', 'dont']) {
    assert.ok(found.includes(word), `"${word}" should be marked`)
  }
  assert.equal(found.filter(word => word === 'recieve').length, 1)
  assert.equal(found.filter(word => word === 'teh').length, 1)
  if (process.env.SCREENSHOT) await page.screenshot({ path: process.env.SCREENSHOT })

  // Editing removes the mark at once, and new mistakes are found.
  await page.evaluate(() => {
    const { view } = window
    const text = view.state.doc.toString()
    const from = text.indexOf('recieve many')
    view.dispatch({ changes: { from, to: from + 7, insert: 'receive' } })
    const end = view.state.doc.toString().indexOf('\\end{document}')
    view.dispatch({ changes: { from: end, insert: '\nWe definately agree.\n' } })
  })
  assert.ok(!(await marks()).includes('recieve'))
  await page.waitForFunction(() =>
    [...document.querySelectorAll('.oo-mark')].some(
      node => node.textContent === 'definately'
    )
  )
  assert.ok(!(await marks()).includes('recieve'))

  // The document itself is never changed by marking.
  assert.ok((await page.evaluate(() => window.view.state.doc.toString())).includes('teh \\textbf'))

  await page.goto('https://www.overleaf.com/project/test?language=BibTeX')
  await page.waitForTimeout(3000)
  assert.deepEqual(await marks(), [])
  console.log('Browser test passed.')
} finally {
  await context.close()
  await rm(profile, { recursive: true, force: true })
}

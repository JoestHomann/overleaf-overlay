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
<script>
  // Runs after the extension's scripts, so compare with an untouched window.
  const frame = document.createElement('iframe')
  document.documentElement.append(frame)
  const clean = new Set(Object.getOwnPropertyNames(frame.contentWindow))
  window.addedGlobals = Object.getOwnPropertyNames(window).filter(
    name => !clean.has(name) && !/^\\d+$/.test(name)
  )
  frame.remove()
</script>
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

  // The page's own globals stay as they are. A stray `CSS` variable once
  // broke Overleaf's PDF preview.
  assert.deepEqual(await page.evaluate(() => window.addedGlobals), [])
  assert.ok(await page.evaluate(() => CSS.supports('color', 'red')))

  // Clicking a mark shows the suggestion, and Apply changes the text.
  const popup = page.locator('.oo-popup')
  const button = name => popup.getByRole('button', { name, exact: true })
  const mark = text => page.locator('.oo-mark', { hasText: new RegExp(`^${text}$`) })
  const text = () => page.evaluate(() => window.view.state.doc.toString())
  const original = await text()

  await mark('recieve').click()
  await button('receive').waitFor()
  if (process.env.SCREENSHOT) {
    await page.screenshot({ path: process.env.SCREENSHOT.replace('.png', '-popup.png') })
  }
  assert.equal(await text(), original, 'opening the box changes nothing')
  await page.keyboard.press('Escape')
  assert.equal(await popup.count(), 0)

  await mark('recieve').click()
  await button('Apply').click()
  assert.equal(await text(), original.replace('We recieve', 'We receive'))
  assert.equal(await popup.count(), 0)
  await page.evaluate(() => window.undo())
  assert.equal(await text(), original, 'one undo takes it back')
  await mark('recieve').waitFor()

  await mark('are are').click()
  await button('Apply').click()
  assert.match(await text(), /Cats are popular pets/)
  await page.evaluate(() => window.undo())

  // A click elsewhere closes the box.
  await mark('dont').click()
  await popup.waitFor()
  await page.locator('.cm-line').first().click()
  assert.equal(await popup.count(), 0)

  // The box follows its mark when somebody else edits, and closes with it.
  await mark('dont').click()
  const before = await popup.boundingBox()
  await page.evaluate(() => window.view.dispatch({ changes: { from: 0, insert: '% new line\n' } }))
  await page.waitForTimeout(200)
  assert.ok((await popup.boundingBox()).y > before.y)
  await page.evaluate(() => {
    const from = window.view.state.doc.toString().indexOf('dont')
    window.view.dispatch({ changes: { from, to: from + 4 } })
  })
  assert.equal(await popup.count(), 0)
  await page.evaluate(() => window.undo())

  // Ignored words stay ignored after a reload, unless that is undone.
  await mark('teh').click()
  await button('Ignore').click()
  await page.waitForFunction(() =>
    [...document.querySelectorAll('.oo-mark')].every(n => n.textContent !== 'teh')
  )
  await button('Undo').click()
  await mark('teh').waitFor()
  await mark('teh').click()
  await button('Ignore').click()
  await mark('an').click()
  await button('Ignore').click()
  await page.waitForTimeout(300)
  await page.reload()
  await mark('recieve').waitFor()
  const afterReload = await marks()
  assert.ok(!afterReload.includes('teh') && !afterReload.includes('an'))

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
  assert.ok((await text()).includes('teh \\textbf'))

  await page.goto('https://www.overleaf.com/project/test?language=BibTeX')
  await page.waitForTimeout(3000)
  assert.deepEqual(await marks(), [])
  console.log('Browser test passed.')
} finally {
  await context.close()
  await rm(profile, { recursive: true, force: true })
}

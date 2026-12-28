/** Renders design/icon.svg to the sizes that Chrome needs. */
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright'

const svg = await readFile('design/icon.svg', 'utf8')
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || undefined,
})
const page = await browser.newPage()
for (const size of [16, 32, 48, 128]) {
  await page.setViewportSize({ width: size, height: size })
  await page.setContent(
    `<style>body{margin:0}svg{display:block;width:${size}px}</style>${svg}`
  )
  await page.screenshot({
    path: `static/icons/${size}.png`,
    omitBackground: true,
  })
}
await browser.close()

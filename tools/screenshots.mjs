// Run after npm run build. A fresh browser context only opens the synthetic pair.
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright'
import { preview } from 'vite'
import { launchOptions } from './browser.mjs'

const root = resolve(import.meta.dirname, '..')
const output = join(root, 'docs/img')
const sample = ext => join(root, 'fixtures/synth/extended.' + ext)
const server = await preview({
  root, configFile: false, preview: { host: '127.0.0.1', port: 0, strictPort: false },
})
let browser
try {
  browser = await chromium.launch({ ...launchOptions, args: ['--mute-audio'] })
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 }, locale: 'en-US', reducedMotion: 'reduce',
  })
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  await page.addInitScript(() => {
    HTMLMediaElement.prototype.play = () => { throw Error('Unexpected playback') }
  })
  await page.goto(server.resolvedUrls.local[0])
  await page.locator('.lang').click()
  await page.locator('html[lang="en"]').waitFor()
  await page.locator('#pair').setInputFiles([sample('diar2.json'), sample('wav')])
  await page.locator('#actor').fill('QA')
  await page.locator('#journal').click()
  await page.locator('#journal-file').setInputFiles(sample('journal.jsonl'))
  await page.getByText('Import verified.', { exact: true }).waitFor()
  await page.locator('dialog[open] .dialogtitle button').click()
  await page.locator('[data-hint="1"]').click()
  await page.locator('.wave canvas').first().waitFor({ state: 'attached' })
  await page.evaluate(() => document.fonts.ready)
  mkdirSync(output, { recursive: true })
  async function capture(name, target) {
    await page.mouse.move(0, 0)
    const png = await target.screenshot({ animations: 'disabled', caret: 'hide' })
    assert.deepEqual(errors, [])
    assert.ok(png.length <= 300000, name + ' exceeds 300 KB')
    writeFileSync(join(output, name), png)
    console.log(name, png.length, 'bytes')
  }
  await capture('review.png', page)
  await page.locator('#audio-check').click()
  const dialog = page.locator('dialog.audio-dialog[open]')
  await dialog.locator('#hear:enabled').waitFor()
  await dialog.locator('svg[role="img"] path[d]:not([d=""])').waitFor({ state: 'attached' })
  await capture('audio-review.png', dialog)
} finally {
  await browser?.close()
  await server.close()
}

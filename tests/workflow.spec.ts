import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { strFromU8, unzipSync } from 'fflate'
import { decode, verify } from '../src/journal.ts'

const fixture = (suffix: string) => fileURLToPath(new URL('../fixtures/synth/synth.' + suffix, import.meta.url))
const sha = (suffix: string) => createHash('sha256').update(readFileSync(fixture(suffix))).digest('hex')
const { samples, rate } = JSON.parse(readFileSync(new URL('../fixtures/synth/clips/clips.json', import.meta.url), 'utf8')).examples.synth

test('P6 · correct two speakers, protect a name, resume, export and retain competing journals', async ({
  page, context, baseURL,
}, info) => {
  const unexpected: string[] = []
  const errors: string[] = []
  let loading = true
  page.on('pageerror', err => errors.push(err.message))
  page.on('websocket', ws => unexpected.push(ws.url()))
  await context.route(/^https?:\/\//i, route => {
    const req = route.request()
    const url = new URL(req.url())
    if (loading && url.origin === baseURL && req.method() === 'GET') return route.continue()
    unexpected.push(req.method() + ' ' + req.url())
    return route.abort()
  })
  const current = (id: number) => page.locator(`button[data-hint="${id}"][aria-current="true"]`)
  await page.goto('/')
  const count = JSON.parse(readFileSync(fixture('diar2.json'), 'utf8')).hoerliste.length
  await expect(page.locator('#demo')).toContainText(`${samples / rate} Sekunden · ${count} Hinweise`)
  await page.locator('.lang').click()
  await expect(page.locator('#demo')).toContainText(`${samples / rate} seconds · ${count} flags`)
  await page.locator('.lang').click()
  await page.locator('#demo').click()
  await expect(page.locator('#actor')).toBeVisible()
  loading = false
  await page.locator('#actor').fill('QA')
  await page.locator('#role-confirm').click()
  await expect(current(0)).toBeVisible()
  await page.locator('#confirm').click()
  await expect(current(1)).toBeVisible()
  await page.locator('[data-word="w:7"]').click()
  await page.locator('#split').click()
  await page.locator('#split-speaker').selectOption({ value: 'Interviewer' })
  await page.locator('#apply-split').click()
  await expect(current(2)).toBeVisible()
  await page.locator('#defer').click()
  await expect(current(3)).toBeVisible()
  await page.locator('[data-word="w:13"]').click()
  await page.locator('#protect').click()
  await page.locator('#protect-end').selectOption({ value: 'w:14' })
  await page.locator('#apply-protect').click()
  await page.locator('#accept-all').click()
  await expect(page.locator('#accept-all')).toBeHidden()
  expect(unexpected).toEqual([])

  // A full reload may request the app bundle and the built-in pair again.
  loading = true
  await page.reload()
  await expect(current(2)).toBeVisible()
  loading = false
  await page.locator('#export').click()
  const preview = await page.locator('#preview').textContent()
  const pending = page.waitForEvent('download')
  await page.locator('#download').click()
  const download = await pending
  expect(download.suggestedFilename()).toBe('synth.tapetwin.zip')
  const archive = info.outputPath('synth.tapetwin.zip')
  await download.saveAs(archive)
  const files = unzipSync(readFileSync(archive))
  expect(Object.keys(files).sort()).toEqual([
    'arbeitsfassung/synth.diar2.json', 'geschuetzt/transkript.qda.txt', 'geschuetzt/transkript.srt',
    'geschuetzt/transkript.tei.xml', 'geschuetzt/transkript.txt', 'geschuetzt/transkript.vtt',
    'synth.ersetzungen.json',
    'synth.tapetwin.journal.jsonl', 'synth.tapetwin.seal.json',
  ])
  const lines = decode(strFromU8(files['synth.tapetwin.journal.jsonl']))
  const seal = JSON.parse(strFromU8(files['synth.tapetwin.seal.json']))
  verify(lines, sha('diar2.json'), sha('wav'), seal)
  expect(lines.slice(1).map(l => l.action)).toEqual([
    'rolle_geprueft', 'hinweis_entschieden', 'satz_teilen', 'satz_sprecher',
    'hinweis_entschieden', 'schutz_setzen', 'schutz_bestaetigen',
  ])
  expect(lines.slice(1).every(l => l.actor === 'QA')).toBe(true)
  expect(lines[2]).toMatchObject({ target: 'h:0', after: { status: 'confirmed' } })
  expect(lines[5]).toMatchObject({ target: 'h:2', after: { status: 'deferred' } })
  const working = JSON.parse(strFromU8(files['arbeitsfassung/synth.diar2.json']))
  expect(working.correction).toMatchObject({ lastHash: seal.lastHash, open: 2 })
  expect(working.sentences[2]).toMatchObject({ text: 'War das vor dem Umbau?', speaker: 'Interviewer' })
  const text = strFromU8(files['geschuetzt/transkript.txt'])
  expect(text).toBe(preview)
  expect(text).not.toMatch(/henrike|wallbrunn/i)
  expect(text.match(/\[Person 1\]/g)).toHaveLength(2)

  await page.keyboard.press('Escape')
  await page.locator('#journal').click()
  await page.locator('#journal-file').setInputFiles(fixture('journal.jsonl'))
  await expect(page.locator('#conflict')).toBeVisible()
  await expect(page.locator('[data-branch]')).toHaveCount(2)
  const other = JSON.parse(readFileSync(fixture('seal.json'), 'utf8'))
  expect(other.lastHash).not.toBe(seal.lastHash)
  await expect(page.locator(`[data-branch="${seal.lastHash}"]`)).toBeDisabled()
  await expect(page.locator(`[data-branch="${other.lastHash}"]`)).toBeEnabled()
  expect(unexpected).toEqual([])
  expect(errors).toEqual([])
  console.log('P6 · 7 decisions, 9 files, 2 branches, 0 network requests after load')
  console.log(archive)
})

test('F10 · a second tab can inspect the same pair but cannot write', async ({ page, context, baseURL }) => {
  await context.route(/^https?:\/\//i, route =>
    new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort())
  await page.goto('/')
  await page.locator('#demo').click()
  await page.locator('#actor').fill('QA')
  await page.locator('#role-confirm').click()
  await expect(page.locator('#confirm')).toBeEnabled()
  const second = await context.newPage()
  await second.goto('/')
  await expect(second.locator('#demo, #readonly').first()).toBeVisible()
  if (await second.locator('#demo').isVisible()) await second.locator('#demo').click()
  await expect(second.locator('#readonly')).toBeVisible()
  await expect(second.locator('#confirm:enabled')).toHaveCount(0)
  await expect(page.locator('#confirm')).toBeEnabled()
})

for (const extension of ['wav', 'm4a', 'mp3']) {
  test('F1 · play a local ' + extension + ' pair offline', async ({ context, page, baseURL }) => {
    let loaded = false
    const network: string[] = []
    await context.route(/^https?:\/\//i, route => {
      if (!loaded && new URL(route.request().url()).origin === baseURL) return route.continue()
      network.push(route.request().url())
      return route.abort()
    })
    await page.addInitScript(() => {
      const play = HTMLMediaElement.prototype.play
      HTMLMediaElement.prototype.play = function () {
        this.addEventListener('playing', () => {
          document.documentElement.dataset.played = String(Math.round(this.duration))
        }, { once: true })
        return play.call(this)
      }
    })
    await page.goto('/')
    await expect(page.locator('input#pair')).toBeAttached()
    loaded = true
    await page.locator('#pair').setInputFiles([fixture('diar2.json'), fixture(extension)])
    await page.locator('#play').click({ timeout: 5000 })
    await expect(page.locator('html')).toHaveAttribute('data-played', String(Math.round(samples / rate)))
    expect(network).toEqual([])
  })
}

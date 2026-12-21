import { expect, test, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { append, encode, header, hex, verify } from '../src/journal.ts'

const path = (ext: string) => fileURLToPath(new URL('../fixtures/synth/extended.' + ext, import.meta.url))

async function openPair(page: Page) {
  const unexpected: string[] = []
  page.on('pageerror', error => unexpected.push(error.message))
  await page.goto('/')
  await page.route(/^https?:\/\//i, route => {
    unexpected.push(route.request().url())
    return route.abort()
  })
  await page.locator('#pair').setInputFiles([path('diar2.json'), path('wav')])
  await page.locator('#actor').fill('QA')
  await page.locator('#role-confirm').click()
  await expect(page.locator('[data-hint="0"][aria-current="true"]')).toBeVisible()
  return unexpected
}

test('B12 · rule filters and a private name list only suggest, confirmation writes the journal', async ({ page }) => {
  const errors = await openPair(page)
  const rule = (name: string) => page.locator('.choices input[value="' + name + '"]')
  const count = (name: string) => page.locator('.choices label').filter({ has: page.locator('input[value="' + name + '"]') }).locator('b')
  const matches = page.locator('.match button[data-suggestion]')
  async function loadList() {
    await page.locator('#suggest').click()
    await page.locator('#names-file').setInputFiles({
      name: 'synthetic.txt', mimeType: 'text/plain', buffer: Buffer.from('Henrike Wallbrunn\n'),
    })
    await expect(count('names')).toHaveText('2')
  }
  async function preview() {
    await page.locator('.match button[data-suggestion="w:13"]').click()
    await expect(page.locator('#protect-start')).toHaveValue('w:13')
    await expect(page.locator('#protect-end')).toHaveValue('w:14')
  }

  await loadList()
  await expect(count('context')).toHaveText('1')
  await expect(count('numbers')).toHaveText('2')
  await expect(count('dates')).toHaveText('1')
  await expect(matches).toHaveCount(6)
  for (const filter of ['context', 'numbers', 'dates', 'names']) await rule(filter).uncheck()
  await expect(matches).toHaveCount(0)
  await rule('context').check()
  await expect(matches).toHaveCount(1)
  await expect(matches).toHaveAttribute('data-suggestion', 'w:13')
  await rule('context').uncheck()
  await rule('names').check()
  await expect(matches).toHaveCount(2)
  await expect(matches.last()).toHaveAttribute('data-suggestion', 'w:19')

  // Leaving the preview has to be harmless even after selecting a candidate.
  await preview()
  await page.locator('dialog[open] .dialogtitle button').click()
  await expect(page.locator('dialog[open]')).toHaveCount(0)
  await page.locator('#journal').click()
  await expect(page.locator('.journalrow code')).toHaveText(['#1 rolle_geprueft'])
  await page.locator('dialog[open] .dialogtitle button').click()
  await expect(page.locator('dialog[open]')).toHaveCount(0)

  await loadList()
  await rule('context').uncheck()
  await preview()
  await page.locator('#apply-protect').click()
  await page.locator('#accept-all').click()
  await expect(page.locator('#accept-all')).toBeHidden()
  await page.locator('#journal').click()
  await expect(page.locator('.journalrow code')).toHaveText([
    '#3 schutz_bestaetigen', '#2 schutz_setzen', '#1 rolle_geprueft',
  ])
  await page.locator('dialog[open] .dialogtitle button').click()
  await expect(page.locator('dialog[open]')).toHaveCount(0)
  await page.locator('#export').click()
  const text = await page.locator('#preview').textContent()
  expect(text).not.toMatch(/henrike|wallbrunn/i)
  expect(text?.match(/\[Person 1\]/g)).toHaveLength(2)
  expect(errors).toEqual([])
})

function secondJournal(label: string, deferred: boolean, foreignAudio = false) {
  const json = hex(readFileSync(path('diar2.json')))
  // Keep the advertised filename while substituting a distinct valid recording encoding.
  const audio = hex(readFileSync(path(foreignAudio ? 'mp3' : 'wav')))
  const time = (n: number) => new Date(Date.UTC(2026, 11, 20, 9, n)).toISOString()
  const first = header(json, audio, 'extended.diar2.json', 'extended.wav', time(0))
  let lines = append([first], 'OTHER', 'rolle_geprueft', 'rolle', {}, time(1))
  lines = append(lines, 'OTHER', 'hinweis_entschieden', 'h:1', { status: deferred ? 'deferred' : 'confirmed' }, time(2))
  lines = append(lines, 'OTHER', 'hinweis_entschieden', 'h:0', { status: 'confirmed' }, time(3))
  verify(lines, json, audio)
  return { name: label + '.jsonl', mimeType: 'application/x-ndjson', buffer: Buffer.from(encode(lines)) }
}

test('B13 · compare outcomes in reverse order, detect one difference and reject unrelated audio', async ({ page }) => {
  const errors = await openPair(page)
  await page.locator('#confirm').click()
  await expect(page.locator('[data-hint="1"][aria-current="true"]')).toBeVisible()
  await page.locator('#defer').click()
  await expect(page.locator('#defer')).toBeHidden()
  await page.locator('#journal').click()
  const rows = page.locator('.journalrow')
  await expect(rows).toHaveCount(3)
  const before = await rows.allTextContents()
  await page.locator('#compare').click()
  const input = page.locator('#compare-file')
  const result = page.locator('#comparison-result')
  await input.setInputFiles(secondJournal('reverse', true))
  await expect(result).toHaveText('Beide Prüfungen stimmen überein.')
  await input.setInputFiles(secondJournal('distinct', false))
  await expect(result).toHaveText(/^1 /)
  await expect(page.locator('.diff code')).toHaveText(['Zurückgestellt', 'Bestätigt'])
  await input.setInputFiles(secondJournal('wrong-audio', true, true))
  await expect(page.locator('dialog .error')).toContainText(/audio/i)
  await expect(result).toHaveCount(0)
  await page.locator('dialog[open] .dialogtitle button').click()
  await expect(page.locator('dialog[open]')).toHaveCount(0)
  await page.locator('#journal').click()
  await expect(rows).toHaveText(before)
  await expect(page.locator('[data-branch]')).toHaveCount(0)
  expect(errors).toEqual([])
})

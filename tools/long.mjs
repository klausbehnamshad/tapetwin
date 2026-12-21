// M2 · one isolated Chromium instance, one page, no user media.
import assert from 'node:assert/strict'
import { execFile, execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { chromium } from 'playwright'
import { preview } from 'vite'
import { launchOptions } from './browser.mjs'

const run = promisify(execFile)
const root = fileURLToPath(new URL('../', import.meta.url))
const fixtures = join(root, 'fixtures', 'synth')
const folder = mkdtempSync(join(tmpdir(), 'tapetwin-m2-'))
const audio = join(folder, 'hour.wav')
const json = join(folder, 'hour.diar2.json')

function duration(path) {
  return Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration',
    '-of', 'default=nw=1:nk=1', path], { encoding: 'utf8' }))
}

async function makeHour() {
  const source = join(fixtures, 'synth.wav')
  const template = JSON.parse(readFileSync(join(fixtures, 'synth.diar2.json'), 'utf8'))
  assert.equal(template.meta.synthetic, true)
  const seconds = duration(source)
  assert.ok(seconds > 0 && seconds <= 3600)
  execFileSync('ffmpeg', ['-v', 'error', '-nostdin', '-stream_loop', '-1', '-i', source,
    '-t', '3600', '-c:a', 'pcm_s16le', audio])
  assert.equal(duration(audio), 3600)
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(audio)) hash.update(chunk)
  const doc = { ...template, words: [], sentences: [], turns: [], hoerliste: [],
    hoerliste_ausgeblendet: [], meta: { synthetic: true, input: basename(audio), input_sha256: hash.digest('hex') } }
  for (let k = 0; (k + 1) * seconds <= 3600; k++) {
    const shift = x => ({ ...x, start: x.start + seconds * k, end: x.end + seconds * k })
    const ids = new Map(template.sentences.map((s, i) => [s.i, doc.sentences.length + i]))
    for (const w of template.words) doc.words.push({ ...shift(w), i: doc.words.length, sentence: ids.get(w.sentence) })
    for (const s of template.sentences) doc.sentences.push({ ...shift(s), i: ids.get(s.i) })
    for (const t of template.turns) doc.turns.push({
      ...shift(t), sentences: t.sentences.map(i => ids.get(i)), einwuerfe: t.einwuerfe.map(shift),
    })
    for (const field of ['hoerliste', 'hoerliste_ausgeblendet']) {
      doc[field].push(...(template[field] ?? []).map(shift))
    }
  }
  doc.hoerliste.sort((a, b) => (b.end - b.start) - (a.end - a.start) || a.start - b.start)
  writeFileSync(json, JSON.stringify(doc), { flag: 'wx' })
  return doc
}

// ps is restricted to the browser PIDs from CDP. Shared pages may count
// more than once in summed RSS. Report the browser and renderer sums separately.
async function monitor(browser, page) {
  const processes = await browser.newBrowserCDPSession()
  const runtime = await page.context().newCDPSession(page)
  const peak = { rendererRSS: 0, browserTreeRSS: 0, jsHeap: 0, samples: 0 }
  let active = true
  const sampling = (async () => {
    do {
      const [{ processInfo }, heap] = await Promise.all([
        processes.send('SystemInfo.getProcessInfo'), runtime.send('Runtime.getHeapUsage'),
      ])
      const pids = new Map(processInfo.filter(p => p.id > 0).map(p => [p.id, p.type]))
      assert.ok(pids.size)
      const { stdout } = await run('ps', ['-p', [...pids.keys()].join(','), '-o', 'pid=,rss='])
      let renderer = 0, tree = 0
      for (const line of stdout.trim().split('\n')) {
        const [pid, kb] = line.trim().split(/\s+/).map(Number)
        if (!pids.has(pid)) continue
        tree += kb * 1024
        if (pids.get(pid).toLowerCase() === 'renderer') renderer += kb * 1024
      }
      peak.rendererRSS = Math.max(peak.rendererRSS, renderer)
      peak.browserTreeRSS = Math.max(peak.browserTreeRSS, tree)
      peak.jsHeap = Math.max(peak.jsHeap, heap.usedSize)
      peak.samples++
      await wait(100)
    } while (active)
  })()
  // Surface errors when stopping, including failures during file loading.
  sampling.catch(() => {})
  return async () => {
    active = false
    await sampling
    assert.ok(peak.rendererRSS > 0 && peak.samples > 1)
    return peak
  }
}

async function measure(page, doc) {
  await page.evaluate(() => { window.m2Start = performance.now() })
  await page.locator('input#pair').setInputFiles([json, audio])
  await page.locator('button#play').click({ timeout: 15000 })
  await page.waitForFunction(() => Number.isFinite(window.m2Playing), null, { timeout: 10000 })
  const startMs = await page.evaluate(() => window.m2Playing - window.m2Start)
  assert.equal(await page.evaluate(() => window.m2Player.duration), 3600)
  await page.evaluate(() => {
    window.m2Seek = performance.now()
    window.m2Player.addEventListener('seeked', () => {
      window.m2Target = window.m2Player.currentTime
      window.m2SeekMs = performance.now() - window.m2Seek
    }, { once: true })
  })
  await page.locator('button[data-word="w:7"]').click({ timeout: 5000 })
  await page.waitForFunction(() => Number.isFinite(window.m2Target), null, { timeout: 5000 })
  const [target, seekMs] = await page.evaluate(() => [window.m2Target, window.m2SeekMs])
  assert.ok(Math.abs(target - doc.words[7].start) < 0.3, 'Unexpected word position: ' + target)
  await page.locator('.wave canvas').first().waitFor({ state: 'attached', timeout: 10000 })
  // Include late waveform work in the memory sample.
  await wait(1500)
  return { startMs: Math.round(startMs), seekMs: Math.round(seekMs), target }
}

const doc = await makeHour()
console.log('M2:', folder, '3600 s,', doc.words.length, 'words,', doc.hoerliste.length, 'hints')
const server = await preview({
  root, configFile: false, preview: { host: '127.0.0.1', port: 0, strictPort: false },
})
let browser
try {
  browser = await chromium.launch(launchOptions)
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  await page.addInitScript(() => {
    // Listen on the media itself, which can be detached from the document.
    const play = HTMLMediaElement.prototype.play
    HTMLMediaElement.prototype.play = function (...args) {
      this.addEventListener('playing', () => {
        window.m2Playing ??= performance.now()
        window.m2Player = this
      }, { once: true })
      return play.apply(this, args)
    }
  })
  await page.goto(server.resolvedUrls.local[0])
  const stop = await monitor(browser, page)
  let timing, peaks
  try {
    timing = await measure(page, doc)
  } finally {
    peaks = await stop()
  }
  console.log('M2: setInputFiles to playing, click to seeked, peak bytes (100 ms + sample time)')
  console.log(JSON.stringify({ ...timing, ...peaks }))
  assert.deepEqual(errors, [])
  assert.ok(timing.startMs <= 5000, 'Playback took more than 5 seconds')
  assert.ok(peaks.rendererRSS < 1_500_000_000, 'Renderer RSS exceeded 1.5 GB')
} finally {
  await browser?.close()
  await server.close()
}

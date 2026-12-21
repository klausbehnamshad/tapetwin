import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { chromium } from 'playwright'
import { launchOptions } from './browser.mjs'

// The browser parses both timestamps and voice spans. Route interception keeps
// the temporary document isolated even if the input contains an unexpected URL.
async function readTrack(browser, bytes) {
  const page = await browser.newPage()
  try {
    await page.route(/^https?:/i, route => route.abort())
    return await page.evaluate(async data => {
      const video = document.createElement('video')
      const track = document.createElement('track')
      track.kind = 'subtitles'
      track.src = URL.createObjectURL(new Blob([data], { type: 'text/vtt' }))
      document.body.append(video)
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('WebVTT track timed out')), 5000)
        track.onload = () => { clearTimeout(timer); resolve() }
        track.onerror = () => { clearTimeout(timer); reject(new Error('WebVTT loading failed')) }
        video.append(track)
        track.track.mode = 'hidden'
      })
      return Array.from(track.track.cues, cue => {
        const fragment = cue.getCueAsHTML()
        const voices = fragment.querySelectorAll('span[title]')
        if (voices.length !== 1 || !voices[0].title || fragment.textContent !== voices[0].textContent) {
          throw new Error('Expected exactly one voice spanning the complete cue')
        }
        return { start: Math.round(cue.startTime * 1000), end: Math.round(cue.endTime * 1000),
          voice: voices[0].title, text: fragment.textContent }
      })
    }, new Uint8Array(bytes))
  } finally {
    await page.close()
  }
}

export async function parseVtt(input, browser = null) {
  const bytes = typeof input === 'string' ? Buffer.from(input) : input
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  assert.match(text, /^WEBVTT\r?\n/, 'WEBVTT header')
  const session = browser ?? await chromium.launch(launchOptions)
  try {
    const cues = await readTrack(session, bytes)
    assert.ok(cues.length, 'Chromium parsed no WebVTT cues')
    return cues
  } finally {
    if (!browser) await session.close()
  }
}

function compare(cues, expected) {
  assert.equal(cues.length, expected.length, 'WebVTT cue count')
  for (const [i, cue] of cues.entries()) {
    const target = expected[i]
    for (const key of ['start', 'end']) {
      assert.ok(Math.abs(cue[key] - target[key]) <= 1, 'WebVTT ' + key + ', cue ' + (i + 1))
    }
    assert.equal(cue.voice, target.voice, 'WebVTT voice, cue ' + (i + 1))
    assert.equal(cue.text, target.text, 'WebVTT text, cue ' + (i + 1))
  }
}

if (import.meta.main) {
  const { makePacket, markedSample } = await import('./make-fixture.mjs')
  const { root, content } = await makePacket('tapetwin-p7-')
  const reference = JSON.parse(readFileSync(new URL('../fixtures/synth/formats.expected.json', import.meta.url)))
  const text = content('geschuetzt/transkript.vtt')
  const browser = await chromium.launch(launchOptions)
  try {
    const synth = await parseVtt(text, browser)
    const marked = await parseVtt((await markedSample()).vtt, browser)
    compare(synth, reference.synth.vtt)
    compare(marked, reference.marked.vtt)
    const altered = text.replace('<v Interviewer>', '<v Other>')
    const wrongVoice = await parseVtt(altered, browser)
    assert.throws(() => compare(wrongVoice, reference.synth.vtt), /WebVTT voice/)
    console.log('P7 Chromium <track>:', synth.length, 'Cues +', marked.length,
      'mit Marken. Zeiten ±1 ms, Stimme und Text geprüft. Falsche Stimme erkannt.')
    console.log(root)
  } finally {
    await browser.close()
  }
}

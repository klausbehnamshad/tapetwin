import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

function time(input, format) {
  // FFmpeg omits the hours field for short WebVTT timings.
  const syntax = format === 'srt'
    ? /^(\d\d):([0-5]\d):([0-5]\d),(\d{3})$/
    : /^(?:(\d{2,}):)?([0-5]\d):([0-5]\d)\.(\d{3})$/
  const fields = syntax.exec(input)
  assert.ok(fields, format + ' timestamp: ' + input)
  const [, hours = '0', minutes, seconds, millis] = fields
  return Number(hours) * 3600000 + Number(minutes) * 60000 + Number(seconds) * 1000 + Number(millis)
}

function blocks(source, format) {
  const clean = source.replace(/\r\n/g, '\n').replace(/\n{1,2}$/, '')
  const parts = clean.split('\n\n')
  if (format === 'vtt') assert.equal(parts.shift(), 'WEBVTT')
  assert.ok(parts.length > 0, 'No cues')
  return parts.map((part, i) => {
    const lines = part.split('\n')
    if (format === 'srt') assert.equal(lines.shift(), String(i + 1), 'SRT cue index')
    const stamp = lines.shift()?.split(' --> ')
    assert.equal(stamp?.length, 2, 'Expected one timestamp pair in cue ' + (i + 1))
    const start = time(stamp[0], format)
    const end = time(stamp[1], format)
    assert.ok(lines.length && lines.every(Boolean), 'Missing text in cue ' + (i + 1))
    return { start, end, text: lines.join('\n') }
  })
}

export function parseSrt(input) {
  const bytes = typeof input === 'string' ? Buffer.from(input) : input
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  assert.ok(!text.startsWith('\uFEFF'), 'SRT contains a BOM')
  return blocks(text, 'srt')
}

function compare(cues, expected) {
  assert.equal(cues.length, expected.length, 'SRT cue count')
  for (const [i, cue] of cues.entries()) {
    for (const key of ['start', 'end']) {
      assert.ok(Math.abs(cue[key] - expected[i][key]) <= 1, 'SRT ' + key + ', cue ' + (i + 1))
    }
    assert.equal(cue.text, expected[i].text, 'SRT text, cue ' + (i + 1))
  }
}

function convert(input, output) {
  execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-xerror', '-n', '-f', 'srt',
    '-i', input, '-map', '0:s:0', '-c:s', 'webvtt', '-f', 'webvtt', output])
  return blocks(readFileSync(output, 'utf8'), 'vtt')
}

if (import.meta.main) {
  const { makePacket, markedSample } = await import('./make-fixture.mjs')
  const { root } = await makePacket('tapetwin-p8-')
  const reference = JSON.parse(readFileSync(new URL('../fixtures/synth/formats.expected.json', import.meta.url)))
  const synth = join(root, 'geschuetzt', 'transkript.srt')
  const marked = join(root, 'marked.srt')
  writeFileSync(marked, (await markedSample()).srt, { flag: 'wx' })
  for (const [name, path] of [['synth', synth], ['marked', marked]]) {
    const expected = reference[name].srt
    compare(parseSrt(readFileSync(path)), expected)
    const cues = convert(path, join(root, name + '.converted.vtt'))
    compare(cues, expected)
    console.log('P8 FFmpeg SRT → VTT:', name, cues.length, 'Cues, Zeiten ±1 ms und Text geprüft.')
  }
  const altered = join(root, 'shifted.srt')
  writeFileSync(altered, readFileSync(synth, 'utf8').replace('00:00:00,300', '00:00:00,302'), { flag: 'wx' })
  const shifted = convert(altered, join(root, 'shifted.vtt'))
  assert.throws(() => compare(shifted, reference.synth.srt), /SRT start/)
  console.log('Verschiebung um 2 ms erkannt.')
  console.log(root)
}

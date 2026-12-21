// P10. All audio inputs are synthetic and local. The WAV writer, parser and
// signal checks here are independent of the application's render code.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { createWriteStream, mkdtempSync, openAsBlob, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'
import { unzipSync } from 'fflate'
import { audioReady, intervals, prepareAudio } from '../src/audio.ts'
import { packageWithAudio } from '../src/export.ts'
import { replay, withBasis } from '../src/core.ts'
import { append, header, hex, seal, verify } from '../src/journal.ts'
import { audioFixture, checkSpeech, extendedFixture } from './make-fixture.mjs'

const script = fileURLToPath(import.meta.url)
const { rate, names, wav, json } = audioFixture
const source = readFileSync(wav)
const speech = source.subarray(44)
const duration = speech.length / (2 * rate)
const canary = 'KANARIE-12'
const order = (a, b) => a.start - b.start

function block(id, bytes) {
  const size = Buffer.alloc(4)
  size.writeUInt32LE(bytes.length)
  return Buffer.concat([Buffer.from(id), size, bytes, Buffer.alloc(bytes.length % 2)])
}

function synthetic(bits, channels, extensible, partial) {
  const stride = bits / 8 * channels
  const fmt = Buffer.alloc(extensible ? 40 : 16)
  fmt.writeUInt16LE(extensible ? 0xfffe : bits === 32 ? 3 : 1)
  fmt.writeUInt16LE(channels, 2)
  fmt.writeUInt32LE(rate, 4)
  fmt.writeUInt32LE(rate * stride, 8)
  fmt.writeUInt16LE(stride, 12)
  fmt.writeUInt16LE(bits, 14)
  if (extensible) {
    fmt.writeUInt16LE(22, 16)
    fmt.writeUInt16LE(bits, 18)
    fmt.writeUInt32LE(channels === 1 ? 4 : 3, 20)
    Buffer.from('0100000000001000800000aa00389b71', 'hex').copy(fmt, 24)
  }
  const data = Buffer.alloc(speech.length / 2 * stride + partial, 0x5a)
  for (let i = 0; i < speech.length / 2; i++) {
    for (let ch = 0; ch < channels; ch++) {
      const sample = speech.readInt16LE(2 * i) / (ch + 1)
      const pos = i * stride + ch * bits / 8
      if (bits === 16) data.writeInt16LE(Math.trunc(sample), pos)
      if (bits === 24) data.writeIntLE(sample * 256, pos, 3)
      if (bits === 32) data.writeFloatLE(sample / 32768, pos)
    }
  }
  const list = Buffer.concat([Buffer.from('INFO'), block('ICMT', Buffer.from(canary + '\0'))])
  const file = block('RIFF', Buffer.concat([
    Buffer.from('WAVE'), block('fmt ', fmt), block('LIST', list), block('bext', Buffer.from('odd')),
    block('data', data), block('iXML', Buffer.from('<meta/>')),
  ]))
  return { file, data, fmt, stride, bits, channels, partial }
}

function inspectOutput(bytes) {
  assert.equal(bytes.toString('ascii', 0, 4), 'RIFF')
  assert.equal(bytes.readUInt32LE(4) + 8, bytes.length)
  assert.equal(bytes.toString('ascii', 8, 12), 'WAVE')
  assert.equal(bytes.includes(canary), false)
  let pos = 12
  const read = kind => {
    assert.equal(bytes.toString('ascii', pos, pos + 4), kind)
    const length = bytes.readUInt32LE(pos + 4)
    const payload = bytes.subarray(pos + 8, pos + 8 + length)
    assert.equal(payload.length, length)
    pos += 8 + length
    if (pos % 2) assert.equal(bytes[pos++], 0)
    return payload
  }
  const fmt = read('fmt '), data = read('data')
  assert.equal(pos, bytes.length)
  return { fmt, data }
}

function checkUntouched(input, output, ranges) {
  let pos = 0
  for (const range of [...ranges].sort(order)) {
    const start = Math.round(range.start * rate) * input.stride
    const end = Math.round(range.ende * rate) * input.stride
    assert.ok(input.data.subarray(pos, start).equals(output.subarray(pos, start)))
    pos = end
  }
  assert.ok(input.data.subarray(pos).equals(output.subarray(pos)))
}

function checkName(input, output, mode, name, ch) {
  let energy = 0, peak = 0, crossings = 0, prev = 0, re = 0, im = 0
  for (let i = name.start; i < name.end; i++) {
    const offset = i * input.stride + ch * input.bits / 8
    const value = input.bits === 32
      ? output.readFloatLE(offset)
      : output.readIntLE(offset, input.bits / 8) / 2 ** (input.bits - 1)
    peak = Math.max(peak, Math.abs(value))
    energy += value * value
    if (prev <= 0 && value > 0) crossings++
    prev = value
    re += value * Math.cos(2 * Math.PI * 1000 * i / rate)
    im += value * Math.sin(2 * Math.PI * 1000 * i / rate)
  }
  const n = name.end - name.start
  if (mode === 'silence') {
    assert.equal(energy, 0)
    return
  }
  assert.ok(Math.abs(20 * Math.log10(peak) + 20) < 0.01)
  assert.ok(Math.abs(crossings * rate / n - 1000) <= 5)
  // Power at 1 kHz accounts for practically all energy in the full name.
  assert.ok(2 * (re * re + im * im) / (n * energy) > 0.999)
}

function protect(shift = 0) {
  const doc = JSON.parse(readFileSync(json))
  for (const { first, last } of names) {
    for (const w of doc.words.slice(first, last + 1)) {
      w.start += shift
      w.end += shift
    }
  }
  const digest = hex(Buffer.from(JSON.stringify(doc)))
  let lines = [header(digest, hex(source), basename(json), basename(wav))]
  lines = append(lines, 'QA', 'rolle_geprueft', 'rolle', {})
  const { first, last } = names[0]
  lines = append(lines, 'QA', 'schutz_setzen', 'w:' + first, { end: 'w:' + last, category: 'Person' })
  lines = append(lines, 'QA', 'schutz_bestaetigen', 'all', {})
  return {
    ranges() { return intervals(replay(doc, lines), duration) },
    download(file, mode = 'silence') { return packageWithAudio(replay(doc, lines), lines, {}, file, mode) },
    edit(r, start, ende, bestaetigt) {
      const after = withBasis(replay(doc, lines), 'audio_intervall', { spanne: r.spanne, start, ende, bestaetigt })
      lines = append(lines, 'QA', 'audio_intervall', r.spanne, after)
      verify(lines, digest, hex(source), seal(lines))
    }
  }
}

// Measure the actual unzipped result against all clips, including the month.
async function checkExtendedSilence() {
  const { lines, state, expected } = await extendedFixture()
  const plan = await prepareAudio(new File([source], 'extended.wav'), duration)
  const packet = await packageWithAudio(state, lines, {}, plan, 'silence')
  const files = unzipSync(new Uint8Array(await packet.arrayBuffer()))
  const { data } = inspectOutput(Buffer.from(files['geschuetzt/transkript.wav']))
  assert.equal(data.length, speech.length)
  const ranges = expected.audio
  assert.equal(ranges.length, 3)
  checkUntouched({ data: speech, stride: 2 }, data, ranges)
  let muted = 0
  for (const { start, ende } of ranges) {
    const from = Math.round(start * rate), to = Math.round(ende * rate)
    assert.ok(data.subarray(2 * from, 2 * to).every(b => b === 0))
    muted += to - from
  }
  const clips = JSON.parse(readFileSync(join(dirname(wav), 'clips/clips.json'))).examples.extended.clips
  for (const { start, length, protection, file } of clips) {
    const a = 2 * start, b = 2 * (start + length)
    const actual = data.subarray(a, b)
    assert.ok(protection ? actual.every(x => x === 0) : actual.equals(speech.subarray(a, b)), file)
  }
  console.log('Extended ZIP: 3 intervals,', muted, 'silent samples,', data.length / 2 - muted,
    'unchanged outside, all neighboring clips intact')
}

async function checkCorrection() {
  const session = protect(0.4)
  const late = session.ranges()
  assert.equal(late[0].estimated, true)
  assert.equal(late.length, names.length)
  assert.equal(audioReady(late), false)
  const file = await prepareAudio(new File([source], 'test.wav'), duration)
  await assert.rejects(session.download(file), /Audio review incomplete/)
  const preview = inspectOutput(Buffer.from(await (await file.render(late, 'silence')).arrayBuffer()))
  names.forEach((name, i) => {
    const r = [...late].sort(order)[i]
    assert.ok(r.start * rate > name.start)
    assert.ok(preview.data.subarray(2 * name.start, 2 * name.end).some(b => b !== 0))
    session.edit(r, r.start - 0.4, r.ende - 0.4, false)
  })
  const corrected = session.ranges().sort(order)
  assert.equal(audioReady(corrected), false)
  for (const [i, r] of corrected.entries()) {
    assert.ok(r.start * rate <= names[i].start && r.ende * rate >= names[i].end)
    assert.equal(audioReady(session.ranges()), false)
    await assert.rejects(session.download(file), /Audio review incomplete/)
    session.edit(r, r.start, r.ende, true)
  }
  assert.equal(audioReady(session.ranges()), true)
  await assert.rejects(session.download(file, 'tone'), /Audio review incomplete/)
  const packet = unzipSync(new Uint8Array(await (await session.download(file)).arrayBuffer()))
  const protectedWav = Buffer.from(packet['geschuetzt/transkript.wav'])
  assert.ok(protectedWav.equals(Buffer.from(await (await file.render(session.ranges(), 'silence')).arrayBuffer())))
  const result = inspectOutput(protectedWav)
  for (const n of names) assert.ok(result.data.subarray(n.start * 2, n.end * 2).every(b => b === 0))
  const [a, b] = corrected
  session.edit(a, 0, b.start + 0.01, false)
  session.edit(b, b.start, duration + 1, false)
  const union = session.ranges()
  assert.equal(union.length, 1)
  assert.equal(union[0].start, 0)
  assert.equal(union[0].ende, duration)
  assert.equal(audioReady(union), false)
  await assert.rejects(session.download(file), /Audio review incomplete/)
  console.log('400 ms offset exposes speech, corrected preview fully muted, all confirmations required, boundary merge OK')
}

// Exercise both compressed formats in the same browser as the independent decode.
async function compressed() {
  const { chromium } = await import('playwright')
  const { launchOptions } = await import('./browser.mjs')
  const ts = (await import('typescript')).default
  const code = ts.transpileModule(readFileSync(new URL('../src/audio.ts', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2023 },
  }).outputText
  const browser = await chromium.launch(launchOptions)
  try {
    const page = await browser.newPage()
    await page.setContent('<input type="file" multiple>')
    await page.locator('input').setInputFiles(['m4a', 'mp3'].map(ext => join(dirname(wav), 'extended.' + ext)))
    const results = await page.evaluate(async ({ code, spans }) => {
      const moduleUrl = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }))
      const { prepareAudio } = await import(moduleUrl)
      URL.revokeObjectURL(moduleUrl)
      const context = new AudioContext()
      const checks = []
      for (const file of document.querySelector('input').files) {
        const media = new Audio()
        media.preload = 'metadata'
        const seconds = await new Promise((resolve, reject) => {
          media.onloadedmetadata = () => resolve(media.duration)
          media.onerror = () => reject(new Error('Cannot read ' + file.name))
          media.src = URL.createObjectURL(file)
        })
        URL.revokeObjectURL(media.src)
        const reference = await context.decodeAudioData(await file.arrayBuffer())
        const prepared = await prepareAudio(file, seconds)
        const result = await prepared.render(spans, 'silence')
        const view = new DataView(await result.arrayBuffer())
        const channels = view.getUint16(22, true)
        const rate = view.getUint32(24, true)
        const frames = view.getUint32(40, true) / (channels * 2)
        if (view.getUint16(20, true) !== 1 || view.getUint16(34, true) !== 16 ||
            frames !== reference.length || rate !== reference.sampleRate || channels !== reference.numberOfChannels) {
          throw Error('PCM format changed')
        }
        let mismatches = 0, unmasked = 0
        const cuts = spans.map(r => [Math.floor(r.start * rate + 1e-7), Math.ceil(r.ende * rate - 1e-7)])
        for (let ch = 0; ch < channels; ch++) {
          const samples = reference.getChannelData(ch)
          for (let i = 0; i < frames; ++i) {
            const muted = cuts.some(([start, end]) => i >= start && i < end)
            const expected = muted ? 0 : Math.min(32767, Math.max(-32768, Math.round(32768 * samples[i])))
            if (!muted) unmasked++
            if (view.getInt16(44 + 2 * (i * channels + ch), true) !== expected) mismatches++
          }
        }
        checks.push({ file: file.name, rate, frames, unmasked, mismatches, deltaMs: Math.abs(frames / rate - seconds) * 1000 })
      }
      await context.close()
      return checks
    }, { code, spans: protect().ranges() })
    assert.equal(results.length, 2)
    for (const check of results) {
      console.log(check.file, check.rate + ' Hz,', check.frames + ' frames,', check.unmasked + ' preserved samples,',
        check.mismatches + ' mismatches,', check.deltaMs.toFixed(3) + ' ms delta')
      assert.ok(check.deltaMs <= 50)
      assert.ok(check.unmasked > 0)
      assert.equal(check.mismatches, 0)
    }
  } finally { await browser.close() }
}

async function hour() {
  // Separate process for peak RSS. File-backed Blob input and streamed output.
  const dir = mkdtempSync(join(tmpdir(), 'tapetwin-p10-'))
  const path = join(dir, 'hour.wav')
  execFileSync('ffmpeg', ['-v', 'error', '-nostdin', '-stream_loop', '-1', '-i', wav, '-t', '3600',
    '-acodec', 'pcm_s16le', path])
  const input = await openAsBlob(path, { type: 'audio/wav' })
  const one = protect().ranges()
  const spans = []
  for (let t = 0; t < 3600; t += duration) {
    for (const r of one) {
      if (r.start + t < 3600) spans.push({ ...r, start: r.start + t, ende: Math.min(3600, r.ende + t) })
    }
  }
  const start = performance.now()
  const prepared = await prepareAudio(input, 3600)
  assert.equal(prepared.duration, 3600)
  const result = await prepared.render(spans, 'silence')
  const output = join(dir, 'hour.protected.wav')
  await pipeline(result.stream(), createWriteStream(output, { flags: 'wx' }))
  const elapsed = Math.round(performance.now() - start)
  const peak = process.resourceUsage().maxRSS * 1024
  assert.equal((await openAsBlob(output)).size, 44 + 3600 * rate * 2)
  console.log('60 min,', spans.length, 'intervals,', elapsed, 'ms, process peak RSS', peak, 'bytes,', output)
}

async function invalid(label) {
  const input = Buffer.from(source)
  if (label === '8-bit') input.writeUInt16LE(8, 34)
  else if (label === 'ADPCM') input.writeUInt16LE(2, 20)
  else if (label === 'RF64') input.write('RF64', 0)
  else throw Error('Unknown counterexample')
  try {
    await prepareAudio(new File([input], 'probe.wav'), duration)
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}

async function variants() {
  const ranges = protect().ranges()
  for (const [bits, ext] of [[16, false], [24, false], [32, false], [16, true], [24, true]]) {
    for (const channels of [1, 2]) {
      for (const partial of [0, 1]) {
        const input = synthetic(bits, channels, ext, partial)
        const f = new File([input.file], 'sample.wav')
        const prepared = await prepareAudio(f, duration)
        assert.deepEqual(prepared.removed, ['LIST', 'bext', 'iXML'])
        assert.equal(prepared.partial, partial)
        assert.equal(prepared.duration, duration)
        for (const mode of ['silence', 'tone']) {
          const blob = await prepared.render(ranges, mode)
          const rendered = inspectOutput(Buffer.from(await blob.arrayBuffer()))
          assert.ok(rendered.fmt.equals(input.fmt))
          assert.equal(rendered.data.length, input.data.length)
          checkUntouched(input, rendered.data, ranges)
          for (const name of names) {
            for (let ch = 0; ch < channels; ++ch) checkName(input, rendered.data, mode, name, ch)
          }
        }
      }
      console.log(ext ? 'Extensible' : bits === 32 ? 'Float' : 'PCM', bits + '-bit,', channels + ' ch,',
        'complete and partial frames, metadata removed, silence RMS 0, 1 kHz at -20 dBFS')
    }
  }
}

async function main() {
  checkSpeech()
  await checkExtendedSilence()
  await variants()
  await checkCorrection()
  for (const label of ['8-bit', 'ADPCM', 'RF64']) {
    const child = spawnSync(process.execPath, [script, '--negative', label], { encoding: 'utf8' })
    assert.equal(child.status, 1, child.stderr)
    assert.ok(child.stderr.includes(label), child.stderr)
    console.log('Exit 1:', child.stderr.trim())
  }
  await compressed()
  execFileSync(process.execPath, [script, '--hour'], { stdio: 'inherit' })
}

if (process.argv[2] === '--hour') await hour()
else if (process.argv[2] === '--negative') await invalid(process.argv[3])
else await main()

import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const base = fileURLToPath(new URL('../fixtures/synth/', import.meta.url))
const read = file => readFileSync(join(base, file))
const digest = data => createHash('sha256').update(data).digest('hex')

// This reference writer is independent of the replay and export code.
// All object keys in this fixture are non-numeric and all times are fixed.
function sorted(value) {
  if (Array.isArray(value)) return value.map(sorted)
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, sorted(value[key])]))
  }
  return value
}
const serialize = row => JSON.stringify(sorted(row))
const steps = [
  ['rolle_geprueft', 'rolle', {}],
  ['hinweis_entschieden', 'h:0', { status: 'confirmed' }],
  ['satz_teilen', 's:1', { word: 'w:7', hint: 'h:1' }],
  ['satz_sprecher', 's:n3.1', { speaker: 'Interviewer' }],
  ['hinweis_entschieden', 'h:2', { status: 'deferred' }],
  ['schutz_setzen', 'w:13', { end: 'w:14', category: 'Person' }],
  ['schutz_bestaetigen', 'all', {}],
]

function reference() {
  const events = [
    { action: 'header', version: '0.1.0', schema: 1,
      diar2Name: 'synth.diar2.json', diar2Hash: digest(read('synth.diar2.json')),
      audioName: 'synth.wav', audioHash: digest(read('synth.wav')) },
    ...steps.map(([action, target, after]) => ({ action, target, after, actor: 'DEMO' }))
  ]
  let prev = '0'.repeat(64)
  const rows = events.map((event, seq) => {
    const ts = new Date(Date.UTC(2026, 11, 20, 10, 0, seq * 5)).toISOString()
    const row = { ...event, seq, ts, prev }
    prev = digest(prev + '\n' + serialize(row))
    return serialize({ ...row, hash: prev })
  })
  return {
    'synth.journal.jsonl': rows.join('\n') + '\n',
    'synth.seal.json': JSON.stringify({ lines: rows.length, lastHash: prev }, null, 2) + '\n',
  }
}

export const workingFile = 'arbeitsfassung/synth.diar2.json'
export const textFile = 'geschuetzt/transkript.txt'
export const journalFile = 'synth.tapetwin.journal.jsonl'
export const sealFile = 'synth.tapetwin.seal.json'
export const mappingFile = 'synth.ersetzungen.json'

// Exercise the actual browser exporter. Extract only the expected paths.
export async function makePacket(prefix) {
  const { unzipSync } = await import('fflate')
  const { decode, verify } = await import('../src/journal.ts')
  const { parseDoc, replay } = await import('../src/core.ts')
  const { packageBytes, protectedText } = await import('../src/export.ts')
  const ref = reference()
  const journal = read('synth.journal.jsonl').toString('utf8')
  const seal = JSON.parse(read('synth.seal.json'))
  assert.equal(journal, ref['synth.journal.jsonl'])
  assert.deepEqual(seal, JSON.parse(ref['synth.seal.json']))
  const lines = decode(journal)
  const input = read('synth.diar2.json')
  verify(lines, digest(input), digest(read('synth.wav')), seal)
  const state = replay(parseDoc(JSON.parse(input)), lines)
  const zip = packageBytes(state, lines)
  const root = mkdtempSync(join(tmpdir(), prefix))
  const archive = join(root, 'synth.tapetwin.zip')
  writeFileSync(archive, zip, { flag: 'wx' })
  const files = unzipSync(readFileSync(archive))
  const expectedFiles = [workingFile, textFile, journalFile, sealFile, mappingFile,
    ...['srt','vtt','tei.xml','qda.txt'].map(ext=>'geschuetzt/transkript.'+ext)]
  assert.deepEqual(Object.keys(files).sort(), expectedFiles.sort())
  for (const path of expectedFiles) {
    const destination = join(root, path)
    mkdirSync(dirname(destination), { recursive: true })
    writeFileSync(destination, files[path], { flag: 'wx' })
  }
  const content = path => readFileSync(join(root, path), 'utf8')
  assert.equal(content(journalFile), journal)
  assert.deepEqual(JSON.parse(content(sealFile)), seal)
  assert.equal(content(textFile), protectedText(state))
  return { root, content, expected: JSON.parse(read('synth.expected.json')), original: JSON.parse(input) }
}

export async function markedSample() {
  const {vtt,srt,qda}=await import('../src/formats.ts')
  const view=JSON.parse(read('view.json'))
  const decode=fn=>new TextDecoder().decode(fn(view))
  return {vtt:decode(vtt),srt:decode(srt),qda:decode(qda)}
}

// WAV files use a 44-byte PCM header, signed 16-bit mono samples at 16 kHz.
const manifest = JSON.parse(read('clips/clips.json'))
const examples = manifest.examples
const rate = 16000
function wave(pcm) {
  const header = Buffer.alloc(44)
  header.write('RIFF')
  header.writeUInt32LE(36 + pcm.length, 4)
  header.write('WAVEfmt ', 8)
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(1, 22)
  header.writeUInt32LE(rate, 24)
  header.writeUInt32LE(rate * 2, 28)
  header.writeUInt16LE(2, 32)
  header.writeUInt16LE(16, 34)
  header.write('data', 36)
  header.writeUInt32LE(pcm.length, 40)
  return Buffer.concat([header, pcm])
}

function assemble(key) {
  const example = examples[key]
  assert.equal(example.rate, rate)
  const pcm = Buffer.alloc(example.samples * 2)
  for (const clip of example.clips) {
    const wav = read(join('clips', clip.file))
    const part = wav.subarray(44)
    assert.ok(wav.equals(wave(part)), 'Invalid PCM header in ' + clip.file)
    assert.equal(part.length, clip.length * 2)
    assert.equal(digest(part), clip.sha256, 'PCM mismatch in ' + clip.file)
    // Only the two voices in the short interjection overlap. Reject overflow.
    for (let i = 0; i < part.length; i += 2) {
      const offset = clip.start * 2 + i
      pcm.writeInt16LE(pcm.readInt16LE(offset) + part.readInt16LE(i), offset)
    }
  }
  const wav = wave(pcm)
  assert.equal(digest(wav), example.wavSha256, 'WAV mismatch for ' + key)
  return wav
}

function synthesize(clip) {
  const { speed, pitch, amplitude, gap } = clip.parameters
  assert.equal(clip.parameters.deterministic, true)
  const input = execFileSync('espeak-ng', ['--stdout', '-D', '-v', clip.voice, '-s', String(speed),
    '-p', String(pitch), '-a', String(amplitude), '-g', String(gap), clip.text])
  const pcm = execFileSync('ffmpeg', ['-v', 'error', '-nostdin', '-i', 'pipe:0',
    '-ar', String(rate), '-ac', '1', '-c:a', 'pcm_s16le', '-f', 's16le', 'pipe:1'], { input })
  let from = 0, to = pcm.length
  while (from < to && pcm.readInt16LE(from) === 0) from += 2
  while (to > from && pcm.readInt16LE(to - 2) === 0) to -= 2
  assert.ok(to > from, 'Empty speech clip ' + clip.file)
  return pcm.subarray(from, to)
}

function writeAudio([mode, flag, dir, ...extra]) {
  assert.ok(flag === '--out' && dir && extra.length === 0,
    'Use --assemble --out <directory> or --synthesize --out <directory>')
  const fixtures = realpathSync(join(base, '..'))
  // Check existing ancestors before creating the destination, including symlinks.
  let parent = resolve(dir)
  while (!existsSync(parent)) parent = dirname(parent)
  function outsideFixtures(path) {
    const rel = relative(fixtures, realpathSync(path))
    assert.ok(rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel),
      'Choose a destination outside fixtures/')
  }
  outsideFixtures(parent)
  mkdirSync(dir, { recursive: true })
  outsideFixtures(dir)
  for (const key of ['synth', 'extended']) {
    if (mode === '--assemble') {
      const wav = assemble(key)
      writeFileSync(join(dir, key + '.wav'), wav, { flag: 'wx' })
      console.log(key + '.wav', digest(wav))
    } else {
      for (const clip of examples[key].clips) {
        assert.match(clip.file, /^(synth|extended)-\d+\.wav$/)
        const pcm = synthesize(clip)
        writeFileSync(join(dir, clip.file), wave(pcm), { flag: 'wx' })
        console.log(clip.file, digest(pcm), digest(pcm) === clip.sha256 ? 'match' : 'different')
      }
    }
  }
}

export const audioFixture = {
  wav: join(base, 'extended.wav'),
  json: join(base, 'extended.diar2.json'),
  rate,
  names: examples.extended.clips.filter(c => c.protection === 'name')
    .map(({ start, length, first, last }) => ({ start, end: start + length, first, last })),
}

export function checkSpeech() {
  for (const key of ['synth', 'extended']) {
    const input = JSON.parse(read(key + '.diar2.json'))
    const wav = read(key + '.wav')
    assert.equal(digest(wav), input.meta.input_sha256)
    assert.ok(assemble(key).equals(wav), key + '.wav differs from the source clips')
    const protectedClips = examples[key].clips.filter(c => c.protection)
    assert.equal(protectedClips.length, key === 'extended' ? 3 : 2)
    for (const clip of protectedClips) {
      const words = input.words.slice(clip.first, clip.last + 1)
      assert.equal(words.map(w => w.text).join(' '), clip.text)
      assert.equal(words[0].start, Math.floor(clip.start / 16) / 1000)
      assert.equal(words.at(-1).end, Math.ceil((clip.start + clip.length) / 16) / 1000)
    }
  }
}

// The raw "Am 4." and "März 1976." have to become "Am 4. April 1976."
// for the metadata processor to recover the intended date.
const extendedSteps = [
  ['rollen_getauscht', 'rolle', {}],
  ['rueckgaengig', 'seq:1', { seq: 1 }],
  ['rolle_geprueft', 'rolle', {}],
  ['hinweis_entschieden', 'h:0', { status: 'confirmed' }],
  ['satz_teilen', 's:3', { word: 'w:15', hint: 'h:1' }],
  ['satz_sprecher', 's:n5.1', { speaker: 'Interviewer' }],
  ['satz_text', 's:6', { text: 'Im Win' }],
  ['schutz_setzen', 'w:13', { end: 'w:14', category: 'Person' }],
  ['schutz_bestaetigen', 'all', {}],
  ['schutz_setzen', 'w:25', { end: 'w:25', category: 'Datum' }],
  ['schutz_verwerfen', 'all', {}],
  ['marke_setzen', 'm:12', { marke: 'm:12', typ: 'unclear', satz: 's:2', nach_wort: 'w:6', zeit: 4.067, text: 'März' }],
  ['satz_verbinden', 's:1', { erster: 's:1', zweiter: 's:2' }],
  ['marke_entfernen', 'm:12', { marke: 'm:12' }],
  ['marke_setzen', 'm:15', { marke: 'm:15', typ: 'pause', satz: 's:4', nach_wort: 'w:22', zeit: 16.497, dauer: 3 }],
  ['marke_setzen', 'm:16', { marke: 'm:16', typ: 'gap', satz: 's:5', nach_wort: 'w:26', zeit: 22.131 }],
  ['marke_setzen', 'm:17', { marke: 'm:17', typ: 'vocal', satz: 's:5', nach_wort: 'w:27', zeit: 22.602, text: 'lacht' }],
  ['marke_setzen', 'm:18', { marke: 'm:18', typ: 'cut', satz: 's:6', nach_wort: 'w:29', zeit: 23.767 }],
  ['ersetzen', 'transkript', {
    suche: 'März', ersatz: 'April', gross_klein: true,
    ziele: [
      { satz: 's:1', von: 'w:6', bis: 'w:6', vorher: 'März' },
      { satz: 's:3', von: 'w:9', bis: 'w:9', vorher: 'März' }
    ],
    uebersprungen: 1,
  }],
  ['audio_intervall', 'm:n8.1', { spanne: 'm:n8.1', start: 10.33, ende: 11.929, bestaetigt: false }],
  ['audio_intervall', 'm:n8.1', { spanne: 'm:n8.1', start: 10.32, ende: 11.929, bestaetigt: true }],
  ['audio_intervall', 'm:n8.2', { spanne: 'm:n8.2', start: 13.914, ende: 15.523, bestaetigt: true }],
  ['audio_intervall', 'm:n10.1', { spanne: 'm:n10.1', start: 20.361, ende: 21.442, bestaetigt: true }],
]

// The reference writer takes only action payloads from this script. The
// semantic target extended.expected.json is an independent, hand-written file.
async function extendedReference() {
  const { replay, parseDoc, withBasis } = await import('../src/core.ts')
  const { append, header, encode, seal } = await import('../src/journal.ts')
  const ts = n => new Date(Date.UTC(2026, 11, 20, 12, 0, n * 5)).toISOString()
  const original = read('extended.diar2.json')
  const doc = parseDoc(JSON.parse(original))
  let lines = [header(digest(original), digest(read('extended.wav')), 'extended.diar2.json', 'extended.wav', ts(0))]
  for (const [action, target, payload] of extendedSteps) {
    const after = withBasis(replay(doc, lines), action, payload)
    lines = append(lines, 'DEMO', action, target, after, ts(lines.length))
  }
  return {
    'extended.journal.jsonl': encode(lines),
    'extended.seal.json': JSON.stringify(seal(lines), null, 2) + '\n',
  }
}

export async function extendedFixture() {
  const { parseDoc, replay } = await import('../src/core.ts')
  const { decode, verify } = await import('../src/journal.ts')
  const source = read('extended.diar2.json')
  const original = parseDoc(JSON.parse(source))
  const lines = decode(read('extended.journal.jsonl'))
  verify(lines, digest(source), digest(read('extended.wav')), JSON.parse(read('extended.seal.json')))
  const expected = JSON.parse(read('extended.expected.json'))
  const state = replay(original, lines)
  assert.partialDeepStrictEqual(state, expected)
  return { lines, original, expected, state }
}

if (import.meta.main) {
  const args = process.argv.slice(2)
  if (['--assemble', '--synthesize'].includes(args[0])) {
    writeAudio(args)
  } else {
    assert.ok(args.length === 0 || (args.length === 1 && args[0] === '--extended'), 'Unknown arguments')
    checkSpeech()
    const files = reference()
    if (args[0] === '--extended') Object.assign(files, await extendedReference())
    for (const [file, contents] of Object.entries(files)) {
      const output = join(base, file)
      if (!existsSync(output)) writeFileSync(output, contents, { flag: 'wx' })
      assert.equal(read(file).toString('utf8'), contents)
      console.log(file, digest(contents))
    }
  }
}

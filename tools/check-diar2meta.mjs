import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { parseEnv } from 'node:util'
import { unzipSync } from 'fflate'
import { packageBytes } from '../src/export.ts'
import { extendedFixture, makePacket, workingFile } from './make-fixture.mjs'

const settings = new URL('../.env.local', import.meta.url)
const local = existsSync(settings) ? parseEnv(readFileSync(settings, 'utf8')) : {}
function setting(key) {
  const value = process.env[key] || local[key]
  assert.ok(value && isAbsolute(value), 'Set an absolute path for ' + key + ' in the environment or .env.local')
  return value
}
const python = setting('DIAR2META_PYTHON')
const script = setting('DIAR2META_SCRIPT')
const { root, original, expected, content } = await makePacket('tapetwin-p5-')
const working = JSON.parse(content(workingFile))

// A fresh empty search directory and separate output for every invocation.
// Do not forward the user's environment to the metadata processor.
function run(input, name = 'synth') {
  const recordings = mkdtempSync(join(tmpdir(), 'tapetwin-no-media-'))
  const out = mkdtempSync(join(tmpdir(), 'tapetwin-meta-'))
  assert.ok(!recordings.includes(':'))
  assert.deepEqual(readdirSync(recordings), [])
  assert.deepEqual(readdirSync(out), [])
  const output = execFileSync(python, ['-I', '-B', script, input, '--out', out], {
    env: { DIAR2META_REC_DIRS: recordings, PATH: '/usr/bin:/bin', TMPDIR: tmpdir() },
    encoding: 'utf8'
  })
  assert.match(output, /^fertig\s/)
  process.stdout.write(output)
  const files = readdirSync(out, { recursive: true })
  assert.deepEqual(files.filter(f => f.endsWith('.imm.draft.json')), [join(name, name + '.imm.draft.json')])
  const provenance = JSON.parse(readFileSync(join(out, name, name + '.imm.provenance.json'), 'utf8'))
  assert.equal(provenance.source.file, name + '.diar2.json')
  assert.equal(provenance.source.sha256, createHash('sha256').update(readFileSync(input)).digest('hex'))
  assert.deepEqual(readdirSync(recordings), [])
  console.log(provenance.tool, '1 Entwurf, SHA-256 ok', provenance.source.sha256)
  console.log('Leerer Suchordner', recordings)
  const draft = JSON.parse(readFileSync(join(out, name, name + '.imm.draft.json'), 'utf8'))
  return { ...provenance.derived, fields: provenance.fields, draft }
}

const sentences = expected.doc.sentences
const counts = Object.fromEntries(expected.doc.speakers.map(({ name }) => [
  name, sentences.filter(s => s.speaker === name && s.text.endsWith('?')).length
]))
function check(derived) {
  assert.deepEqual(derived.questions_by_speaker, counts, 'Fragen pro Sprecher')
  assert.equal(derived.interviewer_label, expected.doc.speakers[0].name)
  assert.equal(derived.questioner, expected.doc.speakers[0].name)
  assert.equal(derived.units, sentences.length)
}

const result = run(join(root, workingFile))
check(result)
console.log('Fragen', result.questions_by_speaker, 'Interviewerrolle', result.interviewer_label)

// Recreate a word-only edit while preserving the original sentence data.
const stale = structuredClone(original)
assert.equal(stale.words.length, working.words.length)
for (const [i, word] of stale.words.entries()) {
  assert.equal(word.text, working.words[i].text)
  word.speaker = working.words[i].speaker
}
assert.notDeepEqual(stale.words, original.words)
assert.deepEqual(stale.sentences, original.sentences)
const negative = join(root, 'negative', workingFile)
mkdirSync(join(root, 'negative', 'arbeitsfassung'), { recursive: true })
writeFileSync(negative, JSON.stringify(stale), { flag: 'wx' })
const rejected = run(negative)
assert.deepEqual(rejected.questions_by_speaker, { Interviewer: 1, Interviewee: 1 })
assert.throws(() => check(rejected), /Fragen pro Sprecher/)
console.log('Gegenprobe: nur Wortsprecher geändert, 1 zu 1 wie erwartet abgewiesen.')

// Only the corrected month and the joined sentence together produce a date.
// The draft records the date. Its provenance contains the exact source quote.
const extended = await extendedFixture()
const archive = join(root, 'extended.tapetwin.zip')
writeFileSync(archive, packageBytes(extended.state, extended.lines), { flag: 'wx' })
const key = 'arbeitsfassung/extended.diar2.json'
const bytes = unzipSync(readFileSync(archive))[key]
const corrected = JSON.parse(new TextDecoder().decode(bytes))
const sentences2 = extended.expected.doc.sentences
assert.deepEqual(corrected.sentences.map(s => s.text), sentences2.map(s => s.text))
assert.equal(sentences2[1].text, 'Am 4. April 1976.')
assert.ok(sentences2[2].text.startsWith('Im April '))
assert.equal(sentences2[5].text, 'Und der März blieb kalt.')

function runExtended(folder, data) {
  const path = join(root, folder, key)
  mkdirSync(join(root, folder, 'arbeitsfassung'), { recursive: true })
  writeFileSync(path, data, { flag: 'wx' })
  return run(path, 'extended')
}
const received = runExtended('complete', bytes)
function assertDate(probe) {
  assert.equal(probe.draft.interview_date, '1976-04-04', 'Date from joined and corrected sentence')
  assert.equal(probe.fields.interview_date.evidence.length, 1)
  assert.equal(probe.fields.interview_date.evidence[0].where, '00:00:02 „' + sentences2[1].text + '“')
}
assertDate(received)
assert.equal(received.units, sentences2.length)
assert.deepEqual(received.questions_by_speaker, { Interviewer: 2, Interviewee: 0 })
assert.equal(received.interviewer_label, 'Interviewer')
assert.equal(received.questioner, 'Interviewer')
console.log('P5 extended', received.draft.interview_date, received.fields.interview_date.evidence[0].where)

// Isolate each operation by replaying the respective intermediate checkpoint.
const { replay } = await import('../src/core.ts')
for (const [label, stop, date] of [['before-join', 'satz_verbinden', ''], ['before-replacement', 'ersetzen', '1976-03-04']]) {
  const lines = extended.lines.slice(0, extended.lines.findIndex(line => line.action === stop))
  const state = replay(extended.original, lines)
  const intermediate = unzipSync(packageBytes(state, lines))[key]
  const probe = runExtended(label, intermediate)
  assert.equal(probe.draft.interview_date, date)
  assert.throws(() => assertDate(probe), /Date from joined and corrected sentence/)
  console.log(label, 'Gegenprobe abgewiesen,', date || 'kein Datum')
}
console.log(root)

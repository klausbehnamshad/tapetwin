import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { audioFixture, checkSpeech, extendedFixture } from './make-fixture.mjs'
import { canonical, encode, seal } from '../src/journal.ts'

const tool = fileURLToPath(new URL('./verify.mjs', import.meta.url))
const base = fileURLToPath(new URL('../fixtures/synth/extended.', import.meta.url))
const files = {
  journal: base + 'journal.jsonl', diar2: audioFixture.json, audio: audioFixture.wav,
  seal: base + 'seal.json', expect: base + 'expected.json',
}
const root = mkdtempSync(join(tmpdir(), 'tapetwin-p3-extended-'))
function run(overrides = {}) {
  const args = Object.entries({ ...files, ...overrides }).flatMap(([key, path]) => ['--' + key, path])
  const result = spawnSync(process.execPath, [tool, ...args], { encoding: 'utf8' })
  if (result.error) throw result.error
  return result
}
const positive = run()
assert.equal(positive.status, 0, positive.stderr)
for (const text of ['Kette ok', 'Bindung ok', 'Siegel ok', 'Replay entspricht Sollfassung']) {
  assert.ok(positive.stdout.includes(text))
}
process.stdout.write(positive.stdout)
checkSpeech()
const { lines, expected, state } = await extendedFixture()
const kinds = [...new Set(lines.slice(1).map(l => l.action))]
assert.deepEqual(kinds.sort(), [
  'rolle_geprueft', 'rollen_getauscht', 'hinweis_entschieden', 'satz_text', 'satz_sprecher',
  'satz_teilen', 'schutz_setzen', 'schutz_bestaetigen', 'schutz_verwerfen', 'rueckgaengig',
  'marke_setzen', 'marke_entfernen', 'satz_verbinden', 'ersetzen', 'audio_intervall',
].sort())
const change = lines.find(l => l.action === 'ersetzen').after
assert.equal(change.ziele.length, 2)
assert.equal(change.uebersprungen, 1)
assert.equal(state.doc.words[25].text, 'März')
console.log(kinds.length, 'Aktionsarten, 2 Ersetzungen, 1 geschützter Treffer übersprungen.')
console.log('PCM geprüft. Namensgrenzen in Samples:', audioFixture.names.map(n => [n.start, n.end]))

function reject(label, inputs, category, number, detail = '') {
  const paths = {}
  for (const [key, bytes] of Object.entries(inputs)) {
    const path = join(root, label + '-' + key)
    writeFileSync(path, bytes, { flag: 'wx' })
    paths[key] = path
  }
  const result = run(paths)
  assert.equal(result.status, 1, label + ' should have failed')
  assert.ok(result.stderr.startsWith(category + ', Zeile ' + number + ':'), result.stderr)
  assert.ok(result.stderr.includes(detail), result.stderr)
  console.log(label, 'Exit 1', result.stderr.trim())
}
function edited(change) {
  const copy = structuredClone(lines)
  change(copy[2])
  return encode(copy)
}

reject('Byte', { journal: edited(row => { row.actor = 'XEMO' }) }, 'Hashfehler', 3)
reject('Hash', { journal: edited(row => { row.hash = 'f'.repeat(64) }) }, 'Hashfehler', 3)
reject('Schema', { journal: edited(row => { row.actor = '' }) }, 'Schemafehler', 3)
reject('Reihenfolge', { journal: encode([lines[0], lines[2], lines[1], ...lines.slice(3)]) }, 'Kettenfehler', 2)
reject('Ende', { journal: encode(lines.slice(0, -1)) }, 'Siegelfehler', lines.length)
reject('Siegel', { seal: JSON.stringify(seal(lines.slice(0, -1))) }, 'Siegelfehler', lines.length)
reject('Audio', { audio: readFileSync(files.audio).subarray(0, -1) }, 'Bindung', 1)
reject('JSON', { diar2: readFileSync(files.diar2, 'utf8') + ' ' }, 'Bindung', 1)
const wrong = structuredClone(expected)
wrong.doc.sentences[1].text = 'Am 4. März 1976.'
reject('Soll', { expect: JSON.stringify(wrong) }, 'Sollfassung', lines.length)

// Recompute every hash after the mutation, including the independent seal.
// A failed binding must be a semantic failure even on a well-formed chain.
const altered = structuredClone(lines)
const index = altered.findIndex(l => l.action === 'ersetzen')
altered[index].after.basis = '0'.repeat(64)
for (let i = index; i < altered.length; i++) {
  const row = altered[i]
  row.prev = altered[i - 1].hash
  const { hash, ...unsigned } = row
  row.hash = createHash('sha256').update(row.prev + '\n' + canonical(unsigned)).digest('hex')
}
reject('Basis', { journal: encode(altered), seal: JSON.stringify(seal(altered)) },
  'Replay', index + 1, 'Invariantenfehler')
console.log(root)

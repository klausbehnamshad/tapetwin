import { readFileSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import assert from 'node:assert/strict'

const root = mkdtempSync(join(tmpdir(), 'tapetwin-p3-'))
const tool = fileURLToPath(new URL('./verify.mjs', import.meta.url))
const fixture = fileURLToPath(new URL('../fixtures/synth/', import.meta.url))
const files = {
  journal: 'synth.journal.jsonl', diar2: 'synth.diar2.json',
  audio: 'synth.wav', seal: 'synth.seal.json', expect: 'synth.expected.json'
}
const original = Object.fromEntries(Object.entries(files).map(
  ([key, file]) => [key, readFileSync(join(fixture, file))]))
const lines = original.journal.toString('utf8').trimEnd().split('\n')
function mutate(number, change) {
  const damaged = [...lines]
  const row = JSON.parse(damaged[number - 1])
  change(row)
  damaged[number - 1] = JSON.stringify(row)
  assert.notEqual(lines[number - 1], damaged[number - 1])
  return damaged.join('\n') + '\n'
}
const altered = mutate(3, row => { row.actor = (row.actor[0] === 'X' ? 'Y' : 'X') + row.actor.slice(1) })
const badHash = mutate(3, row => { row.hash = (row.hash[0] === '0' ? '1' : '0') + row.hash.slice(1) })
const malformed = mutate(3, row => { row.actor = '' })
const reordered = [lines[0], lines[2], lines[1], ...lines.slice(3)]
const brokenSeal = JSON.parse(original.seal)
brokenSeal.lastHash = '0'.repeat(64)
const wrong = JSON.parse(original.expect.toString('utf8'))
wrong.doc.sentences[2].speaker = 'Interviewee'
const badAudio = Buffer.from(original.audio)
badAudio[badAudio.length - 1] ^= 1

for (const [label, key, bytes, stage, line] of [
  ['Byte', 'journal', altered, 'Hashfehler', 3],
  ['Hash', 'journal', badHash, 'Hashfehler', 3],
  ['Schema', 'journal', malformed, 'Schemafehler', 3],
  ['Reihenfolge', 'journal', reordered.join('\n') + '\n', 'Kettenfehler', 2],
  ['Ende', 'journal', lines.slice(0, -1).join('\n') + '\n', 'Siegelfehler', lines.length],
  ['Siegel', 'seal', JSON.stringify(brokenSeal), 'Siegelfehler', lines.length],
  ['Audio', 'audio', badAudio, 'Bindung', 1],
  ['JSON', 'diar2', Buffer.concat([original.diar2, Buffer.from(' ')]), 'Bindung', 1],
  ['Soll', 'expect', JSON.stringify(wrong), 'Sollfassung', lines.length]
]) {
  const damaged = join(root, label + '-' + files[key])
  writeFileSync(damaged, bytes, { flag: 'wx' })
  const args = Object.entries(files).flatMap(([kind, file]) =>
    ['--' + kind, kind === key ? damaged : join(fixture, file)])
  const result = spawnSync(process.execPath, [tool, ...args], { encoding: 'utf8' })
  if (result.error) throw result.error
  assert.equal(result.status, 1, result.stdout + result.stderr)
  assert.ok(result.stderr.startsWith(stage + ', Zeile ' + line + ':'), result.stderr)
  console.log(label, 'Exit', result.status, result.stderr.trim())
}
console.log(root)

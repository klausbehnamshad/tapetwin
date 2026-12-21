import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parseDoc, replay } from '../src/core.ts'
import { append, decode, header, hex, seal, verify } from '../src/journal.ts'

const fixture = file => readFileSync(new URL('../fixtures/synth/' + file, import.meta.url))
export const canaries = JSON.parse(fixture('kanarien.json'))
const tag = n => canaries[n - 1].value

// Insert a padded INFO comment before the data chunk in the plain PCM WAV.
function taggedAudio() {
  const wav = fixture('synth.wav')
  assert.equal(wav.toString('ascii', 0, 4), 'RIFF')
  assert.equal(wav.toString('ascii', 8, 12), 'WAVE')
  assert.equal(wav.toString('ascii', 36, 40), 'data')
  const comment = Buffer.from(tag(12) + '\0', 'ascii')
  const list = Buffer.alloc(20 + comment.length + (comment.length % 2))
  list.write('LIST')
  list.writeUInt32LE(list.length - 8, 4)
  list.write('INFOICMT', 8)
  list.writeUInt32LE(comment.length, 16)
  comment.copy(list, 20)
  const result = Buffer.concat([wav.subarray(0, 36), list, wav.subarray(36)])
  result.writeUInt32LE(result.length - 8, 4)
  return result
}

export function canarySample() {
  const audio = taggedAudio()
  const original = JSON.parse(fixture('synth.diar2.json'))
  original.meta.input_sha256 = hex(audio)
  original.reviewExtension = tag(1)
  original.sentences[0].reviewExtension = tag(2)
  original.words[0].reviewExtension = tag(3)
  original.speakers[0].label = tag(4)
  original.hoerliste[0].art = tag(5)
  const input = Buffer.from(JSON.stringify(original))
  const source = decode(fixture('synth.journal.jsonl').toString('utf8'))
  let lines = [header(hex(input), hex(audio), 'synth.diar2.json', tag(9) + '.wav', source[0].ts)]
  for (const row of source.slice(1)) {
    lines = append(lines, row.seq === 1 ? tag(7) : row.actor, row.action, row.target, row.after, row.ts)
  }
  // An undone edit leaves its private text solely in the journal.
  lines = append(lines, 'DEMO', 'satz_text', 's:0', { text: tag(6) }, '2026-12-20T10:00:40.000Z')
  lines = append(lines, 'DEMO', 'rueckgaengig', 'seq:8', { seq: 8 }, '2026-12-20T10:00:45.000Z')
  verify(lines, hex(input), hex(audio), seal(lines))
  const state = replay(parseDoc(JSON.parse(input)), lines)
  assert.ok(!JSON.stringify(state.doc).includes(tag(6)))
  assert.ok(state.marks.some(mark => mark.status === 'accepted' && mark.words.includes('w:13')))
  const annotations = [{ word: 'w:13', kind: 'unclear', text: tag(10) }]
  const profileName = tag(11)
  const replacements = structuredClone(state.marks)
  replacements[0].note = tag(8)

  // Check each field path and the multiplicity across independent inputs.
  // The replayed document is a derived copy, not an additional source.
  const inputs = { diar2: original, journal: lines, replacements, annotations, profileName }
  const sources = JSON.stringify(inputs) + audio.toString('latin1')
  assert.equal(canaries.length, 12)
  canaries.forEach(({ value, field }, i) => {
    assert.equal(value, 'KANARIE-' + String(i + 1).padStart(2, '0'))
    assert.equal(sources.split(value).length - 1, 1, field)
    if (i === 11) assert.ok(audio.includes(value))
    else {
      const keys = field.replace(/\[(\d+)\]/g, '.$1').split('.')
      const item = keys.reduce((obj, key) => obj[key], inputs)
      assert.ok(item.includes(value), field)
    }
  })
  return { state, lines, annotations, profileName, replacements, audio }
}

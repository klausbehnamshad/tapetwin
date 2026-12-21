import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import Ajv from 'ajv'
import { describe, expect, it } from 'vitest'
import { cleanDoc, parseDoc, replay, type Doc, type State } from '../src/core.ts'
import { append, canonical, decode, encode, header, hex, seal, undoSeq, verify, type Line } from '../src/journal.ts'

const raw = (file: string) => readFileSync(new URL('../' + file, import.meta.url))
const json = (file: string) => JSON.parse(raw(file).toString())
const data = (ext: string) => raw('fixtures/synth/synth.' + ext)
const source = (): Doc => parseDoc(JSON.parse(data('diar2.json').toString()))
const entries = decode(data('journal.jsonl').toString())
const checked = entries.slice(0, 2)
const hash = hex(data('diar2.json'))
const audio = hex(data('wav'))
const proof = seal(entries)
const event = (lines: Line[], action: string, target: string, after = {}) =>
  append(lines, 'QA', action, target, after)

function checkLinks({ doc }: State) {
  expect(doc.turns.flatMap(t => t.sentences)).toEqual(doc.sentences.map(s => s.i))
  for (const w of doc.words) {
    const s = doc.sentences[w.sentence]
    expect(s.i).toBe(w.sentence)
    expect(s.start).toBeLessThanOrEqual(w.start)
    expect(s.end).toBeGreaterThanOrEqual(w.end)
  }
  for (const list of [doc.turns, doc.sentences, doc.words, doc.hoerliste]) {
    expect(new Set(list.map(x => x.id)).size).toBe(list.length)
  }
  const short = doc.sentences.find(s => s.kurzantwort)!
  expect(doc.turns.filter(t => t.sentences.includes(short.i)).map(t => t.sentences)).toEqual([[short.i]])
  expect(doc.turns.flatMap(t => t.einwuerfe.map(e => e.text))).toEqual(['Mhm.'])
}

describe('F1 · document integrity', () => {
  it('accepts extensions and rejects damaged bounds, links and duplicate identifiers', () => {
    const doc = source()
    doc.tool = 'diar2-merge 99'
    doc.words[0].id = 'foreign extension'
    const result = cleanDoc(replay(parseDoc(doc), entries))
    expect(result.tool).toBe(doc.tool)
    expect(result.words[0].id).toBe('foreign extension')
    expect(result.words[1]).not.toHaveProperty('id')
    expect(result.sample_extension).toEqual(doc.sample_extension)
    expect(doc.sentences).toHaveLength(6)
    expect(() => parseDoc({})).toThrow()
    for (const patch of [{ end: -1 }, { sentence: 100 }, { text: '' }, { i: 1 }]) {
      const bad = source()
      Object.assign(bad.words[0], patch)
      expect(() => parseDoc(bad)).toThrow()
    }
  })
})

describe('F2 · roles and hints', () => {
  it('keeps roles separate even if no hints exist', () => {
    const doc = source()
    doc.hoerliste = []
    expect(replay(doc, entries.slice(0, 1))).toMatchObject({ role: false, status: [] })
    const swapped = replay(doc, event(entries.slice(0, 1), 'rollen_getauscht', 'rolle'))
    expect(swapped.role).toBe(true)
    expect(swapped.doc.words[0].speaker).toBe('Interviewee')
    expect(swapped.doc.sentences[0].speaker).toBe('Interviewee')
    expect(swapped.doc.words[0].speaker_raw).toBe(doc.words[0].speaker_raw)
    expect(doc.words[0].speaker).toBe('Interviewer')
  })
  it('switches role order for custom names while keeping the acoustic speaker labels', () => {
    const doc = parseDoc(JSON.parse(data('diar2.json').toString()
      .replaceAll('Interviewer', 'A').replaceAll('Interviewee', 'B')))
    const swapped = replay(doc, event(entries.slice(0, 1), 'rollen_getauscht', 'rolle'))
    expect(swapped.doc.speakers.map(sp => sp.name)).toEqual(['B', 'A'])
    expect(swapped.doc.words[0].speaker).toBe('A')
    expect(swapped.doc.words[0].speaker_raw).toBe(doc.words[0].speaker_raw)
  })
  it('keeps two reasons in a shared window independent', () => {
    const { status } = replay(source(), entries.slice(0, 3))
    expect(status).toEqual(['confirmed', 'open', 'open', 'open'])
    expect(replay(source(), entries).status).toEqual(['confirmed', 'corrected', 'deferred', 'open'])
    expect(() => replay(source(), [entries[0], entries[2]])).toThrow(/roles/)
  })
})

describe('F4 · edit operations and undo', () => {
  it('splits, reassigns, edits, undoes and reopens with referential integrity at every step', () => {
    const doc = source()
    const edited = event(entries.slice(0, 5), 'satz_text', 's:n3.1', { text: 'Wann war das?' })
    const undo = event(edited, 'rueckgaengig', 'seq:5', { seq: 5 })
    expect(undoSeq(undo)).toBe(4)
    for (let n = 1; n <= undo.length; n++) checkLinks(replay(doc, undo.slice(0, n)))
    expect(replay(doc, edited).doc.sentences[2].text).toBe('Wann war das?')
    const result = replay(doc, decode(encode(undo)))
    expect(result).toEqual(replay(doc, entries.slice(0, 5)))
    expect(result.doc.sentences[2]).toMatchObject({
      id: 's:n3.1', speaker: 'Interviewer', text: 'War das vor dem Umbau?'
    })
    expect(undo).toHaveLength(7)
    expect(undo[5].action).toBe('satz_text')
    expect(() => replay(doc, event(undo, 'rueckgaengig', 'seq:5', { seq: 5 }))).toThrow(/Zeile 8/)
  })
  it('preserves the first repeated token and interpolates its replacements', () => {
    const doc = source()
    const edited = event(checked, 'satz_text', 's:3', {
      text: doc.sentences[3].text.replace('sehr sehr', 'sehr viel zu')
    })
    const { words } = replay(doc, edited).doc
    expect(words[16]).toMatchObject(doc.words[16])
    expect(words[17]).toMatchObject({ text: 'viel', start: words[16].end, timed: false, time_source: 'korrektur' })
    expect(words[18]).toMatchObject({ text: 'zu', start: words[17].end, end: doc.words[18].start })
    expect(words[19].id).toBe('w:18')
  })
  it('preserves independent punctuation timestamps and interjection extensions', () => {
    const doc = source()
    doc.words[4].text = 'Bahnhof'
    const boundary = doc.words[4].end
    doc.words.splice(5, 0, { ...doc.words[4], i: 42, text: '?', start: boundary })
    doc.turns.find(t => t.einwuerfe.length)!.einwuerfe[0].extension = 'metadata'
    const state = replay(doc, event(checked, 'satz_text', 's:0', { text: 'Wo war der alte Bahnhof?' }))
    expect(state.doc.words[5]).toMatchObject({ text: '?', start: boundary, id: 'w:5' })
    expect(cleanDoc(state).turns.flatMap(t => t.einwuerfe)[0].extension).toBe('metadata')
  })
  it('includes a standalone interjection in the turn exactly once', () => {
    const doc = source()
    doc.words[12].einwurf = true
    doc.sentences[2].kurzantwort = false
    doc.turns.splice(2, 1)
    const result = replay(doc, checked)
    expect(result.doc.turns.flatMap(t => t.sentences)).toEqual([0, 1, 2, 3, 4, 5])
    expect(result.doc.turns.flatMap(t => t.einwuerfe.map(e => e.text))).toEqual(['Ja.', 'Mhm.'])
  })
  it('rejects unknown target words and mismatched reasons', () => {
    for (const after of [{ word: 'w:0' }, { word: 'w:5' }, { word: 'w:7', hint: 'h:3' }]) {
      expect(() => replay(source(), event(checked, 'satz_teilen', 's:1', after))).toThrow(/Zeile 3/)
    }
  })
})

describe('F5 and F6 · canonical journal and independent reference', () => {
  it('replays the fixture and agrees with independent SHA-256 calculations', () => {
    expect(encode(entries)).toBe(data('journal.jsonl').toString())
    expect(proof).toEqual(JSON.parse(data('seal.json').toString()))
    expect(canonical({ 9: 'ä', 10: [0.71, null] })).toBe('{"10":[0.71,null],"9":"ä"}')
    const h = header(hash, audio, 'synth.diar2.json', 'synth.wav', entries[0].ts)
    expect(h).toEqual(entries[0])
    for (const { hash, ...row } of entries) {
      expect(createHash('sha256').update(row.prev + '\n' + canonical(row)).digest('hex')).toBe(hash)
    }
    verify(entries, hash, audio, proof)
    expect(replay(source(), entries)).toMatchObject(JSON.parse(data('expected.json').toString()))
  })
  it('rejects noncanonical rows, missing actors, modified bindings, an incomplete chain and reordering', () => {
    expect(() => decode(' ' + encode(entries))).toThrow(/Zeile 1/)
    expect(() => append(checked, '  ', 'rolle_geprueft', 'rolle', {})).toThrow()
    expect(() => verify(entries, hash, hash)).toThrow(/Bindung/)
    expect(() => verify(entries, audio)).toThrow(/Bindung/)
    expect(() => verify(entries.slice(0, -1), hash, audio, proof)).toThrow(/Siegel/)
    expect(() => verify([entries[0], entries[2]], hash)).toThrow(/Zeile 2/)
    expect(() => event(checked, 'satz_sprecher', 'w:9', { speaker: 'Interviewer' })).toThrow()
  })
})

describe('B2 · journal diagnostics', () => {
  function failingRow(patch: Partial<Line>) {
    return () => verify([...checked, { ...entries[2], ...patch }], hash)
  }

  it('distinguishes malformed fields, broken links and stale digests on the same row', () => {
    expect(failingRow({ actor: ' ' })).toThrow(/^Schemafehler, Zeile 3:/)
    expect(failingRow({ hash: 'AA' })).toThrow(/^Schemafehler, Zeile 3:/)
    expect(failingRow({ prev: '0'.repeat(64) })).toThrow(/^Kettenfehler, Zeile 3:/)
    expect(failingRow({ seq: 5 })).toThrow(/^Kettenfehler, Zeile 3:/)
    expect(failingRow({ actor: 'Other' })).toThrow(/^Hashfehler, Zeile 3:/)
    expect(() => verify(entries, hash, audio, { ...proof, lastHash: hash }))
      .toThrow(/^Siegelfehler, Zeile 8:/)
  })

  it('proves that a validly shaped but incorrect hash reaches the digest check', () => {
    const row = { ...entries[2], hash: '0'.repeat(64) }
    const validate = new Ajv().compile(json('schemas/action.schema.json'))
    expect(validate(row)).toBe(true)
    expect(() => verify([...checked, row], hash)).toThrow(/^Hashfehler, Zeile 3:/)
  })

  it('locates invalid text encoding and malformed JSON on the physical line', () => {
    expect(decode(data('journal.jsonl'))).toEqual(entries)
    const prefix = encode(checked)
    const invalid = Buffer.concat([Buffer.from(prefix), Buffer.from([255, 10])])
    expect(() => decode(invalid)).toThrow(/^Schemafehler, Zeile 3: invalid UTF-8/)
    expect(() => decode(prefix + '{')).toThrow(/^Schemafehler, Zeile 3:/)
    expect(() => decode('')).toThrow(/^Kettenfehler, Zeile 1:/)
  })
})

describe('F7 · reviewed protection spans', () => {
  it('allows two people with the same spelling and preserves punctuation', () => {
    const pending = entries.slice(0, -1)
    const { marks } = replay(source(), pending)
    expect(marks.map(m => m.status)).toEqual(['accepted', 'pending'])
    const rejected = event(pending, 'schutz_verwerfen', marks[1].id)
    const separate = event(rejected, 'schutz_setzen', 'w:25', { end: 'w:26', category: 'Person' })
    expect(replay(source(), separate).marks.map(m => m.replacement)).toEqual(['[Person 1]', '[Person 2]'])
    const final = event(separate, 'schutz_setzen', 'w:4', { end: 'w:4', category: 'Ort' })
    expect(replay(source(), final).marks.at(-1)).toMatchObject({ text: 'Bahnhof', suffix: '?' })
    expect(replay(source(), event(pending, 'schutz_bestaetigen', marks[1].id)).marks[1].status).toBe('accepted')
  })
  it('proposes fresh occurrences introduced by corrections for separate confirmation', () => {
    const edited = event(entries, 'satz_text', 's:5', { text: 'Danke, Henrike Wallbrunn!' })
    expect(replay(source(), edited).marks.at(-1)).toMatchObject({
      status: 'pending', text: 'Henrike Wallbrunn', suffix: '!', replacement: '[Person 1]'
    })
  })
  it('flags a name when an inserted word disrupts its protected span', () => {
    const doc = source()
    const edited = event(entries, 'satz_text', 's:3', {
      text: doc.sentences[3].text.replace('Henrike', 'Henrike von')
    })
    const state = replay(doc, edited)
    expect(state.marks.map(m => m.status)).toEqual(['invalid', 'accepted'])
    const fixed = event(edited, 'schutz_setzen', 'w:13', { end: 'w:14', category: 'Person' })
    expect(replay(doc, fixed).marks.every(m => m.status === 'accepted')).toBe(true)
  })
})

it('F11 and B14b · accepts all fifteen actions and rejects invalid examples for every schema', () => {
  const ajv = new Ajv()
  const valid = json('schemas/valid.json')
  const invalid = json('schemas/invalid.json')
  expect(new Set(valid.action.map((a: Line) => a.action)).size).toBe(15)
  for (const key of Object.keys(valid)) ajv.addSchema(json('schemas/' + key + '.schema.json'))
  for (const key of Object.keys(valid)) {
    const validate = ajv.getSchema(key + '.schema.json')!
    for (const item of [valid[key]].flat()) expect(validate(item)).toBe(true)
    for (const item of [invalid[key]].flat()) expect(validate(item)).toBe(false)
  }
  const line = ajv.getSchema('journal-line.schema.json')!
  for (const entry of entries) expect(line(entry)).toBe(true)
})

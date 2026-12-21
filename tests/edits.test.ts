import { describe, it, expect } from 'vitest'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import Ajv from 'ajv'
import { append, canonical, decode, encode, hex, seal, verify, type Line } from '../src/journal.ts'
import { cleanDoc, findMatches, parseDoc, replay, withBasis, type State } from '../src/core.ts'

const raw = (file: string) => readFileSync(new URL('../' + file, import.meta.url))
const input = raw('fixtures/synth/synth.diar2.json')
const source = parseDoc(JSON.parse(input.toString()))
const example = decode(raw('fixtures/synth/synth.journal.jsonl'))
const validate = new Ajv().compile(JSON.parse(raw('schemas/action.schema.json').toString()))

// Independent structural assertions, run after each transition and each undo.
function invariants(state: State) {
  const { doc, marks, annotations, aliases, audio } = state
  const byID = new Map(doc.words.map(w => [w.id, w]))
  assert.equal(byID.size, doc.words.length)
  for (const list of [doc.sentences, doc.turns, doc.hoerliste]) {
    assert.equal(new Set(list.map(item => item.id)).size, list.length)
  }
  assert.deepEqual(doc.turns.flatMap(t => t.sentences), doc.sentences.map(s => s.i))
  const sentenceIDs = new Set(doc.sentences.map(s => s.id))
  for (const [old, current] of Object.entries(aliases)) {
    assert.ok(!sentenceIDs.has(old) && sentenceIDs.has(current))
  }
  for (const [i, w] of doc.words.entries()) {
    const s = doc.sentences[w.sentence]
    assert.equal(w.i, i)
    assert.equal(s.i, w.sentence)
    assert.ok(s.start <= w.start && w.start <= w.end && w.end <= s.end)
  }
  for (const [i, t] of doc.turns.entries()) {
    for (const index of t.sentences) {
      const s = doc.sentences[index]
      if (s.kurzantwort) assert.equal(t.sentences.length, 1)
      assert.ok(s.start >= t.start && s.end <= t.end)
    }
    const previous = doc.turns[i - 1]
    if (previous?.speaker === t.speaker) {
      assert.ok(previous.einwuerfe.length || t.einwuerfe.length ||
        [...previous.sentences, ...t.sentences].some(k => doc.sentences[k].kurzantwort))
    }
  }
  const events = doc.turns.flatMap(t => t.einwuerfe.map(e => e.text)).join(' ')
  assert.equal(events, doc.words.filter(w => w.einwurf).map(w => w.text).join(' '))
  for (const a of annotations) {
    assert.ok(sentenceIDs.has(a.satz))
    if (a.nach_wort !== null) assert.equal(doc.sentences[byID.get(a.nach_wort)!.sentence].id, a.satz)
  }
  const seen = new Set<string>()
  for (const m of marks.filter(m => m.status === 'accepted')) {
    const group = m.words.map(w => byID.get(w)!)
    for (const [i, word] of group.entries()) {
      assert.equal(word.i, group[0].i + i)
      assert.equal(word.sentence, group[0].sentence)
      assert.ok(!seen.has(word.id))
      seen.add(word.id)
    }
    assert.equal(group.map(w => w.text).join(' '), m.prefix + m.text + m.suffix)
  }
  const protectedIDs = new Set(marks.filter(m => m.status === 'accepted').map(m => m.id))
  for (const a of audio) for (const id of a.spanne.split('+')) assert.ok(protectedIDs.delete(id))
}

type Action = [string, string, Record<string, unknown>]
function session(initial = example.slice(0, 1), doc = source) {
  let lines = initial
  let state = replay(doc, lines)
  const perform = (action: string, target: string, payload: any) => {
    const after = withBasis(state, action, payload)
    const next = append(lines, 'QA', action, target, after, '2026-12-20T14:00:00Z')
    state = replay(doc, next)
    lines = next
    invariants(state)
    return state
  }
  return {
    perform,
    get state() { return state },
    get lines() { return lines },
    undo() { return perform('rueckgaengig', 'seq:' + state.undo, { seq: state.undo }) },
    reload() {
      const imported = decode(encode(lines))
      verify(imported, hex(input), undefined, seal(lines))
      assert.deepEqual(replay(doc, imported), state)
    }
  }
}

function search(state: State, suche: string, ersatz: string, gross_klein = true) {
  return { suche, ersatz, gross_klein, ...findMatches(state, suche, gross_klein) }
}
const join: Action = ['satz_verbinden', 's:3', { erster: 's:3', zweiter: 's:4' }]
const mark: Action = ['schutz_setzen', 'w:13', { end: 'w:14', category: 'Person' }]
const audio = (id: string, modus = 'silence'): Action => ['audio_intervall', id,
  { spanne: id, start: source.words[13].start - 0.15, ende: source.words[26].end + 0.15, bestaetigt: true, modus }]
const roles: Action = ['rolle_geprueft', 'rolle', {}]

describe('B3, B4, B5 · transcript annotations and structural edits', () => {
  it('protects, joins across a protected selection, annotates, replaces, undoes and reloads every step', () => {
    const s = session()
    const history = [s.state]
    history.push(s.perform(...roles))
    history.push(s.perform(...mark))
    history.push(s.perform(...join))
    assert.equal(s.state.aliases['s:4'], 's:3')
    assert.equal(s.state.doc.sentences[3].end, source.sentences[4].end)
    assert.deepEqual(s.state.doc.words.map(w => w.id), history[2].doc.words.map(w => w.id))
    history.push(s.perform('marke_setzen', 'm:4', {
      marke: 'm:4', typ: 'pause', satz: 's:4', nach_wort: 'w:25', zeit: source.words[25].end, dauer: 3
    }))
    assert.equal(s.state.annotations[0].satz, 's:3')
    const after = search(s.state, 'henrike', 'Mira', false)
    expect(after).toMatchObject({ uebersprungen: 1, ziele: [
      { satz: 's:3', von: 'w:25', bis: 'w:25', vorher: 'Henrike' }
    ] })
    s.perform('ersetzen', 'transkript', after)
    assert.equal(s.state.doc.words[13].text, 'Henrike')
    assert.equal(s.state.doc.words[25].text, 'Mira')
    assert.equal(s.state.doc.words[25].time_source, 'korrektur')
    expect(s.state.annotations[0]).toMatchObject({ nach_wort: 'w:24', zeit: source.words[24].end })
    assert.deepEqual(s.state.marks.map(m => m.status), ['accepted', 'invalid'])
    s.reload()
    for (const previous of history.reverse()) {
      assert.deepEqual(s.undo(), previous)
      s.reload()
    }
  })

  it('requires review for a name that becomes a match across a joined boundary', () => {
    const s = session(example.slice(0, 2))
    s.perform('satz_teilen', 's:4', { word: 'w:26' })
    s.perform(...mark)
    assert.equal(s.state.marks.length, 1)
    const previous = s.state
    s.perform('satz_verbinden', 's:4', { erster: 's:4', zweiter: 's:n2.1' })
    assert.deepEqual(s.state.marks.map(m => m.status), ['accepted', 'pending'])
    assert.deepEqual(s.state.marks[1].words, ['w:25', 'w:26'])
    s.reload()
    assert.deepEqual(s.undo(), previous)
  })

  it('moves an annotation to sentence start or to the new right half and removes it reversibly', () => {
    const s = session(example.slice(0, 2))
    s.perform('marke_setzen', 'm:2', {
      marke: 'm:2', satz: 's:1', nach_wort: 'w:7', zeit: source.words[7].end, typ: 'unclear', text: 'Vielleicht'
    })
    s.perform('satz_teilen', 's:1', { word: 'w:7' })
    assert.equal(s.state.annotations[0].satz, 's:n3.1')
    s.perform('satz_text', 's:n3.1', { text: 'Ist das vor dem Umbau?' })
    expect(s.state.annotations[0]).toMatchObject({ nach_wort: null, zeit: source.words[7].start })
    const before = s.state
    s.perform('marke_entfernen', 'm:2', { marke: 'm:2' })
    assert.equal(s.state.annotations.length, 0)
    assert.deepEqual(s.undo(), before)
    s.reload()
  })

  it('preserves a standalone interjection across turns, flattens aliases and assigns a fresh split ID', () => {
    const doc = structuredClone(source)
    doc.words[12].einwurf = true
    doc.words[12].speaker = doc.sentences[2].speaker = 'Interviewer'
    doc.sentences[2].kurzantwort = false
    doc.turns.splice(2, 1)
    const s = session(example.slice(0, 2), doc)
    s.perform(...join)
    s.perform('satz_verbinden', 's:1', { erster: 's:1', zweiter: 's:3' })
    assert.deepEqual(s.state.aliases, { 's:2': 's:1', 's:3': 's:1', 's:4': 's:1' })
    assert.deepEqual(s.state.doc.turns.flatMap(t => t.einwuerfe.map(e => e.text)), ['Ja.', 'Mhm.'])
    s.perform('satz_teilen', 's:1', { word: 'w:21' })
    assert.equal(s.state.doc.sentences[2].id, 's:n4.1')
    assert.equal(s.state.aliases['s:4'], 's:1')
    expect(() => s.perform('satz_verbinden', 's:0', { erster: 's:0', zweiter: 's:5' })).toThrow(/another speaker/)
  })

  it('keeps a multiword aside as one event across a join and preserves its extension', () => {
    const doc = structuredClone(source)
    const word = doc.words[12]
    Object.assign(word, { einwurf: true, speaker: 'Interviewer', text: 'Ja' })
    const { start, end } = word
    doc.words.splice(13, 0, { ...word, i: 30, text: 'genau.', start: (start + end) / 2 })
    Object.assign(doc.sentences[2], { speaker: 'Interviewer', text: 'Ja genau.', kurzantwort: false })
    doc.turns.splice(2, 1)
    doc.turns[1].einwuerfe.push({ speaker: 'Interviewer', start, end, text: 'Ja genau.', extra: 7 })
    const s = session(example.slice(0, 2), doc)
    s.perform('satz_verbinden', 's:1', { erster: 's:1', zweiter: 's:3' })
    expect(s.state.doc.turns.flatMap(t => t.einwuerfe)).toMatchObject([
      { speaker: 'Interviewer', start, end, text: 'Ja genau.', extra: 7 },
      { speaker: 'Interviewer', text: 'Mhm.' }
    ])
  })

  it('binds multiple sentences in source order and changes only the selected spans', () => {
    const s = session(example.slice(0, 2))
    const after = search(s.state, 'Henrike Wallbrunn', 'Mira')
    assert.equal(after.ziele.length, 2)
    after.ziele.reverse()
    const basis = withBasis(s.state, 'ersetzen', after).basis
    const independent = createHash('sha256').update(canonical(s.state.doc.sentences.slice(3, 5))).digest('hex')
    assert.equal(basis, independent)
    const prior = s.state
    s.perform('ersetzen', 'transkript', after)
    assert.deepEqual(s.state.doc.words.filter(w => w.text === 'Mira').map(w => w.id), ['w:n2.1', 'w:n2.2'])
    assert.deepEqual(s.undo(), prior)
    s.perform('ersetzen', 'transkript', { ...after, ziele: [after.ziele[0]] })
    assert.ok(s.state.doc.sentences[3].text.includes('Wallbrunn'))
    assert.ok(s.state.doc.sentences[4].text.includes('Mira'))
    s.perform('ersetzen', 'transkript', search(s.state, 'bahnhof', 'Bahnsteig', false))
    assert.equal(s.state.doc.sentences[0].text, 'Wo stand der alte Bahnsteig?')
  })

  it('rejects a stale basis after valid rehashing and detects stale, overlapping or protected targets', () => {
    const s = session(example.slice(0, 2))
    const payload = withBasis(s.state, 'ersetzen', search(s.state, 'Henrike', 'Mira'))
    const bad = append(s.lines, 'QA', 'ersetzen', 'transkript', { ...payload, basis: 'a'.repeat(64) })
    verify(bad, hex(input), undefined, seal(bad))
    expect(() => replay(source, decode(encode(bad)))).toThrow(/Zeile 3.*Invariantenfehler.*basis/)
    const [target] = payload.ziele
    const attempt = (ziele: unknown[]) => s.perform('ersetzen', 'transkript', { ...payload, ziele })
    for (const changed of [{ vorher: 'falsch' }, { bis: 'w:14' }, { satz: 's:4' }]) {
      expect(() => attempt([{ ...target, ...changed }])).toThrow(/Invariantenfehler/)
    }
    expect(() => attempt([target, target])).toThrow(/Invariantenfehler/)
    s.perform(...mark)
    expect(() => attempt([target])).toThrow(/protected/)
    expect(() => s.perform('ersetzen', 'transkript', { ...payload, uebersprungen: 1 })).toThrow(/protected/)
    expect(() => s.perform('marke_setzen', 'm:3', {
      marke: 'm:3', typ: 'gap', satz: 's:0', nach_wort: 'w:25', zeit: 0
    })).toThrow(/anchor/)
  })
})

it('B10 · stores disjoint audio decisions, replaces intersecting groups and invalidates on edits', () => {
  const s = session(example)
  const one = 'm:n6.1', two = 'm:n6.2'
  s.perform(...audio(one))
  s.perform(...audio(two, 'tone'))
  assert.equal(s.state.audio.length, 2)
  s.perform(...audio(one + '+' + two))
  assert.equal(s.state.audio.length, 1)
  s.perform(...audio(two))
  assert.deepEqual(s.state.audio.map(a => a.spanne), [two])
  const prior = s.state
  s.perform(...join)
  assert.deepEqual(s.state.audio, [])
  assert.deepEqual(s.undo(), prior)
  expect(() => s.perform(...audio('m:n8.1'))).toThrow(/unknown/)
  expect(() => s.perform(...audio(one + '+' + one))).toThrow(/duplicate/)
  expect(() => s.perform(...audio(one, 'other'))).toThrow(/Schemafehler/)
  s.reload()
})

it('B14b · schema and journal agree for all annotation shapes and require a basis', () => {
  for (const typ of ['pause', 'gap', 'cut', 'vocal', 'incident', 'unclear']) {
    const s = session(example.slice(0, 2))
    const payload = { marke: 'm:2', satz: 's:0', nach_wort: null, zeit: 0.3, typ,
      ...(typ === 'pause' ? { dauer: 1 } : ['cut', 'gap'].includes(typ) ? {} : { text: 'Test' }) }
    s.perform('marke_setzen', 'm:2', payload)
    assert.ok(validate(s.lines.at(-1)))
    const missing = { ...s.lines.at(-1), after: payload }
    assert.ok(!validate(missing))
    expect(() => verify([...s.lines.slice(0, -1), missing] as Line[], hex(input))).toThrow(/Schemafehler/)
  }
})

it('P1 · 200 deterministic mixed histories cover every action and restore the initial state', () => {
  let seed = 0x20261220
  const choose = <T>(values: T[]): T => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return values[Math.floor((seed / 2 ** 32) * values.length)]
  }
  const seen = new Set<string>()
  const reference = replay(source, example.slice(0, 1))
  for (let run = 0; run < 200; run++) {
    const s = session()
    for (let i = 0; i < 12; i++) {
      const state = s.state
      const candidates: Action[] = [roles, ['rollen_getauscht', 'rolle', {}]]
      if (state.role) {
        const { doc } = state
        candidates.push(['hinweis_entschieden', choose(doc.hoerliste).id,
          { status: choose(['confirmed', 'corrected', 'deferred']) }])
        candidates.push(['satz_sprecher', 's:0', { speaker: choose(doc.speakers).name }])
        candidates.push(['satz_text', 's:5', { text: choose(['Danke.', 'Bitte.', 'Vielen Dank!']) }])
        if (!state.aliases['s:4']) candidates.push(join)
        if (doc.sentences[doc.words.find(w => w.id === 'w:7')!.sentence].id === 's:1') {
          candidates.push(['satz_teilen', 's:1', { word: 'w:7', hint: 'h:1' }])
        }
        const typ = choose(['pause', 'gap', 'cut', 'vocal', 'incident', 'unclear'])
        const word = choose(doc.words)
        const id = 'm:' + s.lines.length
        candidates.push(['marke_setzen', id, {
          marke: id, satz: doc.sentences[word.sentence].id, nach_wort: word.id, zeit: word.end, typ,
          ...(typ === 'pause' ? { dauer: 3 } : ['cut', 'gap'].includes(typ) ? {} : { text: 'Test' })
        }])
        if (state.annotations.length) {
          const { marke } = choose(state.annotations)
          candidates.push(['marke_entfernen', marke, { marke }])
        }
        if (!state.marks.length) candidates.push(mark)
        const pending = state.marks.find(m => m.status === 'pending')
        if (pending) candidates.push(['schutz_bestaetigen', pending.id, {}], ['schutz_verwerfen', 'all', {}])
        const accepted = state.marks.filter(m => m.status === 'accepted')
        if (accepted.length) candidates.push(audio(choose(accepted).id, choose(['tone', 'silence'])))
        const [from, to] = doc.words.some(w => w.text === 'sehr') ? ['sehr', 'ganz'] : ['ganz', 'sehr']
        const after = search(state, from, to)
        if (after.ziele.length > 1 && choose([true, false])) after.ziele = [choose(after.ziele)]
        candidates.push(['ersetzen', 'transkript', after])
        if (state.undo) candidates.push(['rueckgaengig', 'seq:' + state.undo, { seq: state.undo }])
      }
      const next = choose(candidates)
      seen.add(next[0])
      s.perform(...next)
    }
    while (s.state.undo !== null) s.undo()
    s.reload()
    assert.deepEqual(s.state, reference)
    assert.deepEqual(cleanDoc(s.state), cleanDoc(reference))
  }
  const catalog = JSON.parse(raw('schemas/valid.json').toString()).action as Line[]
  assert.deepEqual(seen, new Set(catalog.map(l => l.action)))
}, 60_000)

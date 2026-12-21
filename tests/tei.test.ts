import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { tei } from '../src/tei.ts'
import type { OutputView } from '../src/view.ts'
import { readTei } from '../tools/check-tei.mjs'

const sample = (): OutputView =>
  JSON.parse(readFileSync(new URL('../fixtures/synth/view.json', import.meta.url), 'utf8'))
const xml = (view: OutputView) => new TextDecoder('utf-8', { fatal: true }).decode(tei(view))

describe('B8 · TEI P5', () => {
  it('encodes every annotation at its original position, deterministically', () => {
    const view = sample()
    const before = structuredClone(view)
    const bytes = tei(view)
    expect(bytes[0]).toBe(60)
    expect(tei(view)).toEqual(bytes)
    expect(view).toEqual(before)
    expect(xml(view)).toContain('ab<pc type="abbruch">/</pc> <name type="person">[Person 1]</name>.')
    expect(readTei(bytes).rows).toEqual([['befragt', 0, 6.5, [
      'Dort', ['pause', { dur: 'PT3S' }, null], ['gap', { reason: 'unintelligible' }, null],
      ['unclear', {}, 'Bahnhof'], ['vocal', {}, 'lacht'], ['incident', {}, 'Tür fällt zu'],
      'ab', ['pc', { type: 'abbruch' }, '/'], ['name', { type: 'person' }, '[Person 1]'], '.'
    ]]])
  })

  it('uses shared timeline references and emits no empty main utterance for an aside-only sentence', () => {
    const view = sample()
    view.roles.push({ id: 'sprecher-3', label: 'Speaker 3', code: 'S3' })
    const sentence = view.turns[0].sentences[0]
    const aside = {
      kind: 'aside' as const, role: 'sprecher-3', start: 0.1, end: 0.5,
      tokens: [{ kind: 'word' as const, text: 'Mhm.', start: 0.1, end: 0.5 }]
    }
    sentence.parts = [sentence.parts[0], aside]
    view.turns[0].sentences.push({ role: 'interviewer', start: 0.5, end: 1,
      parts: [{ ...aside, role: 'interviewer', start: 0.5, end: 1,
        tokens: [{ kind: 'word', text: 'Ja.', start: 0.5, end: 1 }] }] })
    const output = xml(view)
    expect(output.match(/interval="0\.5"/g)).toHaveLength(1)
    expect(readTei(output).rows).toEqual([
      ['befragt', 0, 6.5, ['Dort']], ['sprecher-3', 0.1, 0.5, ['Mhm.']],
      ['interviewer', 0.5, 1, ['Ja.']]
    ])
  })

  it('escapes XML text once, preserves prefix and suffix, and omits empty revision histories', () => {
    const view = sample()
    view.changes = []
    const sentence = view.turns[0].sentences[0]
    sentence.parts = [
      { kind: 'word', text: '<p>&"ß"', start: 0, end: 1 },
      { kind: 'name', type: 'ort', text: '[Ort 1]', prefix: '„', suffix: '“', start: 1, end: 2 },
      { kind: 'pause', duration: 0.25, start: 2, end: 2.25 }
    ]
    const output = xml(view)
    expect(output).not.toContain('revisionDesc')
    expect(output).toContain('„<name type="ort">[Ort 1]</name>“')
    expect(readTei(output).rows[0][3]).toEqual([
      '<p>&"ß"', '„', ['name', { type: 'ort' }, '[Ort 1]'], '“', ['pause', { dur: 'PT0.25S' }, null]
    ])
    sentence.parts[0].text = 'bad\u0000'
    expect(() => tei(view)).toThrow(/character/)
  })

  it('rejects broken speaker and time references independently of the schema', () => {
    const view = sample()
    const output = xml(view)
    expect(() => readTei(output.replace('who="#befragt"', 'who="#missing"'))).toThrow()
    expect(() => readTei(output.replace('start="#T0"', 'start="#missing"'))).toThrow()
    view.turns[0].sentences[0].role = 'missing'
    expect(() => tei(view)).toThrow(/speaker/)
    view.turns[0].sentences[0].role = 'interviewer'
    view.turns[0].sentences[0].end = -1
    expect(() => tei(view)).toThrow(/time/)
  })
})

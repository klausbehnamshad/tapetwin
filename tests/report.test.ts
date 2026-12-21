import { describe, expect, it } from 'vitest'
import type { Doc, State } from '../src/core.ts'
import { report } from '../src/report.ts'

const raw = {
  words: ['Ja', 'ja', 'sagte', 'Mira', 'später', 'dann'].map((text, i) => ({
    text, start: i, end: i + 1, speaker: i === 1 ? 'B' : 'A'
  })),
  hoerliste: [
    { art: 'Overlap', start: 0, end: 3 },
    { art: 'Overlap', start: 2, end: 4 },
    { art: 'Short turn', start: 4, end: 5 },
    { art: 'Another reason', start: 5, end: 6 },
  ],
} as Doc

function sample(status: State['status']): State {
  return {
    doc: { ...raw, words: raw.words.map((word, i) => ({ ...word, id: 'w:' + i })) },
    status,
    marks: [{ status: 'accepted', words: ['w:3'], replacement: '[Person 1]' }],
  } as State
}

describe('F13 · measured review scope', () => {
  it('counts reasons separately, overlapping intervals once, and ignores masks and unchecked edits', () => {
    const s = sample(['confirmed', 'corrected', 'deferred', 'open'])
    s.doc.words[1].speaker = 'A'
    s.doc.words[2].text = 'fragte'
    s.doc.words[4].text = 'morgen'
    s.doc.words[5].speaker = 'B'
    expect(report(raw, s)).toEqual({
      words: 4, wer: 1 / 4, speaker: 1 / 4,
      groups: [
        { art: 'Overlap', decided: 2, corrected: 1, deferred: 0 },
        { art: 'Short turn', decided: 0, corrected: 0, deferred: 1 },
        { art: 'Another reason', decided: 0, corrected: 0, deferred: 0 },
      ],
    })
  })

  it('keeps empty denominators undefined for the UI', () => {
    const s = sample(['open', 'deferred', 'open', 'open'])
    expect(report(raw, s)).toMatchObject({ words: 0, wer: null, speaker: null })
  })

  it('uses the corrected word count and keeps speaker alignment after insertions and deletions', () => {
    const s = sample(['corrected', 'open', 'open', 'open'])
    const w = s.doc.words
    w.splice(1, 0, { ...w[0], text: 'nun', id: 'w:n1.0' })
    expect(report(raw, s)).toMatchObject({ words: 4, wer: 1 / 4, speaker: 0 })
    w.splice(0, 2)
    expect(report(raw, s)).toMatchObject({ words: 2, wer: 1 / 2, speaker: 0 })
  })

  it('uses stable word IDs to keep repeated words aligned', () => {
    const s = sample(['corrected', 'open', 'open', 'open'])
    const repeated = { ...raw, words: raw.words.map(w => ({ ...w, text: 'ja' })) }
    const [first, second, third] = s.doc.words
    s.doc.words = [
      { ...first, text: 'neu', id: 'w:n1.0' },
      { ...second, text: 'ja' },
    ]
    expect(report(repeated, s)).toMatchObject({ words: 2, wer: 2 / 2, speaker: 0 })
    s.doc.words = [{ ...third, text: 'ja' }]
    expect(report(repeated, s)).toMatchObject({ words: 1, wer: 2, speaker: 0 })
  })

  it('treats a normalized unassigned speaker as unchanged', () => {
    const s = sample(['confirmed', 'open', 'open', 'open'])
    const missing = structuredClone(raw)
    Object.assign(missing.words[0], { speaker: null })
    s.doc.words[0].speaker = ''
    expect(report(missing, s).speaker).toBe(0)
  })

  it('does not align words across a gap in reviewed material', () => {
    const s = sample(['corrected', 'open', 'open', 'corrected'])
    const [moved] = s.doc.words.splice(2, 1)
    s.doc.words.splice(4, 0, { ...moved, start: 5, end: 5.1, id: 'w:n1.0' })
    expect(report(raw, s)).toMatchObject({ words: 4, wer: 2 / 4, speaker: 0 })
  })
})

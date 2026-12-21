import type { Doc, State } from './core.ts'

type Group = { art: string; decided: number; corrected: number; deferred: number }
type Token = { id: string; text: string; speaker: string | null }
type Range = { start: number; end: number; raw: Token[]; reviewed: Token[] }
type Score = { edits: number; anchors: number; pairs: number; changes: number }

function sameWord(a: Token, b: Token) {
  return a.id === b.id && a.text === b.text
}

// Rolling Levenshtein rows. On ties, stable IDs disambiguate repeated words.
// Insertions and deletions have no speaker on one side, so only count pairs.
function align(a: Token[], b: Token[]): Score {
  const edges: Score = { edits: 0, anchors: 0, pairs: 0, changes: 0 }
  let start = 0, n = a.length, m = b.length
  while (start < n && start < m && sameWord(a[start], b[start])) {
    edges.changes += Number(a[start].speaker !== b[start].speaker)
    edges.pairs++
    start++
  }
  while (n > start && m > start && sameWord(a[n - 1], b[m - 1])) {
    n--
    m--
    edges.changes += Number(a[n].speaker !== b[m].speaker)
    edges.pairs++
  }
  const row: Score[] = Array.from({ length: m - start + 1 }, (_, j) => ({ ...edges, edits: j }))
  for (let i = start; i < n; ++i) {
    let diagonal = row[0]
    row[0] = { ...edges, edits: i + 1 - start }
    for (let j = 1; j < row.length; ++j) {
      const x = a[i], y = b[start + j - 1]
      let best = {
        edits: diagonal.edits + Number(x.text !== y.text),
        anchors: diagonal.anchors + Number(sameWord(x, y)),
        pairs: diagonal.pairs + 1,
        changes: diagonal.changes + Number(x.speaker !== y.speaker),
      }
      for (const gap of [row[j], row[j - 1]]) {
        const edits = gap.edits + 1
        if (edits < best.edits || (edits === best.edits && gap.anchors > best.anchors)) {
          best = { ...gap, edits }
        }
      }
      diagonal = row[j]
      row[j] = best
    }
  }
  return row.at(-1)!
}

function collect(ranges: Range[], doc: Doc, side: 'raw' | 'reviewed') {
  doc.words.forEach((word, i) => {
    const mid = (word.start + word.end) / 2
    let lo = 0, hi = ranges.length
    while (lo < hi) {
      const k = (lo + hi) >>> 1
      if (ranges[k].end < mid) lo = k + 1
      else hi = k
    }
    const r = ranges[lo]
    if (r && mid >= r.start) {
      const id = side === 'raw' ? 'w:' + i : word.id
      r[side].push({ id, text: word.text.normalize('NFC'), speaker: word.speaker || null })
    }
  })
}

export function report(original: Doc, state: State) {
  const groups = new Map<string, Group>()
  const spans: { start: number; end: number }[] = []
  original.hoerliste.forEach(({ art, start, end }, i) => {
    const group = groups.get(art) ?? { art, decided: 0, corrected: 0, deferred: 0 }
    const status = state.status[i]
    if (status === 'confirmed' || status === 'corrected') {
      group.decided++
      if (status === 'corrected') group.corrected++
      spans.push({ start, end })
    } else if (status === 'deferred') group.deferred++
    groups.set(art, group)
  })

  // Use only decided intervals, excluding playback padding. Overlaps count once.
  const ranges: Range[] = []
  for (const span of spans.sort((a, b) => a.start - b.start)) {
    const last = ranges.at(-1)
    if (last && last.end >= span.start) last.end = Math.max(last.end, span.end)
    else ranges.push({ ...span, raw: [], reviewed: [] })
  }
  // Masks belong to the separate protected export. Score unmasked text.
  collect(ranges, original, 'raw')
  collect(ranges, state.doc, 'reviewed')
  let words = 0, edits = 0, pairs = 0, changed = 0
  for (const r of ranges) {
    const score = align(r.raw, r.reviewed)
    words += r.reviewed.length
    edits += score.edits
    pairs += score.pairs
    changed += score.changes
  }
  return {
    groups: [...groups.values()], words,
    wer: words ? edits / words : null,
    speaker: pairs ? changed / pairs : null,
  }
}

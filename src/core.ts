import type { Line } from './journal.ts'
import { invariant, reanchor, replacements, resolveSentence, updateAudio, withBasis,
  type AudioInterval, type TranscriptAnnotation } from './edits.ts'
export { findMatches, withBasis, type AudioInterval, type Match, type TranscriptAnnotation } from './edits.ts'

interface Interval {
  start: number
  end: number
  [field: string]: any
}
interface SourceWord extends Interval {
  i: number
  text: string
  speaker: string
  sentence: number
  einwurf: boolean
  overlap: boolean
  score: number | null
  timed: boolean
  time_source: string
  speaker_raw: string | null
  second_opinion: string | null
}
interface SourceSentence extends Interval {
  i: number
  text: string
  speaker: string
  kurzantwort: boolean
}
interface SourceTurn extends Interval {
  speaker: string
  sentences: number[]
  einwuerfe: (Interval & { speaker: string, text: string })[]
}
interface SourceHint extends Interval { art: string, text: string }
export interface Doc {
  tool: string
  speakers: { label: string, name: string, [field: string]: any }[]
  thresholds: { CHECK_HEAD_S?: number, [field: string]: any }
  words: SourceWord[]
  sentences: SourceSentence[]
  turns: SourceTurn[]
  hoerliste: SourceHint[]
  [field: string]: any
}
export type Word = SourceWord & { id: string }
export type Sentence = SourceSentence & { id: string }
export type Turn = SourceTurn & { id: string }
export type Hint = SourceHint & { id: string }
export interface WorkingDoc extends Doc {
  words: Word[]
  sentences: Sentence[]
  turns: Turn[]
  hoerliste: Hint[]
}
export interface Mark {
  id: string
  words: string[]
  text: string
  replacement: string
  prefix: string
  suffix: string
  status: 'accepted' | 'pending' | 'rejected' | 'invalid'
}
export type Status = 'open' | 'confirmed' | 'corrected' | 'deferred'
export interface State {
  doc: WorkingDoc
  role: boolean
  status: Status[]
  marks: Mark[]
  annotations: TranscriptAnnotation[]
  aliases: Record<string, string>
  audio: AudioInterval[]
  undo: number | null
  original: Doc
}

function requireThat(condition: unknown, detail: string): asserts condition {
  if (!condition) throw new Error(detail)
}

const present = (v: unknown) => typeof v === 'string' && v.trim().length > 0
const validTime = (n: unknown) => typeof n === 'number' && n >= 0 && Number.isFinite(n)
const interval = (x: Interval) => x && validTime(x.start) && validTime(x.end) && x.start <= x.end

export function parseDoc(data: unknown): Doc {
  const d = data as Doc
  requireThat(d && present(d.tool) && Array.isArray(d.speakers) &&
    Array.isArray(d.words) && d.words.length && Array.isArray(d.sentences) &&
    d.sentences.length && Array.isArray(d.turns) && Array.isArray(d.hoerliste), 'Invalid diar2 document')
  const labels = new Set<string>(), names = new Set<string>()
  for (const sp of d.speakers) {
    requireThat(sp && present(sp.label) && present(sp.name) && !labels.has(sp.label) &&
      !names.has(sp.name), 'Invalid or ambiguous speaker')
    labels.add(sp.label)
    names.add(sp.name)
  }
  const known = (name: string) => name === null || names.has(name)
  const ids = new Set<number>()
  for (const s of d.sentences) {
    requireThat(interval(s) && Number.isSafeInteger(s.i) && s.i >= 0 && !ids.has(s.i) &&
      known(s.speaker) && present(s.text), 'Invalid sentence')
    ids.add(s.i)
  }
  const indices = new Set<number>()
  let pos = 0
  for (const w of d.words) {
    requireThat(interval(w) && present(w.text) && known(w.speaker) &&
      Number.isSafeInteger(w.i) && w.i >= 0 && !indices.has(w.i) &&
      (w.score == null || Number.isFinite(w.score)) &&
      (w.einwurf == null || typeof w.einwurf === 'boolean') &&
      (w.timed == null || typeof w.timed === 'boolean'), 'Invalid word')
    indices.add(w.i)
    if (w.sentence !== d.sentences[pos]?.i && indices.size > 1) pos++
    requireThat(d.sentences[pos] && d.sentences[pos].i === w.sentence, 'Invalid word to sentence link')
  }
  requireThat(pos === d.sentences.length - 1, 'Empty sentence')
  const assigned = new Set<number>()
  for (const t of d.turns) {
    requireThat(interval(t) && known(t.speaker) && Array.isArray(t.sentences) &&
      Array.isArray(t.einwuerfe) && t.einwuerfe.every(interval), 'Invalid turn')
    for (const i of t.sentences) {
      requireThat(ids.has(i) && !assigned.has(i), 'Invalid sentence to turn link')
      assigned.add(i)
    }
  }
  for (const h of d.hoerliste) requireThat(interval(h) && present(h.art), 'Invalid review item')
  if (d.thresholds?.CHECK_HEAD_S !== undefined) {
    requireThat(validTime(d.thresholds.CHECK_HEAD_S), 'Invalid CHECK_HEAD_S')
  }
  return d.thresholds ? d : { ...d, thresholds: {} }
}

function join(tokens: string[]): string {
  return tokens.join(' ').replace(/ ([.,!?;:…)\]»”])/gu, '$1')
}

// Rebuild all numeric links together. IDs remain stable across renumbering.
function derive(base: WorkingDoc, sentences: Sentence[], words: Word[], seq: number): WorkingDoc {
  const oldTurns = new Map<number, Turn>()
  const oldAsides = new Map<string, Turn['einwuerfe'][number]>()
  for (const t of base.turns) {
    for (const i of t.sentences) oldTurns.set(i, t)
    for (const e of t.einwuerfe) oldAsides.set(e.start + ':' + e.end, e)
  }
  const turns: Turn[] = [], seen = new Set<string>()
  const updated: Sentence[] = []
  const normalized: Word[] = []
  let created = 0, cursor = 0, previousShort = false
  for (const [i, s] of sentences.entries()) {
    const group: Word[] = []
    let start = Infinity, end = 0
    while (cursor < words.length && words[cursor].sentence === s.i) {
      const w = words[cursor++]
      const current = w.i === normalized.length && w.sentence === i
        ? w : { ...w, i: normalized.length, sentence: i }
      normalized.push(current)
      group.push(current)
      start = Math.min(start, w.start)
      end = Math.max(end, w.end)
    }
    requireThat(group.length, 'Empty sentence')
    const text = join(group.map(w => w.text))
    updated.push({ ...s, i, start, end, text })
    let t = turns.at(-1)
    const aside = group.every(w => w.einwurf) && !!t && !s.kurzantwort
    if (!t || (!aside && (t.speaker !== s.speaker || previousShort || s.kurzantwort))) {
      const old = oldTurns.get(s.i)
      const id = old && !seen.has(old.id) ? old.id : 't:n' + seq + '.' + ++created
      t = { ...old, id, start, end, speaker: s.speaker, sentences: [], einwuerfe: [] }
      seen.add(id)
      turns.push(t)
      previousShort = !!s.kurzantwort
    }
    t.sentences.push(i)
    t.start = Math.min(t.start, start)
    t.end = Math.max(t.end, end)
    if (aside) {
      t.einwuerfe.push({ ...oldAsides.get(start + ':' + end), speaker: s.speaker, start, end, text })
    } else {
      for (let k = 0; k < group.length; k++) {
        const first = group[k]
        if (!first.einwurf) continue
        // A standalone multiword aside stays one event when a join embeds it.
        const tokens = [first.text]
        while (group[k + 1]?.einwurf && group[k + 1].speaker === first.speaker) {
          const old = oldAsides.get(first.start + ':' + group[k].end)
          if (old && (old.text === join(tokens) || group[k + 1].start >= old.end)) break
          tokens.push(group[++k].text)
        }
        const end = group[k].end
        t.einwuerfe.push({ ...oldAsides.get(first.start + ':' + end),
          speaker: first.speaker, start: first.start, end, text: join(tokens) })
      }
    }
  }
  requireThat(cursor === words.length, 'Unassigned words')
  return { ...base, sentences: updated, words: normalized, turns }
}

function initial(input: Doc): State {
  const original = parseDoc(input)
  const raw: WorkingDoc = {
    ...original,
    words: original.words.map((w, i) => ({ ...w, speaker: w.speaker ?? '', id: 'w:' + i })),
    sentences: original.sentences.map((s, i) => ({ ...s, speaker: s.speaker ?? '', id: 's:' + i })),
    turns: original.turns.map((t, i) => ({ ...t, id: 't:' + i })),
    hoerliste: original.hoerliste.map((h, i) => ({ ...h, id: 'h:' + i }))
  }
  const doc = derive(raw, raw.sentences, raw.words, 0)
  return { original, doc, role: false, status: doc.hoerliste.map(() => 'open'), marks: [], annotations: [], aliases: {}, audio: [], undo: null }
}

// Use the original fields in case an extension already used the spelling "id".
function external<T extends Interval & { id: string }>(x: T, raw: Interval[]) {
  const { id, ...fields } = x
  const origin = raw[Number(id.split(':')[1])]
  if (origin && Object.hasOwn(origin, 'id')) Object.assign(fields, { id: origin.id })
  if (x.speaker === '') Object.assign(fields, { speaker: null })
  return fields
}

export function cleanDoc({ doc, original }: State): Doc {
  return {
    ...doc,
    words: doc.words.map(w => external(w, original.words)),
    sentences: doc.sentences.map(s => external(s, original.sentences)),
    turns: doc.turns.map(t => external(t, original.turns)),
    hoerliste: doc.hoerliste.map(h => external(h, original.hoerliste))
  } as Doc
}

// Stable leftmost alignment of equal tokens. Prefix and suffix are reserved
// first. A linear-space LCS handles the remaining region, including duplicates.
function align(old: Word[], text: string[]): (Word | undefined)[] {
  const result = Array<Word | undefined>(text.length)
  function lengths(l: number, r: number, a: number, b: number, backwards: boolean) {
    const row = new Uint32Array(b - a + 1)
    for (let i = 0; i < r - l; i++) {
      let diagonal = 0
      const token = old[backwards ? r - i - 1 : l + i].text
      for (let k = 1; k < row.length; k++) {
        const previous = row[k]
        row[k] = token === text[backwards ? b - k : a + k - 1] ? diagonal + 1 : Math.max(row[k - 1], previous)
        diagonal = previous
      }
    }
    return row
  }
  function visit(l: number, r: number, a: number, b: number) {
    while (l < r && a < b && old[l].text === text[a]) result[a++] = old[l++]
    while (l < r && a < b && old[r - 1].text === text[b - 1]) result[--b] = old[--r]
    if (l === r || a === b) return
    if (r - l === 1) {
      const ix = text.indexOf(old[l].text, a)
      if (ix >= a && ix < b) result[ix] = old[l]
      return
    }
    const mid = (l + r) >>> 1
    const left = lengths(l, mid, a, b, false)
    const right = lengths(mid, r, a, b, true)
    let cut = 0, best = -1
    for (let i = 0; i <= b - a; i++) {
      const score = left[i] + right[b - a - i]
      if (score >= best) { cut = i; best = score }
    }
    visit(l, mid, a, a + cut)
    visit(mid, r, a + cut, b)
  }
  visit(0, old.length, 0, text.length)
  return result
}

function rewrite(s: Sentence, old: Word[], value: string, seq: number, offset = 0): Word[] {
  // diar2 may store punctuation as independent timed words.
  const chunks: string[][] = []
  for (const w of old) {
    if (chunks.length && /^[.,!?;:…)\]»”]/u.test(w.text)) chunks.at(-1)!.push(w.text)
    else chunks.push([w.text])
  }
  const parts = new Map(chunks.filter(c => c.length > 1).map(c => [c.join(''), c]))
  const text = value.trim().split(/\s+/u).flatMap(t => parts.get(t) ?? [t])
  requireThat(text[0], 'Empty sentence')
  const result = align(old, text)
  let n = offset
  for (let i = 0; i < result.length;) {
    if (result[i]) { i++; continue }
    let j = i + 1
    while (j < result.length && !result[j]) j++
    const start = result[i - 1]?.end ?? s.start
    const stop = Math.max(start, result[j]?.start ?? s.end)
    const at = (k: number) => start + (stop - start) * (k - i) / (j - i)
    for (let k = i; k < j; k++) {
      result[k] = {
        id: 'w:n' + seq + '.' + ++n, text: text[k], i: -1, sentence: s.i,
        speaker: s.speaker, start: at(k), end: at(k + 1), time_source: 'korrektur',
        timed: false, score: null, speaker_raw: null, second_opinion: null, overlap: false,
        einwurf: false, overlap_speakers: []
      }
    }
    i = j
  }
  return result as Word[]
}

function edges(words: Word[]) {
  const full = join(words.map(w => w.text))
  const prefix = full.match(/^[„“«"('‘[\s]+/u)?.[0] ?? ''
  const suffix = full.match(/[.,!?;:…)\]»”"’‘'\s]+$/u)?.[0] ?? ''
  const text = full.slice(prefix.length, full.length - suffix.length)
  return { prefix, suffix, text }
}

function protect(state: State, line: Line): Mark[] {
  const { words } = state.doc
  const start = words.findIndex(w => w.id === line.target)
  const end = words.findIndex(w => w.id === line.after.end)
  requireThat(start >= 0 && end >= start && words[start].sentence === words[end].sentence,
    'Select words in one sentence')
  const width = end - start + 1
  const value = edges(words.slice(start, end + 1)).text
  requireThat(value, 'Empty selection')
  const inRange = new Set(words.slice(start, end + 1).map(w => w.id))
  const overlaps = (m: Mark) => m.words.some(id => inRange.has(id))
  requireThat(!state.marks.some(m => m.status === 'accepted' && overlaps(m)), 'Selection is already protected')
  const marks = state.marks.filter(m => !overlaps(m))
  const occupied = new Set(marks.flatMap(m => m.words))
  const stem = '[' + line.after.category + ' '
  let k = 1
  while (state.marks.some(m => m.replacement === stem + k + ']')) k++
  let n = 0
  function add(index: number, status: 'accepted' | 'pending') {
    const group = words.slice(index, index + width)
    if (group.some(w => occupied.has(w.id))) return
    const fields = edges(group)
    if (fields.text !== value) return
    for (const w of group) occupied.add(w.id)
    marks.push({ ...fields, replacement: stem + k + ']', status, words: group.map(w => w.id),
      id: 'm:n' + line.seq + '.' + ++n })
  }
  add(start, 'accepted')
  for (let i = 0; i + width <= words.length; i++) {
    if (words[i].sentence === words[i + width - 1].sentence) add(i, 'pending')
  }
  return marks
}

function refresh(marks: Mark[], doc: WorkingDoc): Mark[] {
  if (!marks.length) return marks
  const positions = new Map(doc.words.map((w, index) => [w.id, index]))
  return marks.map(m => {
    if (m.status === 'rejected') return m
    const start = positions.get(m.words[0])
    if (start !== undefined && m.words.every((id, i) =>
      positions.get(id) === start + i && doc.words[start + i].sentence === doc.words[start].sentence)) return m
    return { ...m, status: 'invalid' }
  })
}

// Re-scan edited sentences. A correction can introduce a new occurrence of a
// previously protected name. A matching spelling is only a suggestion.
function suggestAfterEdit(marks: Mark[], words: Word[], seq: number): Mark[] {
  const anchors = new Map<string, Mark>()
  const occupied = new Set<string>()
  for (const m of marks) {
    if (m.status === 'accepted' || m.status === 'invalid') anchors.set(m.text, m)
    for (const id of m.words) occupied.add(id)
  }
  const next = [...marks]
  let n = marks.filter(m => m.id.startsWith('m:n' + seq + '.')).length
  for (const m of anchors.values()) {
    const width = m.words.length
    for (let i = 0; i + width <= words.length; i++) {
      const group = words.slice(i, i + width)
      if (group.some(w => occupied.has(w.id))) continue
      const value = edges(group)
      if (value.text !== m.text) continue
      const ids = group.map(w => w.id)
      for (const id of ids) occupied.add(id)
      next.push({ ...value, id: 'm:n' + seq + '.' + ++n, words: ids,
        status: 'pending', replacement: m.replacement })
    }
  }
  return next
}

function updateStatus(state: State, target: string, value: Status) {
  const i = state.doc.hoerliste.findIndex(h => h.id === target)
  requireThat(i >= 0, 'Unknown review item')
  const status = [...state.status]
  status[i] = value
  return status
}

function combine(state: State, seq: number, first: string, second: string): State {
  const a = resolveSentence(state, first), b = resolveSentence(state, second)
  const { doc } = state
  invariant(a.speaker && a.speaker === b.speaker && a.i < b.i, 'incompatible speakers or sentence order')
  const span = doc.sentences.slice(a.i, b.i + 1)
  const speakers = new Set(doc.words.filter(w => w.sentence >= a.i && w.sentence <= b.i &&
    !w.einwurf).map(w => w.sentence))
  for (const s of span) {
    invariant(s.speaker === a.speaker || !speakers.has(s.i), 'another speaker intervenes')
  }
  const aliases = { ...state.aliases }
  const removed = new Set(span.slice(1).map(s => s.id))
  for (const [k, id] of Object.entries(aliases)) if (removed.has(id)) aliases[k] = a.id
  for (const id of removed) aliases[id] = a.id
  const sentences = [...doc.sentences]
  sentences.splice(a.i, span.length, { ...a, end: b.end, kurzantwort: false })
  const words = doc.words.map(w => w.sentence > a.i && w.sentence <= b.i
    ? { ...w, sentence: a.i } : w)
  const joined = derive(doc, sentences, words, seq)
  // A full name can straddle the former boundary. Treat it as a new match.
  const marks = state.marks.length
    ? suggestAfterEdit(state.marks, joined.words.filter(w => w.sentence === a.i), seq)
    : state.marks
  return { ...state, doc: joined, marks, undo: seq, aliases, audio: [], annotations: reanchor(state, joined, aliases) }
}

function substitute(state: State, line: Line): State {
  const { doc } = state
  const selected = replacements(state, line.after)
  const words: Word[] = []
  const changed = new Set<number>()
  let offset = 0
  for (let i = 0; i < doc.words.length; i++) {
    const w = doc.words[i], match = selected.get(w.id)
    if (!match) { words.push(w); continue }
    const start = i
    while (doc.words[i].id !== match.last) i++
    changed.add(w.sentence)
    if (!match.text) continue
    // Align only inside the confirmed range so repeated words outside it,
    // including protected names, always retain their own identities.
    const group = doc.words.slice(start, i + 1)
    const s = { ...doc.sentences[w.sentence], start: w.start, end: doc.words[i].end }
    const inserted = rewrite(s, group, match.text, line.seq, offset)
    for (const item of inserted) {
      if (item.i === -1) {
        offset++
        if (group.every(word => word.einwurf)) {
          item.speaker = w.speaker
          item.einwurf = true
        }
      }
      words.push(item)
    }
  }
  const updated = derive(doc, doc.sentences, words, line.seq)
  let marks = refresh(state.marks, updated)
  if (marks.length) {
    const groups = new Map<number, Word[]>()
    for (const i of changed) groups.set(i, [])
    for (const word of updated.words) groups.get(word.sentence)?.push(word)
    for (const group of groups.values()) marks = suggestAfterEdit(marks, group, line.seq)
  }
  return { ...state, doc: updated, marks, undo: line.seq, audio: [],
    annotations: reanchor(state, updated, state.aliases) }
}

function edit(state: State, line: Line): State {
  const { seq, action, target, after } = line
  const { doc } = state
  const result = { ...state, undo: seq }
  if (action === 'rolle_geprueft' || action === 'rollen_getauscht') {
    result.role = true
    if (action === 'rollen_getauscht') {
      result.audio = []
      const [a, b] = doc.speakers
      requireThat(a && b, 'Two speakers required')
      // With custom names the first entry determines the interviewer.
      if (!doc.speakers.some(sp => sp.name === 'Interviewer')) {
        result.doc = { ...doc, speakers: [b, a, ...doc.speakers.slice(2)] }
        return result
      }
      const swap = (name: string) => name === a.name ? b.name : name === b.name ? a.name : name
      const speakers = doc.speakers.map(sp => ({ ...sp, name: swap(sp.name) }))
      const changed = <T extends { speaker: string }>(x: T) => ({ ...x, speaker: swap(x.speaker) })
      result.doc = derive({ ...doc, speakers }, doc.sentences.map(changed), doc.words.map(changed), seq)
    }
    return result
  }
  requireThat(state.role, 'Review roles first')
  const bound = withBasis(state, action, after)
  if (bound !== after) {
    invariant(bound.basis === after.basis, 'basis mismatch')
    const { basis: ignored, ...payload } = after
    switch (action) {
      case 'marke_setzen': {
        const s = resolveSentence(state, after.satz)
        invariant(target === after.marke && target === 'm:' + seq, 'invalid annotation ID')
        invariant(after.nach_wort === null ||
          doc.words.some(w => w.id === after.nach_wort && w.sentence === s.i), 'anchor outside sentence')
        result.annotations = [...state.annotations, { ...payload, satz: s.id } as TranscriptAnnotation]
        return result
      }
      case 'marke_entfernen':
        invariant(target === after.marke, 'invalid annotation ID')
        result.annotations = state.annotations.filter(a => a.marke !== target)
        return result
      case 'audio_intervall':
        invariant(target === after.spanne, 'invalid audio range ID')
        result.audio = updateAudio(state, payload as AudioInterval)
        return result
      case 'satz_verbinden':
        invariant(target === after.erster, 'invalid first sentence')
        return combine(state, seq, after.erster, after.zweiter)
      case 'ersetzen':
        invariant(target === 'transkript', 'invalid search scope')
        return substitute(state, line)
    }
  }
  if (action === 'hinweis_entschieden') {
    result.status = updateStatus(state, target!, after.status)
    return result
  }
  if (action === 'schutz_setzen') {
    result.audio = []
    result.marks = protect(state, line)
    return result
  }
  if (action === 'schutz_bestaetigen' || action === 'schutz_verwerfen') {
    result.audio = []
    const accept = action === 'schutz_bestaetigen'
    let found = false
    result.marks = state.marks.map(m => {
      if (target !== 'all' && m.id !== target) return m
      if (m.status !== 'pending' && !(target === m.id && !accept && m.status === 'invalid')) return m
      found = true
      return { ...m, status: accept ? 'accepted' : 'rejected' }
    })
    requireThat(found, 'No matching suggestion')
    return result
  }
  const sentences = [...doc.sentences]
  const pos = sentences.findIndex(s => s.id === (state.aliases[target!] ?? target))
  requireThat(pos >= 0, 'Unknown sentence')
  const s = sentences[pos]
  const first = doc.words.findIndex(w => w.sentence === s.i)
  const last = doc.words.findLastIndex(w => w.sentence === s.i)
  const group = doc.words.slice(first, last + 1)
  let newGroup: Word[]
  if (action === 'satz_text') {
    newGroup = rewrite(s, group, after.text, seq)
  } else if (action === 'satz_sprecher') {
    requireThat(doc.speakers.some(sp => sp.name === after.speaker), 'Unknown speaker')
    sentences[pos] = { ...s, speaker: after.speaker }
    const aside = group.every(w => w.einwurf)
    newGroup = group.map(w => w.einwurf && !aside ? w : { ...w, speaker: after.speaker })
  } else {
    requireThat(action === 'satz_teilen', 'Unknown action')
    const at = group.findIndex(w => w.id === after.word)
    requireThat(at > 0, 'Choose the first word of the second sentence')
    const right = { ...s, i: sentences.length, id: 's:n' + seq + '.1', kurzantwort: false }
    sentences.splice(pos + 1, 0, right)
    newGroup = group.map((w, i) => i < at ? w : { ...w, sentence: right.i })
    if (after.hint !== undefined) {
      const h = doc.hoerliste.find(x => x.id === after.hint)
      requireThat(h && h.start <= s.end && h.end >= s.start, 'Review item outside sentence')
      result.status = updateStatus(state, after.hint, 'corrected')
    }
  }
  const words = [...doc.words.slice(0, first), ...newGroup, ...doc.words.slice(last + 1)]
  result.doc = derive(doc, sentences, words, seq)
  result.audio = []
  result.annotations = reanchor(state, result.doc, state.aliases)
  result.marks = refresh(state.marks, result.doc)
  if (action === 'satz_text' && result.marks.length) {
    result.marks = suggestAfterEdit(result.marks, newGroup, seq)
  }
  return result
}

// Undo restores an earlier immutable snapshot. The journal always retains both events.
export function replay(input: Doc, lines: Line[]): State {
  let state = initial(input)
  // Only keep snapshots needed by actual undo events, even for long sessions.
  const needed = new Set(lines.filter(l => l.action === 'rueckgaengig').map(l => l.after.seq))
  const undo = new Map<number, State>()
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i]
    try {
      if (line.action === 'rueckgaengig') {
        const previous = undo.get(line.after.seq)
        requireThat(previous && state.undo === line.after.seq, 'Invalid undo')
        state = previous
        undo.delete(line.after.seq)
      } else {
        const next = edit(state, line)
        if (needed.has(line.seq)) undo.set(line.seq, state)
        state = next
      }
    } catch (error) {
      throw new Error('Replay, Zeile ' + (i + 1) + ': ' + (error as Error).message)
    }
  }
  return state
}

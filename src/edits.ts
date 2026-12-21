import type { State, Word, WorkingDoc } from './core.ts'
import { canonical, hex } from './journal.ts'

export interface TranscriptAnnotation {
  marke: string
  typ: 'pause' | 'gap' | 'cut' | 'unclear' | 'vocal' | 'incident'
  satz: string
  nach_wort: string | null
  zeit: number
  dauer?: number
  text?: string
}
export interface AudioInterval {
  spanne: string
  start: number
  ende: number
  bestaetigt: boolean
  modus?: 'silence' | 'tone'
}
export interface Match {
  satz: string
  von: string
  bis: string
  vorher: string
}

export function invariant(ok: unknown, detail: string): asserts ok {
  if (!ok) throw Error('Invariantenfehler: ' + detail)
}

function currentID(state: State, id: string) {
  return Object.hasOwn(state.aliases, id) ? state.aliases[id] : id
}

export function resolveSentence(state: State, id: string) {
  const resolved = currentID(state, id)
  const sentence = state.doc.sentences.find(s => s.id === resolved)
  invariant(sentence, 'unknown sentence')
  return sentence
}

function spanSentences(state: State, spanne: string) {
  const ids = spanne.split('+')
  invariant(new Set(ids).size === ids.length, 'duplicate protection ID')
  const accepted = new Map(state.marks.filter(m => m.status === 'accepted').map(m => [m.id, m]))
  const words = new Set(ids.map(id => {
    const m = accepted.get(id)
    invariant(m, 'unknown or unconfirmed protected range')
    return m.words[0]
  }))
  const selected = state.doc.words.filter(w => words.has(w.id))
  invariant(selected.length === ids.length, 'missing protected word')
  return selected.map(w => state.doc.sentences[w.sentence])
}

export function withBasis(state: State, action: string, after: any): any {
  const sentence = (id: string) => resolveSentence(state, id)
  const { sentences } = state.doc
  let affected
  switch (action) {
    case 'marke_setzen':
      affected = [sentence(after.satz)]
      break
    case 'marke_entfernen': {
      const current = state.annotations.find(a => a.marke === after.marke)
      invariant(current, 'unknown annotation')
      affected = [sentence(current.satz)]
      break
    }
    case 'satz_verbinden': {
      const left = sentence(after.erster), right = sentence(after.zweiter)
      invariant(left.i < right.i, 'invalid sentence order')
      affected = sentences.slice(left.i, right.i + 1)
      break
    }
    case 'ersetzen': {
      const ids = new Set((after.ziele as Match[]).map(t => currentID(state, t.satz)))
      affected = sentences.filter(s => ids.has(s.id))
      invariant(affected.length === ids.size, 'unknown replacement sentence')
      break
    }
    case 'audio_intervall': {
      const ids = new Set(spanSentences(state, after.spanne).map(s => s.id))
      affected = sentences.filter(s => ids.has(s.id))
      break
    }
    default: return after
  }
  invariant(affected.length, 'no target sentence')
  const basis = hex(new TextEncoder().encode(canonical(affected)))
  return { ...after, basis }
}

export function updateAudio(state: State, interval: AudioInterval) {
  const ids = new Set(interval.spanne.split('+'))
  invariant(interval.start >= 0 && interval.start < interval.ende &&
    Number.isFinite(interval.ende), 'invalid audio range')
  return [...state.audio.filter(a => a.spanne.split('+').every(id => !ids.has(id))), interval]
}

function comparable(text: string, sensitive: boolean) {
  const value = text.normalize('NFC')
  return sensitive ? value : value.toLowerCase()
}

// Match entire tokens or phrases, retaining punctuation around the selected span.
function punctuation(text: string, query: string, sensitive: boolean) {
  if (comparable(text, sensitive) === comparable(query, sensitive)) return { prefix: '', suffix: '' }
  const prefix = text.match(/^[„“«"('‘[]+/u)?.[0] ?? ''
  const suffix = text.match(/[.,!?;:…)\]»”"’‘']+$/u)?.[0] ?? ''
  const body = text.slice(prefix.length, text.length - suffix.length)
  return comparable(body, sensitive) === comparable(query, sensitive) ? { prefix, suffix } : null
}

export function findMatches(state: State, suche: string, gross_klein: boolean) {
  const ziele: Match[] = []
  let uebersprungen = 0
  const query = suche.trim().replace(/\s+/gu, ' ')
  if (!query) return { ziele, uebersprungen }
  const width = query.split(' ').length
  const guarded = new Set(state.marks.filter(m => m.status === 'accepted').flatMap(m => m.words))
  const { words, sentences } = state.doc
  for (let i = 0; i + width <= words.length; i++) {
    const first = words[i], last = words[i + width - 1]
    if (first.sentence !== last.sentence) continue
    const group = words.slice(i, i + width)
    const vorher = group.map(w => w.text).join(' ')
    if (!punctuation(vorher, query, gross_klein)) continue
    if (group.some(w => guarded.has(w.id))) uebersprungen++
    else ziele.push({ satz: sentences[first.sentence].id, von: first.id, bis: last.id, vorher })
    i += width - 1
  }
  return { ziele, uebersprungen }
}

export function replacements(state: State, after: any) {
  const { ziele, uebersprungen } = findMatches(state, after.suche, after.gross_klein)
  invariant(after.uebersprungen === uebersprungen, 'wrong count of protected matches')
  const byID = new Map(ziele.map(t => [t.von, t]))
  const query = after.suche.trim().replace(/\s+/gu, ' ')
  const selected = new Map<string, { last: string, text: string }>()
  for (const t of after.ziele as Match[]) {
    const match = byID.get(t.von)
    invariant(match && match.bis === t.bis && match.satz === currentID(state, t.satz) &&
      match.vorher === t.vorher && !selected.has(t.von), 'duplicate, stale or protected match')
    const { prefix, suffix } = punctuation(t.vorher, query, after.gross_klein)!
    const replacement = after.ersatz.trim()
    selected.set(t.von, { last: t.bis, text: replacement ? prefix + replacement + suffix : '' })
  }
  invariant(selected.size, 'no selected matches')
  return selected
}

// Use surviving original IDs only. A replacement token cannot inherit an
// annotation merely by occupying the same array index as a removed word.
export function reanchor(state: State, doc: WorkingDoc, aliases: Record<string, string>) {
  if (!state.annotations.length) return state.annotations
  const prior = new Map(state.doc.words.map(w => [w.id, w]))
  const current = new Map(doc.words.map(w => [w.id, w]))
  const starts = new Map(doc.sentences.map(s => [s.id, s.start]))
  return state.annotations.map(a => {
    const satz = aliases[a.satz] ?? a.satz
    if (!a.nach_wort) {
      if (satz === a.satz) return a
      // A boundary at the start of the joined sentence now follows the left side.
      const first = state.doc.words.findIndex(w => state.doc.sentences[w.sentence].id === a.satz)
      const before = current.get(state.doc.words[first - 1]?.id)
      return { ...a, satz, nach_wort: before?.id ?? null }
    }
    const kept = current.get(a.nach_wort)
    if (kept) return { ...a, satz: doc.sentences[kept.sentence].id }
    const old = prior.get(a.nach_wort)
    invariant(old, 'unknown annotation anchor')
    let before: Word | undefined
    for (let i = old.i - 1; i >= 0 && !before; i--) {
      const w = state.doc.words[i]
      if (w.sentence !== old.sentence) break
      before = current.get(w.id)
    }
    invariant(starts.has(satz), 'invalid annotation sentence')
    return { ...a, satz, nach_wort: before?.id ?? null, zeit: before?.end ?? starts.get(satz)! }
  })
}

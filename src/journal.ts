import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'

export interface Line {
  seq: number
  prev: string
  hash: string
  ts: string
  actor?: string
  action: string
  target?: string
  after?: any
}
export interface Header extends Line {
  action: 'header'
  schema: 1
  version: string
  diar2Hash: string
  audioHash: string
  diar2Name: string
  audioName: string
}
export interface Seal {
  lines: number
  lastHash: string
}

const zero = '0'.repeat(64)
const digest = /^[0-9a-f]{64}$/
export const hex = (bytes: Uint8Array): string => bytesToHex(sha256(bytes))

// Sorting object entries before JSON.stringify is insufficient for numeric keys.
export function canonical(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    const encoded = JSON.stringify(value)
    if (encoded === undefined || (typeof value === 'number' && !Number.isFinite(value))) {
      throw new Error('Value cannot be represented in JSON')
    }
    return encoded
  }
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']'
  const fields = value as Record<string, unknown>
  return '{' + Object.keys(fields).sort()
    .map(k => JSON.stringify(k) + ':' + canonical(fields[k])).join(',') + '}'
}

function fingerprint(line: Line): string {
  const { hash: ignored, ...unsigned } = line
  return hex(new TextEncoder().encode(line.prev + '\n' + canonical(unsigned)))
}

function exact(obj: unknown, keys: string): boolean {
  const allowed = keys ? keys.split(' ') : []
  return !!obj && typeof obj === 'object' && !Array.isArray(obj) &&
    Object.keys(obj).length === allowed.length && allowed.every(k => Object.hasOwn(obj, k))
}

const nonblank = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0
const hashText = (v: unknown) => typeof v === 'string' && digest.test(v)
const timestamp = (v: unknown) => typeof v === 'string' &&
  /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(v) && Number.isFinite(Date.parse(v))

const sid = /^s:(?:\d+|n[1-9]\d*\.[1-9]\d*)$/
const wid = /^w:(?:\d+|n[1-9]\d*\.[1-9]\d*)$/
const hid = /^h:\d+$/
const mid = /^m:n[1-9]\d*\.[1-9]\d*$/
const categories = ['Person', 'Ort', 'Organisation', 'Datum', 'Sonstiges']

const annotationID = /^m:[1-9]\d*$/
const audioID = /^m:n[1-9]\d*\.[1-9]\d*(?:\+m:n[1-9]\d*\.[1-9]\d*)*$/
const timeValue = (x: unknown) => typeof x === 'number' && Number.isFinite(x) && x >= 0
function validMatch(v: any) {
  return exact(v, 'satz von bis vorher') && nonblank(v.satz) && sid.test(v.satz) &&
    nonblank(v.von) && wid.test(v.von) && nonblank(v.bis) && wid.test(v.bis) && nonblank(v.vorher)
}

function validAction({ action, target, after: a, seq }: Line): boolean {
  if (!nonblank(target)) return false
  switch (action) {
    case 'rolle_geprueft':
    case 'rollen_getauscht':
      return target === 'rolle' && exact(a, '')
    case 'hinweis_entschieden':
      return hid.test(target) && exact(a, 'status') && ['confirmed', 'corrected', 'deferred'].includes(a.status)
    case 'satz_teilen':
      return sid.test(target) && (exact(a, 'word') ||
        (exact(a, 'word hint') && nonblank(a.hint) && hid.test(a.hint))) && nonblank(a.word) && wid.test(a.word)
    case 'satz_text':
      return sid.test(target) && exact(a, 'text') && nonblank(a.text)
    case 'satz_sprecher':
      return sid.test(target) && exact(a, 'speaker') && nonblank(a.speaker)
    case 'schutz_setzen':
      return wid.test(target) && exact(a, 'end category') && nonblank(a.end) &&
        wid.test(a.end) && categories.includes(a.category)
    case 'schutz_bestaetigen':
    case 'schutz_verwerfen':
      return (target === 'all' || mid.test(target)) && exact(a, '')
    case 'marke_setzen': {
      if (!a || !hashText(a.basis) || target !== 'm:' + seq || target !== a.marke ||
        !nonblank(a.satz) || !sid.test(a.satz) || !timeValue(a.zeit) ||
        !(a.nach_wort === null || (nonblank(a.nach_wort) && wid.test(a.nach_wort)))) return false
      const keys = 'basis marke typ satz nach_wort zeit'
      if (a.typ === 'pause') return exact(a, keys + ' dauer') && timeValue(a.dauer) && a.dauer > 0
      if (a.typ === 'gap' || a.typ === 'cut') return exact(a, keys)
      return ['unclear', 'vocal', 'incident'].includes(a.typ) && exact(a, keys + ' text') && nonblank(a.text)
    }
    case 'marke_entfernen':
      return exact(a, 'marke basis') && hashText(a.basis) && annotationID.test(target) && target === a.marke
    case 'satz_verbinden':
      return exact(a, 'erster zweiter basis') && hashText(a.basis) && sid.test(target) &&
        a.erster === target && nonblank(a.zweiter) && sid.test(a.zweiter) && a.erster !== a.zweiter
    case 'ersetzen':
      return target === 'transkript' && exact(a, 'suche ersatz gross_klein ziele uebersprungen basis') &&
        hashText(a.basis) && nonblank(a.suche) && typeof a.ersatz === 'string' &&
        typeof a.gross_klein === 'boolean' && Number.isSafeInteger(a.uebersprungen) &&
        a.uebersprungen >= 0 && Array.isArray(a.ziele) && a.ziele.length > 0 && a.ziele.every(validMatch)
    case 'audio_intervall':
      return (exact(a, 'spanne start ende bestaetigt basis') ||
        (exact(a, 'spanne start ende bestaetigt basis modus') && ['silence', 'tone'].includes(a.modus))) &&
        hashText(a.basis) &&
        audioID.test(target) && a.spanne === target && typeof a.bestaetigt === 'boolean' &&
        timeValue(a.start) && timeValue(a.ende) && a.ende > a.start
    case 'rueckgaengig':
      return exact(a, 'seq') && Number.isSafeInteger(a.seq) && a.seq >= 1 && target === 'seq:' + a.seq
    default: return false
  }
}

function validHeader(h: Header) {
  return exact(h, 'seq prev hash ts action version schema diar2Hash audioHash diar2Name audioName') &&
    h.action === 'header' && h.schema === 1 && nonblank(h.version) &&
    hashText(h.diar2Hash) && hashText(h.audioHash) && nonblank(h.diar2Name) && nonblank(h.audioName)
}

function validate(line: Line, index: number, prev: string): void {
  // Check field types first, then the link, then the digest of this row.
  const at = ', Zeile ' + (index + 1) + ': '
  const shape = line && Number.isSafeInteger(line.seq) && line.seq >= 0 &&
    hashText(line.prev) && hashText(line.hash) && timestamp(line.ts) &&
    (line.action === 'header' ? validHeader(line as Header) :
      exact(line, 'seq prev hash ts actor action target after') && nonblank(line.actor) && validAction(line))
  if (!shape) throw new Error('Schemafehler' + at + 'invalid journal fields')
  if ((index === 0) !== (line.action === 'header') || line.seq !== index || line.prev !== prev) {
    throw new Error('Kettenfehler' + at + 'unexpected header, sequence or previous hash')
  }
  if (line.hash !== fingerprint(line)) throw new Error('Hashfehler' + at + 'SHA-256 mismatch')
}

export function header(diar2Hash: string, audioHash: string, diar2Name: string, audioName: string,
  ts = new Date().toISOString()): Header {
  const h: Header = {
    seq: 0, prev: zero, hash: '', action: 'header', version: '0.1.0', schema: 1,
    diar2Hash, audioHash, diar2Name, audioName, ts
  }
  h.hash = fingerprint(h)
  validate(h, 0, zero)
  return h
}

export function append(lines: Line[], actor: string, action: string, target: string, after: any,
  ts = new Date().toISOString()): Line[] {
  const last = lines.at(-1)
  if (!last) throw new Error('Kettenfehler, Zeile 1: missing header')
  const line: Line = {
    seq: lines.length, prev: last.hash, hash: '', ts, actor: actor.trim(), action, target,
    after: JSON.parse(canonical(after))
  }
  line.hash = fingerprint(line)
  validate(line, lines.length, last.hash)
  return [...lines, line]
}

export function undoSeq(lines: Line[]): number | undefined {
  const stack: number[] = []
  for (const line of lines.slice(1)) {
    if (line.action === 'rueckgaengig') {
      if (stack.pop() !== line.after.seq) throw new Error('Replay, Zeile ' + (line.seq + 1) + ': invalid undo')
    } else stack.push(line.seq)
  }
  return stack.at(-1)
}

export function seal(lines: Line[]): Seal {
  const last = lines.at(-1)
  if (!last) throw new Error('Siegelfehler, Zeile 1: empty journal')
  return { lines: lines.length, lastHash: last.hash }
}

export function verify(lines: Line[], diar2Hash: string, audioHash?: string, s?: Seal): void {
  if (!lines.length) throw new Error('Kettenfehler, Zeile 1: missing header')
  for (let i = 0; i < lines.length; i++) validate(lines[i], i, i ? lines[i - 1].hash : zero)
  const h = lines[0] as Header
  if (h.diar2Hash !== diar2Hash) throw new Error('Bindung, Zeile 1: diar2 SHA-256 mismatch')
  if (audioHash !== undefined && h.audioHash !== audioHash) {
    throw new Error('Bindung, Zeile 1: audio SHA-256 mismatch')
  }
  if (s !== undefined && (!exact(s, 'lines lastHash') || s.lines !== lines.length ||
    s.lastHash !== lines.at(-1)!.hash)) {
    const n = s?.lines > lines.length ? lines.length + 1 : lines.length
    throw new Error('Siegelfehler, Zeile ' + n + ': length or final hash mismatch')
  }
}

export const encode = (lines: Line[]): string => lines.map(canonical).join('\n') + '\n'

function parseRow(raw: string, number: number): Line {
  try {
    const row = JSON.parse(raw)
    if (canonical(row) === raw) return row
  } catch { /* Do not include private row content in errors. */ }
  throw new Error('Schemafehler, Zeile ' + number + ': expected canonical JSON')
}

export function decode(source: string | Uint8Array): Line[] {
  if (!source.length) throw new Error('Kettenfehler, Zeile 1: missing header')
  if (typeof source === 'string') {
    return source.replace(/\n$/, '').split('\n').map((raw, i) => parseRow(raw, i + 1))
  }
  // Decode each physical row so a malformed UTF-8 byte has an exact location.
  const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
  const lines: Line[] = []
  for (let pos = 0; pos < source.length;) {
    const lf = source.indexOf(10, pos)
    const end = lf < 0 ? source.length : lf
    let row: string
    try {
      row = utf8.decode(source.subarray(pos, end))
    } catch {
      throw new Error('Schemafehler, Zeile ' + (lines.length + 1) + ': invalid UTF-8')
    }
    lines.push(parseRow(row, lines.length + 1))
    pos = end + 1
  }
  return lines
}

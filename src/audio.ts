import type { State, Word, Mark } from './core.ts'

type IntervalSource = {
  doc: { words: Pick<Word, 'id' | 'start' | 'end' | 'timed'>[] }
  marks: Pick<Mark, 'id' | 'words' | 'status'>[]
  audio: State['audio']
}

export type Interval = {
  spanne: string
  start: number
  ende: number
  estimated: boolean
  bestaetigt: boolean
}
export type AudioMode = 'silence' | 'tone'
export interface PreparedAudio {
  duration: number
  rate: number
  channels: number
  bits: number
  sourceData: Blob
  removed: string[]
  partial: number
  render(ranges: Interval[], mode: AudioMode): Promise<Blob>
}

const messages = {
  invalid: ['Die WAV-Struktur ist beschädigt oder mehrdeutig.', 'Damaged or ambiguous WAV structure.'],
  size: ['WAV-Dateien über 4 GiB werden nicht unterstützt.', 'WAV files over 4 GiB are unsupported.'],
  rf64: ['RF64 wird nicht unterstützt. Bitte RIFF/WAVE verwenden.', 'RF64 is unsupported. Please use RIFF/WAVE.'],
  channels: ['Bitte Mono oder Stereo verwenden.', 'Please use mono or stereo audio.'],
  codec: ['Komprimiertes WAV (z. B. ADPCM) wird nicht unterstützt.', 'Compressed WAV (such as ADPCM) is unsupported.'],
  eight: ['8-Bit-WAV wird nicht unterstützt. Bitte PCM mit 16 oder 24 Bit verwenden.', '8-bit WAV is unsupported. Please use 16- or 24-bit PCM.'],
  depth: ['Bitte PCM mit 16 oder 24 Bit oder Gleitkomma mit 32 Bit verwenden.', 'Use 16- or 24-bit PCM or 32-bit floating point.'],
  compressed: ['Über 30 Minuten, bitte WAV verwenden.', 'Over 30 minutes. Please use WAV.'],
  decode: ['Dekodierung fehlgeschlagen. Bitte WAV verwenden.', 'Decoding failed. Please use WAV.'],
  tone: ['Für 1 kHz muss die Abtastrate mindestens 2 kHz betragen. Bitte Stille wählen.', 'The 1 kHz tone needs a sample rate of at least 2 kHz. Choose silence.'],
  range: ['Bitte die Grenzen der Schutzintervalle prüfen.', 'Please review the protection interval boundaries.'],
} as const

class AudioFailure extends Error {
  code: keyof typeof messages
  constructor(code: keyof typeof messages) {
    super(messages[code][1])
    this.code = code
  }
}

export function audioError(error: unknown, language: 'de' | 'en'): string {
  return messages[error instanceof AudioFailure ? error.code : 'decode'][language === 'de' ? 0 : 1]
}

const chronological = (a: Interval, b: Interval) => a.start - b.start || a.ende - b.ende

export function intervals(state: IntervalSource, duration: number, margin = 0.15): Interval[] {
  if (!Number.isFinite(duration) || duration <= 0 || !Number.isFinite(margin) || margin < 0) {
    throw new AudioFailure('range')
  }
  const byId = new Map(state.doc.words.map(w => [w.id, w]))
  const base = new Map<string, Interval>()
  const clip = (t: number) => Math.min(duration, Math.max(0, t))
  for (const mark of state.marks) {
    if (mark.status !== 'accepted') continue
    let start = duration, ende = 0, estimated = false
    for (const id of mark.words) {
      const w = byId.get(id)
      if (!w) throw new AudioFailure('range')
      start = Math.min(start, w.start)
      ende = Math.max(ende, w.end)
      estimated ||= w.timed === false
    }
    base.set(mark.id, {
      spanne: mark.id, start: clip(start - margin), ende: clip(ende + margin),
      estimated, bestaetigt: false,
    })
  }
  // An edit may already refer to a union. Resolve it by stable mark IDs before
  // combining overlaps, so a saved correction can move the whole group.
  const ranges: Interval[] = []
  for (const edit of state.audio) {
    const ids = edit.spanne.split('+')
    if (!ids.every(id => base.has(id))) continue
    const estimated = ids.some(id => base.get(id)!.estimated)
    for (const id of ids) base.delete(id)
    const start = clip(edit.start), ende = clip(edit.ende)
    const unchanged = start === edit.start && ende === edit.ende
    ranges.push({ spanne: edit.spanne, start, ende, estimated, bestaetigt: unchanged && edit.bestaetigt })
  }
  const merged: Interval[] = []
  for (const r of [...ranges, ...base.values()].sort(chronological)) {
    const last = merged.at(-1)
    if (last && last.ende > r.start) {
      last.ende = Math.max(last.ende, r.ende)
      last.spanne += '+' + r.spanne
      last.estimated ||= r.estimated
      last.bestaetigt = false
    } else merged.push(r)
  }
  return merged.sort((a, b) => Number(b.estimated) - Number(a.estimated) || chronological(a, b))
}

const valid = (r: Interval) => Number.isFinite(r.start) && Number.isFinite(r.ende) &&
  r.start >= 0 && r.ende > r.start

export function audioReady(ranges: Interval[]): boolean {
  return ranges.length > 0 && ranges.every(r => r.bestaetigt && valid(r))
}

type PCM = {
  rate: number
  channels: number
  bits: number
  validBits: number
  fmt: Blob
  data: Blob
  removed: string[]
}

const blockSize = 256 * 1024
const four = (bytes: DataView, i: number) =>
  String.fromCharCode(...new Uint8Array(bytes.buffer, bytes.byteOffset + i, 4))
const view = async (blob: Blob, start: number, length: number) =>
  new DataView(await blob.slice(start, start + length).arrayBuffer())

function parseFormat(f: DataView, size: number) {
  if (size < 16) throw new AudioFailure('invalid')
  const type = f.getUint16(0, true)
  const channels = f.getUint16(2, true), rate = f.getUint32(4, true)
  const bits = f.getUint16(14, true)
  let validBits = bits
  if (type === 0xfffe) {
    if (size < 40 || f.getUint16(16, true) < 22 || 18 + f.getUint16(16, true) > size) {
      throw new AudioFailure('invalid')
    }
    const pcm = [1, 0, 0, 0, 0, 0, 16, 0, 128, 0, 0, 170, 0, 56, 155, 113]
    if (pcm.some((value, i) => value !== f.getUint8(24 + i))) throw new AudioFailure('codec')
    validBits = f.getUint16(18, true) || bits
    if (validBits > bits) throw new AudioFailure('invalid')
  } else if (type !== 1 && type !== 3) throw new AudioFailure('codec')
  if (bits === 8) throw new AudioFailure('eight')
  if (type === 3 ? bits !== 32 : bits !== 16 && bits !== 24) throw new AudioFailure('depth')
  if (channels !== 1 && channels !== 2) throw new AudioFailure('channels')
  const frameSize = channels * bits / 8
  if (!rate || f.getUint16(12, true) !== frameSize || f.getUint32(8, true) !== rate * frameSize) {
    throw new AudioFailure('invalid')
  }
  return { channels, rate, bits, validBits }
}

async function parseWave(file: Blob, header: DataView): Promise<PCM> {
  if (file.size > 2 ** 32) throw new AudioFailure('size')
  if (header.byteLength !== 12 || four(header, 0) !== 'RIFF' || four(header, 8) !== 'WAVE' ||
      header.getUint32(4, true) + 8 !== file.size) throw new AudioFailure('invalid')
  let fmt: Blob | undefined, data: Blob | undefined
  const removed: string[] = []
  for (let pos = 12; pos < file.size;) {
    const chunk = await view(file, pos, 8)
    if (chunk.byteLength !== 8) throw new AudioFailure('invalid')
    const kind = four(chunk, 0), size = chunk.getUint32(4, true)
    const start = pos + 8, end = start + size
    if (end > file.size) throw new AudioFailure('invalid')
    if (kind === 'fmt ') {
      if (fmt) throw new AudioFailure('invalid')
      fmt = file.slice(start, end)
    } else if (kind === 'data') {
      if (data) throw new AudioFailure('invalid')
      data = file.slice(start, end)
    } else removed.push(kind)
    pos = end + size % 2
  }
  if (!fmt || !data) throw new AudioFailure('invalid')
  const props = parseFormat(await view(fmt, 0, 40), fmt.size)
  return { ...props, fmt, data, removed }
}

function pcm16(decoded: AudioBuffer): PCM {
  const rate = decoded.sampleRate, channels = decoded.numberOfChannels
  if (decoded.duration > 1800.05) throw new AudioFailure('compressed')
  if (channels !== 1 && channels !== 2) throw new AudioFailure('channels')
  const bytes = new DataView(new ArrayBuffer(16))
  const frame = channels * 2
  bytes.setUint16(0, 1, true)
  bytes.setUint16(2, channels, true)
  bytes.setUint32(4, rate, true)
  bytes.setUint32(8, rate * frame, true)
  bytes.setUint16(12, frame, true)
  bytes.setUint16(14, 16, true)
  const parts: Blob[] = []
  const samples = Array.from({ length: channels }, (_, ch) => decoded.getChannelData(ch))
  for (let i = 0; i < decoded.length;) {
    const count = Math.min(blockSize / frame, decoded.length - i)
    const piece = new DataView(new ArrayBuffer(count * frame))
    for (let j = 0; j < count; ++j) {
      for (let ch = 0; ch < channels; ++ch) {
        const sample = Math.round(samples[ch][i + j] * 32768)
        piece.setInt16(j * frame + ch * 2, Math.max(-32768, Math.min(32767, sample)), true)
      }
    }
    parts.push(new Blob([piece]))
    i += count
  }
  return { rate, channels, bits: 16, validBits: 16, fmt: new Blob([bytes]), data: new Blob(parts), removed: [] }
}

async function decode(file: File, duration: number): Promise<PCM> {
  if (!Number.isFinite(duration) || duration <= 0 || duration > 1800) throw new AudioFailure('compressed')
  const context = new AudioContext()
  try {
    return pcm16(await context.decodeAudioData(await file.arrayBuffer()))
  } catch (error) {
    if (error instanceof AudioFailure) throw error
    throw new AudioFailure('decode')
  } finally { await context.close() }
}

function chunk(kind: string, length: number) {
  const size = new DataView(new ArrayBuffer(4))
  size.setUint32(0, length, true)
  return new Blob([kind, size])
}

function signal(frames: number, offset: number, p: PCM, mode: AudioMode): Blob {
  const { bits, validBits, channels, rate } = p
  const samples = new DataView(new ArrayBuffer(frames * channels * bits / 8))
  if (mode === 'tone') {
    for (let i = 0; i < frames; i++) {
      const level = 0.1 * Math.cos(2 * Math.PI * (((offset + i) * 1000) % rate) / rate)
      const integer = Math.round(level * 2 ** (validBits - 1)) * 2 ** (bits - validBits)
      for (let ch = 0; ch < channels; ch++) {
        const pos = (i * channels + ch) * bits / 8
        if (bits === 32) samples.setFloat32(pos, level, true)
        else {
          samples.setUint16(pos, integer, true)
          if (bits === 24) samples.setUint8(pos + 2, integer >> 16)
        }
      }
    }
  }
  return new Blob([samples])
}

function render(p: PCM, ranges: Interval[], mode: AudioMode): Blob {
  if (mode !== 'tone' && mode !== 'silence') throw new AudioFailure('range')
  if (mode === 'tone' && p.rate < 2000) throw new AudioFailure('tone')
  const { data, fmt, rate } = p
  const stride = p.channels * p.bits / 8
  const frames = Math.floor(data.size / stride)
  const size = 20 + fmt.size + fmt.size % 2 + data.size + data.size % 2
  const parts: BlobPart[] = [chunk('RIFF', size), 'WAVE', chunk('fmt ', fmt.size), fmt,
    new Uint8Array(fmt.size % 2), chunk('data', data.size)]
  let cursor = 0
  let repeat: Blob | undefined
  const maxFrames = Math.floor(blockSize / stride)
  // Reuse an integral number of tone periods (or any full block of zeros).
  const sizeFrames = mode === 'tone' && rate <= maxFrames ? Math.floor(maxFrames / rate) * rate : maxFrames
  const reusable = mode === 'silence' || sizeFrames % rate === 0
  // Preserve unedited byte ranges by reference. Generate at most one block
  // at a time for masked frames. A partial trailing frame stays untouched.
  for (const r of [...ranges].sort(chronological)) {
    if (!valid(r) || r.start >= frames / rate) throw new AudioFailure('range')
    const from = Math.max(cursor, Math.floor(r.start * rate + 1e-7))
    const to = Math.min(frames, Math.ceil(r.ende * rate - 1e-7))
    if (to <= from) continue
    if (from > cursor) parts.push(data.slice(cursor * stride, from * stride))
    for (let i = from; i < to;) {
      const count = Math.min(sizeFrames, to - i)
      if (reusable) {
        repeat ??= signal(sizeFrames, 0, p, mode)
        parts.push(repeat.slice(0, count * stride))
      } else parts.push(signal(count, i - from, p, mode))
      i += count
    }
    cursor = to
  }
  parts.push(data.slice(cursor * stride), new Uint8Array(data.size % 2))
  return new Blob(parts, { type: 'audio/wav' })
}

// Rendering is also used for listening before confirmation. Packaging requires
// a separate audioReady check on the current reviewed intervals.
export async function prepareAudio(file: File, duration: number): Promise<PreparedAudio> {
  const first = await view(file, 0, 12)
  if (first.byteLength < 12) throw new AudioFailure('invalid')
  const kind = four(first, 0)
  if (kind === 'RF64') throw new AudioFailure('rf64')
  const compressed = kind !== 'RIFF' && /\.(m4a|mp3)$/i.test(file.name)
  const p = compressed ? await decode(file, duration) : await parseWave(file, first)
  const stride = p.channels * p.bits / 8
  const frames = Math.floor(p.data.size / stride)
  if (!frames) throw new AudioFailure('invalid')
  return {
    duration: frames / p.rate, rate: p.rate, channels: p.channels, bits: p.bits,
    sourceData: p.data, removed: p.removed, partial: p.data.size % stride,
    render: async (ranges, mode) => render(p, ranges, mode),
  }
}

/** Envelope of a PCM excerpt. Never materialize the complete source data. */
export async function waveform(p:PreparedAudio,lo:number,hi:number,count:number,stop:()=>boolean) {
  const step=p.bits/8, stride=p.channels*step
  const base=Math.floor(lo*p.rate)*stride
  const size=Math.ceil(hi*p.rate)*stride-base
  const peaks=new Float32Array(count)
  const block=Math.floor(1048576/stride)*stride
  for(let offset=0;offset<size;offset+=block){
    if(stop())return peaks
    const data=new DataView(await p.sourceData.slice(base+offset,base+Math.min(size,offset+block)).arrayBuffer())
    for(let j=0;j+step<=data.byteLength;j+=step){
      const amplitude=p.bits===16?data.getInt16(j,true)/32768:
        p.bits===24?((data.getInt8(j+2)<<16)+data.getUint16(j,true))/8388608:data.getFloat32(j,true)
      const i=Math.floor((offset+j)*count/size)
      if(Number.isFinite(amplitude))peaks[i]=Math.max(peaks[i],Math.abs(amplitude))
    }
  }
  return peaks
}

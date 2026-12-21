import { describe, expect, it } from 'vitest'
import { audioError, audioReady, intervals, prepareAudio, type Interval } from '../src/audio.ts'

const range = (start: number, ende: number, spanne = 'a'): Interval =>
  ({ start, ende, spanne, estimated: false, bestaetigt: true })

function example(audio: Interval[] = []): Parameters<typeof intervals>[0] {
  const words = [
    { id: 'w:0', start: 0.05, end: 0.4, timed: true },
    { id: 'w:1', start: 1, end: 1.15, timed: false },
    { id: 'w:2', start: 1.8, end: 1.97, timed: true },
  ]
  const marks = ['a', 'b', 'c'].map((id, i) => ({ id, words: [words[i].id], status: 'accepted' as const }))
  return { doc: { words }, marks, audio }
}

function chunk(tag: string, payload: Buffer) {
  const header = Buffer.alloc(8)
  header.write(tag)
  header.writeUInt32LE(payload.length, 4)
  return Buffer.concat([header, payload, Buffer.alloc(payload.length % 2)])
}

function wave(type = 1, bits = 16, channels = 1, rate = 8000, signature = 'RIFF') {
  const stride = bits / 8 * channels
  const fmt = Buffer.alloc(16)
  fmt.writeUInt16LE(type)
  fmt.writeUInt16LE(channels, 2)
  fmt.writeUInt32LE(rate, 4)
  fmt.writeUInt32LE(rate * stride, 8)
  fmt.writeUInt16LE(stride, 12)
  fmt.writeUInt16LE(bits, 14)
  const contents = Buffer.concat([
    Buffer.from('WAVE'), chunk('JUNK', Buffer.from('abc')), chunk('fmt ', fmt),
    chunk('data', Buffer.alloc(stride * 80 + 1, 0x55)), chunk('iXML', Buffer.from('private')),
  ])
  return new File([new Uint8Array(chunk(signature, contents))], 'probe.wav')
}

describe('B10 · time ranges and confirmation', () => {
  it('clips margins, lists estimated spans first and omits rejected names', () => {
    const s = example()
    expect(intervals(s, 2)).toEqual([
      { ...range(0.85, 1.15 + 0.15, 'b'), estimated: true, bestaetigt: false },
      { ...range(0, 0.55), bestaetigt: false },
      { ...range(1.8 - 0.15, 2, 'c'), bestaetigt: false },
    ])
    s.marks[1].status = 'rejected'
    expect(intervals(s, 2).map(x => x.spanne)).toEqual(['a', 'c'])
    expect(audioReady([])).toBe(false)
    expect(audioReady(intervals(s, 2))).toBe(false)
  })

  it('requires a new review after edited intervals overlap, then restores the whole decision', () => {
    const s = example([range(0, 1.1), range(1, 1.5, 'b'), range(1.66, 2, 'c')])
    const combined = intervals(s, 2)
    expect(combined[0]).toEqual({ ...range(0, 1.5, 'a+b'), estimated: true, bestaetigt: false })
    expect(audioReady(combined)).toBe(false)
    const updated = example([range(0.08, 1.53, 'a+b'), range(1.66, 2, 'c')])
    expect(intervals(updated, 2)[0]).toEqual({ ...range(0.08, 1.53, 'a+b'), estimated: true })
    expect(audioReady(intervals(updated, 2))).toBe(true)
    expect(audioReady(intervals(updated, 1.99))).toBe(false)
  })
})

describe('B10 · RIFF byte ranges', () => {
  it.each([[1, 16, 1], [1, 24, 2], [3, 32, 1]])('preserves partial frames (%i / %i / %i)', async (tag, bits, channels) => {
    const src = wave(tag, bits, channels)
    const p = await prepareAudio(src, 0.01)
    expect(p.removed).toEqual(['JUNK', 'iXML'])
    expect(p.partial).toBe(1)
    expect(p.duration).toBe(0.01)
    const result = await p.render([range(0.005, 0.01)], 'silence')
    const bytes = Buffer.from(await result.arrayBuffer())
    expect(bytes.readUInt32LE(4) + 8).toBe(bytes.length)
    const middle = 44 + 40 * channels * bits / 8
    expect(bytes.subarray(44, middle).every(v => v === 0x55)).toBe(true)
    expect(bytes.subarray(middle, -2).every(v => v === 0)).toBe(true)
    expect([...bytes.subarray(-2)]).toEqual([0x55, 0])
  })

  it('refuses unsupported formats, large files and broken lengths', async () => {
    await expect(prepareAudio(wave(1, 8), 1)).rejects.toThrow(/8-bit/)
    await expect(prepareAudio(wave(2), 1)).rejects.toThrow(/ADPCM/)
    await expect(prepareAudio(wave(1, 16, 1, 8000, 'RF64'), 1)).rejects.toThrow(/RF64/)
    await expect(prepareAudio(wave(1, 16, 3), 1)).rejects.toThrow(/stereo/)
    const huge = Object.defineProperty(wave(), 'size', { value: 2 ** 32 + 1 })
    await expect(prepareAudio(huge, 3600)).rejects.toThrow(/4 GiB/)
    const short = new File([wave().slice(0, 44)], 'short.wav')
    await expect(prepareAudio(short, 1)).rejects.toThrow(/Damaged/)
  })

  it('can mute any sample rate and rejects a tone above Nyquist', async () => {
    const p = await prepareAudio(wave(1, 16, 1, 1200), 0.1)
    await expect(p.render([range(0, 0.01)], 'tone')).rejects.toThrow(/1 kHz/)
    await expect(p.render([range(0, 0.01)], 'silence')).resolves.toBeInstanceOf(Blob)
  })

  it('rejects compressed files over 30 minutes before loading the decoder', async () => {
    const f = new File([new Uint8Array(100)], 'long.m4a')
    const err = await prepareAudio(f, 1800.01).catch(e => e)
    expect(audioError(err, 'de')).toContain('bitte WAV verwenden')
    expect(audioError(err, 'en')).toContain('30 minutes')
  })
})

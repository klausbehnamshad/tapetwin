// Check the versioned samples independently of the fixture generator.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const path = file => fileURLToPath(new URL('../fixtures/synth/' + file, import.meta.url))
const read = file => readFileSync(path(file))
const digest = data => createHash('sha256').update(data).digest('hex')
const rate = 16000
const ms = samples => samples * 1000 / rate

function samples(data) {
  assert.equal(data.length % 2, 0)
  const pcm = new Int16Array(data.length / 2)
  for (let i = 0; i < pcm.length; i++) pcm[i] = data.readInt16LE(2 * i)
  return pcm
}

// Both the source clips and the assembled WAV use canonical PCM headers.
function wav(data, length) {
  assert.equal(data.length, 44 + 2 * length)
  assert.equal(data.toString('ascii', 0, 4), 'RIFF')
  assert.equal(data.readUInt32LE(4), data.length - 8)
  assert.equal(data.toString('ascii', 8, 16), 'WAVEfmt ')
  assert.deepEqual([data.readUInt32LE(16), data.readUInt16LE(20), data.readUInt16LE(22),
    data.readUInt32LE(24), data.readUInt32LE(28), data.readUInt16LE(32), data.readUInt16LE(34)],
    [16, 1, 1, rate, rate * 2, 2, 16])
  assert.equal(data.toString('ascii', 36, 40), 'data')
  assert.equal(data.readUInt32LE(40), length * 2)
  return samples(data.subarray(44))
}

function checkClips(name, example, track) {
  const mix = new Int32Array(track.length)
  const protectedWords = []
  for (const [index, clip] of example.clips.entries()) {
    const { file, start, length } = clip
    assert.match(file, /^[a-z0-9_-]+\.wav$/i)
    assert.equal(clip.example, name)
    assert.equal(clip.order, index + 1)
    assert.ok(Number.isInteger(start) && start >= 0 && length > 0 && start + length <= track.length, file)
    const data = read('clips/' + file)
    assert.equal(digest(data.subarray(44)), clip.sha256, file + ' PCM hash')
    const pcm = wav(data, length)
    assert.ok(pcm[0] && pcm.at(-1), file + ' has untrimmed silence')
    for (let i = 0; i < length; i++) mix[start + i] += pcm[i]

    if (clip.protection) protectedWords.push([clip.first, clip.last, clip.protection])
    else if (clip.text !== 'April') continue
    let before = start, after = start + length
    while (before > 0 && track[before - 1] === 0) before--
    while (after < track.length && track[after] === 0) after++
    const left = ms(start - before), right = ms(after - start - length)
    console.log(file, clip.protection ?? clip.text, 'silence before/after (ms)', left, right)
    assert.ok(left >= 200 && right >= 200, file + ' needs 200 ms of silence on both sides')
  }
  assert.deepEqual(protectedWords, name === 'synth'
    ? [[13, 14, 'name'], [25, 26, 'name']]
    : [[13, 14, 'name'], [19, 20, 'name'], [25, 25, 'month']])
  // A brief interjection overlaps another clip. All uncovered samples must be exactly zero.
  for (let i = 0; i < track.length; i++) {
    if (track[i] !== mix[i]) assert.fail(name + ' mismatch at sample ' + i)
  }
  console.log(name, example.clips.length, 'clip hashes, mix and digital silence OK')
}

// In-place radix-2 FFT. Reversing the sign gives the unscaled inverse.
function transform(real, imag, sign) {
  const size = real.length
  for (let i = 1, j = 0; i < size; i++) {
    let bit = size >> 1
    while (j & bit) { j ^= bit; bit >>= 1 }
    j ^= bit
    if (i < j) {
      const r = real[i], s = imag[i]
      real[i] = real[j]; imag[i] = imag[j]
      real[j] = r; imag[j] = s
    }
  }
  for (let width = 2; width <= size; width *= 2) {
    const angle = sign * 2 * Math.PI / width
    const c = Math.cos(angle), s = Math.sin(angle)
    for (let start = 0; start < size; start += width) {
      let x = 1, y = 0
      for (let i = start, j = start + width / 2; j < start + width; i++, j++) {
        const re = x * real[j] - y * imag[j], im = x * imag[j] + y * real[j]
        real[j] = real[i] - re; imag[j] = imag[i] - im
        real[i] += re; imag[i] += im
        const next = x * c - y * s
        y = x * s + y * c
        x = next
      }
    }
  }
}

function correlate(original, decoded) {
  // Linear cross-correlation at every sample offset, including delays beyond the limit.
  // Zero padding and whole-track energy prevent short overlaps from scoring as perfect.
  const length = original.length + decoded.length - 1
  const size = 2 ** Math.ceil(Math.log2(length))
  const a = new Float64Array(size), b = new Float64Array(size)
  const c = new Float64Array(size), d = new Float64Array(size)
  a.set(original.toReversed())
  c.set(decoded)
  transform(a, b, -1)
  transform(c, d, -1)
  for (let i = 0; i < size; i++) {
    const real = a[i] * c[i] - b[i] * d[i]
    b[i] = a[i] * d[i] + b[i] * c[i]
    a[i] = real
  }
  transform(a, b, 1)
  let peak = 0
  for (let i = 1; i < length; i++) if (a[i] > a[peak]) peak = i
  const energy = signal => signal.reduce((sum, v) => sum + v * v, 0)
  // Use the exact integer dot product for the threshold comparison.
  const shift = peak - (original.length - 1)
  let dot = 0
  for (let i = Math.max(0, -shift); i < Math.min(original.length, decoded.length - shift); i++) {
    dot += original[i] * decoded[i + shift]
  }
  return { offset: ms(shift), score: dot / Math.sqrt(energy(original) * energy(decoded)) }
}

const manifest = JSON.parse(read('clips/clips.json'))
for (const name of ['synth', 'extended']) {
  const example = manifest.examples[name]
  assert.equal(example.rate, rate)
  const data = read(name + '.wav')
  assert.equal(digest(data), example.wavSha256, name + ' WAV hash')
  const track = wav(data, example.samples)
  checkClips(name, example, track)
  for (const ext of ['mp3', 'm4a']) {
    const file = name + '.' + ext
    const decoded = samples(execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-protocol_whitelist', 'file',
      '-i', path(file), '-ar', String(rate), '-ac', '1', '-f', 's16le', 'pipe:1'], { maxBuffer: 4 * 1024 * 1024 }))
    const delta = ms(decoded.length - track.length)
    const { offset, score } = correlate(track, decoded)
    console.log(file, 'length delta (ms)', delta, 'offset (ms)', offset, 'correlation', score.toFixed(6))
    assert.ok(Math.abs(delta) <= 100 && Math.abs(offset) <= 100 && score >= 0.95, file + ' outside tolerance')
    assert.equal(digest(read(file)), example.encoded[ext].sha256, file + ' hash')
  }
}

import { createHash } from 'node:crypto'
import { createReadStream, readFileSync } from 'node:fs'
import { parseArgs, TextDecoder } from 'node:util'
import { decode, hex, verify } from '../src/journal.ts'
import { parseDoc, replay } from '../src/core.ts'

// Object fields are a projection, arrays are ordered and must match exactly.
function compare(actual, expected, path = 'state') {
  if (Array.isArray(expected)) {
    if (!Array.isArray(actual) || actual.length !== expected.length) throw Error(path + ': array length')
    expected.forEach((value, i) => compare(actual[i], value, path + '[' + i + ']'))
    return
  }
  if (expected !== null && typeof expected === 'object') {
    const keys = Object.keys(expected)
    if (!actual || typeof actual !== 'object' || Array.isArray(actual) || !keys.length) {
      throw Error(path + ': expected a nonempty object')
    }
    for (const key of keys) {
      if (!Object.hasOwn(actual, key)) throw Error(path + ': missing field')
      compare(actual[key], expected[key], path + '.' + key)
    }
    return
  }
  if (actual !== expected) throw Error(path + ': different value')
}

async function hashFile(file) {
  const sha = createHash('sha256')
  for await (const chunk of createReadStream(file)) sha.update(chunk)
  return sha.digest('hex')
}

const utf8 = new TextDecoder('utf-8', { fatal: true })
let stage = 'Argumente', line = 1
try {
  const { values } = parseArgs({
    options: Object.fromEntries(['journal', 'diar2', 'audio', 'seal', 'expect']
      .map(key => [key, { type: 'string' }]))
  })
  if (!values.journal || !values.diar2 || Object.values(values).some(v => !v)) {
    throw Error('--journal J --diar2 D [--audio A] [--seal S] [--expect E]')
  }
  stage = 'Journal'
  const lines = decode(readFileSync(values.journal))
  stage = 'Bindung'
  const data = readFileSync(values.diar2)
  const audioHash = values.audio && await hashFile(values.audio)
  stage = 'Siegelfehler'
  line = lines.length
  const proof = values.seal && JSON.parse(utf8.decode(readFileSync(values.seal)))
  verify(lines, hex(data), audioHash, proof)
  console.log('Kette ok, ' + lines.length + ' Zeilen')
  console.log(values.audio ? 'Bindung ok' : 'Bindung ok (nur diar2, Audio ungeprüft)')
  console.log(values.seal ? 'Siegel ok' : 'Siegel ungeprüft')
  stage = 'Replay'
  line = 1
  const state = replay(parseDoc(JSON.parse(utf8.decode(data))), lines)
  if (values.expect) {
    line = lines.length
    stage = 'Sollfassung'
    const expected = JSON.parse(utf8.decode(readFileSync(values.expect)))
    if (!expected?.doc?.sentences?.length) throw Error('Missing reference sentences')
    compare(state, expected)
    console.log('Replay entspricht Sollfassung')
  } else console.log('Replay ok (Sollfassung ungeprüft)')
} catch (error) {
  const message = error.message
  console.error(/^[^,\n]+, Zeile \d+:/.test(message) ? message : stage + ', Zeile ' + line + ': ' + message)
  process.exitCode = 1
}

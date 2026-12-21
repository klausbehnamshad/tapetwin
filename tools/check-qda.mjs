import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

function fail(n, why) {
  throw new Error('QDA, Zeile ' + n + ': ' + why)
}

function role(input, n) {
  if (!/^(?:I|B|S(?:[3-9]|[1-9]\d+))$/.test(input)) fail(n, 'Unbekanntes Kürzel')
  return input
}

// Profile signs such as (3) and (lacht) are regular text. Parse only the
// reserved role prefix at an item boundary, allowing signs inside asides.
function asides(body, n) {
  const found = []
  const labels = /(?:^| )\(([A-Za-z][A-Za-z0-9]*):/g
  for (let match; (match = labels.exec(body));) {
    const speaker = role(match[1], n)
    if (body[labels.lastIndex] !== ' ') fail(n, 'Leerzeichen im Einwurf fehlt')
    const start = labels.lastIndex + 1
    let level = 1, i = start
    for (; i < body.length; i++) {
      if (body[i] === '(') level++
      if (body[i] === ')' && --level === 0) break
    }
    if (level || (body[i + 1] && body[i + 1] !== ' ')) fail(n, 'Einwurf nicht abgeschlossen')
    const text = body.slice(start, i)
    if (!text || text.endsWith(' ') || /(?:^| )\([A-Za-z][A-Za-z0-9]*:/.test(text)) {
      fail(n, 'Leerer oder verschachtelter Einwurf')
    }
    found.push({ speaker, text })
    labels.lastIndex = i + 1
  }
  return found
}

function paragraph(line, n) {
  if (!line) fail(n, 'Leerer Absatz')
  const prefix = /^([^: ]+): /.exec(line)
  if (!prefix) fail(n, 'Kürzel oder Trennzeichen fehlt')
  const speaker = role(prefix[1], n)
  const stamp = / #(\d\d):([0-5]\d):([0-5]\d)-(\d)#$/.exec(line)
  if (!stamp) fail(n, 'Zeitmarke fehlt oder ist ungültig')
  const [, h, m, s, d] = stamp
  const end = Number(h) * 3600000 + Number(m) * 60000 + Number(s) * 1000 + Number(d) * 100
  const text = line.slice(prefix[0].length, stamp.index)
  if (!text || /(^ | $|  |[\x00-\x1f\x7f])/.test(text)) fail(n, 'Ungültiger Absatztext')
  return { speaker, text, end, asides: asides(text, n) }
}

export function parseQda(input) {
  const bytes = typeof input === 'string' ? Buffer.from(input) : input
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
  const turns = []
  let n = 1, offset = 0
  if (bytes.length === 0) fail(n, 'Leere Datei')
  while (offset < bytes.length) {
    const next = bytes.indexOf(10, offset)
    if (next < 0) fail(n, 'Abschließendes LF fehlt')
    let line
    try {
      line = decoder.decode(bytes.subarray(offset, next))
    } catch {
      fail(n, 'Ungültiges UTF-8')
    }
    if (n === 1 && line.startsWith('\uFEFF')) fail(n, 'BOM ist unzulässig')
    if (line.includes('\r')) fail(n, 'Falsches Zeilenende')
    if (n % 2 === 1) turns.push(paragraph(line, n))
    else if (line) fail(n, 'Leerzeile erwartet')
    else if (next + 1 === bytes.length) fail(n, 'Leerer Absatz am Ende')
    offset = next + 1
    n++
  }
  return turns
}

function negative(label, input, n) {
  const command = fileURLToPath(import.meta.url)
  const result = spawnSync(process.execPath, [command, '--parse'], { input, encoding: 'utf8' })
  if (result.error) throw result.error
  assert.equal(result.status, 1, label + ': expected exit 1')
  assert.ok(result.stderr.startsWith('QDA, Zeile ' + n + ':'), result.stderr)
  console.log(label, 'Exit 1', result.stderr.trim())
}

if (import.meta.main && process.argv[2] === '--parse') {
  try {
    console.log(JSON.stringify(parseQda(readFileSync(0))))
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
} else if (import.meta.main) {
  const { makePacket, markedSample } = await import('./make-fixture.mjs')
  const { root, content } = await makePacket('tapetwin-p11-')
  const reference = JSON.parse(readFileSync(new URL('../fixtures/synth/formats.expected.json', import.meta.url)))
  const input = content('geschuetzt/transkript.qda.txt')
  const synth = parseQda(input)
  const marked = parseQda((await markedSample()).qda)
  assert.deepEqual(synth, reference.synth.qda)
  assert.deepEqual(marked, reference.marked.qda)
  console.log('P11 QDA:', synth.length, 'Absätze +', marked.length,
    'mit Marken. Kürzel, Text, Zeitmarken und Einwürfe stimmen. Programmimport ungeprüft.')
  negative('Zeitmarke fehlt', input.replace(/ #\d\d:\d\d:\d\d-\d#/, ''), 1)
  negative('Punkt', input.replace(/(B: Am Fluss\. #\d\d:\d\d:\d\d)-/, '$1.'), 3)
  negative('Leerer Absatz', input.replace('\n\n', '\n\n\n\n'), 3)
  negative('Kürzel', input.replace('B: Am Fluss.', 'X: Am Fluss.'), 3)
  negative('BOM', '\uFEFF' + input, 1)
  negative('Kürzel im Einwurf', input.replace('(I: Mhm.)', '(X: Mhm.)'), 9)
  console.log(root)
}

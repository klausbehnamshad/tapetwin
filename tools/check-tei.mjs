import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tei } from '../src/tei.ts'

// Read mixed content as text and ordered events. ElementTree decodes XML entities
// independently of the TypeScript writer. No DTD or external entities are needed.
export function readTei(xml) {
  const script = String.raw`
import json
import sys
import xml.etree.ElementTree as ET

data = sys.stdin.buffer.read()
assert b'<!DOCTYPE' not in data, 'Unexpected DTD'
tree = ET.fromstring(data)
tei = '{http://www.tei-c.org/ns/1.0}'
xmlid = '{http://www.w3.org/XML/1998/namespace}id'
ns = {'': tei[1:-1]}
assert tree.tag == tei + 'TEI'
ids = set()
values = []
for elem in tree.iter():
    assert elem.tag.startswith(tei), 'Unexpected namespace'
    if xmlid in elem.attrib:
        key = elem.get(xmlid)
        assert key not in ids, 'Duplicate xml:id'
        ids.add(key)
    values.extend(elem.attrib.values())
    values.extend([elem.text or '', elem.tail or ''])

title = tree.findtext('teiHeader/fileDesc/titleStmt/title', namespaces=ns)
people = {}
for person in tree.findall('teiHeader/profileDesc/particDesc/listPerson/person', ns):
    people[person.attrib[xmlid]] = person.findtext('persName', namespaces=ns)
changes = {}
for change in tree.findall('teiHeader/revisionDesc/change', ns):
    action = change.attrib['type']
    assert action not in changes and set(change.attrib) == {'type', 'n'}
    assert change.text == action and not len(change)
    changes[action] = int(change.attrib['n'])

timeline, = tree.findall('text/body/timeline', ns)
assert timeline.get('unit') == 's' and timeline.get('origin') == '#T0'
times = {}
for point in timeline.findall('when', ns):
    ident = point.attrib[xmlid]
    if ident == 'T0':
        assert point.attrib['absolute'] == '00:00:00'
        times[ident] = 0
    else:
        assert point.get('since') == '#T0'
        times[ident] = float(point.attrib['interval'])
assert 'T0' in times
assert list(times.values()) == sorted(set(times.values())), 'Duplicate or unordered times'

def local(value, table):
    assert value.startswith('#') and value[1:] in table, 'Unresolved reference: ' + value
    return value[1:]

for elem in tree.iter():
    for attr in ('start', 'end', 'since', 'origin'):
        if attr in elem.attrib:
            local(elem.attrib[attr], times)
    if 'who' in elem.attrib:
        local(elem.attrib['who'], people)

rows = []
for speech in tree.findall('text/body/u', ns):
    role = local(speech.attrib['who'], people)
    start, end = [times[local(speech.attrib[a], times)] for a in ('start', 'end')]
    assert 0 <= start <= end
    parts = (speech.text or '').split()
    for child in speech:
        kind = child.tag[len(tei):]
        if kind in ('incident', 'vocal'):
            desc, = list(child)
            assert desc.tag == tei + 'desc' and not len(desc)
            text = desc.text
        else:
            assert not len(child)
            text = child.text
        parts.append([kind, child.attrib, text])
        parts.extend((child.tail or '').split())
    rows.append([role, start, end, parts])
assert len(tree.findall('.//u', ns)) == len(rows)
assert set(times.values()) == {0} | {t for row in rows for t in row[1:3]}
print(json.dumps(dict(values=values, title=title, people=people, changes=changes, rows=rows)))
`
  return JSON.parse(execFileSync('python3', ['-I', '-B', '-c', script], {
    input: xml, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024, stdio: 'pipe'
  }))
}

const people = { interviewer: 'Interviewer', befragt: 'Interviewee' }
const roles = new Map(Object.entries(people).map(([id, name]) => [name, id]))

// Read the hand-authored replay target directly. The independent expectation
// uses sentence text, turn interjections and approved replacements only.
function referenceRows({ doc, marks }) {
  const rows = []
  const interjections = doc.turns.flatMap(t => t.einwuerfe)
  for (const { speaker, start, end, text } of doc.sentences) {
    let spoken = text
    for (const aside of interjections) if (start <= aside.start && aside.end <= end) {
      assert.ok(spoken.includes(aside.text))
      spoken = spoken.replace(aside.text, '')
    }
    const parts = []
    for (const mark of marks) {
      if (mark.status !== 'accepted' || !spoken.includes(mark.text)) continue
      const position = spoken.indexOf(mark.text)
      parts.push(...spoken.slice(0, position).split(/\s+/).filter(Boolean))
      parts.push(['name', { type: 'person' }, mark.replacement])
      spoken = spoken.slice(position + mark.text.length)
    }
    parts.push(...spoken.split(/\s+/).filter(Boolean))
    if (parts.length) rows.push([roles.get(speaker), start, end, parts])
  }
  for (const { speaker, start, end, text } of interjections) {
    rows.push([roles.get(speaker), start, end, text.split(/\s+/)])
  }
  return rows.sort((a, b) => a[1] - b[1])
}

async function check() {
  const { makePacket } = await import('./make-fixture.mjs')
  const { root, content, expected } = await makePacket('tapetwin-p9-')
  const schema = resolve(import.meta.dirname, '../schemas/tei/tei_all.rng')
  const digest = createHash('sha256').update(readFileSync(schema)).digest('hex')
  assert.equal(digest, 'b0f115095ead2ccc6933aa3365c6f4a82cba3b2ec7eee7f76bb616d7a63b7e48', 'Unexpected TEI 4.12.0 schema')
  const sample = 'geschuetzt/transkript.tei.xml'
  const view = JSON.parse(readFileSync(resolve(import.meta.dirname, '../fixtures/synth/view.json')))
  const marked = join(root, 'marken.tei.xml')
  writeFileSync(marked, tei(view), { flag: 'wx' })
  execFileSync('xmllint', ['--nonet', '--noout', '--relaxng', schema, join(root, sample), marked],
    { stdio: 'inherit' })

  const packet = readTei(content(sample))
  assert.equal(packet.title, 'transkript')
  assert.deepEqual(packet.people, people)
  assert.deepEqual(packet.changes, {
    rolle_geprueft: 1, hinweis_entschieden: 2, satz_teilen: 1, satz_sprecher: 1,
    schutz_setzen: 1, schutz_bestaetigen: 1
  })
  const expectedRows = referenceRows(expected)
  const counts = {}
  for (const id of Object.keys(people)) {
    counts[id] = packet.rows.filter(row => row[0] === id).length
    assert.equal(counts[id], expectedRows.filter(row => row[0] === id).length)
  }
  assert.deepEqual(packet.rows, expectedRows, 'Utterances, speakers, times, names or overlapping interjections differ')

  // Independently specify every tag at its position in mixed content.
  const annotated = readTei(readFileSync(marked))
  assert.equal(annotated.title, 'marken')
  assert.deepEqual(annotated.people, people)
  assert.deepEqual(annotated.changes, { rolle_geprueft: 1 })
  assert.deepEqual(annotated.rows, [['befragt', 0, 6.5, [
    'Dort', ['pause', { dur: 'PT3S' }, null], ['gap', { reason: 'unintelligible' }, null],
    ['unclear', {}, 'Bahnhof'], ['vocal', {}, 'lacht'], ['incident', {}, 'Tür fällt zu'],
    'ab', ['pc', { type: 'abbruch' }, '/'], ['name', { type: 'person' }, '[Person 1]'], '.'
  ]]])
  console.log('TEI P5 4.12.0 · Paket und Markenprobe gültig · 0 offene Verweise · 0 Abweichungen')
  console.log('Paket · u je Rolle', counts)
}

if (import.meta.main) await check()

import type { OutputView, Token } from './view.ts'

function escapeXml(text: string): string {
  // Reject characters forbidden by XML 1.0 instead of silently changing speech.
  if (/[^\u0009\u000a\u000d\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/u.test(text)) {
    throw new Error('Unsupported character in TEI output')
  }
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&apos;').replaceAll('\r', '&#13;')
}

function tokenXml(t: Token): string {
  switch (t.kind) {
    case 'word': return escapeXml(t.text)
    case 'name':
      return escapeXml(t.prefix) + '<name type="' + escapeXml(t.type.toLowerCase()) + '">' +
        escapeXml(t.text) + '</name>' + escapeXml(t.suffix)
    case 'pause': {
      if (!Number.isFinite(t.duration) || t.duration < 0) throw new Error('Invalid pause duration')
      const seconds = t.duration.toFixed(9).replace(/\.?0+$/, '')
      return '<pause dur="PT' + seconds + 'S"/>'
    }
    case 'gap': return '<gap reason="unintelligible"/>'
    case 'unclear': return '<unclear>' + escapeXml(t.text) + '</unclear>'
    case 'vocal': return '<vocal><desc>' + escapeXml(t.text) + '</desc></vocal>'
    case 'incident': return '<incident><desc>' + escapeXml(t.text) + '</desc></incident>'
    case 'cut': return '<pc type="abbruch">/</pc>'
  }
}

function speech(tokens: Token[]) {
  return tokens.map((token, i) => {
    const attached = token.kind === 'cut' ||
      (token.kind === 'word' && /^[.,!?;:…)\]»”]/u.test(token.text))
    return (i && !attached ? ' ' : '') + tokenXml(token)
  }).join('')
}

interface Utterance {
  role: string
  start: number
  end: number
  tokens: Token[]
}

export function tei(view: OutputView): Uint8Array {
  const people = new Set<string>()
  const participants = view.roles.map(({ id, label }) => {
    if (!/^(interviewer|befragt|sprecher-[1-9]\d*)$/.test(id) || people.has(id)) {
      throw new Error('Invalid TEI speaker identifier')
    }
    people.add(id)
    return '<person xml:id="' + id + '"><persName>' + escapeXml(label) + '</persName></person>'
  })
  const changes = view.changes.map(({ action, count }) => {
    const kind = escapeXml(action)
    return '<change type="' + kind + '" n="' + count + '">' + kind + '</change>'
  })
  const utterances: Utterance[] = []
  for (const turn of view.turns) for (const sentence of turn.sentences) {
    const tokens = sentence.parts.filter((part): part is Token => part.kind !== 'aside')
    if (tokens.length) {
      utterances.push({ role: sentence.role, start: sentence.start, end: sentence.end, tokens })
    }
    for (const part of sentence.parts) if (part.kind === 'aside') utterances.push(part)
  }
  utterances.sort((a, b) => a.start - b.start)

  // Simultaneous events share time references, including the origin at zero.
  const times = new Set<number>([0])
  for (const { role, start, end } of utterances) {
    if (!people.has(role) || !Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end < start) {
      throw new Error('Invalid TEI speaker or time range')
    }
    times.add(start)
    times.add(end)
  }
  const slots = new Map([...times].sort((a, b) => a - b).map((time, i) => [time, 'T' + i]))
  const timeline = [...slots].map(([time, id]) => time === 0
    ? '<when xml:id="T0" absolute="00:00:00"/>'
    : '<when xml:id="' + id + '" interval="' + time + '" since="#T0"/>')
  const rows = utterances.map(u => '<u who="#' + u.role + '" start="#' + slots.get(u.start) +
    '" end="#' + slots.get(u.end) + '">' + speech(u.tokens) + '</u>')

  const xml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<TEI xmlns="http://www.tei-c.org/ns/1.0">',
    '<teiHeader>',
    '<fileDesc>',
    '<titleStmt><title>' + escapeXml(view.identifier) + '</title></titleStmt>',
    '<publicationStmt><p>Unpublished</p></publicationStmt>',
    '<sourceDesc><p>Audio transcript</p></sourceDesc>',
    '</fileDesc>',
    '<profileDesc><particDesc><listPerson>',
    ...participants,
    '</listPerson></particDesc></profileDesc>',
    ...(changes.length ? ['<revisionDesc>', ...changes, '</revisionDesc>'] : []),
    '</teiHeader>',
    '<text><body>',
    '<timeline unit="s" origin="#T0">',
    ...timeline,
    '</timeline>',
    ...rows,
    '</body></text>',
    '</TEI>', ''
  ].join('\n')
  return new TextEncoder().encode(xml)
}

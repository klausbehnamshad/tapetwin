import { it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { strFromU8, unzipSync } from 'fflate'
import { replay, parseDoc } from '../src/core.ts'
import { header, append, decode, verify, hex, seal } from '../src/journal.ts'
import { protectedText, packageBytes } from '../src/export.ts'
import { windowsFor, peakData } from '../src/media.ts'

const raw = (suffix:string) => readFileSync(new URL('../fixtures/synth/synth.'+suffix,import.meta.url))
const original=parseDoc(JSON.parse(raw('diar2.json').toString()))
const lines=decode(raw('journal.jsonl').toString())
const checked=replay(original,lines)

it('F2 · groups padded intervals while preserving source numbers and chronological order',()=>{
  const flags=[{start:8,end:12},{start:1,end:3},{start:10,end:11}]
  expect(windowsFor(flags,12,false)).toEqual([{start:6,end:12,ids:[0,2]},{start:0,end:4,ids:[1]}])
  expect(windowsFor(flags,12,true)[0].ids).toEqual([1])
  expect(windowsFor([],12,false)).toEqual([])
})

it('F3 · computes actual waveform peaks and retains estimated timing and null scores',async()=>{
  const file=new File([new Uint8Array(raw('wav'))],'synth.wav')
  const {samples,rate}=JSON.parse(readFileSync(new URL('../fixtures/synth/clips/clips.json',import.meta.url),'utf8')).examples.synth
  const peaks=await peakData(file,samples/rate,()=>false)
  expect(peaks?.length).toBe(4000)
  expect(Math.max(...peaks!)).toBeGreaterThan(0.01)
  const input=structuredClone(original)
  input.words[0].score=null
  input.words[1].timed=false
  const s=replay(input,[])
  expect(s.doc.words[0].score).toBeNull()
  expect(s.doc.words[1].timed).toBe(false)
  expect(s.doc.turns.flatMap(t=>t.einwuerfe)).toHaveLength(1)
})

it('F8 · produces exactly nine consistent files, keeps extensions and counts unfinished flags',()=>{
  const zip=unzipSync(packageBytes(checked,lines))
  expect(Object.keys(zip)).toHaveLength(9)
  const output=JSON.parse(strFromU8(zip['arbeitsfassung/synth.diar2.json']))
  expect(output.sample_extension).toEqual(original.sample_extension)
  expect(output.correction).toEqual({version:'0.1.0',open:2,header:lines[0],lastHash:seal(lines).lastHash})
  expect(output.words[0]).not.toHaveProperty('id')
  expect(JSON.parse(strFromU8(zip['synth.tapetwin.seal.json']))).toEqual(seal(lines))
  expect(strFromU8(zip['synth.tapetwin.journal.jsonl'])).toEqual(raw('journal.jsonl').toString())
  expect(JSON.parse(strFromU8(zip['synth.ersetzungen.json'])).warning).toMatch(/confidential/i)
  expect(strFromU8(zip['geschuetzt/transkript.txt'])).toBe(protectedText(checked))
})

it('F9 · never interpolates original speaker names, metadata, journal values or hidden text',()=>{
  const poisoned=structuredClone(checked)
  for(const s of poisoned.doc.speakers) s.name='Henrike Wallbrunn'
  poisoned.doc.turns[1].speaker='Henrike Wallbrunn'
  poisoned.doc.turns[1].einwuerfe.push({start:0,end:1,speaker:'Henrike',text:'Wallbrunn'})
  expect(protectedText(poisoned)).not.toMatch(/henrike|wallbrunn/i)
  expect(protectedText(checked).match(/\[Person 1\]/g)).toHaveLength(2)
  expect(protectedText(checked).match(/Mhm\./g)).toHaveLength(1)
  const before=lines.slice(0,-1)
  expect(()=>packageBytes(replay(original,before),before)).toThrow()
  const changed=append(lines,'QA','satz_text','s:3',{text:'Henrike ist hier.'})
  expect(()=>packageBytes(replay(original,changed),changed)).toThrow()
})

it('F12 · the built-in synthetic pair matches its independently authored reference journal',()=>{
  const rawAudio=raw('wav')
  const hash=hex(raw('diar2.json'))
  expect(original.meta.synthetic).toBe(true)
  verify(lines,hash,hex(rawAudio),JSON.parse(raw('seal.json').toString()))
  expect(checked).toMatchObject(JSON.parse(raw('expected.json').toString()))
  const changed=rawAudio.slice()
  changed[100]^=1
  const other=header(hash,hex(changed),'synth.diar2.json','synth.wav')
  expect(()=>verify(lines,hash,other.audioHash)).toThrow(/Bindung/)
})

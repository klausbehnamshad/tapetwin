import { describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import Ajv from 'ajv'
import { unzipSync, strFromU8 } from 'fflate'
import { replay, parseDoc } from '../src/core.ts'
import { decode } from '../src/journal.ts'
import { outputView, type OutputView } from '../src/view.ts'
import { txt, srt, vtt, qda, adapters } from '../src/formats.ts'
import { packageBytes } from '../src/export.ts'
import { playMedia } from '../src/media.ts'

const raw=(file:string)=>readFileSync(new URL('../fixtures/synth/'+file,import.meta.url),'utf8')
const lines=decode(raw('synth.journal.jsonl'))
const state=replay(parseDoc(JSON.parse(raw('synth.diar2.json'))),lines)
const view=outputView(state,lines)
const sample:OutputView=JSON.parse(raw('view.json'))
const expected=JSON.parse(raw('formats.expected.json')).synth
const clock=(ms:number)=>new Date(ms).toISOString().slice(11,23)
const qdaEnd=(n:number)=>clock(expected.qda[n].end).slice(0,10).replace('.','-')
const validator=new Ajv({strict:true}).compile(JSON.parse(
  readFileSync(new URL('../schemas/output-view.schema.json',import.meta.url),'utf8')))

describe('B1 · interrupted playback',()=>{
  it.each(['AbortError','NotSupportedError','NotAllowedError','MediaError'])('handles %s',async name=>{
    const report=vi.fn()
    const failure=new DOMException('play',name)
    await playMedia({play:async()=>{throw failure}} as HTMLAudioElement,report)
    if(name==='AbortError')expect(report).not.toHaveBeenCalled()
    else expect(report).toHaveBeenCalledWith(failure)
  })
})

it('B14a · validates the shared view and rejects extra fields, private roles or incomplete events',()=>{
  for(const valid of [view,sample,outputView(state,lines,{unprotected:true})])
    expect(validator(valid),JSON.stringify(validator.errors)).toBe(true)
  expect(validator({...view,actor:'not a public field'})).toBe(false)
  const corrupt=structuredClone(view)
  corrupt.roles[0].label='An arbitrary original name'
  expect(validator(corrupt)).toBe(false)
  expect(validator({...view,identifier:'abc/xyz'})).toBe(false)
  expect(validator({...view,changes:[{action:'unknown',count:1}]})).toBe(false)
  const changed=structuredClone(sample)
  Object.assign(changed.turns[0].sentences[0].parts[0],{source:'not allowed'})
  expect(validator(changed)).toBe(false)
})

it('B6 · WebVTT has voice spans and a separate, concurrent interjection',()=>{
  const text=strFromU8(vtt(view))
  expect(text.startsWith('WEBVTT\n\n')).toBe(true)
  expect(text.match(/ --> /g)).toHaveLength(8)
  const {start,end}=expected.vtt[6]
  expect(text).toContain(`${clock(start)} --> ${clock(end)}\n<v Interviewer>Mhm.</v>`)
  expect(text).toContain('<v Interviewee>Im Winter hat [Person 1] Fahrkarten verkauft.</v>')
  expect(strFromU8(vtt(sample))).toContain('Dort (3) (unv.) (Bahnhof?) (lacht) (Tür fällt zu) ab/ [Person 1].')
})

it('B7 · SRT uses millisecond times, no BOM and one inline interjection',()=>{
  const buffer=srt(view)
  expect(buffer[0]).toBe(49)
  const body=strFromU8(buffer)
  expect(body.match(/ --> /g)).toHaveLength(7)
  const {start,end}=expected.srt[5]
  const stamp=`${clock(start)} --> ${clock(end)}`.replaceAll('.',',')
  expect(body).toContain(stamp+'\nInterviewee: Im Winter [Interviewer: Mhm.]')
  expect(body.match(/Mhm\./g)).toHaveLength(1)
})

it('B9 · QDA paragraphs end with a rounded clock and identify the interjecting speaker',()=>{
  const body=strFromU8(qda(view))
  expect(body.split('\n\n')).toHaveLength(6)
  expect(body).toContain(`I: War das vor dem Umbau? #${qdaEnd(2)}#`)
  expect(body).toContain(`Im Winter (I: Mhm.) hat [Person 1] Fahrkarten verkauft. #${qdaEnd(4)}#`)
  expect(strFromU8(qda(sample))).toBe('B: Dort (3) (unv.) (Bahnhof?) (lacht) (Tür fällt zu) ab/ [Person 1]. #00:00:06-5#\n')
})

it('B11 · selects formats and keeps working exports separate from safe files',()=>{
  const files=unzipSync(packageBytes(state,lines,{identifier:'demo-1',formats:['vtt','tei.xml'],includeWorking:true}))
  expect(Object.keys(files).filter(k=>k.startsWith('geschuetzt/')).sort())
    .toEqual(['geschuetzt/demo-1.tei.xml','geschuetzt/demo-1.vtt'])
  expect(strFromU8(files['geschuetzt/demo-1.tei.xml'])).toContain('<title>demo-1</title>')
  expect(strFromU8(files['geschuetzt/demo-1.vtt'])).not.toContain('Henrike')
  expect(strFromU8(files['arbeitsfassung/synth.vtt'])).toContain('Henrike Wallbrunn')
  expect(strFromU8(files['arbeitsfassung/synth.tei.xml'])).toContain('Henrike Wallbrunn')
  for(const identifier of ['a.b','/','..','Bad','ä','a b','a\nb','']){
    expect(()=>packageBytes(state,lines,{identifier})).toThrow(/identifier/)
  }
  expect(()=>packageBytes(state,lines,{formats:[]})).toThrow(/format/)
})

it('keeps accepted names out of mark text and removes annotations within protected words',()=>{
  const marked=outputView(state,lines,{annotations:[
    {word:'w:13',kind:'unclear',text:'Sensitive annotation'},
    {word:'w:1',kind:'incident',text:'Henrike Wallbrunn enters'}
  ]})
  expect(validator(marked),JSON.stringify(validator.errors)).toBe(true)
  for(const write of Object.values(adapters))
    expect(strFromU8(write(marked))).not.toMatch(/sensitive annotation|Henrike|Wallbrunn/i)
  expect(strFromU8(txt(marked))).toContain('([Person 1] enters)')
})

it('escapes subtitle markup and encodes a role even when the source has none',()=>{
  const data=structuredClone(state.original)
  data.words[0].text='A&B<tag>'
  data.words[0].speaker=null as unknown as string
  data.sentences[0].speaker=null as unknown as string
  const projected=outputView(replay(data,[]))
  expect(validator(projected)).toBe(true)
  expect(strFromU8(vtt(projected))).toContain('<v Speaker 3>A&amp;B&lt;tag&gt;')
  expect(strFromU8(srt(projected))).toContain('A&amp;B&lt;tag&gt;')
})

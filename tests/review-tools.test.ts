import {it, expect} from 'vitest'
import {readFileSync} from 'node:fs'
import Ajv from 'ajv'
import {strFromU8} from 'fflate'
import {append,decode,encode,canonical,type Header} from '../src/journal.ts'
import {parseDoc,replay} from '../src/core.ts'
import {outputView} from '../src/view.ts'
import {adapters,txt} from '../src/formats.ts'
import {compact,parseProfile,simple,printMark} from '../src/profile.ts'
import {suggestions} from '../src/suggestions.ts'
import {readOther,compareStates} from '../src/compare.ts'

const raw=(suffix:string)=>readFileSync(new URL('../fixtures/synth/extended.'+suffix,import.meta.url))
const input=parseDoc(JSON.parse(raw('diar2.json').toString()))
const lines=decode(raw('journal.jsonl'))
const sample=replay(input,lines)
const schema=(name:string)=>new Ajv().compile(JSON.parse(readFileSync(new URL('../schemas/'+name+'.schema.json',import.meta.url),'utf8')))

it('B3/B14b · both built-ins and loaded profiles change only presentation',()=>{
  const validate=schema('profile'),visible=schema('output-view')
  const baseline=canonical(sample)
  for(const p of [simple,compact,{...simple,pause:'({duration}s)',name:'private label'}]){
    expect(validate(p)).toBe(true)
    const profile=parseProfile(p)
    const view=outputView(sample,lines,{profile})
    expect(visible(view),JSON.stringify(visible.errors)).toBe(true)
    const content=strFromU8(txt(view))
    expect(content).toContain(printMark('pause','',3,profile))
    expect(content).toContain(printMark('vocal','lacht',undefined,profile))
    expect(content).toContain(profile.gap)
    for(const write of Object.values(adapters))
      expect(strFromU8(write(view))).not.toMatch(/private label|henrike|wallbrunn/i)
    expect(strFromU8(adapters['tei.xml'](view))).toBe(strFromU8(adapters['tei.xml'](outputView(sample,lines))))
  }
  expect(canonical(sample)).toBe(baseline)
  for(const bad of [{...simple,extra:true},{...simple,gap:'Private name'},{...simple,pause:'<script>'},null,{}]){
    expect(validate(bad)).toBe(false)
    expect(()=>parseProfile(bad)).toThrow()
  }
})

it('B3 · free annotations outside a protected span mask case and spacing variants in every format',()=>{
  const annotations=[{kind:'unclear' as const,word:'w:0',text:'Frau HENRIKE   Wallbrunn'}]
  const safe=outputView(sample,lines,{annotations})
  for(const write of Object.values(adapters)){
    const content=strFromU8(write(safe))
    expect(content).not.toMatch(/henrike|wallbrunn/i)
    expect(content).toContain('Frau [Person 1]')
  }
  expect(strFromU8(txt(outputView(sample,lines,{annotations,unprotected:true})))).toContain('HENRIKE')
})

it('B12 · name list, context, number and date suggestions keep the session unchanged',()=>{
  const base=replay(input,lines.slice(0,4))
  const before=canonical(base)
  const hits=suggestions(base,['HENRIKE WALLBRUNN','Henrike',''])
  expect(hits.names.map(r=>[r.first,r.last])).toEqual([['w:13','w:14'],['w:19','w:20']])
  expect(hits.context[0].first).toBe('w:13')
  expect(hits.numbers).toHaveLength(2)
  expect(hits.dates.some(r=>r.text==='1976.')).toBe(true)
  expect(suggestions(sample,['Henrike Wallbrunn']).names).toHaveLength(0)
  expect(canonical(base)).toBe(before)
})

it('B13 · comparison ignores action chronology and pseudonym numbering but checks file identity',()=>{
  const base=lines.slice(0,4)
  const protect=(starts:string[])=>starts.reduce((log,id)=>append(log,'QA','schutz_setzen',id,{end:id,category:'Person'}),base)
  const a=protect(['w:0','w:1']),b=protect(['w:1','w:0'])
  const before=encode(a)
  const state=readOther(new TextEncoder().encode(encode(b)),input,base[0] as Header)
  expect(compareStates(replay(input,a),state)).toEqual([])
  expect(compareStates(replay(input,base),state).some(d=>d.area==='protection')).toBe(true)
  expect(encode(a)).toBe(before)
  expect(()=>readOther(raw('journal.jsonl'),input,{...base[0] as Header,audioHash:'0'.repeat(64)})).toThrow(/Bindung/)
  const mode=structuredClone(sample)
  mode.audio[0].modus='tone'
  expect(compareStates(sample,mode).some(d=>d.area==='audio')).toBe(true)
})

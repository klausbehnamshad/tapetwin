import { zipSync, strToU8, Zip, ZipDeflate, ZipPassThrough } from 'fflate'
import { cleanDoc, type State } from './core.ts'
import { encode, seal, type Header, type Line } from './journal.ts'

import { outputView, type Annotation } from './view.ts'
import { adapters, formats, txt, type Format } from './formats.ts'

import type { Profile } from './profile.ts'
import { audioReady, intervals, type Interval } from './audio.ts'

export function baseName(lines: Line[]) {
  const name = (lines[0] as Header).diar2Name.replace(/(?:\.diar2)?\.json$/i,'')
  return name.replace(/[\x00-\x1f\\/:*?"<>|]/g,'_').replace(/^\.+/,'').trim() || 'transcript'
}

export function clock(seconds: number, precision = false) {
  const n = Math.round(Math.max(0, seconds) * 10)
  const digits = (x:number) => String(Math.floor(x)).padStart(2,'0')
  return digits(n/36000)+':'+digits(n/600%60)+':'+digits(n/10%60)+(precision ? '.'+n%10 : '')
}

export const pending = (s:State) => s.marks.filter(m=>m.status === 'invalid' || m.status === 'pending')

export function protectedText(state:State,profile?:Profile):string{
  return new TextDecoder().decode(txt(outputView(state,[],{profile})))
}

export interface PackageOptions {
  profile?:Profile
  identifier?:string
  formats?:Format[]
  includeWorking?:boolean
  annotations?:Annotation[]
  replacements?:unknown[]
}
function entries(state:State,lines:Line[],options:PackageOptions) {
  if (pending(state).length) throw new Error('Review pending or invalid protection marks first')
  const selected=new Set(options.formats??formats)
  if(!selected.size || [...selected].some(key=>!formats.includes(key)))throw Error('Invalid format selection')
  const name=baseName(lines), stamp=seal(lines)
  const correction={
    header:lines[0],lastHash:stamp.lastHash,version:'0.1.0',
    open:state.status.filter(s=>s==='open'||s==='deferred').length + Number(!state.role)
  }
  const doc = { ...cleanDoc(state), correction }
  const json=(v:unknown)=>strToU8(JSON.stringify(v,null,2)+'\n')
  const files:Record<string,Uint8Array>={
    ['arbeitsfassung/'+name+'.diar2.json']:json(doc),
    [name+'.tapetwin.journal.jsonl']:strToU8(encode(lines)),
    [name+'.tapetwin.seal.json']:json(stamp),
    [name+'.ersetzungen.json']:json({
      warning:'Confidential. This file contains original values and the replacement key. Store separately.',
      marks:options.replacements??state.marks
    })
  }
  const {identifier,annotations,profile}=options
  const safe=outputView(state,lines,{identifier,annotations,profile})
  const working=options.includeWorking?outputView(state,lines,{identifier,annotations,profile,unprotected:true}):null
  for(const kind of selected){
    files['geschuetzt/'+safe.identifier+'.'+kind]=adapters[kind](safe)
    if(working)files['arbeitsfassung/'+name+'.'+kind]=adapters[kind](working)
  }
  return files
}

export function packageBytes(state:State,lines:Line[],options:PackageOptions={}):Uint8Array {
  return zipSync(entries(state,lines,options))
}

// Only an up-to-date review can supply the optional audio. Generate the
// protected recording here from reviewed boundaries, never accept an input
// recording as an already-protected ZIP entry.
export interface AudioPlan {
  duration:number
  render:(ranges:Interval[],mode:'silence'|'tone')=>Promise<Blob>
}
export function reviewRanges(state:State,duration:number,mode:'silence'|'tone'){
  const approved=new Map(state.audio.map(a=>[a.spanne,a.modus??'silence']))
  return intervals(state,duration).map(r=>({...r,bestaetigt:r.bestaetigt && approved.get(r.spanne)===mode}))
}
export async function packageWithAudio(state:State,lines:Line[],options:PackageOptions,
  source:AudioPlan,mode:'silence'|'tone'):Promise<Blob> {
  const ranges=reviewRanges(state,source.duration,mode)
  if(!audioReady(ranges))throw Error('Audio review incomplete')
  const files=entries(state,lines,options)
  const recording=await source.render(ranges,mode)
  const parts:Blob[]=[]
  let total=0
  let failure:Error|undefined
  const writer=new Zip((error,chunk)=>{
    if(error){failure=error;return}
    total+=chunk.length
    if(total>=0xffffffff){failure=Error('ZIP exceeds the ZIP32 size limit');return}
    parts.push(new Blob([new Uint8Array(chunk)]))
  })
  for(const [path,data] of Object.entries(files)){
    const entry=new ZipDeflate(path)
    writer.add(entry)
    entry.push(data,true)
    if(failure)throw failure
  }
  const wav=new ZipPassThrough('geschuetzt/'+(options.identifier??'transkript')+'.wav')
  writer.add(wav)
  const block=1024*1024
  for(let offset=0;offset<recording.size;offset+=block){
    const chunk=await recording.slice(offset,offset+block).arrayBuffer()
    wav.push(new Uint8Array(chunk),offset+block>=recording.size)
    if(failure)throw failure
  }
  writer.end()
  if(failure)throw failure
  return new Blob(parts,{type:'application/zip'})
}

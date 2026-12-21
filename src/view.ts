import type { State, Word, Mark } from './core.ts'
import { notationOf, type Profile, type Notation } from './profile.ts'
import type { Line } from './journal.ts'

export interface Role { id:string; label:string; code:string }
type Timing = {start:number;end:number}
type Characteristic =
  | {kind:'pause';duration:number}
  | {kind:'gap'|'cut'}
  | {kind:'unclear'|'vocal'|'incident';text:string}
export type Token = Timing & (Characteristic |
  {kind:'word';text:string} |
  {kind:'name';type:string;text:string;prefix:string;suffix:string})
export type Part = Token | (Timing & {kind:'aside';role:string;tokens:Token[]})
export type SentenceView = Timing & {role:string;parts:Part[]}
export type TurnView = Timing & {role:string;sentences:SentenceView[]}
export interface OutputView {
  notation?:Notation
  identifier:string
  roles:Role[]
  changes:{action:string;count:number}[]
  turns:TurnView[]
}
export type Annotation = Characteristic & {word:string}
export interface ViewOptions {
  identifier?:string
  annotations?:Annotation[]
  unprotected?:boolean
  profile?:Profile
}

export const identifierOK=(id:string)=>/^[a-z0-9-]+$/.test(id)
const clean=(s:string)=>s.replace(/[\u0000-\u001f\u007f-\u009f]+/gu,' ').trim()
const events=new Set(['rolle_geprueft','rollen_getauscht','hinweis_entschieden','satz_text','satz_sprecher',
  'satz_teilen','marke_setzen','marke_entfernen','satz_verbinden','ersetzen','audio_intervall',
  'schutz_setzen','schutz_bestaetigen','schutz_verwerfen','rueckgaengig'])
function roleAt(i:number):Role {
  if(i===0)return {id:'interviewer',label:'Interviewer',code:'I'}
  if(i===1)return {id:'befragt',label:'Interviewee',code:'B'}
  return {id:'sprecher-'+(i+1),label:'Speaker '+(i+1),code:'S'+(i+1)}
}

function annotate(a:Annotation, start:number, masks:Mark[]):Token {
  if(a.kind==='pause')return {kind:a.kind,start,end:start+a.duration,duration:a.duration}
  if(a.kind==='gap'||a.kind==='cut')return {kind:a.kind,start,end:start}
  if(!('text' in a))throw Error('Invalid mark')
  let text=clean(a.text)
  // Annotations have no word IDs for their free text. Treat accepted names as
  // literal text even when the author changed capitalization or spacing.
  if(masks.length){
    text=text.normalize('NFC').replace(/\s+/gu,' ')
    for(const m of masks){
      const literal=m.text.normalize('NFC').replace(/\s+/gu,' ').replace(/[.*+?^$}{()|[\]\\]/gu,'\\$&')
      text=text.replace(new RegExp(literal,'giu'),()=>m.replacement)
    }
  }
  return {kind:a.kind,start,end:start,text}
}

// All text adapters receive a newly constructed projection. Nothing serializes
// source objects, actor names, file names or arbitrary extension fields here.
export function outputView(state:State,lines:Line[]=[],options:ViewOptions={}):OutputView {
  const identifier=options.identifier??'transkript'
  if(!identifierOK(identifier))throw Error('Invalid identifier')
  const {doc}=state
  const names=doc.speakers.map(s=>s.name)
  const interviewer=names.indexOf('Interviewer')
  if(interviewer>0)names.unshift(...names.splice(interviewer,1))
  const roles=names.map((_,i)=>roleAt(i))
  const ids=new Map(names.map((name,i)=>[name,roles[i].id]))
  function role(name:string) {
    if(!ids.has(name)){
      const fallback=roleAt(Math.max(2,roles.length))
      roles.push(fallback)
      ids.set(name,fallback.id)
    }
    return ids.get(name)!
  }
  const counts=new Map<string,number>()
  for(const {action} of lines)if(events.has(action))counts.set(action,(counts.get(action)??0)+1)
  const changes=Array.from(counts,([action,count])=>({action,count}))
  const accepted=options.unprotected?[]:state.marks.filter(m=>m.status==='accepted').sort((a,b)=>b.text.length-a.text.length)
  const maskByID=new Map<string,Mark>()
  for(const m of accepted)for(const id of m.words)maskByID.set(id,m)
  const annotations=new Map<string,Annotation[]>()
  const saved:Annotation[]=(state.annotations??[]).map(a=>{
    const word=a.nach_wort??'start:'+a.satz
    if(a.typ==='pause')return {word,kind:a.typ,duration:a.dauer!}
    if(a.typ==='cut'||a.typ==='gap')return {word,kind:a.typ}
    return {word,kind:a.typ,text:a.text!}
  })
  for(const ann of [...saved,...(options.annotations??[])]){
    const list=annotations.get(ann.word)??[]
    list.push(ann)
    annotations.set(ann.word,list)
  }
  const words:Word[][]=doc.sentences.map(()=>[])
  for(const w of doc.words)words[w.sentence].push(w)
  function partsOf(group:Word[]):Part[] {
    const key='start:'+doc.sentences[group[0].sentence].id
    const parts:Part[]=(annotations.get(key)??[]).map(a=>annotate(a,group[0].start,accepted))
    for(const [i,w] of group.entries()){
      const mask=maskByID.get(w.id)
      if(mask && mask.words[0]!==w.id)continue
      const start=w.start
      const end=mask ? group[i+mask.words.length-1].end : w.end
      const token:Token=mask ? {
        kind:'name',type:mask.replacement.slice(1).split(' ')[0].toLowerCase(),
        text:mask.replacement,prefix:mask.prefix,suffix:mask.suffix,start,end
      } : {kind:'word',text:clean(w.text),start,end}
      const tokens:Token[]=[token]
      // An annotation inside a protected span shares its replacement.
      if(!mask)for(const a of annotations.get(w.id)??[])tokens.push(annotate(a,w.end,accepted))
      if(w.einwurf){
        const id=role(w.speaker)
        const last=parts.at(-1)
        if(last?.kind==='aside' && last.role===id){
          last.end=Math.max(last.end,end)
          last.tokens.push(...tokens)
        }else parts.push({kind:'aside',role:id,start,end,tokens})
      }else parts.push(...tokens)
    }
    return parts
  }
  const turns=doc.turns.map(t=>({
    role:role(t.speaker),start:t.start,end:t.end,
    sentences:t.sentences.map(i=>{
      const s=doc.sentences[i]
      return {role:role(s.speaker),start:s.start,end:s.end,parts:partsOf(words[i])}
    })
  }))
  return {identifier,roles,changes,turns,...(options.profile?{notation:notationOf(options.profile)}:{})}
}

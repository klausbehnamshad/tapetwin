import { canonical, decode, verify } from './journal.ts'
import type { Header } from './journal.ts'
import { replay, type State, type Doc } from './core.ts'

export function readOther(bytes:Uint8Array,original:Doc,header:Header){
  const journal=decode(bytes)
  verify(journal,header.diar2Hash,header.audioHash)
  return replay(original,journal)
}

// A comparison is based on outcomes. Temporary identifiers, edit order,
// pseudonym numbering, timestamps of decisions and actor codes are irrelevant.
function outcome(s:State){
  const positions=new Map(s.doc.words.map((w,i)=>[w.id,i]))
  const ids=new Map(s.doc.sentences.map((x,i)=>[x.id,i]))
  const spans=new Map(s.marks.map(m=>[m.id,m.words.map(id=>positions.get(id)??-1)]))
  const aliases=new Map<string,string[]>()
  for(const m of s.marks)if(m.status==='accepted'){
    const group=aliases.get(m.replacement)??[]
    group.push(canonical(spans.get(m.id)))
    aliases.set(m.replacement,group)
  }
  return {
    roles:[s.role,s.doc.speakers.map(sp=>[sp.label,sp.name])],
    flags:s.status,
    text:s.doc.sentences.map(x=>[x.start,x.end,x.speaker,x.text]),
    words:s.doc.words.map(x=>[x.speaker,x.einwurf??false,x.start,x.end,x.sentence,x.text]),
    annotations:s.annotations.map(a=>canonical([ids.get(a.satz)??-1,
      a.nach_wort===null?null:positions.get(a.nach_wort)??-1,a.typ,a.text??'',a.dauer??0])).sort(),
    protection:s.marks.map(m=>canonical([m.status,m.text,m.replacement.split(' ')[0],
      spans.get(m.id),m.status==='accepted'?aliases.get(m.replacement)!.sort():null])).sort(),
    audio:s.audio.map(a=>canonical([a.spanne.split('+').map(id=>canonical(spans.get(id))).sort(),
      a.start,a.ende,a.bestaetigt,a.modus??'silence'])).sort()
  }
}
export type Area=keyof ReturnType<typeof outcome>
export function compareStates(a:State,b:State){
  const left=outcome(a),right=outcome(b)
  const differences:{area:Area;position:number;left:string;right:string}[]=[]
  for(const area of Object.keys(left) as Area[]){
    const x=left[area],y=right[area]
    for(let i=0;i<Math.max(x.length,y.length);i++){
      const before=canonical(x[i]??null),after=canonical(y[i]??null)
      if(before!==after)differences.push({area,position:i+1,left:before,right:after})
    }
  }
  return differences
}

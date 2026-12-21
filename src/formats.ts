import type { OutputView, Part, Role, Token } from './view.ts'
import { printMark, type Notation } from './profile.ts'
import { tei } from './tei.ts'

const bytes=(s:string)=>new TextEncoder().encode(s)
const two=(n:number)=>String(Math.floor(n)).padStart(2,'0')
function time(seconds:number,precision:number,separator:string) {
  const scale=10**precision
  const ticks=Math.round(seconds*scale)
  const s=Math.floor(ticks/scale)
  return [two(s/3600),two(s/60%60),two(s%60)].join(':')+separator+String(ticks%scale).padStart(precision,'0')
}
function speakers(view:OutputView) {
  const lookup=new Map(view.roles.map(r=>[r.id,r]))
  return (key:string):Role=>{
    const role=lookup.get(key)
    if(!role)throw Error('Missing speaker role')
    return role
  }
}
function notation(token:Token,style?:Notation):string{
  if(token.kind==='word')return token.text
  if(token.kind==='name')return token.prefix+token.text+token.suffix
  return printMark(token.kind,'text' in token?token.text:undefined,
    token.kind==='pause'?token.duration:undefined,style)
}
type Inline=(role:string,text:string)=>string
function phrase(parts:Part[],style?:Notation,aside?:Inline):string{
  let result=''
  for(const p of parts){
    const text=p.kind==='aside'?aside?.(p.role,phrase(p.tokens,style)):notation(p,style)
    if(!text)continue
    const attached=p.kind==='cut'||(p.kind==='word'&&/^[.,;:!?…)\]»”]/u.test(text))
    result+=(result&&!attached?' ':'')+text
  }
  return result
}
function paragraphs(view:OutputView,kind:'txt'|'qda'){
  const role=speakers(view)
  const qda=kind==='qda'
  const inline:Inline=(id,text)=>qda?'('+role(id).code+': '+text+')':'['+role(id).label+': '+text+']'
  return bytes(view.turns.map(turn=>{
    const body=turn.sentences.map(s=>phrase(s.parts,view.notation,inline)).join(' ')
    const who=role(turn.role)
    if(qda){
      if(Math.round(turn.end*10)>=3600000)throw Error('QDA requires a two-digit hour')
      return who.code+': '+body+' #'+time(turn.end,1,'-')+'#'
    }
    return '['+time(turn.start,1,'.')+'] '+who.label+': '+body
  }).join('\n\n')+'\n')
}
export const txt=(v:OutputView)=>paragraphs(v,'txt')
export const qda=(v:OutputView)=>paragraphs(v,'qda')

function stamp(start:number,end:number,sep:string){
  const from=Math.round(start*1000)
  const until=Math.max(from+1,Math.round(end*1000))
  return time(from/1000,3,sep)+' --> '+time(until/1000,3,sep)
}
function escaped(text:string){
  return text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
}
export function vtt(view:OutputView):Uint8Array {
  const role=speakers(view)
  const cues:{start:number;end:number;text:string;id:string}[]=[]
  for(const turn of view.turns)for(const s of turn.sentences){
    const main=phrase(s.parts,view.notation)
    if(main)cues.push({start:s.start,end:s.end,text:main,id:s.role})
    for(const p of s.parts)if(p.kind==='aside')
      cues.push({start:p.start,end:p.end,text:phrase(p.tokens,view.notation),id:p.role})
  }
  cues.sort((a,b)=>a.start-b.start)
  return bytes('WEBVTT\n\n'+cues.map(c=>stamp(c.start,c.end,'.')+'\n<v '+
    escaped(role(c.id).label)+'>'+escaped(c.text)+'</v>\n').join('\n'))
}
export function srt(view:OutputView):Uint8Array {
  const role=speakers(view)
  const cues:string[]=[]
  const aside:Inline=(id,text)=>'['+role(id).label+': '+text+']'
  for(const turn of view.turns)for(const s of turn.sentences){
    const emit=(parts:Part[])=>{
      const start=parts[0].start, end=parts.at(-1)!.end
      const text=role(s.role).label+': '+phrase(parts,view.notation,aside)
      cues.push((cues.length+1)+'\n'+stamp(start,end,',')+'\n'+escaped(text)+'\n')
    }
    // Same default 7 s boundary as diar2. A protected span stays intact.
    let chunk:Part[]=[]
    for(const part of s.parts){
      if(chunk.length && part.end-chunk[0].start>7 && part.kind!=='cut'){
        emit(chunk)
        chunk=[]
      }
      chunk.push(part)
    }
    if(chunk.length)emit(chunk)
  }
  return bytes(cues.join('\n'))
}
export const adapters={'txt':txt,'srt':srt,'vtt':vtt,'tei.xml':tei,'qda.txt':qda}
export type Format=keyof typeof adapters
export const formats=Object.keys(adapters) as Format[]

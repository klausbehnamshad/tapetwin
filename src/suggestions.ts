import type { State } from './core.ts'

export const rules=['names','context','numbers','dates'] as const
export type Rule=typeof rules[number]
export interface Suggestion {
  rule: Rule
  first: string
  last: string
  text: string
  sentence: number
  time: number
  category: 'Person'|'Ort'|'Datum'|'Sonstiges'
}

const clean=(s:string)=>s.normalize('NFC').replace(/^[^\p{L}\d]+|[^\p{L}\d]+$/gu,'')
const fold=(s:string)=>clean(s).toLocaleLowerCase('de')
const salutations=new Set(['herr','herrn','frau','dr','prof','doktor'])
const prepositions=new Set(['in','nach','aus','bei','von'])
const months=new Set('januar februar märz april mai juni juli august september oktober november dezember'.split(' '))

export function suggestions(state:State, names:string[]):Record<Rule,Suggestion[]> {
  const out:Record<Rule,Suggestion[]>={names:[],context:[],numbers:[],dates:[]}
  const words=state.doc.words
  const masked=new Set(state.marks.flatMap(m=>m.words))
  const dictionary=new Map<string,string[][]>()
  for(const entry of new Set(names)){
    const keys=entry.trim().split(/\s+/).map(fold)
    if(!keys.length||keys.some(k=>!k))continue
    const list=dictionary.get(keys[0])??[]
    list.push(keys)
    dictionary.set(keys[0],list)
  }
  const values=words.map(w=>fold(w.text))
  for(const [i,w] of words.entries()){
    if(masked.has(w.id))continue
    function add(rule:Rule,size:number,category:Suggestion['category']){
      const span=words.slice(i,i+size)
      if(span.length!==size||span.some(x=>x.sentence!==w.sentence||masked.has(x.id)))return
      out[rule].push({rule,first:w.id,last:span.at(-1)!.id,text:span.map(x=>x.text).join(' '),
        sentence:w.sentence,time:w.start,category})
    }
    const match=dictionary.get(values[i])?.filter(keys=>keys.every((k,n)=>values[i+n]===k))
      .sort((a,b)=>b.length-a.length)[0]
    if(match)add('names',match.length,'Person')
    const value=clean(w.text)
    if(/^\p{Lu}/u.test(value)&&i>0){
      const prev=values[i-1]
      if(salutations.has(prev))add('context',1,'Person')
      else if(prepositions.has(prev)&&words[i-1].sentence===w.sentence)add('context',1,'Ort')
    }
    if(/\d/.test(w.text))add('numbers',1,'Sonstiges')
    if(/^(?:\d{1,2}[./-]\d{1,2}[./-]\d{2,4}|\d{4}-\d{2}-\d{2}|(?:18|19|20)\d{2})$/u.test(value))
      add('dates',1,'Datum')
    if(/^\d{1,2}$/.test(value)&&months.has(values[i+1]))
      add('dates',/^\d{4}$/.test(values[i+2]??'')?3:2,'Datum')
  }
  return out
}

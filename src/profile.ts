import standard from './einfach.json' with { type: 'json' }
import schema from '../schemas/profile.schema.json' with { type: 'json' }

export type Profile = typeof standard
export type Notation = Omit<Profile,'name'>
export type Kind = keyof Notation
export const simple:Profile=standard
export const compact:Profile={name:'Kompakt',pause:'[{duration}]',gap:'[unv.]',
  unclear:'[{text}?]',vocal:'[{text}]',incident:'[{text}]',cut:'…'}
export const kinds=Object.keys(standard).filter(k=>k!=='name') as Kind[]

// Share the schema's finite choices with the browser. Templates are plain
// punctuation and fixed placeholders, never code, HTML or profile metadata.
export function parseProfile(value:unknown):Profile {
  const data=value as Profile
  if(!data || typeof data!=='object' || Array.isArray(data) ||
    Object.keys(data).length!==schema.required.length ||
    typeof data.name!=='string' || !data.name.trim() || Array.from(data.name).length>64 ||
    /[\x00-\x1f\x7f]/u.test(data.name) ||
    kinds.some(k=>!Object.hasOwn(data,k) || !schema.properties[k].enum.includes(data[k]))) {
    throw Error('Invalid transcription profile')
  }
  return {...data}
}
export function notationOf(value:Profile):Notation{
  const {name,...notation}=parseProfile(value)
  return notation
}
export function printMark(kind:Kind,text?:string,duration?:number,notation:Notation=simple) {
  return notation[kind].replace('{duration}',()=>String(duration??0)).replace('{text}',()=>text??'')
}

import { readFileSync, readdirSync } from 'node:fs'
import { resolve, relative } from 'node:path'
import assert from 'node:assert/strict'
const root=resolve(import.meta.dirname,'../dist')
const hits=[]
for(const item of readdirSync(root,{recursive:true,withFileTypes:true})) {
  if(!item.isFile() || /license|notice/i.test(item.name) || /\.(mp3|wav|m4a|woff2?)$/.test(item.name)) continue
  const file=resolve(item.parentPath,item.name)
  const src=readFileSync(file,'utf8')
  for(const [url] of src.matchAll(/https?:\/\/[^\s"'<>`)]+/g)){
    if(url!=='http://www.tei-c.org/ns/1.0' && !/^http:\/\/www\.w3\.org\/(?:1999\/(?:xhtml|xlink)|2000\/(?:svg|xmlns\/)|XML\/1998\/namespace|1998\/Math\/MathML)$/.test(url))
      hits.push([relative(root,file),url])
  }
}
const html=readFileSync(resolve(root,'index.html'),'utf8')
const policy=html.match(/<meta[^>]*http-equiv="Content-Security-Policy"[^>]*content="([^"]+)"/i)?.[1]
assert(policy,'Missing CSP')
for(const part of ["default-src 'self'","media-src 'self' blob:","connect-src 'self' blob:"])
  assert(policy.split(';').map(x=>x.trim()).includes(part),part)
assert.deepEqual(hits,[])
console.log('0 externe Adressen · CSP ok')

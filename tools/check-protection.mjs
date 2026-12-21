import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { unzipSync } from 'fflate'
import { packageBytes, protectedText } from '../src/export.ts'
import { outputView } from '../src/view.ts'
import { canarySample, canaries } from './canaries.mjs'
import { parseSrt } from './check-srt.mjs'
import { parseVtt } from './check-vtt.mjs'
import { parseQda } from './check-qda.mjs'
import { readTei } from './check-tei.mjs'
import { makePacket, workingFile, textFile, mappingFile, sealFile } from './make-fixture.mjs'

const utf8=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true})
const terms=['Henrike','Wallbrunn',...canaries.map(c=>c.value)]
const normalize=s=>s.normalize('NFKC').toLowerCase()
function decodeLayers(s) {
  const entities={lt:'<',gt:'>',amp:'&',apos:"'",quot:'"'}
  for(let n=0;n<16;n++){
    const next=s.replace(/&(#x[0-9a-f]+|#[0-9]+|lt|gt|amp|apos|quot);/gi,(_,code)=>{
      const key=code.toLowerCase()
      if(key.startsWith('#x'))return String.fromCodePoint(parseInt(key.slice(2),16))
      if(key[0]==='#')return String.fromCodePoint(Number(key.slice(1)))
      return entities[key]
    }).replace(/(?:%[0-9a-f]{2})+/gi,v=>Buffer.from(v.replaceAll('%',''),'hex').toString('utf8'))
    if(next===s)return s
    s=next
  }
  throw Error('Excessively nested encoding')
}

function scan(label,value) {
  const raw=typeof value==='string'?value:utf8.decode(value)
  for(const candidate of [normalize(raw),normalize(decodeLayers(normalize(raw)))]){
    for(const term of terms)assert.ok(!candidate.includes(normalize(term)),label+': found '+term)
  }
}
// Positive controls for the leak detector, including nested encodings.
for(const example of ['&#x48;enrike','%57aLLbrunn','%26%23x4b%3Banarie-01','&amp;#75;ANARIE-12']){
  assert.throws(()=>scan('probe',example),/found/)
}

// Inspect both ZIP header families. A high-level unzip API can hide comments,
// duplicate names, extra fields or a mismatch between local and central paths.
function checkContainer(buf,files) {
  const zip=Buffer.from(buf)
  const u16=i=>zip.readUInt16LE(i),u32=i=>zip.readUInt32LE(i)
  const eocd=zip.lastIndexOf(Buffer.from([0x50,0x4b,5,6]))
  assert.ok(eocd>=0)
  scan('archive comment',zip.subarray(eocd+22))
  assert.equal(u16(eocd+20),0)
  assert.equal(eocd+22,zip.length)
  const entries=u16(eocd+10)
  assert.equal(entries,Object.keys(files).length)
  let pos=u32(eocd+16), nextLocal=0
  for(let i=0;i<entries;i++){
    assert.equal(u32(pos),0x02014b50)
    const nameSize=u16(pos+28),extra=u16(pos+30),comment=u16(pos+32),local=u32(pos+42)
    const centralEnd=pos+46+nameSize
    const name=utf8.decode(zip.subarray(pos+46,centralEnd))
    scan('central path',name)
    assert.ok(Object.hasOwn(files,name))
    scan('entry metadata',zip.subarray(centralEnd,centralEnd+extra+comment))
    assert.equal(extra+comment,0)
    assert.equal(local,nextLocal)
    assert.equal(u32(local),0x04034b50)
    const end=local+30+u16(local+26)
    const localName=utf8.decode(zip.subarray(local+30,end))
    scan('local path',localName)
    assert.equal(localName,name)
    scan('local extra',zip.subarray(end,end+u16(local+28)))
    assert.equal(u16(local+28),0)
    assert.equal(u32(pos+20),u32(local+18))
    nextLocal=end+u32(local+18)
    pos=centralEnd+extra+comment
  }
  assert.equal(nextLocal,u32(eocd+16))
  assert.equal(pos,eocd)
}

const {state,lines,annotations,profileName,replacements,audio}=canarySample()
const options={annotations,profileName,replacements,audio}
const zip=packageBytes(state,lines,options)
const root=mkdtempSync(join(tmpdir(),'tapetwin-p4-'))
writeFileSync(join(root,'canaries.zip'),zip,{flag:'wx'})
const files=unzipSync(zip)
checkContainer(zip,files)
scan('output view',JSON.stringify(outputView(state,lines,options)))
const expanded=packageBytes(state,lines,{...options,includeWorking:true})
const withPrivate=unzipSync(expanded)
checkContainer(expanded,withPrivate)
assert.equal(Object.keys(withPrivate).length,14)
for(const name of Object.keys(files))assert.deepEqual(withPrivate[name],files[name])
for(const suffix of ['txt','vtt','srt','qda.txt','tei.xml']){
  assert.match(utf8.decode(withPrivate['arbeitsfassung/synth.'+suffix]),/Henrike Wallbrunn/)
}
const protectedPaths=Object.keys(files).filter(p=>p.startsWith('geschuetzt/'))
assert.deepEqual(protectedPaths.sort(),['qda.txt','srt','tei.xml','txt','vtt'].map(x=>'geschuetzt/transkript.'+x))
const counts=text=>(text.match(/\[Person 1\]/g)??[]).length
for(const path of protectedPaths){
  const bytes=files[path]
  scan(path,bytes)
  const text=utf8.decode(bytes)
  let parsed
  if(path.endsWith('.tei.xml'))parsed=readTei(text).values
  else if(path.endsWith('.vtt'))parsed=await parseVtt(bytes)
  else if(path.endsWith('.srt'))parsed=parseSrt(bytes)
  else if(path.endsWith('.qda.txt'))parsed=parseQda(bytes)
  else parsed=text.split('\n')
  scan(path+' parsed',JSON.stringify(parsed))
  if(path.endsWith('.tei.xml'))scan('TEI joined content',parsed.join(''))
  assert.equal(counts(text),2,path)
  assert.equal(counts(JSON.stringify(parsed)),2,path)
  assert.doesNotMatch(text,/\[Person (?!1\])\d+\]/)
}
assert.equal(utf8.decode(files[textFile]),protectedText(state))
assert.ok(utf8.decode(files[mappingFile]).includes('KANARIE-08'))
scan('seal',files[sealFile])

// Preserve the original fixture checks as well as the canary run.
const standard=await makePacket('tapetwin-p4-base-')
const working=JSON.parse(standard.content(workingFile))
assert.deepEqual(working.sample_extension,standard.original.sample_extension)
assert.deepEqual(working.meta,standard.original.meta)
assert.equal(working.correction.open,2)
assert.equal(working.correction.lastHash,JSON.parse(standard.content(sealFile)).lastHash)
assert.equal(working.correction.header.diar2Name,'synth.diar2.json')
assert.match(standard.content(workingFile),/Henrike Wallbrunn/)
assert.match(JSON.parse(standard.content(mappingFile)).warning,/confidential/i)
assert.equal(standard.content(textFile),utf8.decode(files[textFile]))
assert.equal((standard.content(textFile).match(/Mhm\./g)??[]).length,1)
assert.ok(standard.content(textFile).includes('[Interviewer: Mhm.]'))
assert.ok(standard.content(textFile).includes('Interviewer: War das vor dem Umbau?'))
assert.ok(standard.content(textFile).includes('Interviewee: Ja.'))
for(const {value,field} of canaries)console.log(value,field,'0 Treffer')
console.log('Henrike, Wallbrunn: 0 Treffer · 5 Formate je 2 × [Person 1] · ZIP-Pfade sauber, keine Kommentare oder Zusatzfelder')
console.log(root)

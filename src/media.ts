import {prepareAudio,waveform} from './audio.ts'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'

export async function inspect(file: File, player: HTMLAudioElement) {
  const ready = new Promise<number>((resolve,reject) => {
    player.onloadedmetadata=()=> {
      const t=player.duration
      if (!Number.isFinite(t) || t <= 0) reject(new Error('Invalid duration'))
      else resolve(t)
    }
    player.onerror=()=>reject(new Error('Cannot play audio'))
    player.preload='metadata'
    player.src=URL.createObjectURL(file)
  })
  const digest=sha256.create()
  const hash=async()=>{
    // Native digest for bounded inputs. Stream larger files to bound memory.
    if (crypto.subtle && file.size <= 128*1024*1024) {
      const digest = await crypto.subtle.digest('SHA-256',await file.arrayBuffer())
      return bytesToHex(new Uint8Array(digest))
    }
    const size = 1024*1024
    for(let i=0;i<file.size;i+=size)
      digest.update(new Uint8Array(await file.slice(i,i+size).arrayBuffer()))
    return bytesToHex(digest.digest())
  }
  const [duration,audioHash]=await Promise.all([ready,hash()])
  return { duration, audioHash }
}

export function dispose(audio: HTMLAudioElement) {
  audio.pause()
  URL.revokeObjectURL(audio.src)
  audio.removeAttribute('src')
  audio.load()
}

// All supported WAV encodings share the same bounded peak reader.
export async function peakData(file:File, duration:number, stop:()=>boolean) {
  if(/\.wav$/i.test(file.name)) {
    const source=await prepareAudio(file,duration)
    return waveform(source,0,source.duration,4000,stop)
  }
  const values=new Float32Array(4000)
  if(duration>1200 || file.size>120*1024*1024) return
  const ctx=new AudioContext({sampleRate:8000})
  try {
    const decoded=await ctx.decodeAudioData(await file.arrayBuffer())
    for(let c=0;c<decoded.numberOfChannels;c++) {
      const data=decoded.getChannelData(c)
      for(let j=0;j<data.length;j++) {
        const k=Math.floor(j/data.length*values.length)
        values[k]=Math.max(values[k],Math.abs(data[j]))
      }
    }
    return values
  } finally { await ctx.close() }
}

export type WindowItem={start:number,end:number,ids:number[]}
export function windowsFor(hints:{start:number,end:number}[],duration:number,chrono:boolean) {
  const groups:WindowItem[]=[]
  const list=hints.map((h,i)=>({...h,i})).sort((a,b)=>a.start-b.start)
  for(const h of list) {
    const start=Math.max(0,h.start-2), end=Math.min(duration,h.end+1)
    const last=groups.at(-1)
    if(last && last.end>=start) {
      last.ids.push(h.i)
      last.end=Math.max(last.end,end)
    } else groups.push({start,end,ids:[h.i]})
  }
  if(!chrono) {
    for(const g of groups) g.ids.sort((a,b)=>a-b)
    groups.sort((a,b)=>a.ids[0]-b.ids[0])
  }
  return groups
}

// Pausing or replacing an in-flight play request is an expected UI action.
export async function playMedia(player: HTMLAudioElement, onFailure: (cause: unknown)=>void) {
  try {
    await player.play()
  } catch (cause) {
    if (cause instanceof Error && cause.name === 'AbortError') return
    onFailure(cause)
  }
}

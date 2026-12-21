<script lang="ts">
  import {onMount,tick} from 'svelte'
  import Play from '@lucide/svelte/icons/play'
  import Check from '@lucide/svelte/icons/check'
  import {waveform,prepareAudio,audioError,audioReady,type AudioMode,type PreparedAudio,type Interval} from './audio.ts'
  import {clock,reviewRanges} from './export.ts'
  import type {State} from './core.ts'
  let {model,sound,duration,mode=$bindable(),source=$bindable(),allowed,t,save,done}:{
    model:State;sound:File;duration:number;mode:AudioMode;source:PreparedAudio|undefined;allowed:boolean
    t:(de:string,en:string)=>string;save:(r:Interval,mode:AudioMode)=>Promise<boolean>;done:()=>void
  }=$props()
  let selected=$state(''), failure=$state(''), heard=$state(''), playing=$state(false)
  let position=$state(-1), loading=$state(false)
  const total=$derived(source?.duration??duration)
  const list=$derived(reviewRanges(model,total,mode))
  const ready=$derived(audioReady(list))
  const active=$derived(list.find(r=>r.spanne===selected)??list.find(r=>!r.bestaetigt)??list[0])
  const left=$derived(Math.max(0,(active?.start??0)-0.55))
  const right=$derived(Math.min(total,(active?.ende??total)+0.55))
  const width=$derived(Math.max(0.001,right-left))
  const key=$derived(active?[active.spanne,active.start,active.ende,mode].join('|'):'')
  const labels=$derived(new Map(model.marks.map(m=>[m.id,m.replacement])))
  const describe=(r:Interval)=>[...new Set(r.spanne.split('+').map(k=>labels.get(k)))].join(' · ')
  const percent=(s:number)=>Math.max(0,Math.min(100,(s-left)/width*100))+'%'
  const stamp=(n:number)=>n.toFixed(3)+' s'
  let player:HTMLAudioElement|undefined,url='',seq=0,frame=0
  let wave=$state('')
  const displayError=(e:unknown)=>audioError(e,t('de','en') as 'de'|'en')
  function stop(){
    seq++
    cancelAnimationFrame(frame)
    if(player){
      player.onended=player.onerror=player.onloadedmetadata=null
      player.pause()
      player.removeAttribute('src')
      player.load()
      player=undefined
    }
    if(url)URL.revokeObjectURL(url)
    url=''
    position=-1;playing=false
  }
  onMount(()=>{
    let closed=false
    if(!source){
      loading=true
      prepareAudio(sound,duration).then(value=>{if(!closed)source=value})
        .catch(e=>{if(!closed)failure=displayError(e)})
        .finally(()=>{if(!closed)loading=false})
    }
    return ()=>{closed=true;stop()}
  })

  // Only inspect the displayed excerpt. Even an unusually long selection is
  // sampled in bounded pieces. Values are signed little-endian PCM or float.
  async function trace(p:PreparedAudio,lo:number,hi:number,cancelled:()=>boolean){
    const peaks=await waveform(p,lo,hi,400,cancelled)
    const factor=34/Math.max(.001,...peaks)
    return Array.from(peaks,(v,i)=>'M'+(i*2+1)+' '+(40-v*factor)+'V'+(40+v*factor+1)).join('')
  }
  $effect(()=>{
    let cancelled=false
    wave=''
    if(source)trace(source,left,right,()=>cancelled).then(path=>{if(!cancelled)wave=path})
      .catch(e=>{if(!cancelled)failure=displayError(e)})
    return ()=>{cancelled=true}
  })
  function select(id:string){
    stop();heard='';selected=id
  }
  async function move(startDelta:number,endDelta:number){
    stop(); heard=''; failure=''
    const clamp=(n:number)=>Math.max(0,Math.min(total,Math.round(n*1e6)/1e6))
    const start=clamp(active.start+startDelta),ende=clamp(active.ende+endDelta)
    if(ende<=start)return
    const id=active.spanne.split('+')[0]
    if(await save({...active,start,ende,bestaetigt:false},mode)){
      await tick()
      selected=list.find(r=>r.spanne.split('+').includes(id))?.spanne??''
    }
  }
  async function listen(){
    if(!source||!active)return
    stop();heard='';failure=''
    const request=seq, stampKey=key, end=right, begin=left
    playing=true
    const failed=()=>{
      if(request===seq){stop();failure=t('Hörprobe konnte nicht abgespielt werden.','Playback failed.')}
    }
    try{
      const data=await source.render(list,mode)
      if(request!==seq)return
      const media=new Audio()
      player=media
      const complete=()=>{
        if(request!==seq)return
        if(media.currentTime>=end-.035 && stampKey===key)heard=stampKey
        stop()
      }
      media.onerror=failed
      media.onended=complete
      media.onloadedmetadata=()=>{
        media.currentTime=begin
        media.play().then(()=>{
          function update(){
            if(request!==seq)return
            position=media.currentTime
            if(position>=end)complete()
            else frame=requestAnimationFrame(update)
          }
          update()
        }).catch(failed)
      }
      media.src=url=URL.createObjectURL(data)
    }catch(e){if(request===seq){stop();failure=displayError(e)}}
  }
  async function confirm(){
    if(!key||heard!==key)return
    const previous=active.spanne
    if(await save({...active,bestaetigt:true},mode)){
      await tick()
      heard='';selected=list.find(r=>!r.bestaetigt)?.spanne??previous
    }
  }
</script>

{#if failure}<p class="error" role="alert">{failure}</p>{/if}
{#if loading}<p>{t('Aufnahme wird vorbereitet …','Preparing audio …')}</p>{/if}
{#if source && active}
  <div class="summary">
    <strong>{list.filter(r=>r.bestaetigt).length} / {list.length} {t('bestätigt','confirmed')}</strong>
    <select id="audio-mode" aria-label={t('Überdeckung','Masking')} bind:value={mode} disabled={!allowed} onchange={()=>select('')}>
      <option value="silence">{t('Stille','Silence')}</option>
      <option value="tone">{t('Ton · 1 kHz','Tone · 1 kHz')}</option>
    </select>
  </div>
  <div class="intervals">
    {#each list as r,i}
      <button class={{current:r.spanne===active.spanne}} data-range={i} onclick={()=>select(r.spanne)} disabled={!allowed}>
        <b>{i+1}</b><span>{describe(r)}{#if r.estimated}<em>{t('Zeit geschätzt','Estimated time')}</em>{/if}</span>
        <time>{clock(r.start,true)} – {clock(r.ende,true)}</time>
        {#if r.bestaetigt}<Check size={16}/>{/if}
      </button>
    {/each}
  </div>
  <p>{t('Prüfe am Ton, ob der ganze Name verdeckt ist. Jede Änderung erfordert eine neue Hörprobe.','Listen for any audible part of the name. Review again after each adjustment.')}</p>
  <div class="plot">
    <svg viewBox="0 0 800 80" preserveAspectRatio="none" aria-label={t('Original mit Schutzgrenzen','Original with mask boundaries')} role="img">
      <path d={wave} stroke="#7b89a5" stroke-width="1.5" />
    </svg>
    {#each list.filter(r=>r.start<right&&r.ende>left) as r}
      <span class="mask" style:left={percent(r.start)} style:right={'calc(100% - '+percent(r.ende)+')'}></span>
    {/each}
    {#if position>=0}<span class="cursor" style:left={percent(position)}></span>{/if}
  </div>
  <div class="adjust">
    <div><small>{t('Beginn','Start')} · {stamp(active.start)}</small>
      <button id="start-earlier" disabled={!allowed||active.start<=0} onclick={()=>move(-.01,0)}>−10 ms</button>
      <button id="start-later" disabled={!allowed||active.start+.01>=active.ende} onclick={()=>move(.01,0)}>+10 ms</button></div>
    <div><small>{t('Verschieben','Shift')}</small>
      <button id="shift-earlier" disabled={!allowed||active.start<.01} onclick={()=>move(-.01,-.01)}>← 10 ms</button>
      <button id="shift-later" disabled={!allowed||active.ende+.01>total} onclick={()=>move(.01,.01)}>10 ms →</button></div>
    <div><small>{t('Ende','End')} · {stamp(active.ende)}</small>
      <button id="end-earlier" disabled={!allowed||active.ende-.01<=active.start} onclick={()=>move(0,-.01)}>−10 ms</button>
      <button id="end-later" disabled={!allowed||active.ende>=total} onclick={()=>move(0,.01)}>+10 ms</button></div>
  </div>
  <div class="actions">
    <button id="hear" onclick={()=>playing?stop():listen()} disabled={!allowed}><Play size={15}/>{playing?t('Anhalten','Stop'):t('Ergebnis anhören','Listen to result')}</button>
    <button id="approve-range" class="primary" onclick={confirm} disabled={!allowed||!heard||heard!==key||active.bestaetigt}><Check size={16}/>{t('Intervall bestätigen','Confirm interval')}</button>
  </div>
  <p class="technical">{source.rate} Hz · {source.channels===1?'Mono':'Stereo'} · {source.bits} bit<br/>
    {t('Entfernte Blöcke','Removed chunks')} · {source.removed.join(', ')||t('keine','none')}
    {#if source.partial}<br/>{t('Unvollständiger Frame, unveränderte Restbytes','Incomplete frame, trailing bytes unchanged')} · {source.partial}{/if}
  </p>
  <button class="primary full" id="include-reviewed" disabled={!ready||!allowed} onclick={done}>{t('Geprüftes WAV ins Paket übernehmen','Include reviewed WAV in package')}</button>
{:else if !list.length}
  <p>{t('Schütze zuerst mindestens eine Textstelle.','First mark at least one protected passage.')}</p>
{/if}
<style>
  .summary,.intervals button,.adjust,.adjust div{display:flex;align-items:center;gap:8px;justify-content:space-between}
  .intervals{max-height:140px;overflow:auto;margin-top:12px}
  .intervals button{width:100%;margin-bottom:4px;justify-content:flex-start;text-align:left}
  .intervals button.current{background:var(--wash);border-color:#9caff8;color:#183ab8}
  time{margin-left:auto}
  em{margin-left:7px;color:#8d5508;font-size:12px}
  .plot{position:relative;background:#f5f7fb;border-radius:9px;overflow:hidden;height:78px}
  .plot svg{width:100%;height:100%}
  .mask,.cursor{position:absolute;top:0;bottom:0;background:#234bd528;border-inline:2px solid #3354de}
  .cursor{border:0;width:2px;background:#1a2137}
  .adjust{margin:12px 0 20px;display:grid;grid-template-columns:repeat(3,minmax(0,1fr))}
  .adjust div{flex-wrap:wrap;justify-content:center;gap:5px}
  .adjust small{width:100%;justify-content:center}
  .adjust button{font-size:13px;padding:5px 9px;min-height:33px}
  .technical{font-size:12px}
  .full{width:100%}
  @media(max-width:550px){.adjust{grid-template-columns:1fr}.adjust div{width:100%;flex-wrap:nowrap}.adjust small{justify-content:flex-start;flex:1}.intervals button{flex-wrap:wrap}.adjust button{padding:5px}}
</style>

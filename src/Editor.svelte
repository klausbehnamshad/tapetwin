<script lang="ts">
  import { onMount, tick, untrack } from 'svelte'
  import Play from '@lucide/svelte/icons/play'
  import Pause from '@lucide/svelte/icons/pause'
  import RotateCcw from '@lucide/svelte/icons/rotate-ccw'
  import Check from '@lucide/svelte/icons/check'
  import Undo2 from '@lucide/svelte/icons/undo-2'
  import Download from '@lucide/svelte/icons/download'
  import Shield from '@lucide/svelte/icons/shield'
  import Scissors from '@lucide/svelte/icons/scissors'
  import Pencil from '@lucide/svelte/icons/pencil'
  import X from '@lucide/svelte/icons/x'
  import BookOpen from '@lucide/svelte/icons/book-open'
  import ChartColumn from '@lucide/svelte/icons/chart-column'
  import Repeat2 from '@lucide/svelte/icons/repeat-2'
  import ChevronDown from '@lucide/svelte/icons/chevron-down'
  import ChevronUp from '@lucide/svelte/icons/chevron-up'
  import ArrowLeft from '@lucide/svelte/icons/arrow-left'
  import Users from '@lucide/svelte/icons/users'
  import Timer from '@lucide/svelte/icons/timer'
  import CircleCheck from '@lucide/svelte/icons/circle-check'
  import CircleDashed from '@lucide/svelte/icons/circle-dashed'
  import Clock3 from '@lucide/svelte/icons/clock-3'
  import Headphones from '@lucide/svelte/icons/headphones'
  import FileUp from '@lucide/svelte/icons/file-up'
  import FileDown from '@lucide/svelte/icons/file-down'
  import ArrowRight from '@lucide/svelte/icons/arrow-right'
  import ShieldCheck from '@lucide/svelte/icons/shield-check'
  import Tags from '@lucide/svelte/icons/tags'
  import Replace from '@lucide/svelte/icons/replace'
  import AudioLines from '@lucide/svelte/icons/audio-lines'
  import Combine from '@lucide/svelte/icons/combine'
  import ListChecks from '@lucide/svelte/icons/list-checks'
  import {simple,compact,printMark,parseProfile,type Profile,type Kind} from './profile.ts'
  import type {Suggestion} from './suggestions.ts'
  import FindPanel from './FindPanel.svelte'
  import SuggestPanel from './SuggestPanel.svelte'
  import ComparePanel from './ComparePanel.svelte'
  import AudioCheck from './AudioCheck.svelte'
  import {audioReady,prepareAudio,type Interval,type AudioMode,type PreparedAudio} from './audio.ts'
  import { replay, withBasis, type TranscriptAnnotation, type Doc, type State, type Word, type Status } from './core.ts'
  import { decode, verify, seal, append, encode, type Line, type Header } from './journal.ts'
  import { type Session } from './storage.ts'
  import { baseName, clock, protectedText, packageBytes, packageWithAudio, reviewRanges, pending } from './export.ts'
  import { playMedia, windowsFor } from './media.ts'
  import { report } from './report.ts'
  import { formats, type Format } from './formats.ts'
  import { identifierOK } from './view.ts'
  import Wave from './Wave.svelte'

  let {project,t,closeProject}:{
    project:{demo:boolean,session:Session,original:Doc,initial:State,history:Line[],
      player:HTMLAudioElement,duration:number,sound:File,json:File},
    t:(de:string,en:string)=>string,closeProject:()=>void
  }=$props()
  const {player,duration,sound,session,original,initial,history}=untrack(()=>project)
  const first=history[0] as Header
  let model=$state.raw(initial), lines=$state.raw(history)
  let doc=$derived(model.doc)
  let actor=$state(history.at(-1)?.actor ?? '')
  let actorInput=$state<HTMLInputElement>()!
  let identifier=$state('transkript')
  let selected=$state<Format[]>([...formats])
  let includeWorking=$state(false)
  const formatLabels: Record<Format,string>={txt:'TXT',srt:'SRT',vtt:'WebVTT','tei.xml':'TEI P5','qda.txt':'QDA'}
  let error=$state(''), busy=$state(false), saved=$state(history.length>1)
  let modal:HTMLDialogElement
  type Mode='edit'|'split'|'protect'|'review'|'export'|'journal'|'stats'|'swap'|'marks'|'join'|'find'|'suggest'|'audio'|'compare'
  let mode=$state<Mode>('edit')
  let draft=$state(''), splitId=$state(''), nextSpeaker=$state(''), category=$state('Person')
  let from=$state(''),to=$state(''),branches=$state<string[]>([]),conflict=$state(false)
  let imported=$state(false)
  let chronological=$state(false), openOnly=$state(false)
  let active=$state(-1), chosen=$state(0), cursor=$state(''), threshold=$state(0.7)
  let current=$state(0), playing=$state(false), rate=$state(1), stopAt=0
  let windows=$derived(windowsFor(doc.hoerliste,duration,chronological))
  let order=$derived(windows.flatMap(g=>g.ids))
  const unresolved=(v:Status)=>v==='open'||v==='deferred'
  let remaining=$derived(order.filter(i=>unresolved(model.status[i])))
  let deferred=$derived(model.status.filter(x=>x==='deferred').length)
  let decided=$derived(order.length-remaining.length)
  let ordered=$derived(openOnly ? remaining : order)
  let focus=$derived(windows.find(w=>w.ids.includes(active)))
  let start=$derived(focus?.start??0)
  let end=$derived(focus?.end??(active===-1?Math.min(duration,original.thresholds.CHECK_HEAD_S??60):duration))
  let sentence=$derived(doc.sentences[chosen]??doc.sentences[0])
  let groups=$derived.by(()=>{
    const groups:Word[][]=doc.sentences.map(()=>[])
    for(const word of doc.words) groups[word.sentence].push(word)
    return groups
  })
  let words=$derived(groups[sentence.i])
  let protectedIds=$derived(new Set(model.marks.filter(m=>m.status==='accepted').flatMap(m=>m.words)))
  let pendingMarks=$derived(pending(model))
  let page=$state(0)
  let index=$derived.by(()=>{
    const result:number[]=[]
    doc.turns.forEach((turn,i)=>turn.sentences.forEach(n=>result[n]=i))
    return result
  })
  const PAGE=40
  const allowed=$derived(!session.readonly&&!busy)
  const result=$derived(mode==='stats'?report(original,model):null)
  let profile=$state.raw<Profile>(simple)
  const textPreview=$derived(mode==='export'?protectedText(model,profile):'')
  const label=(v:Status)=>({open:t('Ungeprüft','Unchecked'),confirmed:t('Bestätigt','Confirmed'),corrected:t('Berichtigt','Corrected'),deferred:t('Zurückgestellt','Deferred')})[v]
  const reason=(art:string)=>t(art,({'Sprecherwechsel im Satz':'Speaker change within sentence','Nemotron und pyannote uneins':'Speaker models disagree','Überlappung':'Overlap','sehr kurzer Turn':'Very short turn'} as Record<string,string>)[art]??art)
  const speaker=(name:string)=>name==='Interviewer'?t('Interviewer','Interviewer'):name==='Interviewee'?t('Befragte Person','Interviewee'):name||t('Unbekannt','Unknown')
  const summary=(v:number|null)=>v==null?t('Nicht berechenbar','Not available'):(100*v).toFixed(1)+' %'
  const roleOptions=$derived(doc.speakers.some(s=>s.name==='Interviewer'))
  const statusText=$derived(decided+' '+t('entschieden','decided')+' · '+deferred+' '+t('zurückgestellt','deferred')+' · '+(remaining.length-deferred)+' '+t('ungeprüft','unchecked'))

  function updateTime() {
    current=player.currentTime
    if(stopAt && current>=stopAt) {
      player.pause()
      player.currentTime=stopAt
      stopAt=0
    }
  }
  function seek(time:number) {
    stopAt=0
    player.currentTime=current=Math.max(0,Math.min(time,duration))
  }
  async function play(repeat=false) {
    if(!repeat&&!player.paused){player.pause();return}
    if(repeat||current<start||current>=end-.03) seek(start)
    stopAt=end
    await playMedia(player,()=>error=t('Wiedergabe fehlgeschlagen. Prüfe die Aufnahme.','Playback failed. Check the recording.'))
  }
  function selectSentence(i:number) {
    chosen=i; page=Math.floor((index[i]??0)/PAGE)
    cursor=groups[i]?.[0]?.id??''
  }
  async function visit(i:number) {
    player.pause()
    active=i
    const hint=doc.hoerliste[i]
    const s=hint?doc.sentences.find(s=>s.end>hint.start && s.start<hint.end):undefined
    selectSentence(s?.i??0)
    seek(start)
    await tick()
    const target=document.querySelector('[data-sentence="'+chosen+'"]')
    const panel=document.querySelector('.sentences')
    if(target&&panel) {
      const area=panel.getBoundingClientRect(), selected=target.getBoundingClientRect()
      if(selected.bottom>area.bottom||selected.top<area.top) panel.scrollTop+=selected.top-area.top-50
    }
    selectOffset()
  }
  function resume(){
    openOnly=false
    void visit(!model.role?-1:remaining[0]??-2)
  }
  function step(delta:number){
    if(!model.role)return
    const pos=ordered.indexOf(active)
    const next=ordered[pos+delta]
    if(next!==undefined)void visit(next)
    else if(delta<0) void visit(-1)
    else void finish()
  }
  async function finish(){
    player.pause()
    active=-2;openOnly=true
    await tick()
    document.querySelector('.queue')?.scrollTo(0,0)
  }
  function advance(){
    const rest=order.slice(order.indexOf(active)+1)
    const next=rest.find(i=>model.status[i]==='open'||(openOnly&&model.status[i]==='deferred'))
    if(next!==undefined)void visit(next)
    else void finish()
  }
  function pick(w:Word){
    selectSentence(w.sentence);cursor=w.id
    seek(w.start)
    stopAt=doc.sentences[w.sentence].end
    void playMedia(player,()=>error=t('Ton nicht verfügbar.','Audio unavailable.'))
  }
  function selectOffset(){
    if(!model.role || !ordered.length)return
    if(active>=0)document.querySelector('[data-hint="'+active+'"]')?.scrollIntoView({block:'nearest'})
  }
  onMount(()=>{
    resume()
    player.onplay=()=>playing=true
    player.onpause=()=>playing=false
    player.ontimeupdate=updateTime
    player.onerror=()=>error=t('Fehler in der Aufnahme.','Recording error.')
    let frame=0
    function stepFrame(){
      if(!player.paused)updateTime()
      frame=requestAnimationFrame(stepFrame)
    }
    frame=requestAnimationFrame(stepFrame)
    return ()=>{cancelAnimationFrame(frame);player.onerror=player.onplay=player.onpause=player.ontimeupdate=null}
  })
  function canWrite(){
    if(!allowed)return false
    if(!actor.trim()){
      error=t('Trage zuerst dein Kürzel ein.','Enter your initials first.')
      actorInput.focus()
      return false
    }
    return true
  }
  type Change=[string,string,Record<string,unknown>]
  async function commit(...changes:Change[]){
    if(!canWrite())return false
    error='';busy=true;player.pause()
    try{
      let fresh=lines
      for(const [action,target,after] of changes)fresh=append(fresh,actor,action,target,withBasis(model,action,after))
      const next=replay(original,fresh)
      await session.save(fresh,seal(fresh))
      lines=fresh;model=next;saved=true
      return true
    }catch(e){
      error=t('Nicht gespeichert. Prüfe die Auswahl und den lokalen Speicher. ','Not saved. Check the selection and local storage. ')+(e as Error).message
      return false
    }finally{busy=false}
  }
  async function roles(swap=false){
    if(await commit([swap?'rollen_getauscht':'rolle_geprueft','rolle',{}])){
      modal.close(); resume()
    }
  }
  async function decide(status:Status){
    if(active<0)return
    if(await commit(['hinweis_entschieden',doc.hoerliste[active].id,{status}]))advance()
  }
  async function undo(){
    if(!model.undo)return
    const seq=model.undo
    if(await commit(['rueckgaengig','seq:'+seq,{seq}]))resume()
  }
  let dialogRequest=0
  function dialogClosed(){
    // The browser can deliver an earlier close after this dialog has reopened.
    if(modal.open)return
    error='';mode='edit'
  }
  async function show(which:Mode) {
    if(['edit','split','protect','swap','marks','join','find','audio','suggest'].includes(which)&&!canWrite())return
    const request=++dialogRequest
    error='';player.pause()
    if(which==='export'){
      includeWorking=false
      if(!ranges.length||pendingMarks.length)includeAudio=false
    }
    if(which==='marks'){markKind='pause';markLength=3;markText='';atStart=false}
    if(which==='audio'){includeAudio=true;if(!modal.open)includeWorking=false}
    if(which==='edit')draft=sentence.text
    if(which==='split'){
      splitId=words.findIndex(w=>w.id===cursor)>0?cursor:words[1]?.id??''
      nextSpeaker=doc.speakers.find(s=>s.name!==sentence.speaker)?.name??sentence.speaker
    }
    if(which==='protect')from=to=words.find(w=>w.id===cursor)?.id??words[0].id
    if(which==='journal'){
      imported=false;conflict=false
      const available=await session.branches()
      if(request!==dialogRequest)return
      branches=available
    }
    // Set the mode after any asynchronous setup, in the same task as opening.
    mode=which
    await tick()
    if(!modal.open)modal.showModal()
  }
  async function split(){
    const h=doc.hoerliste[active]
    const applies=h&&h.start<sentence.end&&h.end>sentence.start
    const changes:Change[]=[['satz_teilen',sentence.id,applies?{word:splitId,hint:h.id}:{word:splitId}]]
    if(nextSpeaker!==sentence.speaker)changes.push(['satz_sprecher','s:n'+lines.length+'.1',{speaker:nextSpeaker}])
    if(await commit(...changes)){
      modal.close()
      if(applies)advance()
      else selectSentence(chosen+1)
    }
  }
  async function protect(){
    if(await commit(['schutz_setzen',from,{end:to,category}])){
      if(pendingMarks.length) mode='review'
      else modal.close()
    }
  }
  async function resolveMark(id:string,accept:boolean){
    if(await commit([accept?'schutz_bestaetigen':'schutz_verwerfen',id,{}])){
      if(!pendingMarks.length)modal.close()
    }
  }
  function download(name:string,bytes:Uint8Array|Blob){
    const link=document.createElement('a')
    link.href=URL.createObjectURL(bytes instanceof Blob?bytes:new Blob([new Uint8Array(bytes)]))
    link.download=name
    link.click()
    setTimeout(()=>URL.revokeObjectURL(link.href),30000)
  }
  let custom=$state.raw<Profile>()
  let listNames=$state.raw<string[]>([])
  let markKind=$state<Kind>('pause'), markText=$state(''), markLength=$state(3)
  let atStart=$state(false)
  const markKeys:Record<string,Kind>={p:'pause',u:'gap',l:'vocal',a:'cut',v:'unclear',n:'incident'}
  const markLabels=$derived({pause:t('Pause','Pause'),gap:t('Unverständlich','Inaudible'),vocal:t('Laut','Vocal'),
    cut:t('Abbruch','Cut'),unclear:t('Vermutung','Uncertain'),incident:t('Ereignis','Event')})
  const needsText=(kind:Kind)=>kind==='vocal'||kind==='unclear'||kind==='incident'
  let audioMode=$state<AudioMode>(initial.audio.at(-1)?.modus??'silence')
  let includeAudio=$state(false)
  let prepared=$state.raw<PreparedAudio>()
  const ranges=$derived(reviewRanges(model,prepared?.duration??duration,audioMode))
  const ready=$derived(audioReady(ranges))
  const markMap=$derived.by(()=>{
    const map=new Map<string,TranscriptAnnotation[]>()
    for(const a of model.annotations){
      const anchor=a.nach_wort??'start:'+a.satz
      const group=map.get(anchor)??[]
      group.push(a);map.set(anchor,group)
    }
    return map
  })
  const nextSentence=$derived.by(()=>{
    if(!sentence.speaker)return
    for(let i=sentence.i+1;i<doc.sentences.length;i++){
      const other=doc.sentences[i]
      if(other.speaker===sentence.speaker)return other
      if(!groups[i].every(w=>w.einwurf))return
    }
  })
  const markCaption=(a:TranscriptAnnotation)=>printMark(a.typ,a.text,a.dauer,profile)
  async function loadProfile(file?:File){
    if(!file)return
    try{
      custom=parseProfile(JSON.parse(await file.text()))
      profile=custom
      error=''
    }catch{error=t('Ungültiges Profil. Prüfe die Vorlage und die zulässigen Zeichen.','Invalid profile. Check the template and supported signs.')}
  }
  async function addMark(kind:Kind,length:number,text:string,start=false){
    const anchor=start?undefined:words.find(w=>w.id===cursor)??words[0]
    const marke='m:'+lines.length
    const payload={marke,typ:kind,satz:sentence.id,nach_wort:anchor?.id??null,
      zeit:anchor?.end??sentence.start,
      ...(kind==='pause'?{dauer:length}:needsText(kind)?{text:text.trim()}:{})}
    if(await commit(['marke_setzen',marke,payload]))modal.close()
  }
  async function join(){
    if(!nextSentence)return
    const erster=sentence.id,zweiter=nextSentence.id
    if(await commit(['satz_verbinden',erster,{erster,zweiter}])){
      selectSentence(chosen); modal.close()
    }
  }
  async function replaceFound(payload:Record<string,unknown>,word:string){
    const target=doc.words.find(w=>w.id===word)?.sentence??0
    if(await commit(['ersetzen','transkript',payload])){
      selectSentence(target)
      modal.close()
      await tick()
      document.querySelector('[data-sentence="'+chosen+'"]')?.scrollIntoView({block:'nearest'})
    }
  }
  async function pickSuggestion(item:Suggestion){
    selectSentence(item.sentence);cursor=item.first
    seek(item.time)
    await show('protect')
    from=item.first;to=item.last;category=item.category
  }
  function saveAudio(r:Interval,modus:AudioMode){
    const {spanne,start,ende,bestaetigt}=r
    return commit(['audio_intervall',spanne,{spanne,start,ende,bestaetigt,modus}])
  }
  function reviewed(){
    if(!ready)return
    includeAudio=true
    mode='export'
  }
  async function getPackage(){
    if(busy)return
    busy=true;error=''
    try{
      const options={identifier,formats:selected,includeWorking,profile}
      const name=baseName(lines)+'.tapetwin.zip'
      if(includeAudio){
        if(!ready)throw Error(t('Hörkontrolle offen.','Audio review pending.'))
        prepared??=await prepareAudio(sound,duration)
        download(name,await packageWithAudio(model,lines,options,prepared,audioMode))
      }else download(name,packageBytes(model,lines,options))
    }catch(e){error=(e as Error).message}
    finally{busy=false}
  }
  async function restore(file?:File,hash?:string){
    if(!allowed)return
    error='';busy=true;imported=conflict=false
    try{
      if(file){
        const incoming=decode(new Uint8Array(await file.arrayBuffer()))
        verify(incoming,first.diar2Hash,first.audioHash)
        replay(original,incoming)
        conflict=await session.importJournal(incoming,seal(incoming))==='conflict'
        branches=await session.branches()
        if(conflict)return
        imported=true
      }else if(hash)await session.switchTo(hash)
      const data=await session.load()
      if(!data)throw new Error('Empty session')
      verify(data.lines,first.diar2Hash,first.audioHash,data.seal)
      model=replay(original,data.lines)
      lines=data.lines
      branches=await session.branches()
      saved=true;resume()
      if(hash)modal.close()
    }catch(e){error=t('Import fehlgeschlagen. ','Import failed. ')+(e as Error).message}
    finally{busy=false}
  }
  function key(e:KeyboardEvent){
    if(document.querySelector('dialog[open]') || e.target instanceof HTMLInputElement ||
       e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement || e.altKey || busy || e.repeat)return
    const k=e.key.toLowerCase()
    if(e.ctrlKey||e.metaKey){
      if(k==='z'&&!e.shiftKey){e.preventDefault();void undo()}
      return
    }
    if(model.role&&Object.hasOwn(markKeys,k)){
      e.preventDefault()
      const kind=markKeys[k]
      if(kind==='incident'||kind==='unclear')void show('marks').then(()=>{markKind=kind;markText=''})
      else void addMark(kind,3,kind==='vocal'?'lacht':'')
      return
    }
    if(model.role&&(k==='m'||k==='f'||k==='b')){
      e.preventDefault()
      if(k==='m')void show('marks')
      if(k==='f')void show('find')
      if(k==='b'&&nextSentence)void show('join')
      return
    }
    if(!['j','k',' ','r','e','s','enter','o'].includes(k)&&!/^[1-9]$/.test(k))return
    if(k==='enter'&&e.target instanceof HTMLButtonElement && e.target.matches(':focus-visible') && e.target.dataset.word===undefined&&e.target.dataset.hint===undefined)return
    e.preventDefault()
    if(k===' ')void play()
    else if(k==='r')void play(true)
    else if(k==='enter'&&active===-1)void roles()
    else if(model.role){
      if(k==='j'||k==='k')step(k==='j'?1:-1)
      if(k==='enter')void decide('confirmed')
      if(k==='o')void decide('deferred')
      if(k==='e')void show('edit')
      if(k==='s'&&words.length>1)void show('split')
      const who=doc.speakers[Number(k)-1]
      if(who && who.name!==sentence.speaker)void commit(['satz_sprecher',sentence.id,{speaker:who.name}])
    }
  }
</script>
<svelte:window onkeydown={key}/>
<main class="workspace">
  <div class="toolbar">
    <button class="text" disabled={busy} onclick={closeProject} aria-label={t('Andere Dateien öffnen','Open another pair')}><ArrowLeft size={17}/></button>
    <h1>{project.demo?t('Der alte Bahnhof','The old station'):baseName(lines)}</h1>
    <div class="spacer"></div>
    {#if session.readonly}<span id="readonly">{t('Nur Lesen · Sitzung in anderem Tab oder Schreibsperre nicht verfügbar','Read only · session locked or locks unavailable')}</span>
    {:else}
      <label class="actor">{t('Kürzel','Initials')}<input id="actor" placeholder="AB" maxlength="40" bind:value={actor} bind:this={actorInput} oninput={()=>error=''} onkeydown={e=>{if(e.key==='Enter'||e.key==='Escape')actorInput.blur()}}/></label>
    {/if}
    <button class="text" disabled={!allowed||!model.undo} onclick={undo} title={t('Rückgängig','Undo')} aria-label={t('Rückgängig','Undo')}><Undo2 size={17}/></button>
    <button class="text" id="journal" onclick={()=>show('journal')}><BookOpen size={16}/>Journal</button>
    <button class="text" onclick={()=>show('stats')} title={t('Bericht','Report')} aria-label={t('Bericht','Report')}><ChartColumn size={17}/></button>
    <button class="primary" id="export" disabled={!model.role||busy} onclick={()=>show('export')}><Download size={16}/>{t('Übergabe','Export')}</button>
  </div>
  {#if original.tool!=='diar2-merge 0.1.0'}<p class="warn">{t('Unbekannte Werkzeugversion','Unknown tool version')} · {original.tool}</p>{/if}
  {#if error}<div class="error" role="alert">{error}</div>{/if}
  <section class="player card">
    <div class="controls">
      <button id="play" class="play" onclick={()=>play()} aria-label={playing?t('Pause','Pause'):t('Abspielen','Play')}>{#if playing}<Pause size={21} fill="currentColor"/>{:else}<Play fill="currentColor" size={20}/>{/if}</button>
      <button class="text" onclick={()=>play(true)} title={t('Wiederholen (R)','Replay (R)')} aria-label={t('Wiederholen','Replay')}><RotateCcw size={19}/></button>
      <select aria-label={t('Tempo','Speed')} bind:value={rate} onchange={e=>player.playbackRate=Number(e.currentTarget.value)}>
        {#each [0.5,0.75,1,1.25,1.5,2] as speed}<option value={speed}>{speed}×</option>{/each}
      </select>
      <div class="time">{clock(current,true)} <span>/ {clock(duration)}</span></div>
    </div>
    <div class="timeline">
      <Wave {ranges} {duration} {doc} audio={player} file={sound} {start} {end} {seek} fallback={t('Sprechzeiten','Speaker timeline')}/>
      <div class="scale">{#each [0,.25,.5,.75,1] as r}<span>{clock(duration*r,true)}</span>{/each}</div>
    </div>
  </section>
  <div class="columns">
    <section class="card review">
      <div class="paneltitle"><h2><Headphones size={18}/>{t('Hörliste','Review list')}</h2>
        <select aria-label={t('Sortierung','Order')} bind:value={chronological}>
          <option value={false}>{t('Nach Dauer','By length')}</option>
          <option value={true}>{t('Chronologisch','Chronological')}</option>
        </select>
      </div>
      <div class="progress" aria-live="polite"><div><i style:width={100*decided/(order.length||1)+'%'}></i></div>{statusText}</div>
      <div class="queue">
        <button class={['entry',{active:active===-1}]} onclick={()=>visit(-1)}>
          <Users size={18}/><span><strong>{t('Rollen prüfen','Check roles')}</strong>
          <small>{t('Beginn der Aufnahme','Start of recording')} · {clock(Math.min(duration,original.thresholds.CHECK_HEAD_S??60),true)}</small></span>
          {#if model.role}<CircleCheck color="#16816e" size={17}/>{/if}
        </button>
        {#if model.role}
          <div class="toggle"><button class={['text',{on:!openOnly}]} onclick={()=>openOnly=false}>{t('Alle','All')} {order.length}</button>
            <button class={['text',{on:openOnly}]} onclick={()=>{openOnly=true;if(!remaining.includes(active))void visit(remaining[0]??-2)}}>{t('Offen','Remaining')} {remaining.length}</button></div>
        {/if}
        {#each windows as g}
          {const entries = $derived(g.ids.filter(i=>!openOnly||unresolved(model.status[i])))}
          {#if entries.length}
            <div class="windowlabel"><Timer size={12}/>{clock(g.start,true)} – {clock(g.end,true)}</div>
            {#each entries as i}
              {const h = $derived(doc.hoerliste[i])}
              <button class={['entry',{active:active===i}]} aria-current={active===i?'true':'false'} disabled={!model.role} data-hint={i} onclick={()=>visit(i)}>
                <span class="num">{i+1}</span><span><strong>{reason(h.art)}</strong><small>{clock(h.start,true)} · {label(model.status[i])}</small></span>
                {#if model.status[i]==='deferred'}<Clock3 size={16} color="#b76a11"/>
                {:else if model.status[i]==='open'}<CircleDashed size={16}/>
                {:else}<CircleCheck size={16} color="#16816e"/>{/if}
              </button>
            {/each}
          {/if}
        {/each}
        {#if !ordered.length}<p class="empty">{model.role?t('Keine offenen Hinweise.','No flags left.'):t('Diese Datei enthält keine Hinweise.','No flags in this file.')}</p>{/if}
      </div>
      <div class="decision">
        {#if active===-1}
          <p>{t('Höre den Anfang an und prüfe die Rollen.','Listen to the start and check the roles.')}</p>
          {#if doc.speakers.length}<small class="mapping">{doc.speakers.slice(0,2).map((sp,i)=>sp.label+' · '+speaker(sp.name)+(!roleOptions && i===0 ? ' (Interviewer)' : '')).join('   /   ')}</small>{/if}
          <div class="actions">
            {#if doc.speakers.length>1}<button disabled={!allowed} onclick={()=>show('swap')}><Repeat2 size={16}/>{t('Tauschen','Swap')}</button>{/if}
            <button class="primary" id="role-confirm" disabled={!allowed} onclick={()=>roles()}><Check size={16}/>{t('Rollen bestätigen','Confirm roles')}</button>
          </div>
        {:else if active>=0}
          <div class="actions">
            <button id="defer" disabled={!allowed} onclick={()=>decide('deferred')}>{t('Zurückstellen','Defer')}<kbd>O</kbd></button>
            <button id="confirm" disabled={!allowed} class="primary" onclick={()=>decide('confirmed')}><Check size={16}/>{t('Bestätigen','Confirm')}<kbd>↵</kbd></button>
          </div>
          <button class="text corrected" disabled={!allowed} onclick={()=>decide('corrected')}>{t('Als berichtigt abschließen','Mark as corrected')}</button>
        {:else if remaining.length}
          <button class="primary" onclick={()=>visit(remaining[0])}>{t('Offene Stellen prüfen','Review remaining flags')}<ArrowRight size={16}/></button>
        {:else}
          <strong><CircleCheck size={17}/>{t('Hörliste abgeschlossen','All flags reviewed')}</strong>
        {/if}
      </div>
    </section>
    <section class="card transcript">
      <div class="paneltitle">
        <h2>{t('Transkript','Transcript')}</h2>
        <span class="spacer"></span>
        {#if doc.turns.length>PAGE}
          <button onclick={()=>selectSentence(doc.turns[(page-1)*PAGE].sentences[0])} disabled={!page} aria-label={t('Zurück','Previous')}><ChevronUp size={14}/></button>{page+1}/{Math.ceil(doc.turns.length/PAGE)}
          <button onclick={()=>selectSentence(doc.turns[(page+1)*PAGE].sentences[0])} disabled={(page+1)*PAGE>=doc.turns.length} aria-label={t('Weiter','Next')}><ChevronDown size={14}/></button>
        {/if}
        <label class="score">{t('Unsicher unter','Low score below')}<select bind:value={threshold}>{#each [0.5,0.6,0.7,0.8,0.9] as n}<option value={n}>{n}</option>{/each}</select></label>
      </div>
      <div class="tools" role="group" aria-label={t('Bearbeitung','Editing')}>
        <button id="marks" disabled={!model.role||!allowed} onclick={()=>show('marks')}><Tags size={15}/>{t('Marken','Marks')}<kbd>M</kbd></button>
        <button id="join" disabled={!model.role||!allowed||!nextSentence} onclick={()=>show('join')} title={t('Mit dem nächsten Satz desselben Sprechers verbinden','Join the next sentence by the same speaker')}><Combine size={15}/>{t('Verbinden','Join')}</button>
        <button id="find" disabled={!model.role||!allowed} onclick={()=>show('find')}><Replace size={15}/>{t('Ersetzen','Replace')}</button>
        <button id="suggest" disabled={!model.role||!allowed} onclick={()=>show('suggest')}><ListChecks size={15}/>{t('Vorschläge','Suggestions')}</button>
        <button id="audio-check" disabled={!model.role||!allowed||!ranges.length||!!pendingMarks.length} onclick={()=>show('audio')}><AudioLines size={16}/>{t('Hörkontrolle','Audio review')}{#if ranges.length}<b>{ranges.filter(r=>r.bestaetigt).length}/{ranges.length}</b>{/if}</button>
      </div>
      <div class="sentences">
        {#each doc.turns.slice(page*PAGE,(page+1)*PAGE) as turn}
          {const alt = $derived(doc.speakers.findIndex(s=>s.name===turn.speaker)%2!==0)}
          <div class={['turn',{alt}]}>
            <div class="who"><b>{speaker(turn.speaker)}</b><time>{clock(turn.start,true)}</time></div>
            <div class="phrase">
              {#each turn.sentences as n}
                <span class={{chosen:chosen===n}} data-sentence={n}>
                  {#each markMap.get('start:'+doc.sentences[n].id)??[] as a}
                    <button class="mark-chip" onclick={()=>{selectSentence(n);void show('marks')}}>{markCaption(a)}</button>{' '}
                  {/each}
                  {#each groups[n] as w}
                    <button data-word={w.id} class={['word',{uncertain:w.score!=null&&w.score<threshold,masked:protectedIds.has(w.id),point:cursor===w.id,sounding:playing && current>=w.start && current<w.end,aside:w.einwurf}]}
                      title={clock(w.start,true)+' · '+(w.score==null?t('Wert unbekannt','Score unknown'):w.score)+(w.timed===false?t(' · geschätzt',' · estimated'):'')}
                      onclick={()=>pick(w)}>{w.einwurf?'['+speaker(w.speaker)+': ':''}{w.text}{w.einwurf?']':''}{#if w.timed===false}<sup>≈</sup>{:else if w.score==null}<sup>?</sup>{/if}</button>{#each markMap.get(w.id)??[] as a}<button class="mark-chip" onclick={()=>{selectSentence(n);cursor=w.id;void show('marks')}}>{markCaption(a)}</button>{/each}{' '}
                  {/each}
                </span>
              {/each}
            </div>
          </div>
        {/each}
      </div>
      <div class="editbar">
        <select aria-label={t('Satzsprecher','Sentence speaker')} disabled={!model.role||!allowed} value={sentence.speaker}
          onchange={e=>{const speaker=e.currentTarget.value;e.currentTarget.value=sentence.speaker;void commit(['satz_sprecher',sentence.id,{speaker}])}}>
          {#if !sentence.speaker}<option value="">{t('Unbekannt','Unknown')}</option>{/if}
          {#each doc.speakers as sp,i}<option value={sp.name}>{i+1} · {speaker(sp.name)}</option>{/each}
        </select>
        <button id="edit" disabled={!model.role||!allowed} onclick={()=>show('edit')}><Pencil size={15}/>{t('Text','Edit')}<kbd>E</kbd></button>
        <button id="split" disabled={!model.role||!allowed||words.length<2} onclick={()=>show('split')}><Scissors size={15}/>{t('Teilen','Split')}<kbd>S</kbd></button>
        <button id="protect" disabled={!model.role||!allowed} onclick={()=>show('protect')}><Shield size={15}/>{t('Schützen','Protect')}</button>
      </div>
    </section>
  </div>
  <div class="bottom">
    <small>{busy?t('Speichern …','Saving …'):saved?t('Lokal gespeichert','Saved locally'):t('Noch keine Entscheidungen','No decisions yet')} · {lines.length-1} {t('Einträge','entries')}</small>
    {#if pendingMarks.length}<button class="warn" onclick={()=>show('review')}>{pendingMarks.length} {t('Schutzstellen prüfen','marks to review')}</button>{/if}
    <small><kbd>J</kbd><kbd>K</kbd> {t('Navigieren','Navigate')} <kbd>{t('Leertaste','Space')}</kbd> {t('Abspielen','Play')} <kbd>R</kbd> {t('Wiederholen','Replay')}</small>
  </div>
</main>
<dialog bind:this={modal} class={{'export-dialog':mode==='export','audio-dialog':mode==='audio'}} aria-label={t('Bearbeitung','Review')} onclose={dialogClosed}>
  <div class="dialogtitle">
    <h2>{({
      edit:t('Satz bearbeiten','Edit sentence'),split:t('Satz teilen','Split sentence'),
      protect:t('Textstelle schützen','Protect passage'),review:t('Treffer prüfen','Review matches'),
      export:t('Geschützten Text prüfen','Review protected text'),journal:'Journal',
      stats:t('Abweichung zur geprüften Fassung','Changes against reviewed text'),
      swap:t('Rollen tauschen','Swap roles'),marks:t('Transkriptionsmarken','Transcript marks'),
      join:t('Sätze verbinden','Join sentences'),find:t('Suchen und Ersetzen','Find and replace'),
      suggest:t('Schutzvorschläge','Protection suggestions'),compare:t('Prüfungen vergleichen','Compare reviews'),
      audio:t('Geschütztes Audio prüfen','Review protected audio')
    })[mode]}</h2>
    <button class="text" aria-label={t('Schließen','Close')} onclick={()=>modal.close()}><X size={20}/></button>
  </div>
  {#if error}<p class="error">{error}</p>{/if}
  {#if mode==='join' && nextSentence}
    <p>{t('Der zweite Satz wird Teil des ersten. Einwürfe und Schutzstellen bleiben erhalten.','The second sentence becomes part of the first. Interjections and protected spans are preserved.')}</p>
    <div class="preview"><b>{speaker(sentence.speaker)}</b><br/>{doc.sentences.slice(sentence.i,nextSentence.i+1).map(s=>s.text).join(' ')}</div>
    <button class="primary" id="apply-join" disabled={!allowed} onclick={join}>{t('Sätze verbinden','Join sentences')}</button>
  {:else if mode==='find'}
    <FindPanel {model} {allowed} {t} save={replaceFound}/>
  {:else if mode==='suggest'}
    <SuggestPanel {model} {allowed} {t} bind:names={listNames} protect={pickSuggestion}/>
  {:else if mode==='compare'}
    <ComparePanel {model} {t} header={first}/>
  {:else if mode==='audio'}
    <AudioCheck {model} {sound} {duration} {allowed} {t} bind:mode={audioMode} bind:source={prepared} save={saveAudio} done={reviewed}/>
  {:else if mode==='marks'}
    <div class="annotation-grid">
      {#each Object.entries(markKeys) as [key,kind]}
        <button data-mark={kind} aria-pressed={markKind===kind} onclick={()=>{markKind=kind;markText=kind==='vocal'?'lacht':''}}>
          {markLabels[kind]}<kbd>{key.toUpperCase()}</kbd>
        </button>
      {/each}
    </div>
    <label>{t('Einfügen','Insert')}
      <select aria-label={t('Position der Marke','Mark position')} bind:value={atStart}>
        <option value={false}>{t('Nach','After')} „{words.find(w=>w.id===cursor)?.text??words[0].text}“</option>
        <option value={true}>{t('Am Satzanfang','At sentence start')}</option>
      </select>
    </label>
    {#if markKind==='pause'}
      <label>{t('Dauer in Sekunden','Duration in seconds')}<input type="number" min="0.01" step="0.1" bind:value={markLength}/></label>
    {:else if needsText(markKind)}
      <label>{markLabels[markKind]}<input id="mark-text" bind:value={markText}/></label>
    {/if}
    <button id="add-mark" class="primary" disabled={!allowed||(markKind==='pause'&&!(markLength>0))||(needsText(markKind)&&!markText.trim())}
      onclick={()=>addMark(markKind,markLength,markText,atStart)}>
      {t('Marke setzen','Insert mark')} · {printMark(markKind,markText,markLength,profile)}
    </button>
    {#each model.annotations.filter(a=>a.satz===sentence.id) as a}
      <div class="row"><span>{clock(a.zeit,true)} · {markCaption(a)}</span><button data-remove={a.marke} disabled={!allowed}
        onclick={()=>commit(['marke_entfernen',a.marke,{marke:a.marke}])}>{t('Entfernen','Remove')}</button></div>
    {/each}
    <label>{t('Darstellungsprofil','Display profile')}
      <select id="profile" bind:value={profile}>
        <option value={simple}>{t('Einfach · Dresing und Pehl','Simple · Dresing and Pehl')}</option>
        <option value={compact}>{t('Kompakt','Compact')}</option>
        {#if custom}<option value={custom}>{custom.name}</option>{/if}
      </select>
    </label>
    <div class="actions profile-actions">
      <button onclick={()=>download('einfach.json',new TextEncoder().encode(JSON.stringify(simple,null,2)))}>{t('Vorlage sichern','Save template')}</button>
      <button onclick={()=>document.querySelector<HTMLInputElement>('#profile-file')?.click()}>{t('Eigenes Profil laden','Load custom profile')}</button>
      <input hidden type="file" id="profile-file" accept=".json" onchange={e=>{void loadProfile(e.currentTarget.files?.[0]);e.currentTarget.value=''}}/>
    </div>
    <p>{t('Das Profil ändert die Schreibweise der Marken in Text und Untertiteln. Die Entscheidungen bleiben gleich.','Profiles change notation in text and captions. Review decisions remain unchanged.')}</p>
  {:else if mode==='edit'}
    <textarea aria-label={t('Satztext','Sentence text')} rows="4" bind:value={draft}></textarea>
    <p>{t('Neue Wörter erhalten geschätzte Zeiten.','New words receive estimated timings.')}</p>
    <button class="primary" disabled={!allowed||!draft.trim()||draft===sentence.text} onclick={async()=>{
      if(await commit(['satz_text',sentence.id,{text:draft}])){modal.close();selectSentence(chosen)}
    }}>{t('Änderung speichern','Save edit')}</button>
  {:else if mode==='swap'}
    <p>{t('Das ändert die Zuordnung für das gesamte Transkript.','This changes the assignment throughout the transcript.')}</p>
    {#each doc.speakers.slice(0,2) as sp,i}
      <div class="row"><strong>{sp.label} · {speaker(sp.name)}</strong><ArrowRight size={17}/>
        {roleOptions?speaker(doc.speakers[1-i].name):(i===1?'Interviewer':'Interviewee')}</div>
    {/each}
    <button class="primary" disabled={!allowed} onclick={()=>roles(true)}>{t('Tausch bestätigen','Confirm swap')}</button>
  {:else if mode==='split'}
    <label>{t('Zweiter Satz beginnt mit','Start second sentence at')}
      <select bind:value={splitId} id="split-word">{#each words.slice(1) as w,i}<option value={w.id}>{i+2} · {w.text}</option>{/each}</select>
    </label>
    <label>{t('Sprecher im zweiten Satz','Second speaker')}
      <select id="split-speaker" bind:value={nextSpeaker}>{#each doc.speakers as sp}<option value={sp.name}>{speaker(sp.name)}</option>{/each}</select>
    </label>
    {const cut = $derived(words.findIndex(w=>w.id===splitId))}
    <div class="preview"><b>{speaker(sentence.speaker)}</b> {words.slice(0,cut).map(w=>w.text).join(' ')}<br/>
    <b>{speaker(nextSpeaker)}</b> {words.slice(cut).map(w=>w.text).join(' ')}</div>
    <button id="apply-split" class="primary" disabled={!allowed||!splitId} onclick={split}><Scissors size={15}/>{t('Teilung übernehmen','Apply split')}</button>
  {:else if mode==='protect'}
    <label>{t('Von','From')}
      <select id="protect-start" bind:value={from} onchange={e=>to=e.currentTarget.value}>{#each words as w,i}<option value={w.id}>{i+1} · {w.text}</option>{/each}</select>
    </label>
    {const begin = $derived(words.findIndex(w=>w.id===from))}
    <label>{t('Bis einschließlich','Through')}
      <select id="protect-end" bind:value={to}>{#each words.slice(begin) as w,i}<option value={w.id}>{begin+i+1} · {w.text}</option>{/each}</select>
    </label>
    <label>{t('Kategorie','Category')}<select bind:value={category}>{#each ['Person','Ort','Organisation','Datum','Sonstiges'] as c,i}<option value={c}>{t(c,['Person','Place','Organization','Date','Other'][i])}</option>{/each}</select></label>
    <p class="preview">{words.slice(begin,words.findIndex(w=>w.id===to)+1).map(w=>w.text).join(' ')}</p>
    <button class="primary" id="apply-protect" disabled={!allowed} onclick={protect}><ShieldCheck size={16}/>{t('Schützen und weitere Treffer suchen','Protect and find more')}</button>
  {:else if mode==='review'}
    <p>{t('Nur bestätigte Treffer erhalten denselben Ersatz. Verworfene Treffer bleiben im Text sichtbar.','Only confirmed matches share the replacement. Rejected matches stay visible in the text.')}</p>
    {#each pendingMarks as m}
      {const w = $derived(doc.words.find(w=>w.id===m.words[0]))}
      <div class="match">
        <b>{m.text} → {m.replacement}</b>
        {#if m.status==='invalid'}
          <p class="warn">{t('Die Textstelle wurde verändert. Verwirf die alte Markierung und schütze die neue Stelle.','The passage changed. Reject the old mark and mark the new passage.')}</p>
        {:else if w}<p>{clock(w.start,true)} · {doc.sentences[w.sentence].text}</p>{/if}
        <div class="actions">
          <button disabled={!allowed} onclick={()=>resolveMark(m.id,false)}>{t('Verwerfen','Reject')}</button>
          {#if m.status==='pending'}<button disabled={!allowed} onclick={()=>resolveMark(m.id,true)}>{t('Bestätigen','Accept')}</button>{/if}
        </div>
      </div>
    {/each}
    {#if pendingMarks.some(m=>m.status==='pending')}<button class="primary" id="accept-all" disabled={!allowed} onclick={()=>resolveMark('all',true)}>{t('Alle Vorschläge bestätigen','Confirm all suggestions')}</button>{/if}
  {:else if mode==='export'}
    <p>{statusText}</p>
    {#if pendingMarks.length}
      <button class="warn" onclick={()=>show('review')}>{pendingMarks.length} {t('offene Schutzstellen prüfen','marks requiring review')}</button>
    {/if}
    {#each model.marks.filter(m=>m.status==='rejected') as m}
      {const word = $derived(doc.words.find(w=>w.id===m.words[0]))}
      <p class="warn">{t('Verworfen','Rejected')} · {m.text} · {word?clock(word.start,true):t('später bearbeitet','edited since')}</p>
    {/each}
    {#if !model.marks.some(m=>m.status==='accepted')}<p class="warn">{t('Bisher wurde keine Textstelle geschützt.','No passage has been protected yet.')}</p>{/if}
    <div class="handoff">
      <label for="identifier">{t('Kennung der geschützten Dateien','Protected file ID')}
        <input id="identifier" type="text" spellcheck="false" autocomplete="off" bind:value={identifier}
          aria-invalid={!identifierOK(identifier)} pattern="[a-z0-9-]+" required/>
      </label>
      {#if !identifierOK(identifier)}
        <small role="alert" class="error">{t('Nutze nur a bis z, Ziffern und Bindestriche.','Use lowercase a to z, digits and hyphens only.')}</small>
      {:else}
        <small>{t('Wähle eine neutrale Kennung. Sie erscheint auch im TEI-Titel.','Choose a neutral ID. It also appears in the TEI title.')}</small>
      {/if}
      <fieldset>
        <legend>{t('Formate im Paket','Formats in the package')}</legend>
        {#each formats as format}
          <label><input type="checkbox" value={format} bind:group={selected}/>{formatLabels[format]}</label>
        {/each}
      </fieldset>
      {#if !selected.length}<small role="alert">{t('Wähle mindestens ein Format.','Choose at least one format.')}</small>{/if}
      <label class="working"><input type="checkbox" id="working" bind:checked={includeWorking}/>
        {t('Diese Formate zusätzlich ungeschützt in „arbeitsfassung“ speichern','Add unprotected copies of these formats to “arbeitsfassung”')}
      </label>
      <div class="wav-choice">
        <label class="inlinecheck"><input id="include-audio" type="checkbox" bind:checked={includeAudio} disabled={!ranges.length||!!pendingMarks.length||session.readonly}/>
          {t('Geschütztes WAV','Protected WAV')}</label>
        {#if ranges.length}
          <button id="audio-review" disabled={!allowed||!!pendingMarks.length} onclick={()=>show('audio')}>{t('Hörkontrolle','Audio review')} · {ranges.filter(r=>r.bestaetigt).length}/{ranges.length}</button>
        {:else}
          <small>{t('Zuerst Textstelle schützen','Protect a passage first')}</small>
        {/if}
      </div>
      {#if includeAudio&&!ready}<small class="error">{t('Höre alle Intervalle an und bestätige sie.','Listen to and confirm every interval.')}</small>{/if}
      <small>{t('Textvorschau','Text preview')}</small>
    </div>
    <pre id="preview">{textPreview}</pre>
    <p class="warn">{t('Das ZIP enthält Originaldaten. Gib nur geprüfte Dateien aus „geschuetzt“ weiter.','The ZIP contains original data. Share only reviewed files from “geschuetzt”.')}</p>
    <div class="downloads">
      <button id="text-only" disabled={busy||pendingMarks.length>0} onclick={()=>download('transcript.txt',new TextEncoder().encode(textPreview))}><FileDown size={16}/>{t('Nur Text laden','Text only')}</button>
      <button id="download" disabled={busy||pendingMarks.length>0||(includeAudio&&!ready)||!selected.length||!identifierOK(identifier)} class="primary" onclick={getPackage}><Download size={16}/>{t('Übergabepaket laden','Download package')}</button>
    </div>
  {:else if mode==='journal'}
    <p>{lines.length-1} {t('Entscheidungen','decisions')} · SHA-256 <code>{lines.at(-1)?.hash.slice(0,16)}…</code></p>
    <div class="actions">
      <button onclick={()=>download(baseName(lines)+'.tapetwin.seal.json',new TextEncoder().encode(JSON.stringify(seal(lines),null,2)+'\n'))}>{t('Siegel','Seal')}</button>
      <button onclick={()=>download(baseName(lines)+'.tapetwin.journal.jsonl',new TextEncoder().encode(encode(lines)))}><FileDown size={16}/>{t('Sichern','Save')}</button>
      <button disabled={!allowed} onclick={()=>document.getElementById('journal-file')?.click()}><FileUp size={16}/>{t('Importieren','Import')}</button>
      <input id="journal-file" hidden type="file" accept=".jsonl" onchange={e=>{const file=e.currentTarget.files?.[0];e.currentTarget.value='';if(file)void restore(file)}}/>
    </div>
    <button class="text" id="compare" onclick={()=>show('compare')}>{t('Mit zweiter Prüfung vergleichen','Compare with a second review')}</button>
    <p>{t('Das Journal enthält Originaltext. Ein einzelnes Journal wird gegen die Dateien und seine Hashkette geprüft. Das separate Siegel prüft auch das Ende.','The journal contains original text. A single journal is checked against the files and its hash chain. The separate seal also checks the ending.')}</p>
    {#if conflict}<p class="warn" id="conflict">{t('Konflikt. Beide Stände sind gesichert. Der bisherige Stand bleibt aktiv.','Conflict. Both versions are saved. The previous version stays active.')}</p>{/if}
    {#if imported}<p>{t('Import geprüft.','Import verified.')}</p>{/if}
    {#if branches.length>1}
      {#each branches as hash,i}<button data-branch={hash} disabled={!allowed||i===0} onclick={()=>restore(undefined,hash)}>{hash.slice(0,12)} · {i===0?t('Aktiv','Active'):t('Öffnen','Open')}</button>{/each}
    {/if}
    {#each lines.slice(1).reverse() as line}<div class="row journalrow"><code>#{line.seq} {line.action}</code><span>{line.actor} · {line.ts.slice(0,16).replace('T',' ')} UTC</span></div>{/each}
  {:else if mode==='stats' && result}
    <p>{result.words} {t('geprüfte Wörter · Nur entschiedene Zeiträume, vor dem Ersetzen von Namen.','reviewed words · Decided intervals only, before masking.')}</p>
    <div class="row">{t('Wortfehlerrate','Word error rate')}<strong>{summary(result.wer)}</strong></div>
    <div class="row">{t('Sprecher geändert','Speaker changed')}<strong>{summary(result.speaker)}</strong></div>
    <table><thead><tr><th>{t('Grund','Reason')}</th><th>{t('Entschieden','Decided')}</th><th>{t('Berichtigt','Corrected')}</th><th>{t('Später','Deferred')}</th></tr></thead>
      <tbody>{#each result.groups as g}<tr><td>{reason(g.art)}</td><td>{g.decided}</td><td>{g.corrected}</td><td>{g.deferred}</td></tr>{/each}</tbody>
    </table>
  {/if}
</dialog>

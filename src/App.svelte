<script lang="ts">
  import AudioLines from '@lucide/svelte/icons/audio-lines'
  import CircleHelp from '@lucide/svelte/icons/circle-help'
  import ShieldCheck from '@lucide/svelte/icons/shield-check'
  import FolderOpen from '@lucide/svelte/icons/folder-open'
  import FileJson2 from '@lucide/svelte/icons/file-code'
  import Music2 from '@lucide/svelte/icons/music-2'
  import ArrowRight from '@lucide/svelte/icons/arrow-right'
  import LockKeyhole from '@lucide/svelte/icons/lock-keyhole'
  import X from '@lucide/svelte/icons/x'
  import Check from '@lucide/svelte/icons/check'
  import Headphones from '@lucide/svelte/icons/headphones'
  import LoaderCircle from '@lucide/svelte/icons/loader-circle'
  import { onMount } from 'svelte'
  import {prepareAudio,audioError} from './audio.ts'
  import Editor from './Editor.svelte'
  import { parseDoc, replay, type Doc, type State } from './core.ts'
  import { verify, hex, header, type Line } from './journal.ts'
  import { openSession, type Session } from './storage.ts'
  import { inspect, dispose } from './media.ts'
  import exampleAudio from '../fixtures/synth/synth.wav?url'
  import exampleDoc from '../fixtures/synth/synth.diar2.json?url'

  let lang=$state<'de'|'en'>(localStorage.getItem('tapetwin-lang')==='en'?'en':'de')
  const t=$derived((de:string,en:string)=>lang==='de'?de:en)
  let pair=$state<HTMLInputElement>()!
  let help:HTMLDialogElement
  let loading=$state(false), dragging=$state(false), notice=$state('')
  let transcript=$state.raw<File>(), recording=$state.raw<File>()
  type Project = {demo:boolean,session:Session,original:Doc,initial:State,history:Line[],
    player:HTMLAudioElement, duration:number, sound:File, json:File}
  let project=$state.raw<Project>()

  const shortcuts=[
    ['J / K','Nächster / voriger Hinweis','Next / previous flag'],
    ['Space','Wiedergabe / Pause','Play / pause'],['R','Hörfenster erneut abspielen','Replay passage'],
    ['1–9','Sprecher für den Satz setzen','Assign sentence speaker'],['E','Satz bearbeiten','Edit sentence'],
    ['S','Vor dem gewählten Wort teilen','Split before the selected word'],
    ['Enter','Rollen oder Hinweis bestätigen','Confirm roles or flag'],
    ['M / B / F','Marken / Verbinden / Ersetzen','Marks / Join / Replace'],
    ['P / U','Pause (3 s) / unverständlich','Pause (3 s) / inaudible'],
    ['L / A','Lachen / Abbruch','Laughter / cut'],
    ['V / N','Vermutung / Ereignis','Uncertain word / event'],
    ['O','Hinweis zurückstellen','Defer flag'],['Ctrl + Z','Letzte Entscheidung zurücknehmen','Undo last decision']
  ]
  function closeProject(){
    if(!project)return
    project.session.close()
    dispose(project.player)
    project=undefined
    transcript=recording=undefined
    sessionStorage.removeItem('tapetwin-demo')
  }

  async function openPair(json:File,sound:File,demo:boolean){
    loading=true
    notice=''
    const player=new Audio()
    let session:Session|undefined
    try {
      const buf=new Uint8Array(await json.arrayBuffer())
      const original=parseDoc(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(buf)))
      const diar2Hash=hex(buf)
      notice=t('Die Aufnahme ist beschädigt oder das Format wird nicht unterstützt.','The recording is damaged or its format is unsupported.')
      if(sound.size>0x100000000&&/\.wav$/i.test(sound.name)){
        notice=t('WAV-Dateien über 4 GiB werden nicht unterstützt.','WAV files over 4 GiB are unsupported.')
        throw new Error()
      }
      const {duration,audioHash}=await inspect(sound,player).catch(async e=>{
        if(/\.wav$/i.test(sound.name)){
          try{await prepareAudio(sound,0)}
          catch(reason){notice=audioError(reason,lang)}
        }
        throw e
      })
      if(original.sentences.some(s=>s.end>duration+1) || original.hoerliste.some(h=>h.start>duration)){
        notice=t('Die Zeitmarken reichen über das Ende der Aufnahme hinaus. Prüfe das Dateipaar.','Timestamps extend beyond the recording. Check the file pair.')
        throw new Error()
      }
      notice=t('Die lokale Sitzung konnte nicht geöffnet oder geprüft werden. Prüfe den Browserspeicher.','Cannot open or verify the local session. Check browser storage.')
      session=await openSession((demo?'demo':'user')+':'+diar2Hash+':'+audioHash)
      const saved=await session.load()
      const history=saved?.lines ?? [header(diar2Hash,audioHash,json.name,sound.name)]
      verify(history,diar2Hash,audioHash,saved?.seal)
      const initial=replay(original,history)
      if(demo)sessionStorage.setItem('tapetwin-demo','1')
      notice=''
      project={session,initial,history,original,demo,duration,player,json,sound}
    } catch {
      session?.close()
      dispose(player)
      transcript=recording=undefined
      notice ||= t('Ungültiges diar2-Transkript. Prüfe JSON, Sprecher und Zeitmarken.','Invalid diar2 transcript. Check JSON, speakers and timestamps.')
    } finally { loading=false }
  }
  async function demo(){
    if(loading) return
    loading=true
    try{
      const fixture=async(url:string,name:string)=>{
        const res=await fetch(url)
        if(!res.ok)throw new Error()
        return new File([await res.blob()],name,{type:res.headers.get('content-type')||''})
      }
      const [json,sound]=await Promise.all([fixture(exampleDoc,'synth.diar2.json'),fixture(exampleAudio,'synth.wav')])
      await openPair(json,sound,true)
    }catch{loading=false; notice=t('Beispiel konnte nicht geladen werden.','Could not load the sample.')}
  }
  function choose(files:FileList|null){
    if(loading || !files?.length) return
    const list=Array.from(files)
    const docs=list.filter(f=>/\.json$/i.test(f.name))
    const media=list.filter(f=>/\.(wav|mp3|m4a)$/i.test(f.name))
    if(docs.length>1||media.length>1||docs.length+media.length!==list.length){
      notice=t('Wähle genau eine JSON-Datei und eine Aufnahme (WAV, M4A oder MP3).','Choose one JSON file and one recording (WAV, M4A or MP3).')
      return
    }
    notice=''
    transcript=docs[0]??transcript
    recording=media[0]??recording
    if(transcript && recording) void openPair(transcript,recording,false)
  }
  onMount(()=>{if(sessionStorage.getItem('tapetwin-demo'))void demo()})
  $effect(()=>{document.documentElement.lang=lang})
</script>

<header class="top">
  <div class="brand"><span class="logo"><AudioLines size={22} strokeWidth={2.4}/></span>TapeTwin</div>
  {#if project}<span class="filename">{project.demo?t('Beispiel','Sample'):project.json.name}</span>{/if}
  <div class="spacer"></div>
  <span class="secure"><LockKeyhole size={14}/>{t('Lokal im Browser','Local to this browser')}</span>
  <button class="text lang" onclick={()=>{lang=lang==='de'?'en':'de';localStorage.setItem('tapetwin-lang',lang)}}>{lang==='de'?'EN':'DE'}</button>
  <button class="text" aria-label={t('Hilfe','Help')} onclick={()=>help.showModal()}><CircleHelp size={18}/><span class="wide">{t('Hilfe','Help')}</span></button>
</header>
{#if project}
  <Editor {project} {t} closeProject={closeProject}/>
{:else}
  <main class="landing">
    <div class="intro">
      <div class="eyebrow">{t('Transkriptprüfung','Transcript review')}</div>
      <h1>{t('Transkript am Ton prüfen','Review against the recording')}</h1>
      <p>{t('Hör dir unsichere Stellen an, korrigiere Text und Sprecher und schütze Namen vor der Weitergabe.','Listen to flagged passages, correct the text and speakers, and protect names before sharing.')}</p>
    </div>
    <div class={['openbox',{dragging}]} role="group"
      ondragover={e=>{e.preventDefault();dragging=true}} ondragleave={()=>dragging=false}
      ondrop={e=>{e.preventDefault();dragging=false;choose(e.dataTransfer?.files??null)}}>
      <div class="filepair">
        <div class={['filetab',{found:!!transcript}]}>{#if transcript}<Check/>{:else}<FileJson2/>{/if}<span>{transcript?.name??'diar2.json'}</span></div>
        <span class="join">+</span>
        <div class={['filetab',{found:!!recording}]}>{#if recording}<Check/>{:else}<Music2/>{/if}<span>{recording?.name??'WAV, M4A, MP3'}</span></div>
      </div>
      <h2>{loading?t('Dateien werden geprüft …','Checking files …'):t('Transkript und Aufnahme hier ablegen','Drop a transcript and a recording here')}</h2>
      <input hidden type="file" id="pair" multiple accept=".json,.m4a,.mp3,.wav" bind:this={pair} onchange={()=>{choose(pair.files);pair.value=''}}/>
      <button class="primary large" disabled={loading} onclick={()=>pair.click()}>{#if loading}<LoaderCircle class="spin"/>{:else}<FolderOpen size={18}/>{/if}{t('Dateien auswählen','Choose files')}</button>
      {#if !loading && notice}<p class="error" role="alert">{notice}</p>{/if}
      <small><ShieldCheck size={15}/>{t('Diese Seite lädt nichts hoch.','This page uploads nothing.')}</small>
    </div>
    <button class="sample" id="demo" disabled={loading} onclick={demo}>
      <span class="headphones"><Headphones size={22}/></span>
      <span><strong>{t('Mit Beispiel ausprobieren','Try the sample')}</strong><small>{t('Synthetischer Dialog · 15 Sekunden · 4 Hinweise','Synthetic dialogue · 15 seconds · 4 flags')}</small></span>
      <div class="mini" aria-hidden="true">{#each [4,9,15,12,8,19,33,23,13,16,6,9,24,12,19,11,7,5,14,24,31,20,10,5,8,14,17,8,4,8,16,9,5,3] as y}<i style:height={y+'px'}></i>{/each}</div>
      <ArrowRight size={19}/>
    </button>
    <p class="footnote">{t('Zum Fortsetzen dasselbe Dateipaar in diesem Browser öffnen.','To resume, reopen the same files in this browser.')}</p>
  </main>
{/if}
<dialog bind:this={help} aria-label={t('Tastatur und Datenschutz','Shortcuts and privacy')}>
  <div class="dialogtitle"><h2>{t('Tastatur','Keyboard shortcuts')}</h2><button aria-label={t('Schließen','Close')} onclick={()=>help.close()}><X/></button></div>
  {#each shortcuts as key}<div class="row"><span>{t(key[1],key[2])}</span><kbd>{key[0]}</kbd></div>{/each}
  <p>{t('Klicke auf ein Wort, um es anzuhören und den Satz auszuwählen. Kurzbefehle gelten außerhalb von Eingabefeldern.','Click a word to hear it and select its sentence. Shortcuts apply outside text fields.')}</p>
  <p>{t('Der Browser speichert das Journal lokal. Es enthält Originaltext. Sichere es separat, bevor du den Browserspeicher leerst. Nur die geprüfte Textdatei ist zur Weitergabe vorgesehen.','The browser stores the journal locally. It contains original text. Back it up before clearing browser data. Only the reviewed text file is intended for sharing.')}</p>
</dialog>

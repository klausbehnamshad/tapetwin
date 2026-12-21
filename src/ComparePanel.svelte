<script lang="ts">
  import type { State } from './core.ts'
  import type { Header } from './journal.ts'
  import { readOther, compareStates, type Area } from './compare.ts'
  let {model,header,t}:{model:State;header:Header;t:(a:string,b:string)=>string}=$props()
  let other=$state.raw<State>(),error=$state('')
  const labels:Record<Area,string>=$derived({roles:t('Rollen','Roles'),flags:t('Hinweise','Flags'),
    text:t('Satz','Sentence'),words:t('Wort','Word'),annotations:t('Marken','Annotations'),
    protection:t('Schutz','Protection'),audio:t('Hörkontrolle','Audio review')})
  const changes=$derived(other?compareStates(model,other):[])
  const statusLabels:Record<string,string>=$derived({
    open:t('Offen','Open'),confirmed:t('Bestätigt','Confirmed'),corrected:t('Berichtigt','Corrected'),
    deferred:t('Zurückgestellt','Deferred'),accepted:t('Geschützt','Protected'),rejected:t('Verworfen','Rejected'),
    pending:t('Vorgeschlagen','Suggested'),invalid:t('Ungültig','Invalid')
  })
  const location=(indices:number[])=>indices.map(i=>i<0?'?':i+1).join(', ')
  const group=(spans:string[])=>spans.map(s=>location(JSON.parse(s))).join(' / ')
  function describe(area:Area,encoded:string){
    const value=JSON.parse(encoded)
    if(value===null)return t('Fehlt','Missing')
    if(area==='flags')return statusLabels[value]
    if(area==='roles')return typeof value==='boolean'?(value?t('Geprüft','Reviewed'):t('Offen','Open')):
      value.map(([label,name]:string[])=>label+' → '+name).join(', ')
    const row=typeof value==='string'?JSON.parse(value):value
    const time=(from:number,to:number)=>from+' … '+to+' s'
    if(area==='text')return [row[3],row[2],time(row[0],row[1])].join(' · ')
    if(area==='words')return [row[5],row[0],row[1]?t('Einwurf','Aside'):'',time(row[2],row[3]),
      t('Satz ','Sentence ')+(row[4]+1)].filter(Boolean).join(' · ')
    if(area==='audio')return [time(row[1],row[2]),row[4]==='tone'?t('Ton','Tone'):t('Stille','Silence'),
      row[3]?statusLabels.confirmed:statusLabels.open,t('Wörter ','Words ')+group(row[0])].join(' · ')
    if(area==='protection')return [row[1],row[2].slice(1),statusLabels[row[0]],t('Wörter ','Words ')+location(row[3]),
      row[4]?.length>1?t('Zusammengehörig ','Linked ')+group(row[4]):''].filter(Boolean).join(' · ')
    return [t('Satz ','Sentence ')+(row[0]+1),row[1]===null?t('Satzbeginn','Start'):t('Nach Wort ','After word ')+(row[1]+1),
      row[2],row[3],row[4]?row[4]+' s':''].filter(Boolean).join(' · ')
  }
  async function choose(file?:File){
    other=undefined;error=''
    if(!file)return
    try{other=readOther(new Uint8Array(await file.arrayBuffer()),model.original,header)}
    catch(e){error=t('Vergleich abgebrochen. ','Comparison stopped. ')+(e as Error).message}
  }
</script>
<p>{t('Vergleiche das geöffnete Journal mit einer zweiten Prüfung desselben Dateipaars. Beide Stände bleiben unverändert.','Compare the current journal with a second review of the same files. Both versions stay unchanged.')}</p>
<input id="compare-file" type="file" accept=".jsonl" onchange={e=>choose(e.currentTarget.files?.[0])}/>
{#if error}<p class="error">{error}</p>{/if}
{#if other}
  <p id="comparison-result">{changes.length?changes.length+' '+(changes.length===1?t('Unterschied','difference'):t('Unterschiede','differences')):t('Beide Prüfungen stimmen überein.','Both reviews agree.')}</p>
  {#if changes.length}
    <div class="diff"><b>{t('Aktuell','Current')}</b><b>{t('Zweite Prüfung','Second review')}</b></div>
    <div class="matches">
    {#each changes as item}
      <small>{labels[item.area]} {item.position}</small>
      <div class="diff"><code>{describe(item.area,item.left)}</code><code>{describe(item.area,item.right)}</code></div>
    {/each}
    </div>
  {/if}
{/if}
<style>.diff{display:grid;grid-template-columns:1fr 1fr;gap:14px;overflow-wrap:anywhere;padding:8px 0 12px}.diff code{font:inherit;white-space:pre-wrap;min-width:0}</style>

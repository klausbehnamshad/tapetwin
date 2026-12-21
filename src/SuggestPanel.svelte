<script lang="ts">
  import { suggestions, rules, type Rule, type Suggestion } from './suggestions.ts'
  import { clock } from './export.ts'
  import type { State } from './core.ts'
  let {model,t,allowed,protect,names=$bindable()}:{
    names:string[];model:State; allowed:boolean; t:(a:string,b:string)=>string;protect:(item:Suggestion)=>void
  }=$props()
  let enabled=$state<Rule[]>([...rules]),message=$state('')
  const labels=$derived({names:t('Namensliste','Name list'),context:t('Anreden und Präpositionen','Titles and prepositions'),
    numbers:t('Zahlen','Numbers'),dates:t('Datum','Dates')})
  const results=$derived(suggestions(model,names))
  const selected=$derived(rules.filter(k=>enabled.includes(k)).flatMap(k=>results[k]).sort((a,b)=>a.time-b.time))
  async function load(file?:File){
    if(!file)return
    try{
      const data=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer())
      names=data.split(/\r?\n/).map(x=>x.trim()).filter(Boolean)
      message=names.length+' '+t('Einträge lokal in dieser Sitzung','entries in this session only')
    }catch{names=[];message=t('Bitte eine UTF-8-Textdatei laden.','Choose a UTF-8 text file.')}
  }
</script>
<p>{t('Wähle die Regeln für diese Prüfung. Erst nach deiner Bestätigung wird eine Stelle geschützt.','Choose rules for this review. A suggestion needs your approval before it becomes a protected span.')}</p>
<label>{t('Lokale Liste, ein Name pro Zeile','Local list, one name per line')}
  <input id="names-file" type="file" accept=".txt" onchange={e=>load(e.currentTarget.files?.[0])}/>
</label>
{#if message}<small>{message}</small>{/if}
<div class="choices">
  {#each rules as rule}
    <label class="inlinecheck"><input type="checkbox" value={rule} bind:group={enabled}/>{labels[rule]} <b>{results[rule].length}</b></label>
  {/each}
</div>
<div class="matches">
  {#each selected as item}
    <div class="match">
      <small>{clock(item.time,true)} · {labels[item.rule]}</small>
      <strong>{item.text}</strong>
      <p>{model.doc.sentences[item.sentence].text}</p>
      <button disabled={!allowed} data-suggestion={item.first} onclick={()=>protect(item)}>{t('Stelle prüfen','Review passage')}</button>
    </div>
  {:else}
    <p>{t('Keine weiteren Treffer für die gewählten Regeln.','No further matches for the selected rules.')}</p>
  {/each}
</div>
<style>
  .choices{display:grid;grid-template-columns:1fr 1fr;gap:6px;margin:10px 0}
  input[type=file]{min-width:0;width:54%}
  .match p{margin:3px 0 8px}
  @media(max-width:500px){.choices{grid-template-columns:1fr}}
</style>

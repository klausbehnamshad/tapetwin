<script lang="ts">
  import { findMatches, type State, type Match } from './core.ts'
  import { clock } from './export.ts'
  let {model,allowed,t,save}:{
    model:State; allowed:boolean; t:(a:string,b:string)=>string
    save:(payload:Record<string,unknown>,word:string)=>Promise<void>
  }=$props()
  let query=$state(''),replacement=$state(''),sensitive=$state(false),skip=$state<string[]>([])
  let found=$derived(findMatches(model,query,sensitive))
  let targets=$derived(found.ziele.filter(m=>!skip.includes(m.von)))
  const positions=$derived(new Map(model.doc.words.map(w=>[w.id,w])))
  function context(i:number,step:1|-1){
    const words=model.doc.words
    const text=[]
    for(let n=i+step;n>=0&&n<words.length&&words[n].sentence===words[i].sentence;n+=step){
      text.push(words[n].text)
    }
    return (step===1?text:text.reverse()).join(' ')
  }
  function apply(matches:Match[]){
    const first=matches[0]
    if(!first)return
    void save({suche:query.trim(),ersatz:replacement.trim(),gross_klein:sensitive,ziele:matches,
      uebersprungen:found.uebersprungen},first.von)
  }
</script>
<div class="fieldpair">
  <label>{t('Suchen','Find')}<input id="find-query" bind:value={query} oninput={()=>skip=[]}/></label>
  <label>{t('Ersetzen durch','Replace with')}<input id="find-replacement" bind:value={replacement}/></label>
</div>
<label class="inlinecheck"><input type="checkbox" bind:checked={sensitive} onchange={()=>skip=[]}/>{t('Groß- und Kleinschreibung beachten','Match case')}</label>
{#if query.trim()}
  <p id="match-count">{found.ziele.length} {t('Treffer','matches')} · {found.uebersprungen} {t('geschützt und übersprungen','protected and skipped')}</p>
  <div class="matches">
  {#each found.ziele as m}
    {const w=$derived(positions.get(m.von)!)}
    <div class="match">
      <label class="inlinecheck"><input type="checkbox" checked={!skip.includes(m.von)}
        onchange={e=>skip=e.currentTarget.checked?skip.filter(id=>id!==m.von):[...skip,m.von]}/>
        <time>{clock(w.start,true)}</time><strong>{m.vorher}</strong> → {replacement}</label>
      <p>{context(w.i,-1)} <mark>{m.vorher}</mark> {context(positions.get(m.bis)!.i,1)}</p>
      <button onclick={()=>apply([m])} disabled={!allowed||!replacement.trim()||skip.includes(m.von)}>{t('Nur diesen Treffer ersetzen','Replace only this match')}</button>
    </div>
  {/each}
  </div>
  <button class="primary" id="replace-all" disabled={!allowed||!targets.length||!replacement.trim()} onclick={()=>apply(targets)}>
    {targets.length} {t('Treffer ersetzen','selected replacements')}
  </button>
{:else}
  <p>{t('Suche ganze Wörter oder Wortfolgen innerhalb eines Satzes. Geschützte Stellen bleiben unverändert.','Find whole words or phrases in a sentence. Protected spans stay unchanged.')}</p>
{/if}
<style>
  .fieldpair{display:flex;gap:12px}
  .fieldpair label{display:block;flex:1;min-width:0;border:0}
  .fieldpair input{display:block;width:100%;margin-top:5px}
  .match p{margin:4px 0 7px}
</style>

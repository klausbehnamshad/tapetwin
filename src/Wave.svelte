<script lang="ts">
  import WaveSurfer from 'wavesurfer.js'
  import RegionsPlugin from 'wavesurfer.js/dist/plugins/regions.esm.js'
  import { peakData } from './media.ts'
  import { onMount } from 'svelte'
  import type { State } from './core.ts'
  let {file,audio,duration,doc,start,end,seek,fallback,ranges}:{
    ranges:{start:number;ende:number;bestaetigt:boolean}[],file:File,audio:HTMLAudioElement,duration:number,doc:State['doc'],
    start:number,end:number,seek:(s:number)=>void,fallback:string
  }=$props()
  let track:HTMLDivElement
  let plugin=$state.raw<RegionsPlugin>()
  let noPeaks=$state(false)
  onMount(()=>{
    let stopped=false, wave:WaveSurfer|undefined
    peakData(file,duration,()=>stopped).catch(()=>undefined).then(peaks=>{
      if(stopped) return
      noPeaks=!peaks
      const regions=RegionsPlugin.create()
      wave=WaveSurfer.create({container:track,media:audio,peaks:[peaks ?? new Float32Array(100).fill(0.01)],
        duration,normalize:!!peaks,height:64,waveColor:'#8694af',progressColor:'#3351de',
        cursorColor:'#2339ba',cursorWidth:2,barWidth:2,barGap:1,barRadius:2,plugins:[regions]})
      wave.on('interaction',time=>seek(time))
      wave.on('ready',()=>{plugin=regions})
    })
    return ()=>{stopped=true;wave?.destroy()}
  })
  $effect(()=>{
    if(!plugin) return
    plugin.clearRegions()
    if(end>start) plugin.addRegion({start,end,color:'rgba(53,80,219,.13)',drag:false,resize:false})
  })
</script>
<div class="wave">
  <div bind:this={track} class="track"></div>
  {#if noPeaks}<small>{fallback}</small>{/if}
  <div class="protected-spans" aria-hidden="true">
    {#each ranges as r}
      <i class={{confirmed:r.bestaetigt}} style:left={r.start*100/duration+'%'} style:width={(r.ende-r.start)*100/duration+'%'}></i>
    {/each}
  </div>
  <div class="ribbon">
    {#each doc.turns as t}
      <i class={{alt:doc.speakers.findIndex(s=>s.name===t.speaker)%2!==0}}
        style:left={t.start*100/duration+'%'} style:width={Math.max(0,t.end-t.start)*100/duration+'%'}></i>
    {/each}
  </div>
</div>
<style>
  .wave {position:relative;min-width:0}
  .track {height:64px}
  .track :global(::part(region)){pointer-events:none;border-inline:1px solid #5364ba88}
  small {position:absolute;top:7px;left:1em;pointer-events:none}
  .protected-spans{position:absolute;inset:0 0 8px;overflow:hidden;pointer-events:none;z-index:3}
  .protected-spans i{position:absolute;top:0;bottom:0;background:#eb9e2f30;border-inline:1px solid #b96808;min-width:2px}
  .protected-spans i.confirmed{background:#08775f20;border-color:#08775f}
  .ribbon {height:5px;position:relative;overflow:hidden;margin-top:3px}
  .ribbon i {position:absolute;inset-block:0;border-radius:4px;background:#4861d9}
  .ribbon i.alt {background:#14917f}
</style>

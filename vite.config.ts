import { defineConfig } from 'vitest/config'
import { svelte } from '@sveltejs/vite-plugin-svelte'
import { readFileSync } from 'node:fs'

export default defineConfig({
  base:'./',
  plugins:[svelte(), {
    name:'distribution-notices',
    // Production diagnostics retain their error codes locally.
    renderChunk(code) {
      return {code:code.replaceAll('https://svelte.dev/e/', 'Svelte: '),map:null}
    },
    generateBundle() {
      const licenses = ['svelte/LICENSE.md','@lucide/svelte/LICENSE','wavesurfer.js/LICENSE','fflate/LICENSE','@noble/hashes/LICENSE']
      const bundled=licenses.map(name => name+'\n'+readFileSync(new URL('./node_modules/'+name,import.meta.url),'utf8')).join('\n\n')
      const source = [
        readFileSync(new URL('./NOTICE', import.meta.url), 'utf8'),
        readFileSync(new URL('./LICENSES/GPL-3.0-or-later.txt', import.meta.url), 'utf8'),
        bundled,
      ].join('\n\n')
      this.emitFile({type:'asset',fileName:'LICENSES.txt',source})
    }
  }],
  test:{include:['tests/**/*.test.ts'],maxWorkers:3},
  build:{assetsInlineLimit:0,license:true}
})

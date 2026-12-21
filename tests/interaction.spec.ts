import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'
const example=(suffix:string)=>readFileSync(new URL('../fixtures/synth/synth.'+suffix,import.meta.url))

test('Keyboard review, protected input fields, undo, local errors and language switching',async({page})=>{
  await page.goto('/')
  await page.locator('#demo').click()
  const actor=page.locator('#actor')
  await page.locator('#role-confirm').click()
  await expect(actor).toBeFocused()
  await actor.fill('JK1')
  await actor.press('Enter')
  const active=(i:number)=>page.locator('[data-hint="'+i+'"][aria-current="true"]')
  await page.keyboard.press('Enter')
  await expect(active(0)).toBeVisible()
  await page.keyboard.press('j')
  await expect(active(1)).toBeVisible()
  await page.keyboard.press('k')
  await expect(active(0)).toBeVisible()
  await page.keyboard.press('e')
  const edit=page.locator('textarea')
  await edit.fill('E s o r j k 2')
  await expect(active(0)).toBeVisible()
  await page.locator('dialog[open] .primary').click()
  await expect(page.locator('.chosen')).toContainText('E≈ s≈ o≈ r≈ j≈ k≈ 2≈')
  await page.keyboard.press('Control+z')
  await expect(page.locator('.chosen')).toContainText('Am Fluss.')
  await page.keyboard.press('o')
  await expect(active(1)).toBeVisible()
  await page.locator('.lang').click()
  await expect(page.locator('.paneltitle').first()).toContainText('Review list')
  await page.locator('#export').click()
  await expect(page.locator('#preview')).toContainText('Am Fluss.')
})

test('Empty list still requires role review and a failed save leaves the role active',async({page})=>{
  await page.goto('/')
  const data=JSON.parse(example('diar2.json').toString())
  data.hoerliste=[]
  const json={name:'empty.diar2.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))}
  const wav={name:'empty.wav',mimeType:'audio/wav',buffer:example('wav')}
  await page.locator('#pair').setInputFiles([json,{...wav,buffer:Buffer.from('bad')}])
  await expect(page.getByRole('alert')).toBeVisible()
  await page.locator('#pair').setInputFiles([json,wav])
  await page.locator('#actor').fill('QA')
  await expect(page.locator('#export')).toBeDisabled()
  await page.evaluate(()=>{
    const put=IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put=function(...args){
      IDBObjectStore.prototype.put=put
      throw new DOMException('Synthetic quota failure','QuotaExceededError')
    }
  })
  await page.locator('#role-confirm').click()
  await expect(page.getByRole('alert')).toContainText('Nicht gespeichert')
  await expect(page.locator('#role-confirm')).toBeEnabled()
  await page.locator('#role-confirm').click()
  await expect(page.locator('#export')).toBeEnabled()
  await expect(page.locator('.review .progress')).toContainText('0 entschieden')
  await page.locator('[aria-label="Andere Dateien öffnen"]').click()
  const changed=Buffer.from(wav.buffer)
  changed[200]^=1
  await page.locator('#pair').setInputFiles([json,{...wav,buffer:changed}])
  await expect(page.locator('#role-confirm')).toBeVisible()
  await expect(page.locator('#export')).toBeDisabled()
})


test('B1 · clicking a word then immediately opening Split does not report a playback failure',async({page})=>{
  const errors:string[]=[]
  page.on('pageerror',err=>errors.push(err.message))
  await page.goto('/')
  await page.locator('#demo').click()
  await page.locator('#actor').fill('QA')
  await page.locator('#role-confirm').click()
  await expect(page.locator('#confirm')).toBeVisible()
  const interrupt=async()=>page.evaluate(()=>{
    document.querySelector<HTMLButtonElement>('[data-word="w:7"]')!.click()
    document.querySelector<HTMLButtonElement>('#split')!.click()
  })
  await interrupt()
  await expect(page.locator('#apply-split')).toBeVisible()
  await expect(page.locator('.error')).toHaveCount(0)
  await page.keyboard.press('Escape')
  // Exercise the same race deterministically, even on a very fast decoder.
  await page.evaluate(()=>{
    HTMLMediaElement.prototype.play=()=>Promise.reject(new DOMException('play interrupted','AbortError'))
  })
  await interrupt()
  await expect(page.locator('#apply-split')).toBeVisible()
  await expect(page.locator('.error')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await page.evaluate(()=>{
    HTMLMediaElement.prototype.play=()=>Promise.reject(new DOMException('unsupported','NotSupportedError'))
  })
  await page.locator('[data-word="w:7"]').click()
  await expect(page.getByRole('alert')).toContainText('Ton nicht verfügbar')
  expect(errors).toEqual([])
})

test('B1 · a delayed close cannot overwrite Split opened in the same task',async({page})=>{
  await page.goto('/')
  await page.locator('#demo').click()
  await page.locator('#actor').fill('QA')
  await page.locator('#role-confirm').click()
  await expect(page.locator('#confirm')).toBeVisible()
  await page.locator('#edit').click()
  const dialog=page.locator('dialog[open]')
  await expect(dialog.locator('h2')).toHaveText('Satz bearbeiten')
  const reopened=await dialog.evaluate(async el=>{
    const modal=el as HTMLDialogElement
    const closed=new Promise<boolean>(resolve=>{
      modal.addEventListener('close',()=>resolve(modal.open),{once:true})
    })
    modal.close()
    document.querySelector<HTMLButtonElement>('[data-word="w:7"]')!.click()
    document.querySelector<HTMLButtonElement>('#split')!.click()
    // Observe the actual delayed event and the subsequent render, not the initial title.
    const alreadyOpen=await closed
    await new Promise<void>(resolve=>requestAnimationFrame(()=>resolve()))
    return alreadyOpen
  })
  expect(reopened).toBe(true)
  await expect(dialog.locator('h2')).toHaveText('Satz teilen')
  await expect(dialog.locator('#split-word')).toHaveValue('w:7')
  await expect(dialog.locator('#apply-split')).toBeEnabled()
})

test('B11 · choose a neutral name, individual formats and optional working copies',async({page},info)=>{
  const {unzipSync,strFromU8}=await import('fflate')
  await page.goto('/')
  await page.locator('#demo').click()
  await page.locator('#actor').fill('QA')
  await page.locator('#role-confirm').click()
  await page.locator('#export').click()
  const id=page.locator('#identifier')
  await expect(id).toHaveValue('transkript')
  await id.fill('../x')
  await expect(page.locator('#download')).toBeDisabled()
  await id.fill('ausgabe-2')
  const boxes=page.locator('.handoff fieldset input')
  await expect(boxes).toHaveCount(5)
  for(const box of await boxes.all())await box.uncheck()
  await expect(page.locator('#download')).toBeDisabled()
  await page.locator('input[value="srt"]').check()
  await page.locator('#working').check()
  const delivered=page.waitForEvent('download')
  await page.locator('#download').click()
  const path=info.outputPath('choice.zip')
  await (await delivered).saveAs(path)
  const files=unzipSync(readFileSync(path))
  expect(Object.keys(files).filter(k=>k.startsWith('geschuetzt/'))).toEqual(['geschuetzt/ausgabe-2.srt'])
  expect(strFromU8(files['arbeitsfassung/synth.srt'])).toContain('Interviewer:')
  await page.keyboard.press('Escape')
  await page.locator('#export').click()
  await expect(page.locator('#working')).not.toBeChecked()
})

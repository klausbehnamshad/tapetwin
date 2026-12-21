import 'fake-indexeddb/auto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { append, header, seal } from '../src/journal.ts'
import { openSession, type Session } from '../src/storage.ts'

const dh = 'd'.repeat(64)
const ah = 'a'.repeat(64)
const first = append([header(dh, ah, 'demo.diar2.json', 'demo.wav')], 'A', 'rolle_geprueft', 'rolle', {})
const next = append(first, 'A', 'hinweis_entschieden', 'h:0', { status: 'confirmed' })
const other = append(first, 'B', 'hinweis_entschieden', 'h:0', { status: 'deferred' })

const handles: Session[] = []
async function open(key: string) {
  const session = await openSession(key)
  handles.push(session)
  return session
}
afterEach(() => {
  for (const handle of handles.splice(0)) handle.close()
  vi.restoreAllMocks()
})

describe('F10 · IndexedDB', () => {
  it('resumes rows and an independent seal after closing and reopening', async () => {
    const s = await open('resume')
    expect(await s.load()).toBeNull()
    await s.save(first, seal(first))
    await s.save(next, seal(next))
    s.close()
    const reopened = await open('resume')
    expect(reopened.readonly).toBe(false)
    expect(await reopened.load()).toEqual({ lines: next, seal: seal(next) })
  })

  it('allows only one writer per pair and keeps demos separate from user files', async () => {
    const a = await open('demo:' + dh + ':' + ah)
    await a.save(first, seal(first))
    const b = await open('demo:' + dh + ':' + ah)
    expect(b.readonly).toBe(true)
    expect((await b.load())?.lines).toEqual(first)
    await expect(b.save(next, seal(next))).rejects.toThrow('Read-only')
    await expect(b.importJournal(other, seal(other))).rejects.toThrow('Read-only')
    await expect(b.switchTo(seal(first).lastHash)).rejects.toThrow('Read-only')
    const privateSession = await open('user:' + dh + ':' + ah)
    expect(privateSession.readonly).toBe(false)
    expect(await privateSession.load()).toBeNull()
    await privateSession.save(first, seal(first))
    const differentAudio = await open('user:' + dh + ':' + 'c'.repeat(64))
    expect(await differentAudio.load()).toBeNull()
  })

  it('retains both sides of an import conflict through restarts and explicit choices', async () => {
    const s = await open('divergent')
    expect(await s.importJournal(next, seal(next))).toBe('ok')
    expect(await s.importJournal(next, seal(next))).toBe('ok')
    expect(await s.importJournal(other, seal(other))).toBe('conflict')
    expect(await s.importJournal(other, seal(other))).toBe('conflict')
    const oldTip = seal(next).lastHash, newTip = seal(other).lastHash
    expect(await s.branches()).toEqual([oldTip, newTip])
    expect((await s.load())?.lines).toEqual(next)
    await s.switchTo(newTip)
    s.close()
    const resumed = await open('divergent')
    expect(await resumed.branches()).toEqual([newTip, oldTip])
    expect((await resumed.load())?.lines).toEqual(other)
    await expect(resumed.switchTo('foreign')).rejects.toThrow()
    await resumed.switchTo(oldTip)
    expect((await resumed.load())?.lines).toEqual(next)
  })

  it('aborts pending rows when the separate seal write fails, then allows a retry', async () => {
    const s = await open('rollback')
    await s.save(first, seal(first))
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementationOnce(() => {
      throw new DOMException('Storage full', 'QuotaExceededError')
    })
    await expect(s.save(next, seal(next))).rejects.toMatchObject({ name: 'QuotaExceededError' })
    expect(await s.load()).toEqual({ lines: first, seal: seal(first) })
    await s.save(next, seal(next))
    expect(await s.load()).toEqual({ lines: next, seal: seal(next) })
  })

  it('cannot truncate or overwrite a branch or advance with the wrong seal', async () => {
    const s = await open('stale')
    await s.save(next, seal(next))
    await expect(s.save(first, seal(first))).rejects.toThrow()
    await expect(s.save(other, seal(other))).rejects.toThrow()
    await expect(s.save(next, seal(first))).rejects.toThrow()
    expect(await s.load()).toEqual({ lines: next, seal: seal(next) })
  })
})

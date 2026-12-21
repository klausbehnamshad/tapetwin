import type { Line, Seal } from './journal.ts'

export interface Session {
  readonly readonly: boolean
  load(): Promise<{ lines: Line[]; seal: Seal } | null>
  save(lines: Line[], seal: Seal): Promise<void>
  importJournal(lines: Line[], seal: Seal): Promise<'conflict' | 'ok'>
  branches(): Promise<string[]>
  switchTo(hash: string): Promise<void>
  close(): void
}

// Pair keys include the demo/user namespace and both content hashes.
// Head and append-only rows share one transaction, even for an imported branch.
type Heads = { active: number; seals: Seal[] }

function database(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('tapetwin-journal', 1)
    let blocked = false
    req.onupgradeneeded = () => {
      req.result.createObjectStore('heads')
      req.result.createObjectStore('rows')
    }
    req.onblocked = () => {
      blocked = true
      reject(new Error('Database upgrade blocked'))
    }
    req.onerror = () => reject(req.error)
    req.onsuccess = () => blocked ? req.result.close() : resolve(req.result)
  })
}

function writer(key: string): Promise<(() => void) | null> {
  // Read only if a browser cannot enforce exclusive ownership.
  if (!globalThis.navigator?.locks) return Promise.resolve(null)
  return new Promise((resolve, reject) => {
    navigator.locks.request('tapetwin:' + key, { ifAvailable: true }, lock => {
      if (!lock) return resolve(null)
      return new Promise<void>(release => resolve(release))
    }).catch(reject)
  })
}

function checkSeal(lines: Line[], seal: Seal) {
  if (!lines.length || seal.lines !== lines.length || seal.lastHash !== lines.at(-1)?.hash) {
    throw new Error('Journal and seal do not match')
  }
}

export async function openSession(key: string): Promise<Session> {
  const db = await database()
  const release = await writer(key).catch(error => {
    db.close()
    throw error
  })
  let closed = false
  function close() {
    if (closed) return
    closed = true
    db.close()
    release?.()
  }
  db.onversionchange = close
  db.onclose = close

  function transact<T>(
    mode: IDBTransactionMode,
    update: (heads: Heads, rows: IDBObjectStore) => T,
  ): Promise<T> {
    return new Promise((resolve, reject) => {
      if (closed) throw new Error('Session closed')
      if (mode === 'readwrite' && !release) throw new Error('Read-only session')
      const tx = db.transaction(['heads', 'rows'], mode, { durability: 'strict' })
      const heads = tx.objectStore('heads')
      const get = heads.get(key)
      let result: T
      let failure: unknown
      get.onsuccess = () => {
        try {
          const index: Heads = get.result ?? { active: 0, seals: [] }
          result = update(index, tx.objectStore('rows'))
          if (mode === 'readwrite') heads.put(index, key)
        } catch (error) {
          failure = error
          tx.abort()
        }
      }
      // A successful put is provisional. The UI can advance only on commit.
      tx.oncomplete = () => resolve(result)
      tx.onabort = () => reject(failure ?? tx.error ?? new Error('Save aborted'))
    })
  }

  // The caller verifies the chain, bindings and replay before import.
  async function persist(lines: Line[], seal: Seal, importing: boolean): Promise<'ok' | 'conflict'> {
    checkSeal(lines, seal)
    // Take a snapshot before yielding, including when a UI passed reactive proxies.
    const tip = { lines: seal.lines, lastHash: seal.lastHash }
    const snapshot: Line[] = JSON.parse(JSON.stringify(lines))
    return transact('readwrite', ({ seals, active }, rows) => {
      const current = seals[active]
      const conflict = importing && !!current && current.lastHash !== tip.lastHash
      if (importing && seals.some(s => s.lastHash === tip.lastHash)) {
        return conflict ? 'conflict' : 'ok'
      }
      const branch = conflict ? seals.length : active
      const previous = seals[branch]
      if (previous && snapshot[previous.lines - 1]?.hash !== previous.lastHash) {
        throw new Error('Journal has changed. Reopen this session.')
      }
      for (let i = previous?.lines ?? 0; i < snapshot.length; ++i) {
        rows.add(snapshot[i], [key, branch, i])
      }
      seals[branch] = tip
      return conflict ? 'conflict' : 'ok'
    })
  }

  return {
    readonly: !release,
    async load() {
      const saved = await transact('readonly', ({ seals, active }, rows) => {
        if (!seals.length) return null
        const range = IDBKeyRange.bound([key, active, 0], [key, active, Number.MAX_SAFE_INTEGER])
        return { request: rows.getAll(range), seal: seals[active] }
      })
      if (!saved) return null
      const lines: Line[] = saved.request.result
      checkSeal(lines, saved.seal)
      return { lines, seal: saved.seal }
    },
    async save(lines, seal) { await persist(lines, seal, false) },
    importJournal(lines, seal) { return persist(lines, seal, true) },
    branches() {
      return transact('readonly', ({ active, seals }) => {
        if (!seals.length) return []
        return Array.from(new Set([seals[active].lastHash, ...seals.map(s => s.lastHash)]))
      })
    },
    switchTo(hash) {
      return transact('readwrite', heads => {
        const branch = heads.seals.findIndex(s => s.lastHash === hash)
        if (branch < 0) throw new Error('Unknown journal')
        heads.active = branch
      })
    },
    close,
  }
}

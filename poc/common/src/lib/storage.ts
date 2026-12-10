import { panelTool, persistent, toolById } from './tools'

export type Surface = 'I' | 'P'
export interface Placement { id: string; size: 1 | 2 }
export interface Note { title: string; body: string }
export interface Todo { title: string; done: boolean; due: string }
export type Saved = Note | Todo
export interface Snapshot {
  generation: number
  layout: { version: 1; items: Placement[] } | null
  data: Record<string, { version: 1; value: Saved }>
  pending: unknown
}

export const databaseName = 'sakupane-common-poc'
export const empty = (): Snapshot => ({ generation: 0, layout: null, data: {}, pending: [] })
export const keyFor = (surface: Surface, id: string) => surface + '/' + id
export const placements = (ids: string[]) => ids.map(id => ({ id, size: 1 as const }))

export function validLayout(layout: Snapshot['layout']) {
  if (layout === null) return true
  if (layout?.version !== 1 || !Array.isArray(layout.items) || layout.items.length > 30) return false
  const ids = new Set<string>()
  for (const item of layout.items) {
    const tool = item && toolById.get(item.id)
    if (!tool || !panelTool(tool) || ids.has(item.id) || (item.size !== 1 && item.size !== 2)) return false
    ids.add(item.id)
  }
  return true
}

export function fields(id: string, entry: Saved): Saved {
  if (id === 'poc-note' && typeof entry?.title === 'string' &&
      'body' in entry && typeof entry.body === 'string') return { title: entry.title, body: entry.body }
  if (id === 'poc-todo' && typeof entry?.title === 'string' &&
      'done' in entry && typeof entry.done === 'boolean' && typeof entry.due === 'string') {
    return { title: entry.title, done: entry.done, due: entry.due }
  }
  throw new Error('保存形式が不明です')
}

// Pending entries are keys only. A null slot cannot name either surface.
function knownKey(key: unknown): key is string {
  if (typeof key !== 'string') return false
  const parts = key.split('/')
  return parts.length === 2 && (parts[0] === 'I' || parts[0] === 'P') && persistent(parts[1])
}

export const pendingKeys = (state: Snapshot): string[] =>
  Array.isArray(state.pending) ? state.pending.filter(knownKey) : []

export function pendingHealth(state: Snapshot) {
  if (Object.keys(state.data).some(key => !knownKey(key)) || !Array.isArray(state.pending) ||
      state.pending.some(key => key !== null && !knownKey(key))) return 'unknown'
  return state.pending.includes(null) ? 'recoverable' : 'ok'
}

export const unknownPending = '残存範囲を特定できません。障害が解消してから再読込し、対象の消去を再試行してください。' +
  '解消できない場合、ブラウザ設定でサイトデータを削除すると、このサイトの他の保存内容や配置も失われます。'
export const storageConflict = '別タブで変更済みです。再読込すると未保存入力は失われます'

export function savedValue(state: Snapshot, surface: Surface, id: string) {
  const key = keyFor(surface, id)
  if (pendingHealth(state) === 'unknown') throw new Error(unknownPending)
  if (pendingKeys(state).includes(key)) return undefined
  const record = state.data[key]
  if (record === undefined) return undefined
  if (record?.version !== 1) throw new Error('保存形式が不明です')
  return fields(id, record.value)
}

function connect(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(databaseName, 1)
    request.onupgradeneeded = () => request.result.createObjectStore('local')
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
    request.onblocked = () => reject(new Error('保存領域を利用できません'))
  })
}

export async function read() {
  return transact('readonly')
}

interface WritePermit { check: () => boolean; signal: AbortSignal }

export async function write(generation: number, change: (state: Snapshot) => void, permit?: WritePermit) {
  return transact('readwrite', (state) => {
    if (state.generation !== generation) throw new Error(storageConflict)
    if (pendingHealth(state) === 'unknown') throw new Error(unknownPending)
    change(state)
    state.generation++
  }, permit)
}

function isRecord(value: unknown) {
  return value !== null && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype
}

async function transact(mode: IDBTransactionMode, change?: (state: Snapshot) => void, permit?: WritePermit) {
  const denied = () => new Error('提供を確認できません')
  const check = () => {
    if (permit && (permit.signal.aborted || !permit.check())) throw denied()
  }
  check()
  const db = await connect()
  try {
    check()
    return await new Promise<Snapshot>((resolve, reject) => {
      const tx = db.transaction('local', mode)
      const store = tx.objectStore('local')
      let state: Snapshot
      let error: unknown
      let aborting = false
      const abort = (cause: unknown) => {
        if (aborting) return
        aborting = true
        try {
          tx.abort()
          error = cause
        } catch (failure) {
          // An external abort may have finished the transaction before this handler.
          // Its abort or complete event still determines the result.
          if (!(failure instanceof DOMException) || failure.name !== 'InvalidStateError') throw failure
        }
      }
      const revoke = () => abort(denied())
      permit?.signal.addEventListener('abort', revoke, { once: true })
      const detach = () => permit?.signal.removeEventListener('abort', revoke)
      tx.oncomplete = () => { detach(); resolve(state) }
      tx.onabort = () => { detach(); reject(error ?? tx.error ?? new Error('保存処理が中断されました')) }
      let request: IDBRequest
      try {
        check()
        request = store.get('snapshot')
      } catch (cause) {
        abort(cause)
        return
      }
      request.onsuccess = () => {
        try {
          check()
          state = request.result === undefined ? empty() : request.result
          if (!isRecord(state) || !Number.isSafeInteger(state.generation) || state.generation < 0 ||
              !isRecord(state.data)) {
            throw new Error(unknownPending)
          }
          if (!change) return
          change(state)
          check()
          const put = store.put(state, 'snapshot')
          if (permit) put.onsuccess = () => {
            try {
              // Once commit() starts, IndexedDB makes the transaction irrevocable.
              // Keep the last permit check and commit in the same event callback.
              check()
              tx.commit()
              detach()
            } catch (cause) { abort(cause) }
          }
        } catch (cause) { abort(cause) }
      }
    })
  } finally {
    db.close()
  }
}

export function erase(state: Snapshot, surface: Surface, id: string) {
  const key = keyFor(surface, id)
  if (pendingHealth(state) === 'unknown' || !Array.isArray(state.pending)) throw new Error(unknownPending)
  delete state.data[key]
  state.pending = state.pending.filter(pending => pending !== key)
}

export function save(state: Snapshot, surface: Surface, id: string, value: Saved) {
  if (pendingHealth(state) === 'unknown') throw new Error(unknownPending)
  if (!persistent(id) || pendingKeys(state).includes(keyFor(surface, id))) throw new Error('保存できません')
  savedValue(state, surface, id)
  state.data[keyFor(surface, id)] = { version: 1, value: fields(id, value) }
}

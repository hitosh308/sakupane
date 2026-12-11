import { nextPanel, PanelError, readPanel, type Panel, type PanelRevision, type Placement } from './layout.ts'
import type { Channel } from './release.ts'

const storeName = 'panel'
const layoutKey = 'layout'
const epochKey = 'epoch'

function open(channel: Channel): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(channel === 'preview' ? 'sakupane-preview' : 'sakupane', 2)
    let blocked = false
    request.onupgradeneeded = event => {
      const store = event.oldVersion === 0
        ? request.result.createObjectStore(storeName)
        : request.transaction!.objectStore(storeName)
      store.add(crypto.randomUUID(), epochKey)
    }
    request.onsuccess = () => {
      const database = request.result
      if (blocked) database.close()
      else {
        database.onversionchange = () => database.close()
        resolve(database)
      }
    }
    request.onerror = () => reject(request.error)
    request.onblocked = () => {
      blocked = true
      reject(new Error('Panel storage is blocked'))
    }
  })
}

export type PanelRead =
  | { kind: 'ready'; panel: Panel; revision: PanelRevision }
  | { kind: 'damaged'; revision: PanelRevision }
  | { kind: 'unknown' }
  | { kind: 'unavailable' }

export async function loadPanel(channel: Channel): Promise<PanelRead> {
  try {
    const database = await open(channel)
    try {
      return await new Promise<PanelRead>((resolve, reject) => {
        const transaction = database.transaction(storeName, 'readwrite')
        const store = transaction.objectStore(storeName)
        const identity = store.get(epochKey)
        const layout = store.get(layoutKey)
        let result: PanelRead = { kind: 'unknown' }
        transaction.onabort = () => reject(transaction.error)
        transaction.oncomplete = () => resolve(result)
        layout.onsuccess = () => {
          let epoch = identity.result
          const raw = layout.result
          if (epoch === undefined && raw === undefined) {
            // A cleared store needs a new identity before a tab can obtain a revision.
            epoch = crypto.randomUUID()
            store.add(epoch, epochKey)
          }
          if (typeof epoch !== 'string' || !epoch) return
          try {
            const panel = readPanel(raw)
            result = { kind: 'ready', panel, revision: { epoch, generation: panel.generation } }
          } catch (error) {
            if (error instanceof PanelError && error.code === 'layout') {
              result = { kind: 'damaged', revision: { epoch, generation: raw.generation } }
            }
          }
        }
      })
    } finally {
      database.close()
    }
  } catch {
    return { kind: 'unavailable' }
  }
}

export async function savePanel(
  channel: Channel, expected: PanelRevision, placements: Placement[], permitted: () => boolean,
  recover = false,
) {
  const database = await open(channel)
  try {
    return await new Promise<Panel>((resolve, reject) => {
      const transaction = database.transaction(storeName, 'readwrite')
      const store = transaction.objectStore(storeName)
      const identity = store.get(epochKey)
      const request = store.get(layoutKey)
      let proposed: Panel
      let failure: unknown
      transaction.onabort = () => reject(failure ?? transaction.error)
      transaction.oncomplete = () => resolve(proposed)
      request.onsuccess = () => {
        try {
          proposed = nextPanel(request.result, identity.result, expected, placements, recover)
          if (!permitted()) throw new PanelError('permission')
          store.put(proposed, layoutKey)
          transaction.commit()
        } catch (error) {
          failure = error
          transaction.abort()
        }
      }
    })
  } finally {
    database.close()
  }
}

import { nextPanel, PanelError, readPanel, type Panel, type Placement } from './layout.ts'
import type { Channel } from './release.ts'

const storeName = 'panel'
const layoutKey = 'layout'

function open(channel: Channel): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(channel === 'preview' ? 'sakupane-preview' : 'sakupane', 1)
    request.onupgradeneeded = () => request.result.createObjectStore(storeName)
    request.onsuccess = () => {
      request.result.onversionchange = () => request.result.close()
      resolve(request.result)
    }
    request.onerror = () => reject(request.error)
    request.onblocked = () => reject(new Error('Panel storage is blocked'))
  })
}

export type PanelRead =
  | { kind: 'ready'; panel: Panel }
  | { kind: 'damaged'; generation: number }
  | { kind: 'unknown' }
  | { kind: 'unavailable' }

export async function loadPanel(channel: Channel): Promise<PanelRead> {
  try {
    const database = await open(channel)
    try {
      return await new Promise<PanelRead>((resolve, reject) => {
        const transaction = database.transaction(storeName, 'readonly')
        const request = transaction.objectStore(storeName).get(layoutKey)
        transaction.onabort = () => reject(transaction.error)
        transaction.oncomplete = () => {
          try {
            resolve({ kind: 'ready', panel: readPanel(request.result) })
          } catch (error) {
            if (error instanceof PanelError && error.code === 'layout') {
              resolve({ kind: 'damaged', generation: request.result.generation })
            } else resolve({ kind: 'unknown' })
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
  channel: Channel, expected: number, placements: Placement[], permitted: () => boolean,
  recover = false,
) {
  const database = await open(channel)
  try {
    return await new Promise<Panel>((resolve, reject) => {
      const transaction = database.transaction(storeName, 'readwrite')
      const store = transaction.objectStore(storeName)
      const request = store.get(layoutKey)
      let proposed: Panel
      let failure: unknown
      transaction.onabort = () => reject(failure ?? transaction.error)
      transaction.oncomplete = () => resolve(proposed)
      request.onsuccess = () => {
        try {
          proposed = nextPanel(request.result, expected, placements, recover)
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

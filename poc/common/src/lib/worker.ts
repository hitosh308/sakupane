export const createWorker = () => new Worker(new URL('./blob.worker.ts', import.meta.url), { type: 'module' })

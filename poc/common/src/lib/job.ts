export const fixtures = { A: 'POC_SOURCE_ALPHA', B: 'POC_SOURCE_BETA' } as const
export type Fixture = keyof typeof fixtures
export interface JobOutput { inputHash: string; outputHash: string; output: string }
export type Completion = JobOutput | null

export class BlobJob {
  private generation = 0
  private active?: Worker
  private pending = false

  constructor(
    private createWorker: () => Promise<Worker>,
    private enabled: () => boolean,
    private change: (running: boolean, result: Completion, error?: string) => void,
  ) {}

  clear() {
    this.generation++
    this.active?.terminate()
    this.active = undefined
    this.pending = false
    this.change(false, null)
  }

  async run(fixture: Fixture, fail = false) {
    if (this.pending || !this.enabled()) return
    const generation = ++this.generation
    this.pending = true
    this.change(true, null)
    const finish = (result: Completion, error?: string) => {
      if (generation !== this.generation || !this.enabled()) return
      this.clear()
      this.change(false, result, error)
    }
    try {
      const worker = await this.createWorker()
      if (generation !== this.generation || !this.enabled()) {
        worker.terminate()
        return
      }
      this.active = worker
      worker.onmessage = ({ data }) => data.error ? finish(null, '処理失敗') : finish(data)
      worker.onerror = () => finish(null, '処理失敗')
      worker.postMessage({ blob: new Blob([fixtures[fixture]]), fail })
    } catch {
      finish(null, '処理失敗')
    }
  }
}

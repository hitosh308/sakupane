import { useEffect, useId, useRef, useState } from 'preact/hooks'
import { CountError, measure, type Entry } from '../lib/count'
import { BlobJob, type Fixture, type JobOutput } from '../lib/job'
import type { Saved, Todo } from '../lib/storage'

type Allowed = () => boolean
const message = (error: unknown) => error instanceof Error ? error.message : '処理失敗'

export function Counter({ allowed, copyPending }: { allowed: Allowed; copyPending: { current: boolean } }) {
  const [entries, setEntries] = useState<Entry[]>([
    { label: '見出し', text: '', limit: '' }, { label: '説明', text: '', limit: '' },
  ])
  const [bytes, setBytes] = useState(false)
  const [linebreaks, setLinebreaks] = useState(true)
  const [automatic, setAutomatic] = useState(false)
  const [result, setResult] = useState<ReturnType<typeof measure>>()
  const currentResult = useRef<typeof result>()
  const [status, setStatus] = useState('')
  const [invalid, setInvalid] = useState<CountError>()
  const errorId = useId()
  function showResult(next?: ReturnType<typeof measure>) {
    currentResult.current = next
    setResult(next)
    setStatus('')
  }
  function calculate(next = entries, byteUnit = bytes, withLines = linebreaks) {
    showResult()
    setInvalid(undefined)
    if (!allowed()) return
    try { showResult(measure(next, byteUnit, withLines)) } catch (error) {
      if (error instanceof CountError) setInvalid(error)
      setStatus(message(error))
    }
  }
  function edit(index: number, field: 'text' | 'limit', value: string) {
    if (!allowed()) return
    const next = entries.map((entry, i) => i === index ? { ...entry, [field]: value } : entry)
    setEntries(next)
    showResult()
    setInvalid(undefined)
    if (automatic) calculate(next)
  }
  async function copy() {
    if (!result || copyPending.current || currentResult.current !== result || !allowed()) return
    const isCurrent = () => currentResult.current === result && allowed()
    copyPending.current = true
    setStatus('')
    try {
      const clipboard = navigator.clipboard
      const writeText = clipboard?.writeText
      if (!writeText) throw new Error('clipboard unavailable')
      const payload = JSON.stringify(result)
      if (!isCurrent()) return
      // The permission check and native call share the user's activation and the same task.
      await writeText.call(clipboard, payload)
      if (isCurrent()) setStatus('コピーしました')
    } catch {
      if (isCurrent()) setStatus('コピーできません。表示された結果を選択してコピーしてください。')
    } finally {
      copyPending.current = false
    }
  }
  return <div>
    {entries.map((entry, i) => <fieldset key={entry.label}>
      <legend>{entry.label}</legend>
      <label>本文<textarea value={entry.text}
        aria-invalid={invalid?.row === i && invalid.message === 'E_TEXT' || undefined}
        aria-describedby={invalid?.row === i && invalid.message === 'E_TEXT' ? errorId : undefined}
        onInput={e => edit(i, 'text', e.currentTarget.value)}
        onPaste={e => {
          if (!e.clipboardData) return
          e.preventDefault()
          const input = e.currentTarget
          const start = input.selectionStart
          const end = input.selectionEnd
          // Textarea normalizes CR/CRLF on display. Convert selection offsets back to raw text.
          const before = entry.text.match(/\r\n|[\s\S]/g) ?? []
          edit(i, 'text', before.slice(0, start).join('') + e.clipboardData.getData('text/plain') +
            before.slice(end).join(''))
        }} /></label>
      <label>上限<input value={entry.limit} inputMode="numeric"
        aria-invalid={invalid?.row === i && invalid.message === 'E_LIMIT' || undefined}
        aria-describedby={invalid?.row === i && invalid.message === 'E_LIMIT' ? errorId : undefined}
        onInput={e => edit(i, 'limit', e.currentTarget.value)} /></label>
    </fieldset>)}
    <label>単位 <select value={bytes ? 'bytes' : 'scalar'} onChange={e => {
      if (!allowed()) return
      const next = e.currentTarget.value === 'bytes'
      setBytes(next)
      if (automatic) calculate(entries, next)
      else showResult()
    }}><option value="scalar">Unicode スカラー</option><option value="bytes">UTF-8</option></select></label>
    <label><input type="checkbox" checked={linebreaks} onChange={e => {
      if (!allowed()) return
      const next = e.currentTarget.checked
      setLinebreaks(next)
      if (automatic) calculate(entries, bytes, next)
      else showResult()
    }} />改行を数える</label>
    <label><input type="checkbox" checked={automatic} onChange={e => {
      if (!allowed()) return
      setAutomatic(e.currentTarget.checked)
      if (e.currentTarget.checked) calculate()
    }} />自動計算</label>
    <div class="actions"><button onClick={() => calculate()}>計測</button>
    <button disabled={!result} onClick={() => void copy()}>コピー</button></div>
    {result && <div aria-live="polite">
      <ol>{result.rows.map(row => <li key={row.label}>{row.label} {row.length} / 残り {row.remaining ?? '—'} / 超過 {row.excess}</li>)}</ol>
      <p>超過欄 {result.exceeded.join('、') || 'なし'}</p>
    </div>}
    <p id={errorId} role="status">{status}</p>
  </div>
}

export function Editor({ id, initial, remembered, remember, allowed, save }: {
  id: string; initial?: Saved; remembered?: Saved; remember: (entry: Saved) => void
  allowed: Allowed; save: (entry: Saved) => void

}) {
  const todo = id === 'poc-todo'
  const [draft, setDraft] = useState<Saved>(remembered ?? initial ?? (todo ? { title: '', done: false, due: '' } : { title: '', body: '' }))
  const edit = (changes: Partial<Saved>) => {
    if (!allowed()) return
    const next = { ...draft, ...changes }
    remember(next)
    setDraft(next)
  }
  return <div>
    <label>タイトル<input value={draft.title} onInput={e => edit({ title: e.currentTarget.value })} /></label>
    {todo
      ? <><label><input type="checkbox" checked={(draft as Todo).done} onChange={e => edit({ done: e.currentTarget.checked })} />完了</label>
        <label>期限<input type="date" value={(draft as Todo).due} onInput={e => edit({ due: e.currentTarget.value })} /></label></>
      : <label>本文<textarea value={'body' in draft ? draft.body : ''} onInput={e => edit({ body: e.currentTarget.value })} /></label>}
    <button onClick={() => { if (allowed()) save(draft) }}>明示保存</button>
    <p>{initial && JSON.stringify(initial) === JSON.stringify(draft) ? '保存済み。' : '現在の入力は未保存。'}
      端末内のみ。共有端末では閲覧される場合があります。</p>
  </div>
}

export function BlobTool({ allowed, busy }: { allowed: Allowed; busy: (running: boolean) => void }) {
  const [fixture, setFixture] = useState<Fixture>('A')
  const [result, setResult] = useState<JobOutput | null>(null)
  const currentResult = useRef<JobOutput | null>(null)
  const [running, setRunning] = useState(false)
  const [error, setError] = useState('')
  const outputUrl = useRef('')
  const releaseTimer = useRef<ReturnType<typeof setTimeout>>()
  const job = useRef<BlobJob>()
  const callbacks = useRef({ allowed, busy })
  callbacks.current = { allowed, busy }
  function release() {
    clearTimeout(releaseTimer.current)
    if (outputUrl.current) URL.revokeObjectURL(outputUrl.current)
    outputUrl.current = ''
  }
  job.current ??= new BlobJob(
    async () => (await import('../lib/worker')).createWorker(),
    () => callbacks.current.allowed(),
    (active, next, failure) => {
      release()
      setRunning(active)
      callbacks.current.busy(active)
      currentResult.current = next
      setResult(next)
      setError(failure ?? '')
    },
  )
  useEffect(() => () => { job.current?.clear(); release() }, [])
  return <div>
    <label>合成入力<select value={fixture} onChange={e => {
      if (!allowed()) return
      job.current?.clear()
      setFixture(e.currentTarget.value as Fixture)
    }}><option>A</option><option>B</option></select></label>
    <div class="actions">
      <button disabled={running} onClick={() => void job.current?.run(fixture)}>処理</button>
      <button disabled={running} onClick={() => void job.current?.run(fixture, true)}>合成失敗を実行</button>
      <button disabled={!running} onClick={() => job.current?.clear()}>中断</button>
      <button onClick={() => {
        if (!allowed()) return
        job.current?.clear()
        setFixture('A')
      }}>クリア</button>
    </div>
    <p role="status">{running ? '処理中' : error}</p>
    {result && <div>
      <p>入力 SHA-256 <code>{result.inputHash}</code></p>
      <p>出力 SHA-256 <code>{result.outputHash}</code></p>
      <a href="#poc-blob" onClick={e => {
        e.preventDefault()
        if (outputUrl.current || !allowed() || currentResult.current !== result) return
        try {
          const download = document.createElement('a')
          outputUrl.current = URL.createObjectURL(new Blob([result.output], { type: 'text/plain' }))
          download.href = outputUrl.current
          download.download = 'poc-result.txt'
          if (allowed() && currentResult.current === result) download.click()
        } catch {
          if (allowed() && currentResult.current === result) setError('結果を取得できません')
        } finally {
          if (outputUrl.current) releaseTimer.current = setTimeout(release, 0)
        }
      }}>結果の取得</a>
    </div>}
  </div>
}

import { useEffect, useId, useRef, useState } from 'preact/hooks'
import { copyCurrent } from '../lib/clipboard.ts'
import {
  boundedLimit, checkTextSize, COUNT_CAPACITY, CountCapacityError, CountError,
  formatResult, measure, normalizeLinebreaks, replaceTextRange, unitLabels, updateText,
  type CountResult, type Entry, type Unit,
} from '../lib/count.ts'

type Row = Entry & { id: number }
const blank = (id: number): Row => ({ id, label: '', text: '', limit: '' })
const errors = {
  E_LIMIT: '上限には0以上の整数を入力してください。',
  E_TEXT: '数えられない文字列が含まれています。該当欄の本文を置き換えてください。',
}

const capacityMessages = {
  rows: `原稿欄は${COUNT_CAPACITY.rows}欄までです。`,
  text: `本文の合計はUTF-16で${COUNT_CAPACITY.textUnits.toLocaleString('ja-JP')}コード単位までです。原稿を分けて計測してください。`,
  limit: `上限は${COUNT_CAPACITY.limitDigits}桁までです。`,
}

interface Props {
  permitted: () => boolean
  onWorkChange?: (hasWork: boolean) => void
}

export function Counter({ permitted, onWorkChange }: Props) {
  const [rows, setRows] = useState<Row[]>([blank(0)])
  const nextId = useRef(1)
  const [unit, setUnit] = useState<Unit>('unicode_scalar')
  const [includeLines, setIncludeLines] = useState(true)
  const [result, setResult] = useState<CountResult>()
  const currentResult = useRef<CountResult>()
  const [error, setError] = useState<CountError | CountCapacityError>()
  const [status, setStatus] = useState('')
  const [copying, setCopying] = useState(false)
  const pending = useRef(false)
  const mounted = useRef(true)
  const formId = useId()
  const focusLabel = useRef<number>()
  const focusFirst = useRef(false)

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  useEffect(() => {
    if (focusLabel.current !== undefined) {
      document.getElementById(`${formId}-label-${focusLabel.current}`)?.focus()
      focusLabel.current = undefined
    }
    if (focusFirst.current) {
      document.getElementById(`${formId}-text-${rows[0].id}`)?.focus()
      focusFirst.current = false
    }
  }, [rows, formId])

  function invalidate() {
    currentResult.current = undefined
    setResult(undefined)
    setError(undefined)
    setStatus('')
  }

  function update(next: Row[]) {
    invalidate()
    setRows(next)
    onWorkChange?.(next.some(row => !!(row.text || row.label || row.limit)))
  }

  function showCapacity(failure: CountCapacityError) {
    invalidate()
    setError(failure)
    setStatus(capacityMessages[failure.area])
  }

  function editInput(
    row: Row, index: number, input: HTMLInputElement | HTMLTextAreaElement, field: keyof Entry,
  ) {
    const previous = field === 'text' ? normalizeLinebreaks(row.text) : row[field]
    if (!permitted()) {
      input.value = previous
      return
    }
    try {
      let value = input.value
      if (field === 'text') {
        const others = rows.reduce((total, item) => total + (item.id === row.id ? 0 : item.text.length), 0)
        checkTextSize(others + value.length, index)
        value = updateText(row.text, value)
        checkTextSize(others + value.length, index)
      } else if (field === 'limit') boundedLimit(value, index)
      update(rows.map(item => item.id === row.id ? { ...item, [field]: value } : item))
    } catch (failure) {
      if (!(failure instanceof CountCapacityError)) throw failure
      input.value = previous
      showCapacity(failure)
    }
  }

  function run() {
    if (!permitted()) return
    invalidate()
    try {
      const next = measure(rows, unit, includeLines)
      if (!permitted()) return
      currentResult.current = next
      setResult(next)
      setStatus('計測しました。')
      onWorkChange?.(true)
    } catch (failure) {
      if (!permitted()) return
      if (failure instanceof CountCapacityError) showCapacity(failure)
      else if (failure instanceof CountError) {
        setError(failure)
        setStatus(errors[failure.code])
      } else setStatus('計測できませんでした。原稿量を減らして再試行してください。')
    }
  }

  async function copy() {
    if (!result || pending.current || !permitted()) return
    const isCurrent = () => mounted.current && currentResult.current === result && permitted()
    pending.current = true
    setCopying(true)
    setStatus('')
    try {
      const outcome = await copyCurrent(formatResult(result), isCurrent, () => navigator.clipboard)
      if (isCurrent()) setStatus(outcome === 'copied' ? 'コピーしました。' :
        'コピーできません。表示中の結果を選択して手動でコピーしてください。')
    } finally {
      pending.current = false
      if (mounted.current) setCopying(false)
    }
  }

  return <div>
    <p class="muted">本文と結果はこの画面内で扱います。送信・保存は行いません。</p>
    <p class="muted">原稿は最大{COUNT_CAPACITY.rows}欄。本文の合計はUTF-16で
      {COUNT_CAPACITY.textUnits.toLocaleString('ja-JP')}コード単位まで（改行の計測設定にかかわらず元本文で判定）。
      上限は最大{COUNT_CAPACITY.limitDigits}桁です。</p>
    <div class="counter-settings">
      <label>数え方
        <select value={unit} onChange={event => {
          if (!permitted()) return
          invalidate()
          setUnit(event.currentTarget.value === 'utf8_bytes' ? 'utf8_bytes' : 'unicode_scalar')
        }}>
          <option value="unicode_scalar">{unitLabels.unicode_scalar}</option>
          <option value="utf8_bytes">{unitLabels.utf8_bytes}</option>
        </select>
      </label>
      <label class="check"><input type="checkbox" checked={includeLines} onChange={event => {
        if (!permitted()) return
        invalidate()
        setIncludeLines(event.currentTarget.checked)
      }} />改行を数える</label>
    </div>
    {rows.map((row, index) => {
      const textError = error?.row === index && (error instanceof CountCapacityError ? error.area === 'text' : error.code === 'E_TEXT')
      const limitError = error?.row === index && (error instanceof CountCapacityError ? error.area === 'limit' : error.code === 'E_LIMIT')
      const measured = result?.rows[index]
      return <fieldset key={row.id} class="entry">
        <legend>原稿欄 {index + 1}</legend>
        <div class="entry-settings">
          <label>ラベル（任意）
            <input id={`${formId}-label-${row.id}`} value={row.label} autoComplete="off"
              onInput={event => editInput(row, index, event.currentTarget, 'label')} />
          </label>
          <label>上限（任意）
            <input value={row.limit} inputMode="numeric" autoComplete="off"
              aria-invalid={limitError || undefined} aria-describedby={limitError ? `${formId}-status` : undefined}
              onInput={event => editInput(row, index, event.currentTarget, 'limit')} />
          </label>
        </div>
        <label>本文
          <textarea id={`${formId}-text-${row.id}`} rows={4} value={normalizeLinebreaks(row.text)}
            autoComplete="off" aria-invalid={textError || undefined}
            aria-describedby={textError ? `${formId}-status` : undefined}
            onInput={event => editInput(row, index, event.currentTarget, 'text')}
            onPaste={event => {
              if (!event.clipboardData || !permitted()) return
              event.preventDefault()
              const input = event.currentTarget
              const { selectionStart, selectionEnd } = input
              const pasted = event.clipboardData.getData('text/plain')
              try {
                const others = rows.reduce((total, item) => total + (item.id === row.id ? 0 : item.text.length), 0)
                checkTextSize(others + pasted.length, index)
                const raw = replaceTextRange(row.text, selectionStart, selectionEnd, pasted)
                checkTextSize(others + raw.length, index)
                input.value = normalizeLinebreaks(raw)
                const cursor = selectionStart + normalizeLinebreaks(pasted).length
                input.setSelectionRange(cursor, cursor)
                update(rows.map(item => item.id === row.id ? { ...item, text: raw } : item))
              } catch (failure) {
                if (!(failure instanceof CountCapacityError)) throw failure
                showCapacity(failure)
              }
            }} />
        </label>
        {measured && <p class={measured.excess && measured.excess > 0n ? 'exceeded' : ''}>
          実測 {measured.length} ／ 残り {measured.remaining?.toString() ?? '—'} ／ 超過 {measured.excess?.toString() ?? '—'}
        </p>}
        {rows.length > 1 && <button type="button" class="subtle" onClick={() => {
          if (!permitted()) return
          focusLabel.current = rows[index + 1]?.id ?? rows[index - 1]?.id
          update(rows.filter(item => item.id !== row.id))
        }}>原稿欄 {index + 1} を削除</button>}
      </fieldset>
    })}
    <div class="actions">
      <button type="button" onClick={() => {
        if (!permitted()) return
        if (rows.length >= COUNT_CAPACITY.rows) {
          showCapacity(new CountCapacityError('rows'))
          return
        }
        const id = nextId.current++
        focusLabel.current = id
        update([...rows, blank(id)])
      }}>原稿欄を追加</button>
      <button type="button" class="primary" onClick={run}>計測</button>
      <button type="button" disabled={!result || copying} onClick={() => void copy()}>結果をコピー</button>
      <button type="button" class="subtle" onClick={() => {
        if (!permitted()) return
        focusFirst.current = true
        update([blank(0)])
        setUnit('unicode_scalar')
        setIncludeLines(true)
      }}>クリア</button>
    </div>
    {result && <section class="result" aria-label="計測結果">
      <pre>{formatResult(result)}</pre>
    </section>}
    <p class={error ? 'status error' : 'status'} id={`${formId}-status`} role="status">
      {error && <strong>{error instanceof CountCapacityError ? error.message : error.code} </strong>}{status}
    </p>
  </div>
}

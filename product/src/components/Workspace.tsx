import { useEffect, useRef, useState } from 'preact/hooks'
import { Counter } from './Counter.tsx'
import {
  emptyPanel, initialPlacement, movePlacement, PanelError, resizePlacement, type Placement,
} from '../lib/layout.ts'
import type { Channel } from '../lib/release.ts'
import { PublicationGate, type Availability } from '../lib/state.ts'
import { loadPanel, savePanel, type PanelRead } from '../lib/storage.ts'
import { categoryPath, matchesTool, panelItemPath, tool, toolPath } from '../lib/tool.ts'

type Page = 'home' | 'catalog' | 'tool' | 'panel'
type Confirmation = 'remove' | 'reset' | 'recover'
type Change = 'add' | 'arrange' | Confirmation | 'initialize'
const labels: Record<Availability, string> = {
  initial: '利用可否を確認しています。',
  allowed: '',
  stopped: 'このツールの提供を停止しています。',
  expired: '利用許可の期限が切れました。',
  failed: '利用可否を確認できません。接続を確認して再読み込みしてください。',
}
const isDestructive = (action: Change) => action === 'remove' || action === 'reset' || action === 'recover'

interface Props {
  page: Page
  channel: Channel
  includesTool: boolean
  category?: boolean
}

export function Workspace({ page, channel, includesTool, category = false }: Props) {
  const [view, setView] = useState({ status: 'initial' as Availability, epoch: 0 })
  const latest = useRef(view)
  const gate = useRef<PublicationGate>()
  const seen = useRef(false)
  const [loaded, setLoaded] = useState(false)
  const [storage, setStorage] = useState<PanelRead>({ kind: 'unavailable' })
  const [pending, setPending] = useState<{ action: Change; placements: Placement[] }>()
  const [busy, setBusy] = useState(false)
  const saving = useRef(false)
  const [conflict, setConflict] = useState(false)
  const [notice, setNotice] = useState('')
  const [query, setQuery] = useState('')
  const [editing, setEditing] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [workVersion, setWorkVersion] = useState(0)
  const [confirmation, setConfirmation] = useState<Confirmation>()
  const hasWork = useRef(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const confirmFrom = useRef<HTMLElement | null>(null)
  const addButton = useRef<HTMLButtonElement>(null)
  const editButton = useRef<HTMLButtonElement>(null)
  const drag = useRef<'move' | 'resize'>()

  const allowed = includesTool && view.status === 'allowed'
  const panel = storage.kind === 'ready' ? storage.panel : emptyPanel()
  const offersInitial = includesTool && page === 'panel' && allowed
  const shown = pending?.placements ?? (loaded && storage.kind === 'ready' && !panel.generation && offersInitial
    ? [initialPlacement()] : panel.placements)
  const placement = shown[0]

  useEffect(() => {
    if (!includesTool) return
    const watcher = new PublicationGate(channel, () => {
      const status = watcher.status()
      const previous = latest.current
      const closes = previous.status === 'allowed' && status !== 'allowed'
      if (closes) {
        hasWork.current = false
        setExpanded(false)
        setNotice('')
      }
      if (status !== previous.status) {
        latest.current = { status, epoch: previous.epoch + Number(closes) }
        setView(latest.current)
      }
    })
    gate.current = watcher
    const stop = watcher.watch()
    return () => {
      gate.current = undefined
      stop()
    }
  }, [channel, includesTool])

  useEffect(() => {
    if (page === 'home') return
    let active = true
    void loadPanel(channel).then(value => {
      if (!active) return
      setStorage(value)
      setLoaded(true)
    })
    return () => { active = false }
  }, [page, channel])

  useEffect(() => {
    if (confirmation && dialog.current && !dialog.current.open) dialog.current.showModal()
  }, [confirmation])

  function permitted() {
    const status = gate.current?.status()
    return status === 'allowed' && latest.current.epoch === view.epoch
  }

  function discardWork() {
    hasWork.current = false
    setExpanded(false)
    setWorkVersion(version => version + 1)
  }

  async function change(action: Change, placements: Placement[], retry = false) {
    if (saving.current || !loaded || conflict || (pending && !retry)) return
    const authorize = () => placements.length === 0 || permitted()
    if (!authorize()) return
    const recover = action === 'recover'
    if ((storage.kind === 'damaged') !== recover || storage.kind === 'unknown') return

    saving.current = true
    setBusy(true)
    setNotice('')
    let snapshot: PanelRead = storage
    try {
      if (snapshot.kind === 'unavailable') {
        snapshot = await loadPanel(channel)
        if (snapshot.kind === 'unavailable') throw new Error('Panel storage is unavailable')
        // A session-only change did not observe an existing record. Never replace it on retry.
        if (snapshot.kind !== 'ready' || snapshot.panel.generation !== 0) throw new PanelError('conflict')
        setStorage(snapshot)
      }
      const next = await savePanel(channel, snapshot.revision, placements, authorize, recover)
      setStorage({ kind: 'ready', panel: next, revision: { ...snapshot.revision, generation: next.generation } })
      setPending(undefined)
      if (action !== 'initialize' && authorize()) {
        setNotice(isDestructive(action) ? '対象の配置の消去を確認しました。' : 'パネルの配置を保存しました。')
      }
      if (isDestructive(action) && !retry) discardWork()
    } catch (error) {
      if (error instanceof PanelError && error.code === 'conflict') {
        setConflict(true)
        setNotice('別のタブで配置または保存領域が更新されました。再読み込みしてください。現在の未保存入力は失われます。')
      } else if (error instanceof PanelError && error.code === 'scope') {
        setConflict(true)
        setNotice('保存対象の範囲を確認できません。変更を保存せず、残存範囲も不明です。障害解消後に再読み込みしてください。')
      } else if (error instanceof PanelError && error.code === 'permission' && !isDestructive(action)) {
        setNotice('利用許可が失効したため、配置の変更は保存されていません。')
      } else {
        const draft = isDestructive(action) && (!authorize() || recover) ? [] : placements
        setPending({ action, placements: draft })
        if (isDestructive(action) && !retry) discardWork()
      }
    } finally {
      saving.current = false
      setBusy(false)
    }
  }

  useEffect(() => {
    if (page !== 'panel' || !loaded || storage.kind !== 'ready' || panel.generation || seen.current ||
        !includesTool || (view.status !== 'allowed' && view.status !== 'stopped')) return
    seen.current = true
    void change('initialize', offersInitial ? [initialPlacement()] : [])
  }, [page, loaded, storage, panel.generation, includesTool, view.status, offersInitial])

  function add() {
    if (!permitted()) return
    if (placement) {
      setNotice('このツールはすでにマイパネルにあります。')
      return
    }
    void change('add', [initialPlacement()])
  }

  function ask(action: Confirmation, trigger: HTMLElement) {
    confirmFrom.current = trigger
    setConfirmation(action)
  }

  function closeConfirmation(committed: boolean) {
    dialog.current?.close()
    setConfirmation(undefined)
    if (!committed) confirmFrom.current?.focus()
    else (addButton.current ?? editButton.current)?.focus()
  }

  const editable = loaded && !busy && !pending && !conflict && storage.kind !== 'unknown' && storage.kind !== 'damaged'
  const showTool = allowed && matchesTool(query)
  const width = placement?.width === 2 ? 'wide' : placement?.column === 2 ? 'right' : ''
  const move = () => {
    if (editing && allowed && placement && placement.width === 1) void change('arrange', [movePlacement(placement)])
  }
  const resize = () => {
    if (editing && allowed && placement) void change('arrange', [resizePlacement(placement)])
  }

  const addControl = (label: string) => <button type="button" disabled={!editable}
    ref={page === 'panel' ? addButton : undefined} onClick={add}>{label}</button>

  function catalogCard() {
    return <article class="card tool-card">
      <div>
        <p class="muted"><a href={categoryPath}>{tool.categoryLabel}</a></p>
        <h2><a href={toolPath}>{tool.name}</a></h2>
        <p>{tool.description}</p>
      </div>
      {page === 'catalog' && <div class="actions">
        {addControl('マイパネルに追加')}
        {placement && <a href={panelItemPath}>マイパネルの配置を開く</a>}
      </div>}
    </article>
  }

  return <>
    {page === 'home' && showTool && <section aria-label="使えるツール">{catalogCard()}</section>}
    {page === 'catalog' && <>
      <div class="actions catalog-nav" aria-label="カテゴリ">
        <a href="/catalog/" aria-current={!category ? 'page' : undefined}>すべて</a>
        {allowed && <a href={categoryPath} aria-current={category ? 'page' : undefined}>{tool.categoryLabel}</a>}
      </div>
      <label class="search">ツールを検索
        <input type="search" value={query} onInput={event => setQuery(event.currentTarget.value)} />
      </label>
      <p role="status">{showTool ? '1件のツール' : '0件のツール'}</p>
      {showTool ? catalogCard() : <p>該当するツールがありません。</p>}
    </>}
    {page === 'tool' && (allowed ? <>
      <section class="card">
        <Counter key={view.epoch} permitted={permitted} />
      </section>
      <div class="actions">
        {addControl('マイパネルに追加')}
        {placement && <a href={panelItemPath}>マイパネルの配置を開く</a>}
      </div>
    </> : <p role="status" class="card">{includesTool ? labels[view.status] : '利用できません。'}</p>)}
    {page === 'panel' && <>
      <div class="actions">
        <button type="button" ref={editButton} aria-pressed={editing} disabled={!loaded || busy}
          onClick={() => { drag.current = undefined; setEditing(!editing) }}>
          {editing ? '編集を終了' : '配置を編集'}
        </button>
        {allowed && addControl(`${tool.name}を追加`)}
        <a href="/catalog/">カタログを開く</a>
      </div>
      {editing && editable && <button type="button" class="subtle"
        onClick={event => ask('reset', event.currentTarget)}>パネルを初期化</button>}
      {!loaded && <p role="status">配置を読み込んでいます。</p>}
      {loaded && !placement && <p class="card">配置は空です。カタログから使えるツールを追加できます。</p>}
      {placement && <div class="panel-grid">
        <article class={`card widget ${expanded ? 'wide' : width}`} id={tool.slug} tabIndex={-1}>
          <div class="widget-heading">
            <h2>{tool.name}</h2>
            {allowed && <button type="button" aria-expanded={expanded} onClick={() => {
              if (permitted()) setExpanded(!expanded)
            }}>{expanded ? '元の表示に戻す' : '拡大'}</button>}
          </div>
          {editing && <div class="actions edit-controls">
            <button type="button" disabled={!editable || !allowed || placement.width === 2 || expanded} draggable={editable && allowed && placement.width === 1 && !expanded}
              onClick={move} onDragStart={event => {
                drag.current = 'move'
                event.dataTransfer?.setData('text/plain', 'move')
              }} onDragEnd={() => { drag.current = undefined }}>
              {placement.column === 1 ? '右へ移動' : '左へ移動'}
            </button>
            <button type="button" disabled={!editable || !allowed || expanded} draggable={editable && allowed && !expanded}
              onClick={resize} onDragStart={event => {
                drag.current = 'resize'
                event.dataTransfer?.setData('text/plain', 'resize')
              }} onDragEnd={() => { drag.current = undefined }}>
              {placement.width === 1 ? '全幅にする' : '半幅にする'}
            </button>
            <button type="button" disabled={!editable} onClick={event => ask('remove', event.currentTarget)}>配置を削除</button>
          </div>}
          {allowed ? <Counter key={`${view.epoch}-${workVersion}`} permitted={permitted}
            onWorkChange={value => { hasWork.current = value }} /> : <p role="status">{includesTool ? labels[view.status] : labels.stopped}</p>}
        </article>
        {editing && editable && allowed && !expanded && <div class="layout-dropzones">
          {placement.width === 1 && <div onDragOver={event => {
            if (drag.current === 'move') event.preventDefault()
          }} onDrop={event => {
            if (drag.current !== 'move') return
            event.preventDefault()
            drag.current = undefined
            move()
          }}>{placement.column === 1 ? '右' : '左'}にドロップして移動</div>}
          <div onDragOver={event => {
            if (drag.current === 'resize') event.preventDefault()
          }} onDrop={event => {
            if (drag.current !== 'resize') return
            event.preventDefault()
            drag.current = undefined
            resize()
          }}>ドロップして{placement.width === 1 ? '全幅' : '半幅'}に変更</div>
        </div>}
      </div>}
    </>}
    {page !== 'home' && (storage.kind === 'unknown' || storage.kind === 'damaged' || storage.kind === 'unavailable') &&
      <div class="card">
        <p role="status">{storage.kind === 'unknown'
          ? '保存形式を確認できません。残存範囲が不明のため変更していません。障害解消後に再読み込みしてください。'
          : storage.kind === 'damaged' ? 'パネルの配置が破損しています。確認後に配置だけを初期化できます。'
          : '配置の保存領域を利用できません。この画面内の変更は再訪時に復元されません。'}</p>
        {storage.kind === 'damaged' && page === 'panel' && <button type="button" disabled={busy || !!pending || conflict}
          onClick={event => ask('recover', event.currentTarget)}>破損した配置を初期化</button>}
        {storage.kind === 'damaged' && page !== 'panel' && <a href="/panel/">マイパネルで配置を確認</a>}
      </div>}
    {pending && <div class="card">
      <p role="status">{isDestructive(pending.action)
        ? '保存領域からの消去を確認できませんでした。以前の配置が残っている可能性があります。'
        : '配置を保存できませんでした。この画面内だけに反映しています。'}</p>
      <button type="button" disabled={busy || conflict || (!isDestructive(pending.action) && pending.placements.length > 0 && !allowed)}
        onClick={() => {
          const { action, placements } = pending
          const desired = action === 'reset' || action === 'recover'
            ? (permitted() ? [initialPlacement()] : [])
            : placements
          void change(action, desired, true)
        }}>{isDestructive(pending.action) ? '保存領域の消去を再試行' : '配置の保存を再試行'}</button>
    </div>}
    {conflict && <button type="button" onClick={() => window.location.reload()}>保存状態を再読み込み</button>}
    <p class="status" role="status">{notice}</p>
    <dialog ref={dialog} aria-labelledby="confirmation-title" onCancel={event => {
      event.preventDefault()
      closeConfirmation(false)
    }}>
      <h2 id="confirmation-title">{confirmation === 'remove' ? '配置を削除しますか？' : '配置を初期化しますか？'}</h2>
      <p>{confirmation === 'remove' ? 'このウィジェットの配置を削除します。' :
        'このマイパネルの配置だけを初期化します。'}
        {hasWork.current ? 'ウィジェット内の入力と結果も消去されます。' : ''}
      </p>
      <div class="actions">
        <button type="button" autofocus onClick={() => closeConfirmation(false)}>取消</button>
        <button type="button" class="primary" onClick={() => {
          const action = confirmation
          if (!action) return
          closeConfirmation(true)
          const resetTo = action !== 'remove' && permitted() ? [initialPlacement()] : []
          void change(action, resetTo)
        }}>{confirmation === 'remove' ? '削除を確定' : '初期化を確定'}</button>
      </div>
    </dialog>
  </>
}

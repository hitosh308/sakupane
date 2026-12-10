import { useEffect, useRef, useState } from 'preact/hooks'
import { PublicationGate } from '../lib/state'
import { empty, erase, pendingHealth, pendingKeys, placements, read, save, savedValue, storageConflict, unknownPending, validLayout, write,
  type Placement, type Saved, type Snapshot, type Surface } from '../lib/storage'
import { erasePath, panelTool, persistent, toolById, toolPath, tools, type Tool } from '../lib/tools'
import { BlobTool, Counter, Editor } from './Tools'

interface Props { version: string; page: 'catalog' | 'panel' | 'tool' | 'erase'; id?: string }
interface Removal { action: 'erase' | 'remove' | 'reset'; id?: string }

export function App({ version, page, id }: Props) {
  const [render, setRender] = useState(0)
  const gate = useRef<PublicationGate>()
  const epochs = useRef(new Map<string, number>())
  const pendingWrite = useRef<{ tool: string; controller: AbortController }>()
  const copyPending = useRef(false)
  const drafts = useRef(new Map<string, Saved>())
  const permissions = useRef(new Map<string, boolean>())
  gate.current ??= new PublicationGate(version, () => {
    for (const tool of tools) {
      const enabled = gate.current?.status(tool.id) === 'allowed'
      if (!enabled && permissions.current.get(tool.id)) {
        epochs.current.set(tool.id, (epochs.current.get(tool.id) ?? 0) + 1)
      }
      permissions.current.set(tool.id, enabled)
    }
    const pending = pendingWrite.current
    if (pending && !permissions.current.get(pending.tool)) pending.controller.abort()
    setRender(value => value + 1)
  })
  const status = (tool: string) => gate.current!.status(tool)
  const allowed = (tool: string) => status(tool) === 'allowed'
  const [snapshot, setSnapshot] = useState(empty)
  const [loaded, setLoaded] = useState(false)
  const [storageError, setStorageError] = useState('')
  const [restoreError, setRestoreError] = useState('')
  const checkedEpochs = useRef(new Map<string, number>())
  const needsStorageCheck = (tool: string) => (epochs.current.get(tool) ?? 0) !== (checkedEpochs.current.get(tool) ?? 0)
  const [notice, setNotice] = useState<{ text: string; permitted?: () => boolean }>()
  const [edit, setEdit] = useState(false)
  const [expanded, setExpanded] = useState<string>()
  const [running, setRunning] = useState(false)
  const [confirm, setConfirm] = useState<Removal>()
  const [failed, setFailed] = useState<Removal>()
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState('')
  const clears = useRef(new Map<string, number>())
  const drag = useRef<{ id: string; resize: boolean }>()
  const writing = useRef(false)
  const [writePending, setWritePending] = useState(false)
  const busy = useRef(false)
  const previousFocus = useRef<HTMLElement>()
  const confirmation = useRef<HTMLButtonElement>(null)
  const editControl = useRef<HTMLButtonElement>(null)
  const retryControl = useRef<HTMLButtonElement>(null)
  const [returnFocus, setReturnFocus] = useState<{ id?: string; retry?: boolean }>()
  const surface: Surface = page === 'panel' ? 'P' : 'I'

  useEffect(() => {
    const discardDrafts = () => drafts.current.clear()
    window.addEventListener('pagehide', discardDrafts)
    const unwatch = gate.current!.watch()
    return () => {
      window.removeEventListener('pagehide', discardDrafts)
      discardDrafts()
      unwatch()
    }
  }, [])
  useEffect(() => {
    let active = true
    read().then(state => { if (active) setSnapshot(state) }, (error: unknown) => {
      if (active) setStorageError(error instanceof Error && error.message === unknownPending
        ? unknownPending : '保存領域を利用できません')
    }).finally(() => { if (active) setLoaded(true) })
    return () => { active = false }
  }, [])
  useEffect(() => {
    if (!loaded || writePending || restoreError || storageError === unknownPending ||
        (page !== 'tool' && page !== 'panel')) return
    const targets = tools.filter(tool => (page === 'panel' || tool.id === id) &&
      persistent(tool.id) && allowed(tool.id) && needsStorageCheck(tool.id))
      .map(tool => ({ id: tool.id, epoch: epochs.current.get(tool.id)! }))
    if (!targets.length) return

    let active = true
    const stillAllowed = () => active && !writing.current
      ? targets.filter(target => allowed(target.id) && epochs.current.get(target.id) === target.epoch)
      : []
    void read().then(current => {
      const checked = stillAllowed()
      if (!checked.length) return
      if (pendingHealth(current) === 'unknown') throw new Error(unknownPending)
      // An app write advances the generation, but site-data removal can restart it.
      if (current.generation !== snapshot.generation || JSON.stringify(current) !== JSON.stringify(snapshot)) {
        throw new Error(storageConflict)
      }
      for (const target of checked) checkedEpochs.current.set(target.id, target.epoch)
      setRender(value => value + 1)
    }).catch((error: unknown) => {
      if (!stillAllowed().length) return
      const message = error instanceof Error ? error.message : ''
      setRestoreError(message === storageConflict || message === unknownPending ? message
        : '保存状態を確認できません。再読込すると未保存入力は失われます')
    })
    return () => { active = false }
  }, [render, loaded, snapshot, writePending, restoreError, storageError])
  useEffect(() => { if (confirm) confirmation.current?.focus() }, [confirm])
  useEffect(() => {
    if (!returnFocus) return
    const target = returnFocus.retry ? retryControl.current
      : returnFocus.id ? document.getElementById(returnFocus.id) : editControl.current
    const focusTarget = target ?? editControl.current
    focusTarget?.focus()
  }, [returnFocus])

  const initial = () => placements(tools.filter(tool => tool.initial && panelTool(tool) && allowed(tool.id)).map(tool => tool.id))
  const valid = validLayout(snapshot.layout)
  const items = (valid ? snapshot.layout?.items : undefined) ?? initial()
  const selected = id && toolById.get(id)
  const canVerify = status('') === 'stopped'
  const busyWithBlob = (active: boolean) => { busy.current = active; setRunning(active) }

  async function change(update: (state: Snapshot) => void, success: string,
    removal?: Removal, permission?: { tool: string; check: () => boolean }) {
    if (writing.current || !loaded || (permission && !permission.check())) return
    writing.current = true
    setWritePending(true)
    setNotice(undefined)
    const controller = permission && new AbortController()
    if (permission && controller) pendingWrite.current = { tool: permission.tool, controller }
    try {
      const next = await write(snapshot.generation, update,
        permission && controller ? { check: permission.check, signal: controller.signal } : undefined)
      setSnapshot(next)
      if (removal) setFailed(undefined)
      // Keep the actual completed snapshot even if this operation's permit was revoked.
      if (!permission || permission.check()) setNotice({ text: success, permitted: permission?.check })
      return true
    } catch (error) {
      if (removal) setFailed(removal)
      if (!permission || permission.check()) {
        const cause = error instanceof Error ? error.message : '保存処理に失敗しました'
        const result = removal ? '対象の保存内容が残っている可能性があります（残存不明）。' : '未保存です。'
        setNotice({ text: cause + (cause.endsWith('。') ? '' : '。') + result, permitted: permission?.check })
      }
      return false
    } finally {
      pendingWrite.current = undefined
      writing.current = false
      setWritePending(false)
    }
  }

  useEffect(() => {
    if (!loaded || !canVerify || snapshot.layout !== null || storageError || page !== 'panel' ||
        pendingHealth(snapshot) === 'unknown') return
    void change(state => { state.layout = { version: 1, items: initial() } }, '初期配置を保存しました')
  }, [loaded, render, snapshot.layout])

  function setItems(next: Placement[], guard?: string) {
    if (!valid || !validLayout({ version: 1, items: next })) return
    void change(state => {
      if (guard && !allowed(guard)) throw new Error('提供を確認できません')
      state.layout = { version: 1, items: next }
    }, '配置を保存しました', undefined, guard ? { tool: guard, check: () => allowed(guard) } : undefined)
  }

  function add(tool: Tool) {
    if (!allowed(tool.id) || !panelTool(tool) || !valid) return
    if (items.some(item => item.id === tool.id)) {
      setNotice({ text: '配置済みです' })
      if (page === 'panel') document.getElementById(tool.id)?.focus()
      return
    }
    if (items.length >= 30) { setNotice({ text: '最大30件です' }); return }
    setItems([...items, { id: tool.id, size: 1 }], tool.id)
  }

  function move(id: string, to: number) {
    if (!edit || busy.current) return
    const from = items.findIndex(item => item.id === id)
    if (from < 0 || to < 0 || to >= items.length || from === to) return
    const next = items.slice()
    next.splice(to, 0, ...next.splice(from, 1))
    setItems(next)
  }

  function resize(id: string, size: 1 | 2) {
    if (edit && !busy.current) setItems(items.map(item => item.id === id ? { id, size } : item))
  }

  function ask(removal: Removal) {
    if (busy.current && (removal.action === 'reset' || removal.id === 'poc-blob')) return
    previousFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : undefined
    setConfirm(removal)
  }

  function closeConfirm() {
    setConfirm(undefined)
    if (previousFocus.current?.isConnected) previousFocus.current.focus()
    else editControl.current?.focus()
  }

  async function remove(removal: Removal) {
    if (writing.current || (busy.current && (removal.action === 'reset' || removal.id === 'poc-blob'))) {
      closeConfirm()
      return
    }
    setConfirm(undefined)
    const index = items.findIndex(item => item.id === removal.id)
    const nextFocus = index < 0 ? undefined : (items[index + 1] ?? items[index - 1])?.id
    const success = await change(state => {
      if (removal.action === 'reset') {
        for (const id of tools.map(tool => tool.id)) erase(state, 'P', id)
        state.layout = { version: 1, items: initial() }
      } else if (removal.id) {
        erase(state, surface, removal.id)
        if (removal.action === 'remove' && validLayout(state.layout)) {
          state.layout = {
            version: 1,
            items: (state.layout?.items ?? initial()).filter(item => item.id !== removal.id),
          }
        }
      }
    }, '消去しました', removal)
    if (success) {
      if (removal.id) {
        const target = removal.id
        drafts.current.delete(target)
        clears.current.set(target, (clears.current.get(target) ?? 0) + 1)
        if (removal.action === 'remove' && expanded === target) setExpanded(undefined)
      } else {
        drafts.current.clear()
        for (const tool of tools) clears.current.set(tool.id, (clears.current.get(tool.id) ?? 0) + 1)
        setExpanded(undefined)
      }
      setReturnFocus({ id: removal.action === 'remove' ? nextFocus
        : removal.action === 'erase' ? 'erase-' + removal.id : 'panel-reset' })
    } else {
      setReturnFocus({ retry: true })
    }
  }

  function card(tool: Tool, item?: Placement, index = 0) {
    const enabled = page !== 'erase' && allowed(tool.id)
    const epoch = epochs.current.get(tool.id) ?? 0
    const clearEpoch = clears.current.get(tool.id) ?? 0
    const key = tool.id + ':' + epoch + ':' + clearEpoch
    const permit = () => allowed(tool.id) && (epochs.current.get(tool.id) ?? 0) === epoch &&
      (clears.current.get(tool.id) ?? 0) === clearEpoch
    let content
    if (enabled && tool.kind === 'count') content = <Counter key={key} allowed={permit} copyPending={copyPending} />
    if (enabled && tool.kind === 'blob') content = <BlobTool key={key} allowed={permit} busy={busyWithBlob} />
    if (enabled && persistent(tool.id) && loaded && !restoreError && storageError !== unknownPending) {
      if (needsStorageCheck(tool.id)) content = <p role="status">保存状態を確認しています。</p>
      else {
        try {
          content = <Editor key={key} id={tool.id} initial={savedValue(snapshot, surface, tool.id)}
            remembered={drafts.current.get(tool.id)} remember={entry => drafts.current.set(tool.id, entry)}
            allowed={permit} save={entry => void change(state => save(state, surface, tool.id, entry),
              '保存しました', undefined, { tool: tool.id, check: permit })} />
        } catch { content = <p role="alert">保存形式が破損または未対応です。明示消去を選択できます。</p> }
      }
    }
    const large = expanded === tool.id
    return <section key={tool.id} id={tool.id} aria-label={tool.name} tabIndex={-1}
      class={item ? 'card size-' + item.size + (large ? ' expanded' : '') : 'card'}
      data-position={item ? index : undefined} data-size={item?.size}
      onDragOver={e => { if (drag.current && !busy.current) e.preventDefault() }}
      onDrop={e => {
        e.preventDefault()
        const source = drag.current
        drag.current = undefined
        if (!source || source.resize) return
        move(source.id, index)
      }}>
      <h2>{tool.name}</h2>
      {!enabled && <p role="status">利用不可（{page === 'erase' ? '消去専用' : status(tool.id)}）</p>}
      {item && edit && <div class="actions layout-actions">
        <button draggable={!running} onDragStart={e => {
          drag.current = { id: tool.id, resize: false }
          e.dataTransfer?.setData('text/plain', tool.id)
        }} onDragEnd={() => { drag.current = undefined }} disabled={running} aria-label="移動ハンドル、前へ"
          onClick={() => move(tool.id, index - 1)}>前へ</button>
        <button disabled={running} onClick={() => move(tool.id, index + 1)}>後へ</button>
        <button draggable={!running} onDragStart={e => {
          drag.current = { id: tool.id, resize: true }
          e.dataTransfer?.setData('text/plain', tool.id)
        }} onDragEnd={() => { drag.current = undefined }} disabled={running}
          onClick={() => resize(tool.id, item.size === 1 ? 2 : 1)}>幅を変更</button>
        <span class="drop-size" onDragOver={e => { if (drag.current?.resize) e.preventDefault() }}
          onDrop={e => {
            e.preventDefault()
            e.stopPropagation()
            if (drag.current?.resize && drag.current.id === tool.id) resize(tool.id, item.size === 1 ? 2 : 1)
            drag.current = undefined
          }}>幅変更のドロップ先</span>
        <button disabled={running && tool.kind === 'blob'} onClick={() => ask({ action: 'remove', id: tool.id })}>配置を削除</button>
      </div>}
      {content}
      {item && tool.kind !== 'dummy' && enabled && <button disabled={running} aria-expanded={large}
        onClick={() => { if (!busy.current && allowed(tool.id)) setExpanded(large ? undefined : tool.id) }}>
        {large ? '元の配置に戻る' : '拡大'}</button>}
      {persistent(tool.id) && <button id={'erase-' + tool.id} disabled={!loaded}
        onClick={() => ask({ action: 'erase', id: tool.id })}>この面の保存内容を消去</button>}
      {page === 'tool' && enabled && panelTool(tool) && <button onClick={() => add(tool)}>マイパネルに追加</button>}
    </section>
  }

  const listing = tools.filter(tool => allowed(tool.id) &&
    (page === 'catalog' ? !('excluded' in tool) : panelTool(tool)) &&
    (!category || tool.category === category) && tool.name.toLowerCase().includes(query.trim().toLowerCase()))

  return <>
    {page === 'panel' && <>
      <p>配置はこのブラウザ内に保存されます。同期されず、ブラウザデータの消去で失われます。</p>
      <div class="actions">
        <button ref={editControl} aria-pressed={edit} onClick={() => setEdit(!edit)}>{edit ? '編集を終了' : '配置を編集'}</button>
        <button id="panel-reset" disabled={running || !loaded} onClick={() => ask({ action: 'reset' })}>パネルを初期化</button>
      </div>
      {running && <p role="status">処理中は配置変更・拡大切替・初期化を制限します。</p>}
      {!valid && <p role="alert">配置の保存形式が不明です。明示初期化できます。</p>}
      {!items.length && <p>配置はありません。下の一覧から追加できます。</p>}
      <div class="grid">{items.map((item, i) => card(toolById.get(item.id)!, item, i))}</div>
      {pendingKeys(snapshot).filter(key => key.startsWith('P/') && toolById.has(key.slice(2))).map(key => {
        const target = key.slice(2)
        return <p key={key} role="alert">{toolById.get(target)?.name}の保存内容が残っている可能性があります。
          <button onClick={() => ask({ action: 'remove', id: target })}>残存消去を再試行</button></p>
      })}
    </>}
    {(page === 'panel' || page === 'catalog') && <>
      <h2>{page === 'panel' ? 'ツールを追加' : 'ツール一覧'}</h2>
      <label>検索<input type="search" value={query} onInput={e => setQuery(e.currentTarget.value)} /></label>
      <label>カテゴリ<select value={category} onChange={e => setCategory(e.currentTarget.value)}>
        {['', 'テキスト', '常設', 'ファイル', '配置'].map(label => <option key={label} value={label}>{label || 'すべて'}</option>)}
      </select></label>
      {listing.length === 0 ? <p>該当するツールはありません。</p> : <ul class="listing">
        {listing.map(tool => <li key={tool.id}><a href={toolPath(tool.id)}>{tool.name}</a>
          {panelTool(tool) && <button aria-label={tool.name + 'を追加'} onClick={() => add(tool)}>追加</button>}</li>)}
      </ul>}
    </>}
    {selected && card(selected)}
    {page === 'tool' && selected && persistent(selected.id) && <a href={erasePath(selected.id)}>消去専用ページ</a>}
    {storageError && <p role="alert">{storageError}</p>}
    {restoreError && <p role="alert">{restoreError}</p>}
    {pendingHealth(snapshot) === 'unknown' && <p role="alert">{unknownPending}</p>}
    {pendingHealth(snapshot) === 'recoverable' && <p role="status">残存情報に空の項目があります。対象を指定した消去は可能です。</p>}
    <p role="status">{(!notice?.permitted || notice.permitted()) && notice?.text}
      {notice?.text === '配置済みです' && page !== 'panel' && <a href="/panel/">マイパネルへ</a>}</p>
    {failed && <button ref={retryControl} onClick={() => ask(failed)}>消去を再試行</button>}
    {confirm && <section class="confirmation" role="alertdialog" aria-label="消去の確認">
      <p>{confirm.action === 'reset' ? 'パネルの配置と保存内容' : '対象の保存内容と未保存入力'}を消去します。</p>
      <button ref={confirmation} onClick={closeConfirm}>取消</button>
      <button onClick={() => void remove(confirm)}>消去を確定</button>
    </section>}
  </>
}

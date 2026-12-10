export const tools = [
  { id: 'poc-count', name: '文字数計測', category: 'テキスト', kind: 'count', initial: true },
  { id: 'poc-note', name: 'メモ', category: '常設', kind: 'note', initial: true },
  { id: 'poc-todo', name: 'ToDo', category: '常設', kind: 'todo', initial: false },
  { id: 'poc-blob', name: '疑似ファイル処理', category: 'ファイル', kind: 'blob', initial: true },
  ...Array.from({ length: 30 }, (_, n) => ({
    id: 'poc-dummy-' + (n + 1), name: '配置ダミー ' + (n + 1), category: '配置',
    kind: 'dummy', initial: n < 3,
  })),
  { id: 'poc-unpublished', name: '未公開', category: '配置', kind: 'dummy', initial: false, excluded: true },
  { id: 'poc-gated', name: '条件未通過', category: '配置', kind: 'dummy', initial: false, excluded: true },
  { id: 'poc-individual', name: '個別ページのみ', category: '配置', kind: 'dummy', initial: false, individual: true },
]

export const toolById = new Map(tools.map(tool => [tool.id, tool]))
export type Tool = (typeof tools)[number]
export const excluded = (tool: Tool) => 'excluded' in tool && tool.excluded
export const panelTool = (tool: Tool) => !excluded(tool) && !('individual' in tool)
export const persistent = (id: string) => id === 'poc-note' || id === 'poc-todo'
export const toolPath = (id: string) => '/tools/' + id + '/'
export const erasePath = (id: string) => '/erase/' + id + '/'

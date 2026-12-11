export const tool = {
  id: 'TOOL-TEXT-LENGTH',
  slug: 'text-length',
  category: 'text',
  categoryLabel: '文字・テキスト',
  name: '文字数・原稿上限チェック',
  description: '複数の原稿欄を別々に数え、掲載先ごとの上限まで残り何文字・何バイトかを確認する。',
  searchTerms: ['文字数カウント', '文字数制限', '原稿チェック', 'UTF-8バイト数'],
} as const

export const toolPath = `/tools/${tool.slug}/`
export const categoryPath = `/catalog/${tool.category}/`
export const panelItemPath = `/panel/#${tool.slug}`

export function matchesTool(query: string) {
  const search = query.trim().normalize('NFKC').toLowerCase()
  return [tool.name, tool.description, ...tool.searchTerms]
    .some(value => value.normalize('NFKC').toLowerCase().includes(search))
}

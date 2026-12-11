import { toolIncluded, type Channel } from './release.ts'
import { categoryPath, toolPath } from './tool.ts'

export const channel: Channel = import.meta.env.SAKUPANE_PREVIEW === '1' ? 'preview' : 'public'
const closed = import.meta.env.SAKUPANE_CLOSED === '1'
export const includesTool = !closed && toolIncluded(channel)
export const publicPaths = ['/', '/catalog/', ...(!closed && toolIncluded('public') ? [categoryPath, toolPath] : [])]

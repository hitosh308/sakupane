import { excluded, tools } from './tools'

declare const __POC_APP_VERSION__: string
export const appVersion = __POC_APP_VERSION__
export const stopped = new Set((import.meta.env.POC_STOP ?? '').split(','))
export const publicTools = tools.filter(tool => !excluded(tool) && !stopped.has(tool.id))

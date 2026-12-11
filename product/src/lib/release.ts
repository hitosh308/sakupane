import { tool } from './tool.ts'

export type Channel = 'public' | 'preview'
export const application = 'sakupane-v1'
export const publicationPath = '/publication.json'

// Only separately approved tool IDs belong in this list.
const publicTools: readonly string[] = []

export function toolIncluded(channel: Channel) {
  return channel === 'preview' || publicTools.includes(tool.id)
}

export interface Publication {
  format: 1
  channel: Channel
  revision: number
  apps: string[]
  allow: Record<string, boolean>
}

export function parsePublication(body: string, channel: Channel): Publication {
  const value = JSON.parse(body)
  if (
    !value || value.format !== 1 || value.channel !== channel ||
    !Number.isSafeInteger(value.revision) || value.revision < 1 ||
    !Array.isArray(value.apps) || !value.apps.every((app: unknown) => typeof app === 'string') ||
    !value.apps.includes(application) || !value.allow || typeof value.allow !== 'object' ||
    Array.isArray(value.allow) || !Object.values(value.allow).every(flag => typeof flag === 'boolean')
  ) throw new Error('Invalid publication state')
  return value
}

export function includesToolPermission(publication: Publication) {
  return toolIncluded(publication.channel) &&
    Object.hasOwn(publication.allow, tool.id) && publication.allow[tool.id] === true
}

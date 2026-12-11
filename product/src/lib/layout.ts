import { tool } from './tool.ts'

type Column = 1 | 2
type Width = 1 | 2
export interface Placement { id: typeof tool.id; column: Column; width: Width }
export interface PanelRevision { epoch: string; generation: number }
export interface Panel { version: 1; generation: number; placements: Placement[] }

export class PanelError extends Error {
  readonly code: 'scope' | 'layout' | 'conflict' | 'permission'

  constructor(code: PanelError['code']) {
    super(code)
    this.code = code
  }
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && Object.getPrototypeOf(value) === Object.prototype
}

export const emptyPanel = (): Panel => ({ version: 1, generation: 0, placements: [] })
export const initialPlacement = (): Placement => ({ id: tool.id, column: 1, width: 1 })

export function validPlacements(value: unknown): value is Placement[] {
  return Array.isArray(value) && value.length <= 1 && value.every(item =>
    record(item) && Object.keys(item).length === 3 && item.id === tool.id &&
    (item.column === 1 || item.column === 2) &&
    (item.width === 1 || (item.width === 2 && item.column === 1)))
}

export function readPanel(value: unknown): Panel {
  if (value === undefined) return emptyPanel()
  if (!record(value) || value.version !== 1 || Object.keys(value).length !== 3 ||
      !Object.hasOwn(value, 'placements') || typeof value.generation !== 'number' ||
      !Number.isSafeInteger(value.generation) || value.generation < 1) throw new PanelError('scope')
  if (!validPlacements(value.placements)) throw new PanelError('layout')
  return { version: 1, generation: value.generation, placements: value.placements }
}

export function nextPanel(
  raw: unknown, epoch: unknown, expected: PanelRevision, placements: Placement[], recover = false,
): Panel {
  if (epoch !== expected.epoch) throw new PanelError('conflict')
  let current: Panel
  try {
    current = readPanel(raw)
    if (recover) throw new PanelError('conflict')
  } catch (error) {
    if (!recover || !(error instanceof PanelError) || error.code !== 'layout') throw error
    // Only the dedicated panel layout key with a recognized version and generation is recoverable.
    const damaged = raw as { generation: number }
    current = { ...emptyPanel(), generation: damaged.generation }
  }
  if (current.generation !== expected.generation) throw new PanelError('conflict')
  const generation = current.generation + 1
  if (!validPlacements(placements) || !Number.isSafeInteger(generation)) throw new PanelError('scope')
  return { version: 1, generation, placements }
}

export function movePlacement(placement: Placement): Placement {
  return placement.width === 1 ? { ...placement, column: placement.column === 1 ? 2 : 1 } : placement
}

export function resizePlacement(placement: Placement): Placement {
  return { ...placement, column: 1, width: placement.width === 1 ? 2 : 1 }
}

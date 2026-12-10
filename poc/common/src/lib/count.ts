export interface Entry { label: string; text: string; limit: string }

export class CountError extends Error {
  constructor(code: 'E_TEXT' | 'E_LIMIT', readonly row: number) { super(code) }
}

export function measure(entries: Entry[], bytes = false, linebreaks = true) {
  const rows = entries.map(({ label, text, limit }, index) => {
    if (!text.isWellFormed()) throw new CountError('E_TEXT', index)
    const maximum = limit.trim() === '' ? null : Number(limit)
    if (maximum !== null && (!/^\d+$/.test(limit.trim()) || !Number.isSafeInteger(maximum))) {
      throw new CountError('E_LIMIT', index)
    }
    const normalized = text.replace(/\r\n?/g, '\n')
    const measured = linebreaks ? normalized : normalized.replace(/\n/g, '')
    const length = bytes ? new TextEncoder().encode(measured).length : Array.from(measured).length
    const remaining = maximum === null ? null : maximum - length
    return { label, length, remaining, excess: Math.max(0, -(remaining ?? 0)) }
  })
  return { rows, exceeded: rows.filter(row => row.excess > 0).map(row => row.label) }
}

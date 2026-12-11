export interface Entry { label: string; text: string; limit: string }
export type Unit = 'unicode_scalar' | 'utf8_bytes'

// Provisional bounds for synchronous work. Verify on the minimum target device before release.
export const COUNT_CAPACITY = { rows: 20, textUnits: 100_000, limitDigits: 32 } as const

export class CountCapacityError extends Error {
  readonly area: 'rows' | 'text' | 'limit'
  readonly row: number

  constructor(area: CountCapacityError['area'], row = -1) {
    super('E_RESOURCE')
    this.area = area
    this.row = row
  }
}

export function checkTextSize(units: number, row: number) {
  if (units > COUNT_CAPACITY.textUnits) throw new CountCapacityError('text', row)
}

export function boundedLimit(raw: string, row: number) {
  // Bound work on padded input as well as the integer passed to BigInt.
  if (raw.length > COUNT_CAPACITY.limitDigits * 2) throw new CountCapacityError('limit', row)
  const digits = raw.trim()
  if (digits.length > COUNT_CAPACITY.limitDigits) throw new CountCapacityError('limit', row)
  return digits
}

export class CountError extends Error {
  readonly row: number
  readonly code: 'E_TEXT' | 'E_LIMIT'

  constructor(code: CountError['code'], row: number) {
    super(code)
    this.code = code
    this.row = row
  }
}

export const normalizeLinebreaks = (text: string) => text.replace(/\r\n?/g, '\n')

export function measure(entries: readonly Entry[], unit: Unit, countLinebreak: boolean) {
  if (!entries.length) throw new RangeError('At least one entry is required')
  if (entries.length > COUNT_CAPACITY.rows) throw new CountCapacityError('rows')
  let total = 0
  for (const [row, entry] of entries.entries()) {
    total += entry.text.length
    checkTextSize(total, row)
    boundedLimit(entry.limit, row)
  }
  const rows = entries.map(({ label, text, limit }, index) => {
    if (!text.isWellFormed()) throw new CountError('E_TEXT', index)
    const digits = limit.trim()
    if (digits && !/^\d+$/.test(digits)) throw new CountError('E_LIMIT', index)
    const maximum = digits ? BigInt(digits) : null
    const normalized = normalizeLinebreaks(text)
    const measured = countLinebreak ? normalized : normalized.replace(/\n/g, '')
    let length = 0
    if (unit === 'utf8_bytes') length = new TextEncoder().encode(measured).length
    else {
      for (let index = 0; index < measured.length; index++) {
        const first = measured.charCodeAt(index)
        if (first >= 0xd800 && first <= 0xdbff) index++
        length++
      }
    }
    const remaining = maximum === null ? null : maximum - BigInt(length)
    return {
      label: label.trim() ? label : `原稿欄 ${index + 1}`,
      length,
      remaining,
      excess: remaining === null ? null : remaining < 0n ? -remaining : 0n,
    }
  })
  return { rows, exceeded: rows.filter(row => row.excess !== null && row.excess > 0n), unit, countLinebreak }
}

export type CountResult = ReturnType<typeof measure>
export const unitLabels = { unicode_scalar: 'Unicodeスカラー値', utf8_bytes: 'UTF-8バイト' }

export function formatResult(result: CountResult) {
  return [
    `${unitLabels[result.unit]}・改行を${result.countLinebreak ? '含める' : '除く'}`,
    ...result.rows.map(row => `${row.label}：${row.length} ／ 残り ${row.remaining ?? '—'} ／ 超過 ${row.excess ?? '—'}`),
    `上限を超えた欄：${result.exceeded.map(row => row.label).join('、') || 'なし'}`,
  ].join('\n')
}

// Textarea selection offsets count a logical line break as one UTF-16 code unit.
export function replaceTextRange(raw: string, from: number, to: number, replacement: string) {
  const units = raw.match(/\r\n|[\s\S]/g) ?? []
  return units.slice(0, from).join('') + replacement + units.slice(to).join('')
}

// Keep the raw line endings outside the changed span when the textarea emits a normalized value.
export function updateText(raw: string, display: string) {
  const previous = normalizeLinebreaks(raw)
  if (display === previous) return raw
  let start = 0
  while (start < previous.length && start < display.length && previous[start] === display[start]) start++
  let oldEnd = previous.length
  let newEnd = display.length
  while (oldEnd > start && newEnd > start && previous[oldEnd - 1] === display[newEnd - 1]) {
    oldEnd--
    newEnd--
  }
  return replaceTextRange(raw, start, oldEnd, display.slice(start, newEnd))
}

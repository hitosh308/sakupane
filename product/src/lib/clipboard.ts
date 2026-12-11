export type CopyOutcome = 'copied' | 'failed' | 'stale'

export async function copyCurrent(
  text: string,
  current: () => boolean,
  clipboard: () => Pick<Clipboard, 'writeText'> | undefined,
): Promise<CopyOutcome> {
  if (!current()) return 'stale'
  try {
    const target = clipboard()
    const writeText = target?.writeText
    if (!target || !writeText) return current() ? 'failed' : 'stale'
    // The final check and the native handoff stay in the same synchronous task.
    if (!current()) return 'stale'
    await writeText.call(target, text)
    return current() ? 'copied' : 'stale'
  } catch {
    return current() ? 'failed' : 'stale'
  }
}

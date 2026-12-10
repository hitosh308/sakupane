const sha = async (input: ArrayBuffer) => {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', input))
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
}

self.onmessage = async ({ data }: MessageEvent<{ blob: Blob; fail: boolean }>) => {
  try {
    if (data.fail) throw new Error('synthetic failure')
    await new Promise(resolve => setTimeout(resolve, 450))
    const input = await data.blob.arrayBuffer()
    const output = 'poc:' + new TextDecoder().decode(input).toLowerCase()
    const encoded = new TextEncoder().encode(output)
    self.postMessage({ inputHash: await sha(input), outputHash: await sha(encoded.buffer), output })
  } catch {
    self.postMessage({ error: true })
  }
}

export {}

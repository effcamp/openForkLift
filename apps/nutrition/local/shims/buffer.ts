// The little of Node's Buffer the server code uses: bytes from an upload, and their base64.
// @ts-expect-error from() is Node's Buffer.from (bytes, or text with an encoding), not Uint8Array.from
export class LocalBuffer extends Uint8Array {
  static from(data: ArrayBuffer | ArrayBufferView | string | ArrayLike<number>, encoding?: string): LocalBuffer {
    if (typeof data === 'string') {
      if (encoding === 'base64' || encoding === 'base64url') {
        const bin = atob(data.replace(/-/g, '+').replace(/_/g, '/'))
        const out = new LocalBuffer(bin.length)
        for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
        return out
      }
      if (encoding === 'hex') {
        const out = new LocalBuffer(data.length >> 1)
        for (let i = 0; i < out.length; i++) out[i] = parseInt(data.slice(i * 2, i * 2 + 2), 16)
        return out
      }
      const enc = new TextEncoder().encode(data)
      const out = new LocalBuffer(enc.length)
      out.set(enc)
      return out
    }
    if (data instanceof ArrayBuffer) {
      const out = new LocalBuffer(data.byteLength)
      out.set(new Uint8Array(data))
      return out
    }
    if (ArrayBuffer.isView(data)) {
      const out = new LocalBuffer(data.byteLength)
      out.set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength))
      return out
    }
    const out = new LocalBuffer(data.length)
    out.set(data)
    return out
  }

  static alloc(n: number): LocalBuffer {
    return new LocalBuffer(n)
  }

  static isBuffer(v: unknown): boolean {
    return v instanceof LocalBuffer
  }

  static concat(list: Uint8Array[]): LocalBuffer {
    const out = new LocalBuffer(list.reduce((n, b) => n + b.length, 0))
    let at = 0
    for (const b of list) {
      out.set(b, at)
      at += b.length
    }
    return out
  }

  // Uint8Array.prototype.toString takes no argument; this one is Node's
  toString(encoding?: string): string {
    if (encoding === 'base64' || encoding === 'base64url') {
      let bin = ''
      for (let i = 0; i < this.length; i += 0x8000) bin += String.fromCharCode(...this.subarray(i, i + 0x8000))
      const b64 = btoa(bin)
      return encoding === 'base64url' ? b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') : b64
    }
    if (encoding === 'hex') return [...this].map((b) => b.toString(16).padStart(2, '0')).join('')
    return new TextDecoder().decode(this)
  }

  equals(other: Uint8Array): boolean {
    if (other.length !== this.length) return false
    for (let i = 0; i < this.length; i++) if (this[i] !== other[i]) return false
    return true
  }
}

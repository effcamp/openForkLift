// Writes a Y4M video showing an EAN-13 barcode, used as Chromium's fake camera so the e2e
// test exercises the real scanner. Pure JS: no ffmpeg or image libraries needed.
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011']
const G = ['0100111', '0110011', '0011011', '0100001', '0011101', '0111001', '0000101', '0010001', '0001001', '0010111']
const R = L.map((p) => [...p].map((b) => (b === '1' ? '0' : '1')).join(''))
const PARITY = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL']

export function ean13Modules(code: string): string {
  const d = [...code].map(Number)
  let bits = '101'
  for (let i = 1; i <= 6; i++) bits += (PARITY[d[0]][i - 1] === 'L' ? L : G)[d[i]]
  bits += '01010'
  for (let i = 7; i <= 12; i++) bits += R[d[i]]
  return bits + '101'
}

export function writeBarcodeY4m(code: string, file: string, { width = 640, height = 480, frames = 2 } = {}) {
  const bits = ean13Modules(code)
  const quiet = 12
  const mw = Math.floor(width / (bits.length + quiet * 2))
  const x0 = Math.floor((width - mw * bits.length) / 2)
  const y = Buffer.alloc(width * height, 235)
  for (let row = Math.floor(height * 0.25); row < Math.floor(height * 0.75); row++) {
    for (let i = 0; i < bits.length; i++) {
      if (bits[i] !== '1') continue
      y.fill(16, row * width + x0 + i * mw, row * width + x0 + (i + 1) * mw)
    }
  }
  const chroma = Buffer.alloc((width / 2) * (height / 2), 128)
  const header = Buffer.from(`YUV4MPEG2 W${width} H${height} F10:1 Ip A1:1 C420jpeg\n`)
  const parts = [header]
  for (let f = 0; f < frames; f++) parts.push(Buffer.from('FRAME\n'), y, chroma, chroma)
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, Buffer.concat(parts))
}

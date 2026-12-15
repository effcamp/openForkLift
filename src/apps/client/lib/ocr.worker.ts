// Reads a label away from the page's own thread, so the screen keeps moving meanwhile. Everything
// it needs is part of the app: the two models (assets/ocr) and ONNX Runtime's WebAssembly, which
// runs them. Nothing is sent anywhere.
import * as ort from 'onnxruntime-web/wasm'
import wasm from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url'
import findUrl from '../assets/ocr/find.onnx?url'
import readUrl from '../assets/ocr/read.onnx?url'
import chars from '../assets/ocr/chars.json'
import { readLabel } from './label-read.ts'
import type { Model, OcrModels, Picture } from './ocr.ts'
import type { LabelReading } from './label-parse.ts'

export type WorkerAnswer = { reading: LabelReading | null } | { error: string }

ort.env.wasm.wasmPaths = { wasm }
// more threads need a page isolated from other origins, which the app's is not
ort.env.wasm.numThreads = 1
ort.env.logLevel = 'error'

async function model(url: string): Promise<Model> {
  const session = await ort.InferenceSession.create(url, { executionProviders: ['wasm'], logSeverityLevel: 3 })
  return async input => {
    const [given, answer] = [session.inputNames[0], session.outputNames[0]]
    if (!given || !answer) throw new Error('not one of our models')
    const out = (await session.run({ [given]: new ort.Tensor('float32', input.data, input.dims) }))[answer]
    if (!out) throw new Error('the model gave no answer')
    return { data: out.data as Float32Array, dims: out.dims }
  }
}

let models: Promise<OcrModels> | null = null
const load = async (): Promise<OcrModels> => {
  const [find, read] = [await model(findUrl), await model(readUrl)]
  return { find, read, chars }
}

self.addEventListener('message', (e: MessageEvent<Picture>) => {
  const answer = async (): Promise<WorkerAnswer> => {
    try {
      models ??= load()
      return { reading: await readLabel(e.data, await models) }
    } catch (err) {
      models = null
      return { error: String((err as Error | null)?.message ?? err) }
    }
  }
  // oxlint-disable-next-line unicorn/require-post-message-target-origin -- a worker's has none
  void answer().then(a => self.postMessage(a))
})

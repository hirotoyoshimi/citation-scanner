// Runs Tesseract in the browser. Worker, WASM core and language data are
// served from /ocr (see scripts/copy-ocr-assets.mjs), not from a CDN.

import { createWorker, OEM, PSM } from 'tesseract.js'
import type { Bbox, Worker } from 'tesseract.js'
import { cjkRatio } from './citations.ts'

/** Long edge that is enough for Tesseract; larger only slows it down. */
export const MAX_IMAGE_EDGE = 2400

export type OcrMode = 'auto' | 'ja' | 'ja-vert' | 'western'

export const OCR_MODES: { value: OcrMode; label: string }[] = [
  { value: 'auto', label: '自動（和文・欧文混在）' },
  { value: 'ja', label: '和文（横組）' },
  { value: 'ja-vert', label: '和文（縦組）' },
  { value: 'western', label: '欧文（英・仏・独）' },
]

type Line = { text: string; bbox: Bbox; confidence: number }
type Paragraph = Line[]

// The Japanese data also covers unaccented Latin letters and digits.
const JA = ['jpn']
const JA_VERT = ['jpn_vert']
const WESTERN = ['eng', 'fra', 'deu']

const assetBase = new URL(`${import.meta.env.BASE_URL}ocr/`, window.location.href).href

const workers = new Map<string, Promise<Worker>>()
let onProgress: (fraction: number) => void = () => {}

function getWorker(langs: string[]): Promise<Worker> {
  const key = langs.join('+')
  let worker = workers.get(key)
  if (!worker) {
    worker = createWorker(langs, OEM.LSTM_ONLY, {
      workerPath: `${assetBase}worker.min.js`,
      corePath: `${assetBase}core`,
      langPath: `${assetBase}lang`,
      logger: (m) => {
        if (m.status === 'recognizing text') onProgress(m.progress)
      },
    })
    workers.set(key, worker)
    // Let a later attempt retry instead of reusing a failed load.
    worker.catch(() => workers.delete(key))
  }
  return worker
}

async function recognize(image: Blob, langs: string[], psm: PSM): Promise<Paragraph[]> {
  const worker = await getWorker(langs)
  await worker.setParameters({ tessedit_pageseg_mode: psm })
  const { data } = await worker.recognize(image, {}, { text: false, blocks: true })
  return (data.blocks ?? []).flatMap((block) =>
    block.paragraphs.map((p) => p.lines.map((l) => ({ text: l.text, bbox: l.bbox, confidence: l.confidence }))),
  )
}

function overlap(a: Bbox, b: Bbox): number {
  const w = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)
  const h = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0)
  if (w <= 0 || h <= 0) return 0
  const area = (r: Bbox) => (r.x1 - r.x0) * (r.y1 - r.y0)
  return (w * h) / (area(a) + area(b) - w * h)
}

/**
 * Tesseract reads Japanese worse when European language data is loaded
 * alongside it, and drops accents when it is not. So read the page twice and
 * take each line from the pass that suits it: lines containing Japanese from
 * the Japanese pass, the rest from the European one unless it was less sure.
 */
function mergePasses(japanese: Paragraph[], western: Paragraph[]): Paragraph[] {
  const westernLines = western.flat()
  return japanese.map((paragraph) =>
    paragraph.map((line) => {
      if (cjkRatio(line.text) >= 0.15) return line
      let best: Line | null = null
      let bestScore = 0.5
      for (const candidate of westernLines) {
        const score = overlap(line.bbox, candidate.bbox)
        if (score > bestScore) {
          best = candidate
          bestScore = score
        }
      }
      return best && best.confidence >= line.confidence ? best : line
    }),
  )
}

/** Returns the page as paragraphs of lines. */
export async function recognizePage(
  image: Blob,
  mode: OcrMode,
  progress: (fraction: number) => void,
): Promise<string[][]> {
  let paragraphs: Paragraph[]
  try {
    if (mode === 'auto') {
      onProgress = (f) => progress(f / 2)
      const japanese = await recognize(image, JA, PSM.AUTO)
      onProgress = (f) => progress(0.5 + f / 2)
      paragraphs = mergePasses(japanese, await recognize(image, WESTERN, PSM.AUTO))
    } else {
      onProgress = progress
      paragraphs =
        mode === 'ja-vert'
          ? await recognize(image, JA_VERT, PSM.SINGLE_BLOCK_VERT_TEXT)
          : await recognize(image, mode === 'ja' ? JA : WESTERN, PSM.AUTO)
    }
  } finally {
    onProgress = () => {}
  }
  return paragraphs.map((p) => p.map((l) => l.text))
}

/**
 * Phone photos are larger than either reader uses; shrinking them makes
 * recognition faster and the upload smaller. Also applies the EXIF rotation.
 */
export async function prepareImage(file: Blob, maxEdge: number): Promise<Blob> {
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
    const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(bitmap.width * scale)
    canvas.height = Math.round(bitmap.height * scale)
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    bitmap.close()
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', 0.92),
    )
    return blob ?? file
  } catch {
    // A format the browser cannot decode into a canvas; pass it on as it is.
    return file
  }
}

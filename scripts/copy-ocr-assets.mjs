// Copies the OCR runtime (worker, WASM core, language data) from node_modules
// into public/ocr so the app serves it itself instead of fetching from a CDN.
import { copyFileSync, mkdirSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const LANGS = ['jpn', 'jpn_vert', 'eng', 'fra', 'deu']

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const out = join(root, 'public', 'ocr')
const require = createRequire(import.meta.url)

const tesseractDir = dirname(require.resolve('tesseract.js/package.json'))
const coreDir = dirname(
  createRequire(join(tesseractDir, 'package.json')).resolve('tesseract.js-core/package.json'),
)

mkdirSync(join(out, 'core'), { recursive: true })
mkdirSync(join(out, 'lang'), { recursive: true })

copyFileSync(join(tesseractDir, 'dist', 'worker.min.js'), join(out, 'worker.min.js'))

// Only the LSTM cores are needed (the app never uses the legacy engine).
for (const file of readdirSync(coreDir)) {
  if (file.endsWith('-lstm.wasm.js')) copyFileSync(join(coreDir, file), join(out, 'core', file))
}

for (const lang of LANGS) {
  const dataDir = dirname(require.resolve(`@tesseract.js-data/${lang}/package.json`))
  const file = `${lang}.traineddata.gz`
  copyFileSync(join(dataDir, '4.0.0_best_int', file), join(out, 'lang', file))
}

console.log(`OCR assets copied to ${out}`)

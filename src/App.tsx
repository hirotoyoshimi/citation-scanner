import { useEffect, useRef, useState } from 'react'
import type { ChangeEvent, DragEvent } from 'react'
import { splitEntries } from './citations.ts'
import type { Entry } from './citations.ts'
import { DEFAULT_MODEL, MAX_IMAGE_EDGE as CLAUDE_MAX_EDGE, MODELS, readSource } from './claude.ts'
import type { ModelId, Source, Usage } from './claude.ts'
import { buildMarkdown, buildObsidianUri, defaultSettings } from './obsidian.ts'
import type { Settings } from './obsidian.ts'
import { MAX_IMAGE_EDGE as OCR_MAX_EDGE, OCR_MODES, prepareImage, recognizePage } from './ocr.ts'
import type { OcrMode } from './ocr.ts'

type Step = 'capture' | 'reading' | 'review' | 'sent'

/** Who reads the photo: the Claude API, or Tesseract on this device. */
type Engine = 'claude' | 'local'

type Item = Entry & { id: number; checked: boolean }

// localStorage is shared by every site on the same origin, and on GitHub Pages
// that is all of one account's project sites, so keep our keys under a prefix.
const STORAGE_PREFIX = 'citation-scanner:'

function load<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(STORAGE_PREFIX + key)
    return raw === null ? fallback : (JSON.parse(raw).value ?? fallback)
  } catch {
    return fallback
  }
}

function save(key: string, value: unknown) {
  try {
    localStorage.setItem(STORAGE_PREFIX + key, JSON.stringify({ value }))
  } catch {
    // Private browsing or storage disabled: the setting just won't persist.
  }
}

/** State that survives reloads, so the vault and the book need typing once. */
function useStored<T>(key: string, fallback: T) {
  const [value, setValue] = useState<T>(() => load(key, fallback))
  useEffect(() => save(key, value), [key, value])
  return [value, setValue] as const
}

let nextId = 1

export default function App() {
  const [step, setStep] = useState<Step>('capture')
  const [imageUrl, setImageUrl] = useState<string | null>(null)
  const [progress, setProgress] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [items, setItems] = useState<Item[]>([])
  const [copied, setCopied] = useState(false)
  const [today] = useState(() => new Date())
  const [usage, setUsage] = useState<Usage | null>(null)

  const [engine, setEngine] = useStored<Engine>('engine', 'claude')
  const [apiKey, setApiKey] = useStored('apiKey', '')
  const [model, setModel] = useStored<ModelId>('model', DEFAULT_MODEL)
  const [mode, setMode] = useStored<OcrMode>('mode', 'auto')
  const [source, setSource] = useStored('source', '')
  const [stored, setSettings] = useStored<Settings>('settings', defaultSettings)
  const settings = { ...defaultSettings, ...stored }

  const needsKey = engine === 'claude' && !apiKey.trim()

  const fileInput = useRef<HTMLInputElement>(null)
  const libraryInput = useRef<HTMLInputElement>(null)
  // What was sent to the reader, kept so it can be read again with another model.
  const [lastSource, setLastSource] = useState<Source | null>(null)
  const [pasted, setPasted] = useState('')
  // Whether the last reading came from the camera or photo library, so that
  // "continue" reopens the camera only for someone who is photographing a book.
  const [fromCamera, setFromCamera] = useState(false)

  useEffect(() => {
    return () => {
      if (imageUrl) URL.revokeObjectURL(imageUrl)
    }
  }, [imageUrl])

  async function onFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = '' // so picking the same photo again fires a change
    if (!file) return
    setFromCamera(true)
    await readImage(file)
  }

  function readPastedImage(image: Blob) {
    if (needsKey) {
      setError('先に「読み取りの設定」で API キーを入れてください。')
      return
    }
    setFromCamera(false)
    void readImage(image)
  }

  async function readImage(file: Blob) {
    setStep('reading')
    const image = await prepareImage(file, engine === 'claude' ? CLAUDE_MAX_EDGE : OCR_MAX_EDGE)
    setLastSource(image)
    setImageUrl(URL.createObjectURL(image))
    await read(image, model)
  }

  async function readPastedText() {
    const text = pasted.trim()
    if (!text) return
    setFromCamera(false)
    setLastSource(text)
    setImageUrl(null)
    await read(text, model)
  }

  // Ctrl+V anywhere on the first screen: a screenshot is read straight away,
  // text lands in the paste box so it can be checked before it is sent.
  useEffect(() => {
    function onPaste(event: ClipboardEvent) {
      if (step !== 'capture') return
      const text = event.clipboardData?.getData('text/plain') ?? ''
      if (text.trim()) {
        // Word processors put a picture of the selection next to its text; the
        // text is the better source. A focused field takes it the normal way.
        const typing = document.activeElement?.matches('input, textarea') ?? false
        if (!typing) {
          event.preventDefault()
          setPasted(text)
        }
        return
      }
      const image = [...(event.clipboardData?.files ?? [])].find((f) => f.type.startsWith('image/'))
      if (image) {
        event.preventDefault()
        readPastedImage(image)
      }
    }
    document.addEventListener('paste', onPaste)
    return () => document.removeEventListener('paste', onPaste)
  })

  function onDrop(event: DragEvent<HTMLTextAreaElement>) {
    const image = [...event.dataTransfer.files].find((f) => f.type.startsWith('image/'))
    if (!image) return
    event.preventDefault()
    readPastedImage(image)
  }

  async function read(source: Source, withModel: ModelId) {
    // A failed re-read should leave the earlier result on screen, not discard it.
    const fallbackStep: Step = step === 'review' ? 'review' : 'capture'
    setError(null)
    setProgress(0)
    setStep('reading')
    try {
      let entries: Entry[]
      if (engine === 'claude') {
        const reading = await readSource(source, apiKey.trim(), withModel)
        entries = reading.entries
        setUsage(reading.usage)
      } else {
        const paragraphs =
          typeof source === 'string'
            ? source.split(/\n\s*\n/).map((p) => p.split('\n'))
            : await recognizePage(source, mode, setProgress)
        entries = splitEntries(paragraphs)
        setUsage(null)
      }
      if (entries.length === 0) {
        setError('文献を読み取れませんでした。文献の部分がはっきり写るように撮り直すか、貼り付ける範囲を見直してください。')
        setStep(fallbackStep)
        return
      }
      setItems(entries.map((e) => ({ id: nextId++, ...e, checked: true })))
      setStep('review')
    } catch (e) {
      setError(`読み取りに失敗しました：${e instanceof Error ? e.message : String(e)}`)
      setStep(fallbackStep)
    }
  }

  function update(id: number, patch: Partial<Item>) {
    setItems((list) => list.map((item) => (item.id === id ? { ...item, ...patch } : item)))
  }

  function mergeUp(index: number) {
    setItems((list) => {
      const merged = {
        ...list[index - 1],
        text: list[index - 1].text + list[index].text,
        uncertain: list[index - 1].uncertain || list[index].uncertain,
      }
      return [...list.slice(0, index - 1), merged, ...list.slice(index + 1)]
    })
  }

  function splitAtCursor(index: number) {
    const item = items[index]
    const field = document.getElementById(`text-${item.id}`) as HTMLTextAreaElement | null
    const at = field?.selectionStart ?? 0
    if (at <= 0 || at >= item.text.length) return
    const first = { ...item, text: item.text.slice(0, at).trim() }
    const second = { ...item, id: nextId++, note: '', text: item.text.slice(at).trim() }
    setItems((list) => [...list.slice(0, index), first, second, ...list.slice(index + 1)])
  }

  const selected = items.filter((item) => item.checked && item.text.trim())
  const markdown = buildMarkdown(
    selected.map((item) => item.text),
    source,
    settings,
    today,
  )
  const obsidianUri = buildObsidianUri(markdown, settings)

  async function copyMarkdown() {
    try {
      await navigator.clipboard.writeText(markdown)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      setError('クリップボードにコピーできませんでした。')
    }
  }

  // Opened for the user when the key is missing, but theirs to close: tying it
  // to `needsKey` would shut the panel as soon as they typed the first character.
  const [readerOpen, setReaderOpen] = useState(needsKey)

  function reset() {
    setItems([])
    setUsage(null)
    setLastSource(null)
    setPasted('')
    setImageUrl(null)
    setError(null)
    setStep('capture')
  }

  return (
    <main>
      <header>
        <h1>文献スキャナ</h1>
        {step !== 'capture' && (
          <button type="button" className="link" onClick={reset}>
            最初から
          </button>
        )}
      </header>

      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      <input
        ref={fileInput}
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        onChange={onFile}
        data-testid="camera"
      />
      <input
        ref={libraryInput}
        type="file"
        accept="image/*"
        hidden
        onChange={onFile}
        data-testid="library"
      />

      {step === 'capture' && (
        <section>
          <p className="lead">
            脚注や文献表を撮影するか、文章・スクリーンショットを貼り付けると、文献を読み取って Obsidian
            の未読リストに追加します。
          </p>

          <label className="field">
            <span>出典（いま読んでいる本）</span>
            <input
              type="text"
              value={source}
              onChange={(e) => setSource(e.target.value)}
              placeholder="例：民事訴訟法判例百選〔第6版〕"
            />
          </label>

          {engine === 'local' && (
            <label className="field">
              <span>読み取る文字</span>
              <select value={mode} onChange={(e) => setMode(e.target.value as OcrMode)}>
                {OCR_MODES.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
            </label>
          )}

          {needsKey && (
            <p className="lead">Claude API で読み取るには、下の「読み取りの設定」に API キーを入れてください。</p>
          )}

          <button
            type="button"
            className="primary"
            disabled={needsKey}
            onClick={() => fileInput.current?.click()}
          >
            撮影する
          </button>
          <button
            type="button"
            className="secondary"
            disabled={needsKey}
            onClick={() => libraryInput.current?.click()}
          >
            撮ってある写真を選ぶ
          </button>

          <label className="field">
            <span>文章かスクリーンショットを貼り付け（Ctrl+V / ⌘V）</span>
            <textarea
              value={pasted}
              rows={4}
              onChange={(e) => setPasted(e.target.value)}
              onDragOver={(e) => {
                // Without this the browser opens a dropped image instead of handing it over.
                if (e.dataTransfer.types.includes('Files')) e.preventDefault()
              }}
              onDrop={onDrop}
              placeholder="PDF からコピーした文章を貼り付けます。スクリーンショットは貼り付けるとすぐ読み取ります。"
              data-testid="paste"
            />
          </label>
          <button
            type="button"
            className="secondary"
            disabled={needsKey || !pasted.trim()}
            onClick={readPastedText}
          >
            貼り付けた文章を読み取る
          </button>

          <details open={readerOpen} onToggle={(e) => setReaderOpen(e.currentTarget.open)}>
            <summary>読み取りの設定</summary>
            <label className="field">
              <span>読み取り方式</span>
              <select value={engine} onChange={(e) => setEngine(e.target.value as Engine)}>
                <option value="claude">Claude API（高精度・従量課金）</option>
                <option value="local">端末内 OCR（無料・精度は低め）</option>
              </select>
            </label>
            {engine === 'claude' && (
              <>
                <label className="field">
                  <span>Anthropic API キー</span>
                  <input
                    type="password"
                    value={apiKey}
                    onChange={(e) => {
                      setApiKey(e.target.value)
                      setError(null) // the "enter a key first" message has done its job
                    }}
                    placeholder="sk-ant-…"
                    autoComplete="off"
                    autoCapitalize="off"
                    spellCheck={false}
                  />
                  <small>
                    この端末のブラウザ内にだけ保存し、Anthropic の API 以外には送りません。写真や貼り付けた文章は読み取りのために
                    API へ送信されます。
                  </small>
                </label>
                <label className="field">
                  <span>モデル</span>
                  <select value={model} onChange={(e) => setModel(e.target.value as ModelId)}>
                    {MODELS.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </label>
              </>
            )}
          </details>

          <details>
            <summary>Obsidian の設定</summary>
            <label className="field">
              <span>保管庫（Vault）名</span>
              <input
                type="text"
                value={settings.vault}
                onChange={(e) => setSettings({ ...settings, vault: e.target.value })}
                placeholder="空欄なら最後に開いた保管庫"
              />
            </label>
            <label className="field">
              <span>追加先のノート</span>
              <input
                type="text"
                value={settings.file}
                onChange={(e) => setSettings({ ...settings, file: e.target.value })}
              />
            </label>
            <label className="field">
              <span>1件ごとの書式</span>
              <input
                type="text"
                value={settings.template}
                onChange={(e) => setSettings({ ...settings, template: e.target.value })}
              />
              <small>
                {'{{citation}}'} 文献、{'{{source}}'} 出典、{'{{date}}'} 今日の日付
              </small>
            </label>
            <button type="button" className="link" onClick={() => setSettings(defaultSettings)}>
              初期値に戻す
            </button>
          </details>
        </section>
      )}

      {step === 'reading' && (
        <section className="reading">
          {imageUrl && <img src={imageUrl} alt="読み取る画像" className="photo" />}
          {engine === 'claude' ? (
            <>
              <p>Claude が読み取っています…</p>
              <progress />
            </>
          ) : (
            <>
              <p>読み取り中… {Math.round(progress * 100)}%</p>
              <progress value={progress} max={1} />
            </>
          )}
        </section>
      )}

      {step === 'review' && (
        <section>
          {imageUrl && (
            <details className="photo-box">
              <summary>読み取った画像を見る</summary>
              <img src={imageUrl} alt="読み取った画像" className="photo" />
            </details>
          )}
          {typeof lastSource === 'string' && (
            <details className="photo-box">
              <summary>貼り付けた文章を見る</summary>
              <p className="pasted">{lastSource}</p>
            </details>
          )}

          <p className="lead">読み取り結果を確認・修正してください。追加しないものはチェックを外します。</p>

          {usage && (
            <p className="usage" data-testid="usage">
              {MODELS.find((m) => m.id === usage.model)?.label ?? usage.model}・入力{' '}
              {usage.inputTokens.toLocaleString()} / 出力 {usage.outputTokens.toLocaleString()} トークン
              {usage.costUsd !== null && `・約 $${usage.costUsd.toFixed(3)}`}
            </p>
          )}

          {engine === 'claude' && lastSource && (
            <div className="reread">
              <select
                value={model}
                onChange={(e) => setModel(e.target.value as ModelId)}
                aria-label="読み直すモデル"
              >
                {MODELS.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
              <button type="button" className="secondary" onClick={() => read(lastSource, model)}>
                同じ内容を読み直す
              </button>
            </div>
          )}

          <ul className="items">
            {items.map((item, index) => (
              <li key={item.id} className={[item.checked ? '' : 'off', item.uncertain ? 'unsure' : ''].join(' ')}>
                <input
                  type="checkbox"
                  checked={item.checked}
                  onChange={(e) => update(item.id, { checked: e.target.checked })}
                  aria-label={`${index + 1}件目を追加する`}
                />
                <div className="body">
                  <textarea
                    id={`text-${item.id}`}
                    value={item.text}
                    rows={Math.max(2, Math.ceil(item.text.length / 22))}
                    onChange={(e) => update(item.id, { text: e.target.value })}
                    aria-label={`${index + 1}件目の文献`}
                  />
                  <div className="tools">
                    {item.uncertain && <span className="warn">要確認</span>}
                    {item.note && <span className="note">注 {item.note}</span>}
                    {index > 0 && (
                      <button type="button" className="link" onClick={() => mergeUp(index)}>
                        上とつなげる
                      </button>
                    )}
                    <button type="button" className="link" onClick={() => splitAtCursor(index)}>
                      カーソル位置で分ける
                    </button>
                  </div>
                </div>
              </li>
            ))}
          </ul>

          <div className="actions">
            {selected.length > 0 ? (
              <a
                className="primary"
                href={obsidianUri}
                data-testid="send"
                onClick={() => setTimeout(() => setStep('sent'), 300)}
              >
                Obsidian に追加（{selected.length}件）
              </a>
            ) : (
              <p className="lead">追加する文献がありません。</p>
            )}
            <button type="button" className="secondary" disabled={selected.length === 0} onClick={copyMarkdown}>
              {copied ? 'コピーしました' : 'Markdown をコピー'}
            </button>
          </div>
        </section>
      )}

      {step === 'sent' && (
        <section>
          <p className="lead">
            {selected.length}件を「{settings.file}」に送りました。Obsidian が開かなかった場合は、確認画面に戻って
            Markdown をコピーできます。
          </p>
          <button
            type="button"
            className="primary"
            onClick={() => {
              reset()
              if (fromCamera) fileInput.current?.click()
            }}
          >
            {fromCamera ? '続けて撮影する' : '続けて読み取る'}
          </button>
          <button type="button" className="secondary" onClick={() => setStep('review')}>
            確認画面に戻る
          </button>
        </section>
      )}
    </main>
  )
}

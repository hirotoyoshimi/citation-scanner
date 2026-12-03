import { useEffect, useRef, useState } from 'react'
import type { ChangeEvent } from 'react'
import { splitEntries } from './citations.ts'
import { buildMarkdown, buildObsidianUri, defaultSettings } from './obsidian.ts'
import type { Settings } from './obsidian.ts'
import { OCR_MODES, prepareImage, recognizePage } from './ocr.ts'
import type { OcrMode } from './ocr.ts'

type Step = 'capture' | 'reading' | 'review' | 'sent'

type Item = { id: number; note: string; text: string; checked: boolean }

function load<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    return raw === null ? fallback : (JSON.parse(raw).value ?? fallback)
  } catch {
    return fallback
  }
}

function save(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify({ value }))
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

  const [mode, setMode] = useStored<OcrMode>('mode', 'auto')
  const [source, setSource] = useStored('source', '')
  const [stored, setSettings] = useStored<Settings>('settings', defaultSettings)
  const settings = { ...defaultSettings, ...stored }

  const fileInput = useRef<HTMLInputElement>(null)

  useEffect(() => {
    return () => {
      if (imageUrl) URL.revokeObjectURL(imageUrl)
    }
  }, [imageUrl])

  async function onFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = '' // so picking the same photo again fires a change
    if (!file) return
    setError(null)
    setProgress(0)
    setStep('reading')
    try {
      const image = await prepareImage(file)
      setImageUrl(URL.createObjectURL(image))
      const paragraphs = await recognizePage(image, mode, setProgress)
      const entries = splitEntries(paragraphs)
      if (entries.length === 0) {
        setError('文字を読み取れませんでした。文献の部分だけが写るように撮り直してみてください。')
        setStep('capture')
        return
      }
      setItems(entries.map((e) => ({ id: nextId++, ...e, checked: true })))
      setStep('review')
    } catch (e) {
      setError(`読み取りに失敗しました：${e instanceof Error ? e.message : String(e)}`)
      setStep('capture')
    }
  }

  function update(id: number, patch: Partial<Item>) {
    setItems((list) => list.map((item) => (item.id === id ? { ...item, ...patch } : item)))
  }

  function mergeUp(index: number) {
    setItems((list) => {
      const merged = { ...list[index - 1], text: list[index - 1].text + list[index].text }
      return [...list.slice(0, index - 1), merged, ...list.slice(index + 1)]
    })
  }

  function splitAtCursor(index: number) {
    const item = items[index]
    const field = document.getElementById(`text-${item.id}`) as HTMLTextAreaElement | null
    const at = field?.selectionStart ?? 0
    if (at <= 0 || at >= item.text.length) return
    const first = { ...item, text: item.text.slice(0, at).trim() }
    const second = { id: nextId++, note: '', text: item.text.slice(at).trim(), checked: item.checked }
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

  function reset() {
    setItems([])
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

      {step === 'capture' && (
        <section>
          <p className="lead">脚注や文献表を撮影すると、文献を読み取って Obsidian の未読リストに追加します。</p>

          <label className="field">
            <span>出典（いま読んでいる本）</span>
            <input
              type="text"
              value={source}
              onChange={(e) => setSource(e.target.value)}
              placeholder="例：民事訴訟法判例百選〔第6版〕"
            />
          </label>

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

          <button type="button" className="primary" onClick={() => fileInput.current?.click()}>
            撮影する
          </button>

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
          {imageUrl && <img src={imageUrl} alt="撮影した写真" className="photo" />}
          <p>読み取り中… {Math.round(progress * 100)}%</p>
          <progress value={progress} max={1} />
        </section>
      )}

      {step === 'review' && (
        <section>
          {imageUrl && (
            <details className="photo-box">
              <summary>撮影した写真を見る</summary>
              <img src={imageUrl} alt="撮影した写真" className="photo" />
            </details>
          )}

          <p className="lead">読み取り結果を確認・修正してください。追加しないものはチェックを外します。</p>

          <ul className="items">
            {items.map((item, index) => (
              <li key={item.id} className={item.checked ? '' : 'off'}>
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
              fileInput.current?.click()
            }}
          >
            続けて撮影する
          </button>
          <button type="button" className="secondary" onClick={() => setStep('review')}>
            確認画面に戻る
          </button>
        </section>
      )}
    </main>
  )
}

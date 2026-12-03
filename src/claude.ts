// Reads a page with the Claude API — a photo, a screenshot, or text copied
// from a PDF: picks the cited works out of the running prose and normalises
// the numerals, in one request. The key is the user's own and is sent only to
// the API.

import Anthropic from '@anthropic-ai/sdk'
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod'
import { z } from 'zod'
import type { Entry } from './citations.ts'

export type ModelId = 'claude-opus-5-5' | 'claude-sonnet-5-5' | 'claude-haiku-5-5'

/** USD per million tokens, from the published price list as of 2026-12-03. */
export const MODELS: { id: ModelId; label: string; input: number; output: number }[] = [
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5', input: 4, output: 20 },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', input: 2, output: 10 },
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', input: 0.1, output: 0.5 },
]

export const DEFAULT_MODEL: ModelId = 'claude-opus-5-5'

/** Long edge the API reads at full resolution; anything larger is downscaled there anyway. */
export const MAX_IMAGE_EDGE = 2576

export type Usage = {
  /** The model that produced the answer (differs from the request after a fallback). */
  model: string
  inputTokens: number
  outputTokens: number
  /** Null when the answering model is not in the price table. */
  costUsd: number | null
}

export type Reading = { entries: Entry[]; usage: Usage }

/** What to read: an image of the page, or text copied from it. */
export type Source = Blob | string

/** A failure with a message that can be shown to the user as is. */
export class ReadError extends Error {}

const Extraction = z.object({
  citations: z.array(
    z.object({
      note: z.string(),
      text: z.string(),
      uncertain: z.boolean(),
    }),
  ),
})

const SYSTEM = `あなたは、法律書や論文のページから、そこで引用されている文献を書き出します。ページは、撮影した写真、画面のスクリーンショット、または PDF からコピーした文章のいずれかで渡されます。結果は研究者の「未読文献リスト」に入り、後でその文献を探すために使われます。著者名・巻号・年・頁が1字でも違うと探せなくなるので、正確さを最優先にしてください。

書き出すもの
- そこに現れる文献（書籍・論文・判例評釈・判例解説など）の引用を、1文献につき1件として書き出します。脚注・本文・文献表のどこにあっても対象です。縦組でも横組でも同じです。
- 裁判例そのもの（「最判平成6年5月31日民集48巻4号1065頁」など）や法令の条文は文献ではないので含めません。
- 文献どうしをつなぐ地の文（「〜を採るものとしては、」「などがあり、」など）は含めません。
- 文献が1つもなければ、citations を空の配列にします。

書き方
- 表記は原文のとおりに写します。「同・」「前掲」「〔初出2001〕」「以下」なども省かずに残します。
- ただし漢数字で書かれた巻・号・年・頁は算用数字に直し、数字と丸括弧は半角にします。例：「法教一七四号（一九九五）七五頁」→「法教174号(1995)75頁」、「法学六八巻一号（二〇〇四）一五頁」→「法学68巻1号(2004)15頁」。題名や固有名詞の一部である漢数字（「一考察」など）は直しません。
- 欧文の文献は原綴のまま、アクセントやウムラウトも含めて写します。
- note には、その文献が属する脚注の番号が分かればそれを入れます（例："1"）。分からなければ空文字にします。

読めないとき
- 指やページの端で隠れている、ぼけている、行が途中で切れているなどで読み切れない文字があるときは、推測で埋めずにその文字を「〓」と書き、uncertain を true にします。もっともらしい字で補うより、読めなかったと分かるほうが役に立ちます。
- 読めてはいるが字形が紛らわしく自信がない場合も、uncertain を true にします。
- 紙の裏から透けて見える隣のページの文字は無視します。
- PDF からコピーした文章は、改行の位置や行の順序が乱れていたり、行末のハイフンや余計な空白が入っていたりします。文脈から確実に復元できる範囲で整え、復元しきれない文献は uncertain を true にします。`

function toBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(reader.error)
    reader.onload = () => resolve(String(reader.result).split(',', 2)[1])
    reader.readAsDataURL(blob)
  })
}

const MEDIA_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'] as const
type MediaType = (typeof MEDIA_TYPES)[number]

function costOf(model: string, inputTokens: number, outputTokens: number): number | null {
  const price = MODELS.find((m) => m.id === model)
  if (!price) return null
  return (inputTokens * price.input + outputTokens * price.output) / 1_000_000
}

function explain(error: unknown): ReadError {
  if (error instanceof ReadError) return error
  if (error instanceof Anthropic.AuthenticationError) {
    return new ReadError('API キーが正しくないようです。設定を確認してください。')
  }
  if (error instanceof Anthropic.PermissionDeniedError) {
    return new ReadError('この API キーでは選択中のモデルを使えません。')
  }
  if (error instanceof Anthropic.RateLimitError) {
    return new ReadError('利用上限に達しました。少し待ってからもう一度試してください。')
  }
  if (error instanceof Anthropic.BadRequestError) {
    // Includes "credit balance is too low"; the API's own wording says which.
    return new ReadError(`API がリクエストを受け付けませんでした：${error.message}`)
  }
  if (error instanceof Anthropic.APIConnectionError) {
    return new ReadError('API に接続できませんでした。通信状況を確認してください。')
  }
  if (error instanceof Anthropic.APIError) {
    return new ReadError(`API エラー（${error.status ?? '不明'}）：${error.message}`)
  }
  return new ReadError(error instanceof Error ? error.message : String(error))
}

async function toContent(source: Source): Promise<Anthropic.Beta.BetaContentBlockParam[]> {
  if (typeof source === 'string') {
    // Tags keep the pasted text apart from the request, whatever it contains.
    return [
      {
        type: 'text',
        text: `次の文章で引用されている文献を書き出してください。\n\n<pasted_text>\n${source}\n</pasted_text>`,
      },
    ]
  }
  const mediaType = MEDIA_TYPES.find((t) => t === source.type) as MediaType | undefined
  if (!mediaType) {
    throw new ReadError('この形式の画像は読み取れません。JPEG か PNG の画像を使ってください。')
  }
  return [
    {
      type: 'image',
      source: { type: 'base64', media_type: mediaType, data: await toBase64(source) },
    },
    { type: 'text', text: 'このページで引用されている文献を書き出してください。' },
  ]
}

export async function readSource(source: Source, apiKey: string, model: ModelId): Promise<Reading> {
  const content = await toContent(source)

  // The key belongs to the person using this device and never leaves it except
  // in the request to the API, which is what this option is asking us to confirm.
  const client = new Anthropic({ apiKey, dangerouslyAllowBrowser: true })

  // Opus and Sonnet can decline a request through a safety classifier; let the
  // API retry on its recommended model instead of failing. Haiku 5.5 has no
  // server-side fallback and rejects the parameter's list form.
  const fallback =
    model === 'claude-haiku-5-5'
      ? {}
      : { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const }

  try {
    const response = await client.beta.messages.parse({
      model,
      max_tokens: 16000,
      system: SYSTEM,
      messages: [{ role: 'user', content }],
      output_config: { effort: 'medium', format: betaZodOutputFormat(Extraction) },
      ...fallback,
    })

    if (response.stop_reason === 'refusal') {
      throw new ReadError('この内容の読み取りはモデルに断られました。別のモデルで試してください。')
    }
    if (response.stop_reason === 'max_tokens') {
      throw new ReadError('文献が多すぎて読み取りが途中で切れました。範囲を狭めてやり直してください。')
    }
    if (!response.parsed_output) {
      throw new ReadError('読み取り結果を解釈できませんでした。もう一度試してください。')
    }

    const { input_tokens, output_tokens } = response.usage
    return {
      entries: response.parsed_output.citations
        .map((c) => ({ note: c.note.trim(), text: c.text.trim(), uncertain: c.uncertain }))
        .filter((c) => c.text),
      usage: {
        model: response.model,
        inputTokens: input_tokens,
        outputTokens: output_tokens,
        costUsd: costOf(response.model, input_tokens, output_tokens),
      },
    }
  } catch (error) {
    throw explain(error)
  }
}

// Turns raw OCR lines into citation entries the user can review.

export type Entry = {
  /** Footnote marker as printed, e.g. "12)" — empty when the entry has none. */
  note: string
  text: string
  /** Set by the reader when it could not make out part of the citation. */
  uncertain?: boolean
}

// Kana, Han, CJK punctuation and full-width forms.
const CJK = '\\u3000-\\u30ff\\u3400-\\u9fff\\uf900-\\ufaff\\uff00-\\uffef'
const CJK_CHAR = new RegExp(`[${CJK}]`)
const SPACE_NEXT_TO_CJK = new RegExp(`(?<=[${CJK}])\\s+|\\s+(?=[${CJK}])`, 'g')

/** Share of non-space characters that are Japanese script. */
export function cjkRatio(text: string): number {
  const chars = [...text.replace(/\s/g, '')]
  if (chars.length === 0) return 0
  return chars.filter((c) => CJK_CHAR.test(c)).length / chars.length
}

/** Tesseract puts spaces between Japanese characters; printed Japanese has none. */
export function cleanLine(line: string): string {
  return line.replace(/\s+/g, ' ').replace(SPACE_NEXT_TO_CJK, '').trim()
}

/** Joins the wrapped lines of one entry back into a single line. */
export function joinLines(lines: string[]): string {
  let out = ''
  for (const raw of lines) {
    const line = cleanLine(raw)
    if (!line) continue
    if (!out) {
      out = line
    } else if (CJK_CHAR.test(out.at(-1)!) || CJK_CHAR.test(line[0])) {
      out += line
    } else if (/\p{L}-$/u.test(out) && /^\p{Ll}/u.test(line)) {
      // A word hyphenated at the line break ("Schuld-" + "rechts").
      out = out.slice(0, -1) + line
    } else {
      out += ' ' + line
    }
  }
  return out
}

// "12)", "(12)", "（12）", "12." followed by a space, "*3", "※", "①"
const NUMBERED = /^\s*(?:[(（]\s*(\d{1,3})\s*[)）]|(\d{1,3})\s*[)）]|[*＊]\s*(\d{1,3})\s*[)）]?|(\d{1,3})[.．]\s)\s*/
const SYMBOL = /^\s*(?:[※*＊]|[①-⑳])\s*/

type Marker = { note: string; rest: string; number: number | null }

function matchMarker(line: string): Marker | null {
  const numbered = NUMBERED.exec(line)
  if (numbered) {
    const number = Number(numbered.slice(1).find((g) => g !== undefined))
    return { note: numbered[0].trim(), rest: line.slice(numbered[0].length), number }
  }
  const symbol = SYMBOL.exec(line)
  if (symbol) return { note: symbol[0].trim(), rest: line.slice(symbol[0].length), number: null }
  return null
}

// How a finished citation ends: "…75頁", "…131頁以下", "…(2019)", "…p. 45."
const COMPLETE = /(?:頁(?:以下|参照)?|[0-9０-９]|[)）〕\]])[。.．]?$|[。.．]$/
// …but not when the final "." belongs to an abbreviation or an initial:
// "S.", "p.", "Bd.", "Aufl.", "éd.", "J."
const ABBREVIATION = /(?:^|[\s,;(])(?:\p{Lu}|pp?|S|Bd|Vol|Aufl|éd|eds?|no|Nr|Rn|n|t|art|cf|ff?|Hrsg|dir)\.$/iu

function looksComplete(line: string): boolean {
  return COMPLETE.test(line) && !ABBREVIATION.test(line)
}

/**
 * A reference list has no markers: usually one work per line, but a long one
 * wraps. A line that does not end the way a citation ends is taken to
 * continue on the next line.
 */
function splitList(paragraphs: string[][]): Entry[] {
  const entries: Entry[] = []
  for (const paragraph of paragraphs) {
    let pending: string[] = []
    for (const line of paragraph.map(cleanLine).filter(Boolean)) {
      pending.push(line)
      if (looksComplete(line)) {
        entries.push({ note: '', text: joinLines(pending) })
        pending = []
      }
    }
    if (pending.length > 0) entries.push({ note: '', text: joinLines(pending) })
  }
  return entries
}

/**
 * Splits OCR output into entries. `paragraphs` is the OCR layout: each
 * paragraph is a list of lines.
 *
 * When footnote markers are found, each marker starts an entry. A numbered
 * marker only counts if it continues the sequence (same page footnotes run
 * 12, 13, 14…), so a wrapped line that happens to start with "14. Aufl." or
 * "3)" is not mistaken for a new footnote. Without any markers the page is
 * read as a reference list.
 */
export function splitEntries(paragraphs: string[][]): Entry[] {
  const lines = paragraphs.flat().map(cleanLine).filter(Boolean)

  const groups: { note: string; lines: string[] }[] = []
  let lastNumber: number | null = null
  let markers = 0
  for (const line of lines) {
    const marker = matchMarker(line)
    const inSequence =
      marker !== null &&
      (marker.number === null ||
        lastNumber === null ||
        (marker.number > lastNumber && marker.number <= lastNumber + 3))
    if (marker && inSequence) {
      if (marker.number !== null) lastNumber = marker.number
      markers++
      groups.push({ note: marker.note, lines: [marker.rest] })
    } else if (groups.length > 0) {
      groups.at(-1)!.lines.push(line)
    } else {
      groups.push({ note: '', lines: [line] })
    }
  }

  if (markers === 0) return splitList(paragraphs)
  return groups.map((g) => ({ note: g.note, text: joinLines(g.lines) })).filter((e) => e.text)
}

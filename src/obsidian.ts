// Formats confirmed citations as Markdown and hands them to Obsidian through
// its URI scheme (https://help.obsidian.md/Extending+Obsidian/Obsidian+URI).

export type Settings = {
  /** Vault name. Empty means "whichever vault Obsidian last had open". */
  vault: string
  /** Note path inside the vault, without ".md". */
  file: string
  /** One line per citation. Placeholders: {{citation}} {{source}} {{date}} */
  template: string
}

export const defaultSettings: Settings = {
  vault: '',
  file: '未読文献リスト',
  template: '- [ ] {{citation}}{{source}}',
}

export function formatDate(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

export function buildMarkdown(
  citations: string[],
  source: string,
  settings: Settings,
  date: Date,
): string {
  const sourceText = source.trim() ? `（出典：${source.trim()}）` : ''
  // Function replacers, so "$" in a citation is not read as a replacement pattern.
  return citations
    .map((citation) =>
      settings.template
        .replaceAll('{{citation}}', () => citation.trim())
        .replaceAll('{{source}}', () => sourceText)
        .replaceAll('{{date}}', () => formatDate(date)),
    )
    .join('\n')
}

/** `obsidian://new` with `append` adds to the note, creating it if missing. */
export function buildObsidianUri(markdown: string, settings: Settings): string {
  const params: [string, string][] = []
  if (settings.vault.trim()) params.push(['vault', settings.vault.trim()])
  params.push(['file', settings.file.trim().replace(/\.md$/i, '')])
  params.push(['content', markdown])
  params.push(['append', 'true'])
  // Obsidian needs %20 for spaces, so encodeURIComponent, not URLSearchParams.
  return 'obsidian://new?' + params.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&')
}

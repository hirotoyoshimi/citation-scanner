import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cleanLine, joinLines, splitEntries } from './citations.ts'
import { buildMarkdown, buildObsidianUri, defaultSettings } from './obsidian.ts'

test('cleanLine removes the spaces Tesseract puts between Japanese characters', () => {
  assert.equal(
    cleanLine('我妻 栄 『 債 権 各論 中 巻 二 』 (岩波 書店 、1962 年 ) 601 頁 。'),
    '我妻栄『債権各論中巻二』(岩波書店、1962年) 601頁。',
  )
  assert.equal(cleanLine('Larenz,  Lehrbuch des   Schuldrechts'), 'Larenz, Lehrbuch des Schuldrechts')
})

test('joinLines rejoins wrapped lines', () => {
  assert.equal(joinLines(['山本弘「権利能力なき社団の', '当事者能力と当事者適格」']), '山本弘「権利能力なき社団の当事者能力と当事者適格」')
  assert.equal(joinLines(['Lehrbuch des Schuld-', 'rechts, Bd. I']), 'Lehrbuch des Schuldrechts, Bd. I')
  assert.equal(joinLines(['Traité de droit civil,', 'La formation du contrat']), 'Traité de droit civil, La formation du contrat')
})

test('a reference list without markers gives one entry per work', () => {
  const entries = splitEntries([
    [
      '高橋宏志「判批」法教174号(1995)75頁',
      '小島武司「判批」リマークス11号(1995)131頁',
      '山本弘「権利能力なき社団の当事者能力と当事者適格」同・民事訴',
      '訟法・倒産法の研究(2019)113頁',
    ],
    ['堀野出「判批」法教221号(1999)46頁'],
  ])
  assert.deepEqual(
    entries.map((e) => e.text),
    [
      '高橋宏志「判批」法教174号(1995)75頁',
      '小島武司「判批」リマークス11号(1995)131頁',
      '山本弘「権利能力なき社団の当事者能力と当事者適格」同・民事訴訟法・倒産法の研究(2019)113頁',
      '堀野出「判批」法教221号(1999)46頁',
    ],
  )
})

test('a line ending in an abbreviation continues on the next line', () => {
  const entries = splitEntries([
    ['Larenz, Lehrbuch des Schuldrechts, Bd. I, 14. Aufl., München 1987, S.', '122.'],
    ['J. Ghestin, Traité de droit civil, 3e éd., LGDJ, 1993, p. 45.'],
  ])
  assert.deepEqual(
    entries.map((e) => e.text),
    [
      'Larenz, Lehrbuch des Schuldrechts, Bd. I, 14. Aufl., München 1987, S. 122.',
      'J. Ghestin, Traité de droit civil, 3e éd., LGDJ, 1993, p. 45.',
    ],
  )
})

test('footnote markers start entries, and are kept apart from the text', () => {
  const entries = splitEntries([
    [
      '12) 我妻栄『債権各論 中巻二』(岩波書店、1962年)601頁。',
      '13) J. Ghestin, Traité de droit civil, 3e éd., LGDJ,',
      '1993, p. 45.',
      '14) Larenz, Lehrbuch des Schuldrechts, Bd. I,',
      '14. Aufl., München 1987, S. 122.',
    ],
  ])
  assert.deepEqual(entries, [
    { note: '12)', text: '我妻栄『債権各論中巻二』(岩波書店、1962年)601頁。' },
    { note: '13)', text: 'J. Ghestin, Traité de droit civil, 3e éd., LGDJ, 1993, p. 45.' },
    { note: '14)', text: 'Larenz, Lehrbuch des Schuldrechts, Bd. I, 14. Aufl., München 1987, S. 122.' },
  ])
})

test('Obsidian output: one checklist line per citation, appended to the note', () => {
  const markdown = buildMarkdown(
    ['高橋宏志「判批」法教174号(1995)75頁', '堀野出「判批」法教221号(1999)46頁'],
    '民事訴訟法判例百選',
    defaultSettings,
    new Date(2026, 11, 3),
  )
  assert.equal(
    markdown,
    '- [ ] 高橋宏志「判批」法教174号(1995)75頁（出典：民事訴訟法判例百選）\n' +
      '- [ ] 堀野出「判批」法教221号(1999)46頁（出典：民事訴訟法判例百選）',
  )

  const uri = buildObsidianUri(markdown, { ...defaultSettings, vault: 'My Vault', file: 'Inbox/未読文献リスト.md' })
  const url = new URL(uri)
  assert.equal(url.protocol, 'obsidian:')
  assert.ok(uri.startsWith('obsidian://new?vault=My%20Vault&'))
  assert.equal(url.searchParams.get('file'), 'Inbox/未読文献リスト')
  assert.equal(url.searchParams.get('content'), markdown)
  assert.equal(url.searchParams.get('append'), 'true')
})

test('templates may use {{date}}, and "$" in a citation is literal', () => {
  const markdown = buildMarkdown(['Cost $1 & more'], '', { ...defaultSettings, template: '- {{citation}} ({{date}})' }, new Date(2026, 0, 5))
  assert.equal(markdown, '- Cost $1 & more (2026-01-05)')
})

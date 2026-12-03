# citation-scanner

書籍の脚注・文献表をスマートフォンのカメラで撮影し、OCR で引用文献を読み取って Obsidian の未読文献リストに追加するアプリ。

## 流れ

1. 出典（いま読んでいる本）を入れて撮影する
2. ブラウザ内で OCR にかけ、文献ごとに分ける
3. 読み取り結果を確認・修正する（つなげる／分ける／チェックを外す）
4. `obsidian://new?…&append=true` で Obsidian のノートに追記する

写真も読み取り結果も端末の外には送らない。OCR は [tesseract.js](https://github.com/naptha/tesseract.js) で、実行ファイルと言語データ（日本語・日本語縦書き・英語・フランス語・ドイツ語）は npm から取得してアプリ自身が配信する（`scripts/copy-ocr-assets.mjs` が `public/ocr` にコピーする）。

## 構成

- `src/ocr.ts` — 撮影画像の縮小と OCR。和文と欧文が混ざるページは2回読み取り、行ごとに適した方を採る
- `src/citations.ts` — OCR の行を文献ごとに分ける（脚注番号、または文献の終わり方で判定）
- `src/obsidian.ts` — Markdown の整形と Obsidian URI の組み立て
- `src/App.tsx` — 画面

## 開発

```bash
pnpm install
pnpm dev      # 開発サーバー
pnpm test     # 文献の分割・Obsidian 出力の単体テスト
pnpm build    # 型チェック + 本番ビルド
pnpm lint     # oxlint
```

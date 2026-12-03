# citation-scanner

書籍の脚注・文献表をスマートフォンのカメラで撮影し、OCR で引用文献を読み取って Obsidian の未読文献リストに追加するアプリ。

## 流れ

1. 出典（いま読んでいる本）を入れて撮影する
2. 写真を読み取り、文献ごとに分ける
3. 読み取り結果を確認・修正する（つなげる／分ける／チェックを外す）
4. `obsidian://new?…&append=true` で Obsidian のノートに追記する

## 読み取り方式

設定で選ぶ。

- **Claude API**（既定）— 写真を Claude API に送り、文字の読み取り・地の文からの文献の切り出し・漢数字から算用数字への変換を一度に行う。縦組や、脚注の文章に文献が埋め込まれた紙面はこちらでないと実用にならない。API キーは利用者が設定画面に入れ、その端末のブラウザ内（localStorage）にだけ保存する。従量課金。読み切れなかった文字は「〓」になり、その文献に「要確認」が付く。
- **端末内 OCR** — [tesseract.js](https://github.com/naptha/tesseract.js) で端末内だけで読む。無料で写真も外に出ないが、横組のきれいな文献表以外では誤りが多い。実行ファイルと言語データ（日本語・日本語縦書き・英語・フランス語・ドイツ語）は npm から取得してアプリ自身が配信する（`scripts/copy-ocr-assets.mjs` が `public/ocr` にコピーする）。

## 構成

- `src/claude.ts` — Claude API での読み取り（指示文、出力の形式、エラーの説明、利用料の計算）
- `src/ocr.ts` — 撮影画像の縮小と端末内 OCR。和文と欧文が混ざるページは2回読み取り、行ごとに適した方を採る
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

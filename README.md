# citation-scanner

書籍の脚注・文献表をスマートフォンのカメラで撮影し、OCR で引用文献を読み取って Obsidian の未読文献リストに追加するアプリ。

現状は雛形のみ（Vite + React + TypeScript）。OCR には [tesseract.js](https://github.com/naptha/tesseract.js) を使い、言語データ（日本語・日本語縦書き・英語・フランス語・ドイツ語）は `@tesseract.js-data/*` として npm から取得するため、実行時に外部 CDN へのアクセスは不要。

## 開発

```bash
pnpm install
pnpm dev      # 開発サーバー
pnpm build    # 型チェック + 本番ビルド
pnpm lint     # oxlint
```

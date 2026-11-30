# Presen XR — 会場の見え方シミュレーター

登壇資料が本番の会場で **どの席から・どう見えるか** を、ブラウザ上の 3D でその場で確かめるためのツールです。

- 会場（部屋の寸法・スクリーンの大きさと高さ・スクール/シアター形式・席数）を設定
- 座席表から好きな席を選んで、その席に座った視点で会場を見る（前の人の頭もちゃんと邪魔になる）
- 自分の PDF / 画像スライドをドラッグ&ドロップしてスクリーンに投影
- 視力を変えるとぼやけ方を再現。ズームするほど正確になります
- 「読める最小文字サイズ」を 1080p の px と PowerPoint の pt で表示。座席表をヒートマップにして、後ろの席でも本文が読めるか一目で確認
- 登壇者視点で、聴衆の顔ぶれを眺めることもできます

## 使い方

| 操作 | 内容 |
| --- | --- |
| ドラッグ / 矢印キー | 見回す |
| ホイール / ピンチ / `+` `-` | ズーム（視野角を変える） |
| `PageDown` `PageUp` / `N` `P` / `Home` `End` | スライド送り |
| `C` | スクリーンの方を向く |
| `F` | 全画面 |
| `H` | 設定パネルの表示切り替え |

「設定を保存」で会場・席・視力などがブラウザに保存されます。読み込んだスライドは IndexedDB に保存され、再読み込みしても残ります（サーバーには一切送信されません）。

## 読みやすさの計算

- 視力は日本式の小数視力（1.0 = 20/20）。最小分離角 MAR = 1 / 視力 [分]
- 文字が判読できる限界は字の高さが 5 MAR（ランドルト環・スネレン視標の基準）
- 楽に読むには限界の 2 倍程度の余裕が要る（acuity reserve）ので、10 MAR を「読める」基準にしています
- 全角文字の字面はフォントサイズの約 88%
- 見上げる角度による縮み（短縮）も考慮しています

数値はあくまで目安です。プロジェクターのコントラストや会場の明るさでも変わります。

## 開発

```bash
npm install
npm run dev          # http://localhost:5173
npm test             # ユニットテスト (Vitest)
npx playwright install chromium
npm run test:e2e     # E2E テスト (Playwright, ソフトウェア WebGL)
npm run test:all     # 型チェック + ユニット + ビルド + E2E
npm run deploy       # Cloudflare Workers (Static Assets) へデプロイ
```

技術スタック: Vite + TypeScript + three.js + pdf.js。デプロイ先は Cloudflare Workers の Static Assets です（`wrangler.jsonc`）。

## 構成

```
src/
  core/        3D に依存しない純粋なロジック（すべてユニットテスト済み）
    layout.ts    部屋・座席配置・プリセット
    optics.ts    視角・可読文字サイズ・視力ブラー
    occupancy.ts 聴衆の配置（シード付き乱数、スライダーで人が席を移動しない）
    state.ts     設定の検証と保存
  scene/       three.js のシーン（部屋・机椅子・聴衆を InstancedMesh で描画）
  slides.ts    デモスライド / PDF / 画像の読み込みと IndexedDB 保存
  main.ts      UI
tests/
  unit/        Vitest
  e2e/         Playwright
```

着想: [@stefafafan さんのポスト](https://x.com/stefafafan/status/2126989360361021563)

# TEC-003 共通基盤PoC

対象は Issue #30 の L（ローカル・CI）。基準は main `b1538428ea54a8061c6beac4e5ca798f19d5dc9e`、承認済み #29 の HEAD `f140e75fed9ce961598824b638b2f9798b62d42c` と tree `4258ff6a6ffd6c4ba194cb2024d320f51801c975` が一致。#28 は completed。対象と合否条件は [TEC-002計画](../../docs/architecture/common-poc-plan.md) の23 IDとPOC-J01〜06を参照。COM/PNL/TCM/NFR、4代表の個別要件、カタログ・スキーマ、個別ゲートの正本は基準コミットを参照する。

## 再現

リポジトリの対象コミットから `poc/common` を作業ディレクトリにし、固定の Node.js 24.24.0 と npm 11.21.3 を使う。

```sh
export ASTRO_TELEMETRY_DISABLED=1
npm ci
npm run verify
npx --no-install playwright install --with-deps chromium
npm run unit
npm run browser
```

既存の Chromium を使う場合は `POC_CHROMIUM=/path/to/chromium npm run browser`。ローカルで画面を見る場合は検証後に `node test/server.mjs` を起動し、表示される loopback URL を使う。`dist/` は静的成果物。Lサーバーはテストごとに専用の一時ディレクトリを使い、状態JSON・ガード・切替元を成果物の外に置く。CSPは L サーバーの HTTP 応答で検証する。テストの状態障害、時計注入、保存失敗の注入は `test/` 内にある。

- `evidence/build.json` に実行時刻、基準/実行コミット、依存の公式npmメタデータ、静的成果物の全パスとSHA-256、V1/V2・状態改訂、Action SHA、lockfile不一致拒否の出力を保存。
- `evidence/audit.json` に固定された全依存の監査結果。`css-what` は初回監査で GHSA-4x64-245j-54h4、GHSA-2xp8-p559-r942、GHSA-9j36-46c5-8qff が報告されたため、間接依存を 8.1.0 に固定した。上流パッケージの宣言範囲をまたぐため、該当するビルド経路の実測と上流更新を追跡する。直接依存の Node/npm 条件・peer・ライセンス・公式リポジトリはビルド証跡に収録。出典は [Astro](https://github.com/withastro/astro)、[Preact](https://github.com/preactjs/preact)、[TypeScript](https://github.com/microsoft/TypeScript)、[Vitest](https://github.com/vitest-dev/vitest)、[Playwright](https://github.com/microsoft/playwright)、[Node.js配布](https://nodejs.org/dist/v24.24.0/)、[npm CLI](https://github.com/npm/cli)。
- `evidence/unit.json` と `evidence/browser.json` に試験名、件数、期待値アサーションに対する結果、失敗内訳、注記を保存。Playwright の失敗トレースはローカルの `test-results/` に出力する。PRのワークフローは head SHA をチェックアウトし、証跡 JSON のみを保存する。

## Lの試験対応

I は個別ページ、P はパネル、O は対象外となる別ツール。試験名の先頭にIDを付けた。Vitestは制御時刻・順序・旧通知などを隔離して検証し、PlaywrightはChromium・実IndexedDB・Worker・静的HTTPと合成障害を使う。表の操作と期待値を試験コードで固定する。

| ID | 前提・操作と期待値 | 証跡 |
|---|---|---|
| A-01 | 固定ツールチェーンとロックで独立した2作業領域に `npm ci`。型検査、監査、生成パスと全SHA-256の一致。package.jsonのAstro版だけを変えると `npm ci` が不一致で失敗。 | build/audit JSON |
| A-02 | `pull_request`、contents read、固定Action、資格情報の永続化なし。ビルド内の拡張子・秘密値形式・開発専用パスを検査。loopbackで代表導線・直接URL、独立fixtureは200/no-store/JSON、ガード・途中ファイルは404。 | build/browser JSON |
| A-03 | 配信先のルート・V1/V2全ハッシュを検査し一致時のみ閉鎖切替。中断は503、互換版で復旧しHTMLハッシュ一致。状態改訂と別サイト相当の固定ファイルは維持。 | browser JSON |
| B-01 | L対象外。実HTTPS認証・誤認証・別名/親・平文アクセス・経路隔離。 | S未実施 |
| B-02 | L対象外。実パス/継承・非公開領域・容量・既存サイト基準値を読取確認。 | S未実施 |
| B-03 | L対象外。実ヘッダー・CSP・認証とnoindex。 | S未実施 |
| C-01 | 状態fixtureの改訂1→2を原子的に置換。中断時は旧バイト列、置換後は新バイト列、保留応答は完全な旧バイト列のみ。作業ファイル404、別セッションも停止。 | browser JSON |
| C-02 | 初期拒否と要求開始後59,999/60,000 msを比較。新旧の応答順逆転、同一版同一本文の再取得、旧版・同一版別本文・古いDate/Age/Cache-Control、形式/互換版・型不一致、5秒到達と期限をまたぐ遅延。期限を延長せず新改訂で明示再許可。 | unit JSON |
| C-03 | 401/404/503、通信断・破損、4,999/5,000 ms timeout、前後の時刻飛び。実ブラウザで未確認開始、オフライン・オンライン、履歴復帰・休止相当、時刻変更。有効な新応答まで表示・業務操作が閉じる。 | unit/browser JSON |
| C-04 | I/P×停止判明/期限切れ/確認失敗×編集と保存/自動計算/処理中/完了通知直前/コピー直前/結果取得直前の独立36組。業務UI・保存・出力を拒否し、保留通知を解放しても結果0。保存内容は維持。 | browser JSON |
| C-05 | 改訂7の停止を維持しV2→互換V1を実切替。既存・復帰・新規タブ、V2旧HTMLと資産、保存済み形式と未知形式、静的SEOと消去を確認。非互換は別途改訂8で閉鎖維持。 | browser JSON |
| D-01 | 初期6候補の停止フィルターと0件、再許可の非自動追加、全削除・再読込。I/P/O別の明示保存と未保存、面移動と別プロファイル。メモtitle/body、ToDo title/done/dueだけを検査。 | unit/browser JSON |
| D-02 | 2タブ同版から配置更新/I消去/P消去/P配置削除/初期化の5組。取消の世代不変、成功後の旧書戻し拒否、再追加空・初期候補・他面保持と再読込を確認。 | browser JSON |
| D-03 | 利用不可/容量超過、保存データ・レイアウトの破損/未知版、初期化の実トランザクション中断。誤成功や無断消去なし。I/P消去・P配置削除の実中断と、配置だけ消えた合成部分失敗はD-04と照合。 | browser JSON |
| D-04 | メモ/ToDoそれぞれで3停止条件×I消去/P消去/P配置削除の18組。確認中も内容非表示、取消、実中断、配置欠落の合成再試行、改訂3で再訪、非復活、対象外と既出力保持。Oを利用できるのは有効許可ありの場合。 | browser JSON |
| E-01 | I/PでT01〜05。日本A=3、猫😀=2、国旗=2。CRLF/CRの計測量UTF-8 10/8。残り/超過/順序、原文保持、E_LIMIT/E_TEXTとコピー失効、別面入力移送なし。 | unit/browser JSON |
| E-02 | 移動と幅変更を実ドラッグ・キーボードのみ・クリックのみ・タップのみで別々に実行。順序、非重複、幅、拡大復帰、フォーカス、操作ラベルと4.5:1/3:1。追加/削除はD-02/E-03/F-02と照合。 | unit/browser JSON |
| E-03 | 6→30配置、重複・上限拒否、320/390/768/1366/1920px、広→狭→広。狭幅1列・横スクロールなし・追加削除と主要操作・再読込配置を確認。 | browser JSON |
| E-04 | 実Workerと固定Blob A/B。連打、中断、入力変更/再実行、合成失敗→B成功、入出力SHA、既出力失効、拡大と初期化制限、手動取得・解放。合成旧A通知をB開始前とB実行中に分け、Bだけを出力。 | unit/browser JSON |
| F-01 | 入力・保存・合成ファイル名/入力/結果マーカー、通信/参照元/コンソール/保存を照合。無害なタグはテキスト。実効CSPの下で同一オリジンの遷移・資産・状態のGETのみ。 | browser JSON |
| F-02 | JSなしで公開相当HTMLのtitle/説明/本文/canonical/sitemap、JSありで検索/カテゴリ/0件/追加。停止と復旧はC-05の成果物を用い、noindex付き消去専用導線を維持。 | browser JSON |
| F-03 | L対象外。指定PC・回線条件のコールド起動と操作の実測。 | S/D未実施 |
| F-04 | L対象外。Windows Chrome/Edge、macOS Safari/Chrome、iOS Safari、Android Chromeの実機確認。 | S/D未実施 |

## 残事項と判定境界

- Sは全件未実施。A-03、B-01〜03、C-01〜05、D-04、F-01〜04の指定範囲が残る。B-02の読取確認、専用ガード、B-01、承認済み成果物の配備の順。状態・応答ヘッダー・キャッシュ経路・互換復旧と隔離の実証が必要。D-04はメモ/ToDoごとに停止判明×I消去、期限切れ×P消去、確認失敗×P配置削除の6代表。停止と静的SEOを整合させ、撤去後の隔離と既存サイト応答も確認する。
- Dは全件未実施。C-03/D-01/D-04/E-02〜04の代表条件とF-03/04が残る。CIのChromiumは実機・実Safariの証跡に代用しない。対象端末/OS/安定版、狭幅・タップ・休止復帰、保存/消去・ローカル出力と性能条件を実施担当Issueで確定する。
- 許可更新は固有リクエスト、`no-store`、時刻、改訂・互換性を用いたPoC方式。Sの実配信経路による真正な鮮度は未確認。15秒/5秒/60秒はPoCでの値。停止・非表示・復帰の再確認時に未保存の編集・処理結果を破棄する。IndexedDBの世代は全体で1つなので別面の変更も競合とする。配置はCSS Gridの順序と1/2列幅で実証した。
- 共通基盤とLの証跡について独立レビューとオーナー判定が必要。さくらの操作、個別技術ゲートの判定、製品受入、公開は対象外。

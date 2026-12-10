# TEC-004-STEP3-① 配備物と検証環境での作業手順案

準備対象はサクパネ検証環境。基準main `e4693b5818fad63675a75975cd269cea440a9d86`、承認済みHEAD `b3c6b3188671ff1b1d796f3685dbd8429fc0ae07` は同一tree `6653dc5f78ac0f44e4e69795d28b121e2817f20b`。以下の実機操作は、対象と手順を承認した後にオーナーが実施する。

## 配備物と照合

`tec004-static-b3c6b318.tar.gz` は静的4版（`static/<版>/`）と、版別の全ファイルSHA-256（`manifests/<版>.sha256`）を収録。合成状態fixtureは `tec004-state-fixtures.zip`、両アーカイブの検証値は `SHA256SUMS`。

| 静的版 | ファイル数 | ファイル内容の容量（bytes） | Lと一致したmanifest SHA-256 |
| --- | ---: | ---: | --- |
| v2（dist） | 49 | 96,178 | `a639afee94aa09ce31ddadc9831ea25a4a2e75a4e1ba377e347ca38665d9d2c0` |
| v1-open | 49 | 96,178 | `8a928d6b4b1c2c26da94cb19423f82687b2e168e9c270b356d7090069380b96f` |
| v1-stop | 49 | 95,845 | `fe29c49ccbb24b4077dd0c18e80522b15c9609b710c3732a512f1731feca7f26` |
| v2-stop | 49 | 95,845 | `e837ed2f973932abedcf15738c767d09bf56756622966ee4d37c8090f1d18f21` |

manifest SHAはLの `JSON.stringify(files)` に対する値。展開後は版別の `.sha256` で各ファイルを検査する。L証跡artifact 16369631723のZIPは登録SHA-256と全6 JSONのCRCが一致し、`build.json` と今回のビルド・再展開後の4版で全196パスとファイルSHA-256が一致した。Node 24.24.0 / npm 11.21.3で `npm ci`、`npm run verify` を実行。クリーン2ビルドと配備用v2は49ファイル一致。型検査、lockfile不一致拒否、HTML・SVGの正負の構造検査を通過した。固定ツリーの監査は検出0件。単体28/28、既存Chromium 156.0.8078.79でPlaywright 170/170が合格（失敗・スキップ・flaky各0）。overrideなしでは `css-what` 6.2.2/7.0.0、3件のアドバイザリと中8件（依存への波及込み）を検出。HTML経路の `^6.1.0`、SVG経路の `^7.0.0` が固定8.1.0を含まないため、DEC-039の固定版PoCビルド限定の扱いを継続する。

静的アーカイブは99,108 bytes、静的ファイル計384,046 bytes、manifest込みの展開内容は402,626 bytes。合成fixture ZIPは888 bytes、展開内容は2,193 bytes。現行・切替候補・退避を独立に1版ずつ置く場合は最大96,178 bytes × 3。4版を保持した場合の内容サイズはアーカイブ込みで約0.8 MB。Cloud上の静的4版の展開実使用量はmanifest込みで1,676 KiB。追加3版コピー、アーカイブ、fixtureを含めてCloud実測ベースでは約3 MiB。配備前に検証領域の `du -sk`、`df -k` と契約クォータで空きと退避の余裕を照合する。

## 1. 閉鎖のまま確認・展開

1. 検証用の正規HTTPS、専用公開ルートと専用非公開作業領域の正規化実パス、閉鎖状態（既存開放マーカーがないこと）を照合する。非公開領域の権限700、専用Basic認証、既存ガード、共用親の継承を確認する。通常DNSで正規HTTPS・TLS検証が成立することを確認し、既存3サイトのHTTPS基準応答200/503/401を控える。
2. B-01残確認として、正規HTTPSの認証済み通常経路503と無害な確認ファイル200、未認証・誤認証401、平文403かつ認証要求なしを再確認する。親・初期ドメイン・別名では、確認ファイル、非公開作業/バックアップ/認証資材の想定URL、不存在URLが403/404で、対象本文を取得できないことを確認する。資材・不存在は閉鎖503でも本文が出ないことを確認し、後の認証済み試験時に想定対象の403/404も別に確認する。リダイレクトは追従せず、資格情報は正規HTTPSに対話入力する。想定外の応答なら閉鎖を維持する。
3. アーカイブ2点と `SHA256SUMS` を既存の認証済み転送経路で専用非公開作業領域へ手動転送する。受領側で `shasum -a 256 -c SHA256SUMS` を実行し全件OKを確認する。静的アーカイブは `tar -tzf tec004-static-b3c6b318.tar.gz` で一覧を確認してから新規の空ディレクトリへ展開する。fixture ZIPは独立した非公開ディレクトリに展開する。
4. 展開先を `CHECK` とし、4版それぞれで下記を実行する。パス差分・ハッシュ差分・特殊ファイルがあれば保留する。

```sh
cd "$CHECK" || exit 1
for version in v2 v1-open v1-stop v2-stop; do
  manifest="$CHECK/manifests/$version.sha256"
  (cd "static/$version" && shasum -a 256 -c "$manifest") || exit 1
  awk '{print "./" $2}' "$manifest" | LC_ALL=C sort > "$CHECK/expected.paths"
  (cd "static/$version" && find . -type f -print) | LC_ALL=C sort > "$CHECK/actual.paths"
  cmp "$CHECK/expected.paths" "$CHECK/actual.paths" || exit 1
  [ -z "$(find "static/$version" ! -type d ! -type f -print)" ] || exit 1
done
```

## 2. 閉鎖中の配置・切替と独立した状態更新

1. 初回候補は `v2` と `open-r1.json`。切替は一人ずつ行い、正規HTTPSの認証済み通常経路が503の間に進める。公開ルートの静的対象は `index.html`、`sitemap.xml`、`_astro/`、`catalog/`、`panel/`、`tools/`、`erase/`。既存版があればこの7項目を専用非公開領域の一意な退避先へ移し、版とmanifestを控える。候補版からこの7項目だけを公開ルートへ置く。認証・閉鎖設定と確認ファイルは既存のまま運用し、配置直後に公開ルート上で候補manifestの照合と7項目内の全パス確認を行う。
2. 状態の原本は専用非公開領域で管理する。公開ルートでは完全な `/publication.json` だけを配信する。非公開作業領域の同一ファイルシステム上で一時ファイルを作り、`format=1`、整数の改訂、対応アプリ版、真偽値の許可表、SHA-256、配信に必要なファイル権限を確認してから一時ファイルを公開ルートの `publication.json` に単一renameで置換する。作成前に配置先と作業領域のファイルシステムが同一と確認する。中断時は閉鎖したまま、置換前は現行バイト列、置換後は新バイト列を照合する。通常の状態更新は改訂を上げ、同一改訂の本文を変更しない。Sで置換中の並行GETが完全な旧または新のSHA-256だけを返し、切替後は別セッションでも最新改訂を取得することを確認する。状態と静的一覧・SEOが変わる切替は閉鎖中に行い、両者の整合を確認する。
3. 認証済み試験への開放は別途承認後。認証と正規Host/HTTPS制限を維持し、HTML・状態JSON・CSS/JS・サイトマップ・消去導線のGETを確認する。平文・親・初期・別名・未認証・誤認証から実成果物や状態JSON、認証資材、作業ファイルが取得できないことを再確認する。存在しない経路は正規HTTPS認証済みで403/404とし、ディレクトリ一覧も出さない。ブラウザと実応答で `X-Content-Type-Options: nosniff`、`X-Robots-Tag: noindex`、`Referrer-Policy: no-referrer`、実MIME（HTML `text/html`、CSS `text/css`、JS `text/javascript` または `application/javascript`、サイトマップ `application/xml` または `text/xml`、状態 `application/json`）を確認する。HTML、停止案内と状態JSONは `Cache-Control: no-store`、状態はクエリ付きGETで200/JSON、要求開始時刻より2秒を超えて古くなく受信側時刻より2秒を超えて先行しない `Date` と、`Age` なし又は0を確認する。CSPは下記を基準に実効を確認する。

```text
default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; worker-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'
```

## 3. 復旧と判定

- 互換復旧は `v2-stop` と `note-stop-r7.json` から、閉鎖中に同じ状態本文・改訂7を維持して `v1-stop` へ静的版だけを切り替える。版、対応アプリ、全SHA、停止中の一覧とサイトマップ、noindex付き消去導線を確認する。認証済み実証では旧HTMLと資産、既存・復帰・新規タブからの停止維持も確認する。
- 停止前の `v1-open` は静的表示の不一致により拒否する。負例の `note-stop-v2-only-r8.json` を使用する試験では `v1-stop` を互換外として拒否し閉鎖を維持する。改訂8から復旧する場合はその改訂と整合する `v2-stop` を使う。中断・不一致・隔離失敗時は閉鎖し、退避版が現行状態と整合する場合に限って戻す。状態の改訂は巻き戻さない。
- 配置・切替後はB-02の容量・実パス・既存3サイトの基準応答200/503/401を再比較する。状態の原子的置換や実配信での鮮度・停止・復旧はSで実測する。今回の準備では、検証サーバーへの転送・配備・設定変更・閉鎖解除、およびS/D実証は未実施。

[Issue #32 の準備指示](https://github.com/hitosh308/sakupane/issues/32) · [L実証 CI run](https://github.com/hitosh308/sakupane/actions/runs/48479846679)

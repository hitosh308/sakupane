# TEC-004-STEP3-⑨ FIX01配備物の受渡し・再配備手順

対象はサクパネ検証環境。承認済みHEAD `59e54120837d217e3a79e196c85472ff504b575c` と基準main `28ad9de5a5a58e78026a66b724118eb414094630` は同一tree `00067e5a6cbfd60418466c7a2f813bf2a33109bc`。実機作業は対象と手順の承認後にオーナーが行う。

## 1. 取得・照合

GitHub Actionsの受渡しZIPをダウンロードし、引継ぎ報告の外側ZIPのSHA-256と照合する。ZIPを空の作業領域へ展開し、`shasum -a 256 -c SHA256SUMS` で静的アーカイブ `tec004-static-59e54120.tar.gz` と合成状態fixture `tec004-state-fixtures-59e54120.zip` を照合する。ZIP/tarの全項目について、安全な相対パス、重複なし、通常ファイル・ディレクトリのみを転送・展開前に確認する。

受渡しZIPを既存の認証済み転送経路で検証環境の専用非公開領域（新規受領ディレクトリ、権限700）へ転送し、受領側で外側ZIPと内部2点のSHA-256を再照合する。静的tarと状態fixture ZIPは別々の空の非公開ディレクトリに展開する。静的アーカイブの展開先で4版の全パスとSHA-256を確認する。

```sh
set -eu
check_dir=$(pwd -P)
for version in v2 v1-open v1-stop v2-stop; do
  manifest="$check_dir/manifests/$version.sha256"
  test "$(wc -l < "$manifest")" -eq 49
  (cd "static/$version" && shasum -a 256 -c "$manifest")
  awk '{print "./" $2}' "$manifest" | LC_ALL=C sort > expected.paths
  (cd "static/$version" && find . -type f -print) | LC_ALL=C sort > actual.paths
  cmp expected.paths actual.paths
  test -z "$(find "static/$version" ! -type d ! -type f -print)"
done
```

| 版 | 照合基準のmanifest JSON SHA-256 |
| --- | --- |
| v2 | `d43cb937b6a66b7035e260404d9508e8720b4ca5f65574d9b38d1fa89bac88fe` |
| v1-open | `739d0610a4f3575ffe128479239a3683425e1abcb48af7328b81fd9d21cd29bf` |
| v1-stop | `fd77b897e70cc06e13ec8b19b6b501e6106c89e38eb9ebb3e4a5133a7fd6cd15` |
| v2-stop | `0fd7b36a65a3d6aa947bf6f980545f25bbe95cf08c2c957c3c265bf41fc24f55` |

表の値はCIの `build.json` にある `SHA-256(JSON.stringify(files))`。同梱する `manifests/<版>.sha256` は各静的ファイルの照合用。既存CIの単体34件、ブラウザ170件、固定依存監査0件、J04構造確認、再現ビルドの証跡を使用する。 [FIX01のCI](https://github.com/hitosh308/sakupane/actions/runs/48516437425) · [Issue #33](https://github.com/hitosh308/sakupane/issues/33)

## 2. 承認後の閉鎖切替

1. 正規化した検証環境の公開ルートと非公開作業領域、同一ファイルシステム、空き容量と退避余裕、既存ガードのSHA-256、現行 `publication.json` のSHA-256・改訂・対応版、現行静的版の全ファイルを照合する。Issue #32の最終記録は旧v2/r1。運用中の状態を読み取り、FIX01の通常版 `v2` と現行状態の整合を確認する。想定と違えば切替を保留する。
2. 既存の開放マーカーを扱う承認済み手順で閉鎖し、正規HTTPS・Basic認証済みの通常経路が503、未認証は401、平文は403、親・初期・別名経由と非公開資材の想定URLは403/404で本文を取得できないことを確認する。
3. 閉鎖中に現行の静的7項目（`index.html`、`sitemap.xml`、`_astro/`、`catalog/`、`panel/`、`tools/`、`erase/`）を一意の非公開退避先へ移し、FIX01の `static/v2/` から同じ7項目を置く。公開ルートのこの範囲で全49パス・SHA-256を候補manifestと照合する。ガード・認証の同一性、現行状態のSHA-256と改訂、閉鎖状態を再確認する。状態fixtureは後続の承認済み試験に使用する。通常版の切替で状態を初期化せず、ブラウザの保存データを維持する。
4. 不一致や中断があれば閉鎖を維持する。退避版の全パス・SHA-256と現行状態との互換性を確認できた場合に限り、静的7項目を復旧する。状態の本文・改訂を巻き戻さず、復旧後も同じ照合を行う。

## 3. 限定開放後の実機確認

- 別途承認後、既存の正規Host・HTTPS・Basic認証の下で限定開放し、未認証401、平文403、親・初期・別名経由403/404を代表経路で再確認する。認証済みでHTML・資産・サイトマップ・状態JSONの応答と実効ヘッダーを確認する。状態GETは200、`application/json`、`Cache-Control: no-store`、`Age` なし又は0、`Date` あり。異常時は閉鎖へ戻す。
- 認証済みブラウザで、HTTP Dateが要求開始の10秒前から応答時刻の10秒後の範囲で許可され、通常の一覧とマイパネルが表示されることを確認する。r1の場合は公開対象35件と初期配置6件を目安に、現行状態と端末の保存状況に照らして確認する。時計差はHTTP Dateの秒精度を含めて記録する。内部の経過時計差の判定は2秒、許可期限は要求開始から最大60秒。
- 停止・復旧の実証は別途承認後に行う。現行より高い改訂の独立状態を同一ファイルシステム内のrenameで反映し、メモ停止が一覧・サイトマップ・既存タブに反映されることと消去導線を確認する。対応版がv1/v2の停止状態では同じ本文・改訂のまま `v2-stop` → `v1-stop` の閉鎖切替で停止を維持できる。停止前の `v1-open` およびv2専用状態に対する `v1-stop` は適合しないため切替を保留する。fixtureの改訂1/7/8が現行改訂を下回る場合は、現行を巻き戻さず承認済み試験手順で改訂を確認する。隔離、正常表示、停止・復旧の結果を記録してS/D実証を再開する。 [Issue #32](https://github.com/hitosh308/sakupane/issues/32)

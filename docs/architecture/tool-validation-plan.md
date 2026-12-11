# 個別ツールの実装時技術検証計画

[TEC-007（#39）](https://github.com/hitosh308/sakupane/issues/39) のTEC007-J01/J02（DEC-044/045）は6群の検証条件と証跡共用を定めた。[DSG-001（#47）](https://github.com/hitosh308/sakupane/issues/47) のDSG001-J01（DEC-046）により独立した個別PoCを終了し、[基本設計・実装計画](product-design.md)に従って本実装と技術検証・通常受入を同じIssue／PRで扱う。#40〜45はopenの参照・判定追跡先として既存のチェックと証跡を維持する。検証専用Issueや別台帳は追加しない。

[カタログ](../../catalog/mvp-tools.json) の30候補（通常13、条件付き17）と未選定271件（将来260、保留11）を維持する。承認済みの共通・横断35要件と104受入条件、個別30仕様・94規則・78エラー・170試験定義（正常31、境界55、異常84）、計274条件・定義を適用する。

## 実行単位と優先順位

| グループ・参照Issue | 優先 | ツール／検証ID／質問 | 方式・順序 |
|---|---:|---:|---|
| G01 JSON・Base64・差分・税計算 [#40](https://github.com/hitosh308/sakupane/issues/40) | 1 | 4／9／7 | 標準API・字句走査・BigIntを優先。JSONの字面保持と非送信から着手し、Base64・差分は境界と中断の観測手順を共用。税は独立した十進正答で並行可 |
| G02 常設型 [#41](https://github.com/hitosh308/sakupane/issues/41) | 1 | 3／9／5 | IndexedDBを優先。メモ・月間カレンダーを先行し、保存・消去・競合の手順をToDoにも適用 |
| G03 PDF [#42](https://github.com/hitosh308/sakupane/issues/42) | 1 | 2／6／6 | pdf-libを候補とし、必要時にqpdf WASMを比較。結合の重大拒否を確認して分割へ展開。安全性と構造保持は別観測 |
| G04 画像 [#43](https://github.com/hitosh308/sakupane/issues/43) | 2 | 3／9／8 | ブラウザデコードとCanvas／OffscreenCanvasを優先。向き・透過・色・破損・展開量の試料を共用し、操作ごとに判定 |
| G05 CSV/Excel [#44](https://github.com/hitosh308/sakupane/issues/44) | 2 | 3／9／7 | 標準APIを優先し、必要時に公式配布候補を比較。CSVの文字・型保持と危険な出力の拒否を先行し、成立後に性能・対応範囲とXLSX双方向を確認 |
| G06 日付・暦 [#45](https://github.com/hitosh308/sakupane/issues/45) | 2 | 2／8／4 | 標準APIと版付き公的データを優先。配布条件・更新運用を先行調査し、月末・年越し・うるう日の試料をG02と共用 |

共通基盤＋文字数チェックの後は、初期配置候補を優先する。条件付きではJSON、メモ、月間カレンダーを先行し、PDF結合は重大拒否条件と依存の安全性が成立次第進める。実装は共用する機構・試験と依存に応じて並行できる。候補依存は[技術選定方針](technology-selection.md)を参照する。

## 元IDと検証方法の索引

各ツールの個別JSONにある `validation_requirements`（`expected`、`source_refs` を含む）、`open_questions` と関連受入テストが正本。表の重点を手がかりに、実行時に元IDの全適用条件と期待値を読み、対応する観測・証跡を記録する。条件付き17ツールに検証50 ID・質問37件（Q_GATE 17、その他20）、通常品質に質問2件を割り当てる。その他22件の引継ぎは[非機能要件](../requirements/non-functional.md)を参照する。

| グループ | 個別仕様 | 検証ID | blocking質問 | 検証方法・観測の重点 |
|---|---|---|---|---|
| G01 | [TOOL-JSON-WORKBENCH](../requirements/tools/TOOL-JSON-WORKBENCH.json) | `V_SOURCE_1`、`V_SOURCE_2`、`V_CATALOG` | `Q_GATE`、`Q_JSON` | L字句・大整数/指数/重複キー/順序/非BMP診断の独立正答、D境界/中断、合成マーカーの非送信/非永続化/明示コピー。V_CATALOGはV_SOURCE_1とV_SOURCE_2を参照。 |
| G01 | [TOOL-BASE64-CODEC](../requirements/tools/TOOL-BASE64-CODEC.json) | `V_SOURCE_1`、`V_CATALOG` | `Q_GATE`、`Q_BASE64_LIMIT` | L厳密な標準/URL安全型・UTF-8/16進往復、桁/余剰ビット、文字列表示、D入力/復号長・中断・明示コピー/非送信。 |
| G01 | [TOOL-TEXT-DIFF](../requirements/tools/TOOL-TEXT-DIFF.json) | `V_SOURCE_1`、`V_CATALOG` | `Q_GATE`、`Q_DIFF_LIMIT` | L固定差分正答、同点・終端LF・NFC旧新位置、D長文/反復行の処理・表示上限/中断/遅延結果破棄。 |
| G01 | [TOOL-TAX-AMOUNT-SANDBOX](../requirements/tools/TOOL-TAX-AMOUNT-SANDBOX.json) | `V_SOURCE_1`、`V_CATALOG` | `Q_GATE` | L十進の独立正答、税込/税抜・負明細・率0・丸め、非整数E_VALUE、金額整合・制度保証なし。 |
| G02 | [TOOL-SCRATCH-NOTE](../requirements/tools/TOOL-SCRATCH-NOTE.json) | `V_SOURCE_1`、`V_CATALOG`、`V_CATEGORY` | `Q_GATE`、`Q_NOTE_LIMIT` | L/D面別の未保存/明示保存、再読込、共有端末、世代競合、明示消去/再追加/初期化・失敗/再試行・非復活、文字数/寿命候補、許可項目/非送信。 |
| G02 | [TOOL-QUICK-TODO](../requirements/tools/TOOL-QUICK-TODO.json) | `V_SOURCE_1`、`V_CATALOG`、`V_CATEGORY` | `Q_GATE`、`Q_TODO_LIMIT` | 同保存fixture/手順、許可項目名/状態/期限、件数・文字長/寿命、世代/消去/非復活・対象外保持。 |
| G02 | [TOOL-CALENDAR-GLANCE](../requirements/tools/TOOL-CALENDAR-GLANCE.json) | `V_SOURCE_1`、`V_CATALOG`、`V_CATEGORY` | `Q_GATE` | L/D週開始曜日のみ保存、別面非同期、閲覧月/選択日非保持、消去・競合/破損・失敗/共有端末・非送信。暦境界fixtureをG06と共用。 |
| G03 | [TOOL-PDF-MERGE](../requirements/tools/TOOL-PDF-MERGE.json) | `V_SOURCE_1`、`V_CATALOG`、`V_CATEGORY` | `Q_GATE`、`Q_PDF_LIMIT`、`Q_PDF_FEATURES` | L署名/暗号化/破損/能動機能/判定不能を各々E_PDF・出力0、順序/回転/寸法/内容/元SHA・保持範囲、D対象ビューアで意図しない実行等0/互換、件数/ページ/バイト/メモリ/中断。 |
| G03 | [TOOL-PDF-SPLIT](../requirements/tools/TOOL-PDF-SPLIT.json) | `V_SOURCE_1`、`V_CATALOG`、`V_CATEGORY` | `Q_GATE`、`Q_PDF_LIMIT`、`Q_SPLIT` | 同PDF拒否fixtureで分割はE_INPUT・出力0（結合はE_PDF）。4ページ1始まり閉区間・重複区分・グループ失敗の全出力0、属性/互換/境界を分割経路で確認。 |
| G04 | [TOOL-IMAGE-COMPRESS](../requirements/tools/TOOL-IMAGE-COMPRESS.json) | `V_SOURCE_1`、`V_CATALOG`、`V_CATEGORY` | `Q_GATE`、`Q_IMAGE_LIMIT`、`Q_QUALITY` | L/D方向/透過/色/破損/画素・展開量、同形式出力、容量と画質下限等号/両立不能/再圧縮劣化、中断で出力無効化。 |
| G04 | [TOOL-IMAGE-RESIZE](../requirements/tools/TOOL-IMAGE-RESIZE.json) | `V_SOURCE_1`、`V_CATALOG`、`V_CATEGORY` | `Q_GATE`、`Q_IMAGE_LIMIT` | 同画像fixture、補正後寸法/縦横比/丸め/拡大ぼけ、情報保持・上限/中断。 |
| G04 | [TOOL-IMAGE-FORMAT-CONVERT](../requirements/tools/TOOL-IMAGE-FORMAT-CONVERT.json) | `V_SOURCE_1`、`V_CATALOG`、`V_CATEGORY` | `Q_GATE`、`Q_IMAGE_LIMIT`、`Q_FORMATS` | 同fixture、PNG/JPEG/WebPの実形式組合せ・透明背景の明示確認・色差/複数フレーム拒否・境界/中断。 |
| G05 | [TOOL-CSV-ENCODING-REPAIR](../requirements/tools/TOOL-CSV-ENCODING-REPAIR.json) | `V_SOURCE_1`、`V_CATALOG`、`V_CATEGORY` | `Q_GATE`、`Q_CSV_SCOPE` | L CP932/UTF-8 BOMバイト正答・往復、001/引用改行/異常表、E_LOSS・既存U+FFFD、D対象ソフト版/取込条件・安全未確認出力E_FORMULA/出力0/無断置換なし・上限/復帰。 |
| G05 | [TOOL-CSV-APPEND](../requirements/tools/TOOL-CSV-APPEND.json) | `V_SOURCE_1`、`V_CATALOG`、`V_CATEGORY` | `Q_GATE`、`Q_CSV_SCOPE` | 同CSV共用fixture、列名/重複/異名1対1/欠損/0行・順序/ファイル別件数、安全な出力条件・境界。 |
| G05 | [TOOL-CSV-EXCEL-CONVERT](../requirements/tools/TOOL-CSV-EXCEL-CONVERT.json) | `V_SOURCE_1`、`V_CATALOG`、`V_CATEGORY` | `Q_GATE`、`Q_CSV_SCOPE`、`Q_XLSX_FORMULAS` | 同fixture、双方向の文字/型/日付系/独立読取・対象アプリ、CSV安全未確認出力拒否、XLSX文字列保持と数式セル既定拒否を別判定、キャッシュ値化条件/欠損/鮮度明示・展開上限。 |
| G06 | [TOOL-BUSINESS-DAY-CALCULATOR](../requirements/tools/TOOL-BUSINESS-DAY-CALCULATOR.json) | `V_SOURCE_1`、`V_SOURCE_2`、`V_CATALOG`、`V_CATEGORY` | `Q_GATE`、`Q_HOLIDAYS` | L固定暦2026年5月・独自休業日、独立走査/逆順/同日/shiftとE_DATE→E_DATA→E_NO_DAY→E_DATAの順序、D日付/端末差、出典/版/欠損時の更新運用。V_CATALOGはV_SOURCE_1とV_SOURCE_2を参照。 |
| G06 | [TOOL-CALENDAR-ERA-CONVERT](../requirements/tools/TOOL-CALENDAR-ERA-CONVERT.json) | `V_SOURCE_1`、`V_SOURCE_2`、`V_CATALOG`、`V_CATEGORY` | `Q_GATE`、`Q_ERA_RANGE` | L公的施行日境界1989/2019・元年/年だけ候補、模擬改元・旧新版/切戻し、D月末/うるう日/タイムゾーン差と収録範囲/版。V_CATALOGはV_SOURCE_1とV_SOURCE_2を参照。 |
| 通常品質 | [TOOL-TASK-STOPWATCH](../requirements/tools/TOOL-TASK-STOPWATCH.json) | — | `Q_TIMER_SUSPEND` | 制御時計・24h超・再読込と対象実機スリープ/バックグラウンドの実測で継続範囲・通知を決定。 |
| 通常品質 | [TOOL-TEXT-WIDTH-NORMALIZE](../requirements/tools/TOOL-TEXT-WIDTH-NORMALIZE.json) | — | `Q_MAP` | Unicode版/明示カナ対応表・NFKC再現、変更確認前コピー拒否/再編集時失効を設計・品質検証。 |

PDFの拒否ケースは出力ゼロを結合（E_PDF）・分割（E_INPUT）の両経路で個別に確認する。CSVの危険出力試験は有効な合成表で解析成功を先に観測し、数式の非実行と安全未確認出力の拒否を各経路で確認する。

## 着手条件・判定・成果物

1. **準備と着手。** 公式仕様・配布元・保守・ライセンス・既知脆弱性、合成fixture・独立正答・測定条件を確認する。設計・調査は先行できる。承認済み実装Issueごとに基準SHAと対象仕様を固定し、#36の条件と安全な隔離・非公開を確認して着手する。重大な安全性・正確性の条件は実装の初期に確認する。
2. **実装中の隔離検証。** Lは合成データを使う隔離ローカル／CI、Dは承認済み対象OS・ブラウザの実機、Sは必要な場合に別途承認された認証付き隔離配信。最小想定実機で候補上限の前後、処理中断、遅延完了、旧・途中出力無効化と復帰を確認する。対象端末・ビューア・表計算ソフトと版、対応形式・上限・保存寿命・暦範囲等は根拠と実測を基に判断する。標準APIだけの場合も安全な環境と該当実装Issueの着手承認が必要。外部パッケージ取得を伴う実証は [#36](https://github.com/hitosh308/sakupane/issues/36) に基づく安全な環境確認または別途の範囲限定承認が前提。TEC006-J01の承認はCLIの限定隔離実証に限る。製品向けnpm CLIの既知High解消、css-whatの安全な解決または例外承認、共通依存・ライセンス・版の正式固定は#36に残る。
3. **判定と採否。** 各 `tool_id + validation_id` で全必須条件を満たせば合格、逸脱は不合格、必要な環境・ケース・観測が欠ければ未実施。Codexは基準SHA、元ID・質問、方式・依存／環境／版、適用条件、期待値参照と実測、判定・未実施理由、合成fixture・独立正答・証跡の参照、制約と決定案を実装Issue／PRに簡潔に記録し、#40〜45から判定を追跡できるようにする。正式採用にはQ_GATE・必須検証・関連質問の解消とPM独立確認・オーナー採否が必要。縮小案は承認後に再検証し、重大な安全性・正確性・データ保護を満たせる範囲がなければ見送りを提案する。通常13件も該当する品質・安全性受入を行い、通常工程の2質問を該当受入まで追跡する。

## 証跡の共用と製品受入

G01のNode隔離L実測とG02の実IndexedDBのL実測は、既存のハーネス・合成試料・ログとPMの限定確認を参照し、適用条件が一致する範囲で再利用する。ブラウザ固有の条件、隔離の未確認事項、D/Sや製品受入は該当工程に残す。G03〜06は机上調査の候補方式・試料設計・独立正答を再利用し、実測を要する条件は本実装で確認する。

[006-19（#24）](https://github.com/hitosh308/sakupane/issues/24)／[TCM-08](../requirements/tool-common.md#tcm-08-公開技術検証) に従い、技術条件・合成fixture・観測経路・期待値が一致する観測は証跡を共用できる。元ID・出典・適用条件と各IDの判定を残し、期待値が異なる部分は別判定とする。共通PoCのL証跡（D-01〜04、E-04、C-02〜04、F-01）は保存・中断・停止・出力・非送信の一致範囲と観測手順に活用する。疑似ファイルやS/Dの代表結果から実ファイルの安全性・メモリ適合・個別ゲート通過を判定しない。

[技術選定方針の全23 IDの製品引継ぎ](technology-selection.md) と [#32の環境別評価](https://github.com/hitosh308/sakupane/issues/32) を適用する。停止・失効・休止復帰、不可逆引渡し前の出力無効化、保存／消去失敗・再試行と非復活、D-04のS残3組、配備中断と整合旧版の復旧、F-01の通信・URL・アクセスログ照合と不要Cookie分離、F-03正式性能、F-04未確認端末・操作は該当する製品受入・公開工程で確認する。広告・解析を業務処理から分離し、業務値を広告選定・ログへ渡さない。個別採否と製品公開は別承認とする。

# 早寝早起き・睡眠管理アプリ「SleepCoach AI」設計書 (`03_design.md`)

本ドキュメントは、確認済みの機能要望書（`01_request.md`）および要件定義書（`02_requirements.md`）に基づき、既存の Express / TypeScript / EJS / Neon（PostgreSQL）アプリケーションに追加する **「SleepCoach AI（アプリ識別名: `SLEEP`）」** の基本・詳細設計を定めたものである。

※ 本設計書では完成ソースコードは記述せず、責務・インターフェース・データ構造・制約事項を定義する。また、実リポジトリ上で未確認のファイル（`vercel.json` の有無・内容など）は推測で確定せず「未確認（要確認）」として明記する。

---

## 1. 概要・システム構成

### 1.1. 設計対象範囲
* **必須機能（MVP）**:
  * 目標就寝・起床時刻の初回必須設定・更新・既存ログ達成判定の再計算
  * 睡眠ログの新規登録（通常モード／時刻不明モード／お昼寝時間／入力補助UI）・一覧表示・編集・削除
  * 目標達成自動判定（誤差0分・昼寝非影響）および今週（日曜〜土曜の7日間）の週間サマリー集計
* **追加機能（MVP 完了・検証後）**:
  * 今週の睡眠データを用いた AI 睡眠コーチング分析（Gemini API 連携・未設定時デモ応答フォールバック）
  * 寝る前の行動タグ記録および AI アドバイス履歴保存
* **対象外**: ログイン認証、外部グラフライブラリによる描画、共有・通知機能（要件定義書 3.3 節に準拠）。

### 1.2. 全体システム構成
* **アーキテクチャ方針**: 既存の `src/apps/todo/` や `src/apps/ai/` と同様に、責務を **Router / Controller / Service / Model / View / Client JS** に分離する。
* **独立配置**:
  * 画面 URL: `/sleep`
  * API URL: `/api/sleep/*`
  * ディレクトリ: `src/apps/sleep/`, `views/sleep/`, `public/sleep/`, `sql/sleep/`
  * DB テーブルプレフィックス: `sleep_`（既存 `db.ts` の `pool` を共有利用し、新規 `Pool` は作成しない）

```
[ブラウザ]
  ├─ GET /sleep                ──▶ views/sleep/index.ejs (初期HTML描画)
  └─ fetch /api/sleep/* (JSON) ──▶ sleepRouter.ts
                                      ▼
                                 sleepController.ts (入力検証・HTTP応答・next(error))
                                      ▼
                                 sleepService.ts    (時間計算・達成判定・週集計・AI連携)
                                      ▼
                                 sleepModel.ts      (既存 db.ts の pool / パラメータ化SQL)
                                      ▼
                                 Neon PostgreSQL    (sleep_goals, sleep_logs, [sleep_ai_advices])
```

---

## 2. 画面構成・画面遷移・利用手順

### 2.1. 画面構成（1画面完結型ダッシュボード：`/sleep`）
画面は上から順に以下の 5 エリアで構成する。

1. **ヘッダー・目標スケジュール設定エリア（初回必須）**:
   * 現在の目標就寝時刻・目標起床時刻の表示と設定・変更フォーム。
   * 未設定時（`sleep_goals` が 0件）は「最初に目標の就寝・起床時刻を設定してください」という案内バナーを表示し、エリア3（記録フォーム）を非活性化する。
2. **週間サマリーエリア（今週：直近の日曜日〜土曜日の7日間）**:
   * **平均睡眠時間**: 記録が存在する日（未記録日除外）の合計睡眠時間（`duration_minutes + nap_minutes`）の平均（`○時間○分`／0件時は `--時間--分`）。
   * **目標達成率**: 判定対象（通常モード）のうち達成した割合（`○%`／対象0件時は `--%`）。
   * **連続達成日数（ストリーク）**: 最新記録日から遡った `is_achieved = true` の連続日数（未記録日・未達成日で 0リセット、時刻不明日はカウントを進めず判定対象外）。
3. **睡眠記録入力・編集フォームエリア**:
   * 対象日付（デフォルト当日 JST）、就寝時刻・起床時刻入力欄。
   * **入力補助 UI**: 「今寝る時刻をセット」「今起きた時刻をセット」（ブラウザの現在時刻 JST `HH:MM` を入力欄にセット）、代表時刻クイック選択ボタン（`22:30`, `23:00`, `23:30`, `00:00`, `06:00`, `06:30`, `07:00`, `07:30`）。
   * **時刻不明モード切替**: 「時刻不明（おおよその睡眠時間だけ入力）」チェックボックス（ON 時は時刻入力欄を無効化し、夜間睡眠時間の時間・分入力欄を有効化）。
   * **共通項目**: お昼寝時間（0〜360分、未入力時 `0`）、睡眠満足度（1〜5）、一言メモ（0〜200文字）、登録／更新／キャンセルボタン。
4. **AI 睡眠コーチングエリア（追加機能）**:
   * 「AI 睡眠アドバイスを受ける」ボタンと結果表示領域。
5. **過去の睡眠ログ一覧エリア**:
   * 日付降順で表示（日付・時刻または「時刻不明」・夜間睡眠時間・昼寝時間・達成判定バッジ・満足度・メモ・編集／削除ボタン）。0件時は空状態案内を表示。

### 2.2. 画面遷移・状態遷移
```
[既存 TOP画面: /] (導線追加は要確認)
        │
        ▼
[GET /sleep アクセス]
   ├─ 目標未設定 (sleep_goals 0件) ──▶ 目標設定エリアのみ操作可（記録登録はロック）
   │                                       │ [目標保存成功]
   │                                       ▼
   └─ 目標設定済み ──────────────────▶ 通常ダッシュボード（登録・一覧・集計・編集・削除）
                                           ├─ [編集押下] ──▶ フォームに該当行を読み込み更新モードへ
                                           ├─ [削除押下] ──▶ confirm確認後に削除し再集計
                                           └─ [AI分析(追加)] ──▶ 通信中はボタン無効化し結果表示
```

---

## 3. URL・HTTPメソッド・APIまたはフォーム仕様

### 3.1. 画面・必須機能 API（MVP）

| 種別 | HTTPメソッド | URL | 役割・主な入力 | 主な応答（成功 / 失敗） |
| :--- | :--- | :--- | :--- | :--- |
| 画面 | `GET` | `/sleep` | 睡眠管理ダッシュボード初期 HTML 描画 | `200` EJS HTML |
| API | `GET` | `/api/sleep/dashboard` | 目標設定・週間サマリー・ログ一覧（最新30件）一括取得（任意クエリ `?baseDate=YYYY-MM-DD`） | `200` `{ goal, summary, logs }` |
| API | `PUT` | `/api/sleep/goal` | 目標就寝・起床時刻の初回登録・更新、および既存通常モードログの達成判定再計算<br>入力: `{ targetBedtime, targetWakeupTime }` | `200` `{ goal, summary, logs }`<br>`400` 入力不正 / 同一時刻 |
| API | `POST` | `/api/sleep/logs` | 睡眠ログ新規登録（通常／時刻不明・昼寝対応）<br>入力: `{ sleepDate, isTimeUnknown, bedtime, wakeupTime, durationMinutes, napMinutes, satisfaction, memo }` | `201` `{ log, summary }`<br>`400` 目標未設定 / 入力不正<br>`409` 同一日付重複 |
| API | `PUT` | `/api/sleep/logs/:id` | 既存睡眠ログ編集・更新（通常⇔時刻不明切替・昼寝修正・再計算含む）<br>入力: `POST` と同様 | `200` `{ log, summary }`<br>`400` 入力不正<br>`404` 対象なし<br>`409` 他レコードと日付重複 |
| API | `DELETE` | `/api/sleep/logs/:id` | 既存睡眠ログ削除 | `200` `{ deletedId, summary }`<br>`404` 対象なし |

### 3.2. 追加機能 API（MVP 完了後）

| 種別 | HTTPメソッド | URL | 役割・主な入力 | 主な応答（成功 / 失敗） |
| :--- | :--- | :--- | :--- | :--- |
| API | `POST` | `/api/sleep/advice` | 今週（日曜〜土曜）のデータを用いた AI アドバイス生成・保存 | `200` `{ advice, status: 'SUCCESS' \| 'DEMO' }` |
| API | `GET` | `/api/sleep/advices` | 過去の AI アドバイス履歴一覧取得 | `200` `{ advices }` |

※ すべてのエラーレスポンスは既存アプリの慣例に合わせ、生エラーやスタックトレースを含まない JSON 形式 `{ success: false, error: { code, message } }` で返却する。

---

## 4. 処理フロー・各層の責務

### 4.1. 各層の責務分割
* **`sleepRouter.ts`**: `/sleep` および `/api/sleep/*` の HTTP メソッドと Controller メソッドの対応付け。
* **`sleepController.ts`**: リクエストパラメータ・ボディの受け取り、基本形式検証、Service 呼び出し、HTTP ステータス（`200`/`201`/`400`/`404`/`409`）返却、および予期しない例外の `next(error)` 委譲。
* **`sleepService.ts`**:
  * **業務検証**: 目標未設定ブロック、時刻形式・範囲・昼寝時間（`0〜360`）・メモ長（Unicode コードポイント `0〜200`）の検証。
  * **夜間睡眠時間算出**:
    * 通常モード: `bedtime` と `wakeup_time` を分換算し、起床時刻 <= 就寝時刻の場合は翌日またぎとして `+ 1440分` する（`1〜1439`）。
    * 時刻不明モード: 入力された時間・分から算出した `duration_minutes`（`1〜1439`）をそのまま採用。
  * **目標達成判定（誤差0分・昼寝非影響）**:
    * 時刻不明モードは `is_achieved = null`。
    * 通常モードは「就寝時刻が目標就寝時刻以前」かつ「起床時刻が目標起床時刻以前」なら `true`、それ以外は `false`（深夜0時またぎでも破綻しないよう、目標時刻を基準とした前後 ±12時間の相対差分で判定する）。
  * **今週（日曜〜土曜）サマリー計算**: クライアント基準日（`YYYY-MM-DD`）から直近の日曜日〜土曜日を求め、記録存在日のみを分母に `duration_minutes + nap_minutes` の平均を算出。連続達成日数は最新日付から降順に連続確認する。
  * **AI 連携（追加機能）**: Gemini API 呼び出し（タイムアウト30秒）、未設定・障害時のデモ応答フォールバック。
* **`sleepModel.ts`**: 既存 `db.ts`（`pool`）を用いたパラメータ化 SQL（`$1, $2, ...`）の実行。`sleep_goals` 更新と `sleep_logs` 再計算はトランザクションで一括実行する。
* **`views/sleep/index.ejs` / `public/sleep/sleep.js`**: 画面描画・入力補助 UI・フォーム送信・エラー時の入力値保持・DOM の安全な更新（`textContent`）。

### 4.2. タイムゾーン非依存（JST / UTC ズレ防止）方針
* Vercel 実行環境（UTC）と利用者環境（JST）の差異による日付・時刻ズレを防ぐため、初期日付・ワンタップ現在時刻セットはブラウザ側（JST）で `YYYY-MM-DD`・`HH:MM` 文字列として生成・送信する。
* サーバー側は受け取った `YYYY-MM-DD` および `HH:MM` 文字列に対し `new Date()` による暗黙のタイムゾーン変換を行わず、文字列・整数演算のみで処理し DB へ保存する。

---

## 5. DB設計・テーブル名・制約

既存 `db.ts`（`pool`）を共有利用し、`sql/sleep/060_create_sleep_tables.sql` にて専用プレフィックス `sleep_` 付きテーブルを新設する。既存テーブル（`products`, `todos`, `ai_*`, `chat_*`）への変更・削除は行わない。

### 5.1. `sleep_goals`（目標睡眠スケジュール・単一ユーザー用1行管理）

| カラム名 | データ型 | 制約 | 説明 |
| :--- | :--- | :--- | :--- |
| `id` | `SMALLINT` | `PRIMARY KEY CHECK (id = 1)` | 固定値 `1`（単一ユーザー構成） |
| `target_bedtime` | `VARCHAR(5)` | `NOT NULL` | 目標就寝時刻（`HH:MM`） |
| `target_wakeup_time` | `VARCHAR(5)` | `NOT NULL` | 目標起床時刻（`HH:MM`） |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | 更新日時 |

### 5.2. `sleep_logs`（日々の睡眠記録）

| カラム名 | データ型 | 制約 | 説明 |
| :--- | :--- | :--- | :--- |
| `id` | `BIGSERIAL` | `PRIMARY KEY` | レコード ID |
| `sleep_date` | `DATE` | `NOT NULL UNIQUE` | 対象日付（`YYYY-MM-DD`・重複不可） |
| `is_time_unknown` | `BOOLEAN` | `NOT NULL DEFAULT FALSE` | 時刻不明モードフラグ |
| `bedtime` | `VARCHAR(5)` | `NULL` | 就寝時刻（`HH:MM`・時刻不明時は `NULL`） |
| `wakeup_time` | `VARCHAR(5)` | `NULL` | 起床時刻（`HH:MM`・時刻不明時は `NULL`） |
| `duration_minutes` | `INTEGER` | `NOT NULL CHECK (duration_minutes BETWEEN 1 AND 1439)` | 夜間睡眠時間（分） |
| `nap_minutes` | `INTEGER` | `NOT NULL DEFAULT 0 CHECK (nap_minutes BETWEEN 0 AND 360)` | お昼寝時間（分・未入力時 `0`） |
| `satisfaction` | `SMALLINT` | `NOT NULL CHECK (satisfaction BETWEEN 1 AND 5)` | 睡眠満足度（1〜5） |
| `memo` | `VARCHAR(200)` | `NOT NULL DEFAULT ''` | 一言メモ（0〜200文字） |
| `is_achieved` | `BOOLEAN` | `NULL` | 目標達成フラグ（時刻不明時は `NULL`） |
| `habit_tags` | `TEXT` | `NOT NULL DEFAULT '[]'` | （追加機能用）寝る前の行動タグ JSON 配列文字列 |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | 作成日時 |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | 更新日時 |

* **インデックス**: `idx_sleep_logs_sleep_date ON sleep_logs (sleep_date DESC)`

### 5.3. `sleep_ai_advices`（追加機能用・AI アドバイス履歴）

| カラム名 | データ型 | 制約 | 説明 |
| :--- | :--- | :--- | :--- |
| `id` | `BIGSERIAL` | `PRIMARY KEY` | レコード ID |
| `summary_period` | `VARCHAR(50)` | `NOT NULL` | 分析対象期間（例：`2026-12-13 〜 2026-12-19`） |
| `advice_text` | `TEXT` | `NOT NULL` | AI 生成アドバイス本文 |
| `status` | `VARCHAR(20)` | `NOT NULL CHECK (status IN ('SUCCESS', 'DEMO'))` | 生成区分 |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | 生成日時 |

---

## 6. 入力検証・認証認可・セキュリティ・例外処理

| 観点 | 設計方針 |
| :--- | :--- |
| **入力値検証** | フロントエンドに加え、バックエンド（Controller / Service）で型・必須・範囲・正規表現（`YYYY-MM-DD`, `HH:MM`）・文字数（メモ `0〜200` コードポイント）・昼寝時間（`0〜360` 整数）・満足度（`1〜5` 整数）を必ず検証する。エラー時は入力値を保持する。 |
| **認証・認可** | 要望書・要件定義書のとおり単一ユーザー専用・ログイン認証なし構成とする。`sleep_` プレフィックスは既存アプリとのテーブル衝突防止のための命名規則であり、権限分離機構の代替ではない。 |
| **SQLi 対策** | `sleepModel.ts` 内の全クエリでプレースホルダ（`$1, $2, ...`）を使用し、文字列連結で SQL を構築しない。 |
| **XSS 対策** | EJS テンプレートは `<%= ... %>` のみ使用（`<%- ... %>` 禁止）。クライアント JS の動的描画は `document.createElement` と `textContent` のみ使用（`innerHTML` 禁止）。 |
| **機密情報保護** | `DATABASE_URL`、`GEMINI_API_KEY` はサーバー側のみ参照し、HTML・クライアント JS・API レスポンス・ログに出力しない。`.env` は Git 管理外とする。 |
| **例外処理** | DB 一意制約違反（PostgreSQL エラーコード `23505`）は `409 Conflict` へ変換する。その他の予期しない例外は `next(error)` で既存グローバルエラーハンドラーへ委譲し、プロセス停止および内部情報露出を防止する。AI API 呼び出しはタイムアウト30秒とし、UI の無効化解除は `finally` で保証する。 |

---

## 7. 追加・変更するファイル一覧と責務

### 7.1. 新規追加ファイル（既存機能に影響しない独立領域）
| ファイルパス | 責務 |
| :--- | :--- |
| `sql/sleep/060_create_sleep_tables.sql` | `sleep_goals`, `sleep_logs`, `sleep_ai_advices` テーブル・制約・インデックス定義 |
| `src/apps/sleep/sleepRouter.ts` | `/sleep`（画面）および `/api/sleep/*`（API）のルーティング定義 |
| `src/apps/sleep/sleepController.ts` | HTTP リクエスト受付、応答整形、エラーステータス変換、`next(error)` 委譲 |
| `src/apps/sleep/sleepService.ts` | 入力検証、睡眠時間・達成判定・日曜〜土曜週集計ロジック、AI 連携（追加機能） |
| `src/apps/sleep/sleepModel.ts` | `db.ts` の `pool` を用いたパラメータ化 SQL・トランザクション処理 |
| `views/sleep/index.ejs` | 睡眠管理ダッシュボード EJS テンプレート |
| `public/sleep/sleep.css` | 専用スタイルシート |
| `public/sleep/sleep.js` | 現在時刻セット・クイック選択・時刻不明切替・CRUD 通信・サマリー/一覧描画 |

### 7.2. 変更する既存ファイル（統合に必要な最小範囲のみ）
| ファイルパス | 変更内容 | 変更理由 |
| :--- | :--- | :--- |
| `index.ts` | `sleepViewRouter`（`/sleep`）と `sleepApiRouter`（`/api/sleep`）の `import` および `app.use(...)` を汎用 404 ハンドラーより前に追加 | Express アプリから新規アプリの URL を利用可能にするため（既存ルート・起動処理・エラーハンドラーは変更しない） |
| `views/index.ejs` | TOP 画面への「SleepCoach AI（`/sleep`）」リンク追加（※要確認） | 利用者が TOP 画面から遷移できるようにするため（リンク追加の要否は実装前に確認） |

---

## 8. 既存機能への影響と回帰テスト方針

* **影響範囲の限定**: 変更は `index.ts` のルーターマウント 2〜4行（および任意で `views/index.ejs` のリンク 1行）のみに留め、既存の `src/apps/todo/`, `src/apps/ai/`, `src/apps/chat/`, `db.ts`, 既存テーブルには一切手を加えない。
* **回帰テスト方針（実装後に必ず確認）**:
  * TOP（`/`）、DB確認（`/api/db-check`）、DBサンプル（`/db-sample`）
  * TODO（一覧・追加・更新・削除）
  * AI 質問 V1（`/ai`）・V2（`/ai/v2`）
  * チャット V1（`/chat`）・V2（`/chat/v2`）
  * 未定義 URL アクセス時の汎用 `404` ハンドラー応答

---

## 9. ローカル・Vercel の実行構成と環境変数名

* **ローカル開発環境**: 既存プロジェクトの `npx tsc --noEmit`（型チェック）および `npm run dev`（`tsx watch ./index.ts`）をそのまま使用する。
* **Vercel 環境**: 既存の起動構成（`index.ts` の `app` エクスポート／サーバーレス構成）を維持し、すべての永続データは Neon PostgreSQL に保存してサーバープロセスメモリに状態を持たないステートレス設計とする。
* **利用する環境変数名（値は `.env` および Vercel 環境変数のみに設定）**:
  * `DATABASE_URL`（または既存 `db.ts` が参照している接続用環境変数名）: Neon PostgreSQL 接続先
  * `PORT`: ローカル起動ポート（未設定時 `3000`）
  * `GEMINI_API_KEY`（追加機能 `REQ-SLEEP-006` 実装時のみ）: Gemini API キー（未設定時はデモ応答で動作）
* **未確認事項（要確認）**: リポジトリ内の `vercel.json` の有無・内容、および Vercel 側での `GEMINI_API_KEY` 設定有無。

---

## 10. 要件IDと設計IDの対応・未確定事項

### 10.1. 要件ID（`REQ-SLEEP`）と設計ID（`DES-SLEEP`）の対応表

| 設計ID | 設計領域 | 対応要件ID | 設計の要点 |
| :--- | :--- | :--- | :--- |
| **DES-SLEEP-001** | 画面構成・トップ表示・週間サマリー集計 | `REQ-SLEEP-001` | 1画面完結ダッシュボード、今週（日曜〜土曜）の未記録日除外平均（夜間＋昼寝）・達成率・ストリーク表示 |
| **DES-SLEEP-002** | 目標スケジュールの初回必須設定・更新 | `REQ-SLEEP-002` | `sleep_goals` 1行管理、未設定時登録ロック、変更時の既存通常モードログ達成判定一括再計算 |
| **DES-SLEEP-003** | 睡眠ログ登録・入力補助・時刻不明・昼寝対応 | `REQ-SLEEP-003` | 通常／時刻不明モード切替、JST現在時刻ワンタップ・クイック選択、お昼寝時間（`0〜360`分）対応 |
| **DES-SLEEP-004** | 睡眠ログ一覧・編集・削除 | `REQ-SLEEP-004` | 日付降順一覧表示、モード切替を含む編集（`409`重複制御）、確認付き削除と即時再集計 |
| **DES-SLEEP-005** | 目標達成自動判定ロジック | `REQ-SLEEP-005` | 誤差0分・昼寝非影響・日跨ぎ対応の達成判定、時刻不明時の `null`（対象外）扱い |
| **DES-SLEEP-006** | AI 睡眠コーチング・行動タグ・履歴（追加機能） | `REQ-SLEEP-006`<br>`REQ-SLEEP-007` | `/api/sleep/advice` による Gemini API 連携・デモ応答フォールバック・`sleep_ai_advices` 履歴保存 |
| **DES-SLEEP-007** | 入力検証・セキュリティ・例外処理 | `REQ-SLEEP-008` | サーバー側検証、パラメータ化SQL、`<%= %>` / `textContent`、機密非露出、`23505`→`409` 変換 |
| **DES-SLEEP-008** | 責務分離・既存機能非干渉 | `REQ-SLEEP-009` | 専用URL/ディレクトリ/`sleep_` プレフィックス、Router/Controller/Service/Model 分割 |
| **DES-SLEEP-009** | ローカル・Vercel 構成・タイムゾーン非依存 | `REQ-SLEEP-010` | JST文字列基準保存・ステートレス運用・無料枠前提 |

### 10.2. 実装前に確認・確定すべき未確定事項
1. **「睡眠日付（`sleep_date`）」の基準日ラベル**: 深夜をまたぐ睡眠（例：12月16日 23:30 〜 12月17日 06:30）を「起床日基準（12月17日の記録）」とするか「就寝日基準（12月16日の記録）」とするか（推奨：起床日基準）。
2. **既存 TOP 画面（`views/index.ejs`）への導線リンク追加有無**: TOP 画面に `/sleep` へのリンクを追加するか、URL 直接アクセスのみとするか。
3. **`vercel.json` の有無・内容と Vercel 環境変数**: 実リポジトリの `vercel.json` および Vercel プロジェクト側の `GEMINI_API_KEY`（追加機能実装時）の設定状況。
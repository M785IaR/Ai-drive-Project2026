# 早寝早起き・睡眠管理アプリ「SleepCoach AI」実装手順書 (`04_implementation.md`)

本ドキュメントは、確認済みの機能要望書（`01_request.md`）、要件定義書（`02_requirements.md`）、および設計書（`03_design.md`）に基づき、既存の Express / TypeScript / EJS / Neon（PostgreSQL）アプリケーションへ **「SleepCoach AI（アプリ識別名: `SLEEP`）」** を安全・段階的に実装・検証するための手順書である。

* **目標期限**: **2027年1月13日** までに必須機能（MVP）の実装・テスト・Vercel 公開確認を完了する。
* **方針**: 無料AIでも無理なく扱えるよう、1タスクあたりの変更ファイル数・責務を小さく分解し、各タスクごとに「型チェック → 動作確認 → 既存機能の回帰確認 → Gitコミット」を行う。
* **注意**: 本手順書では完成ソースコードは記述せず、定義 SQL と作業手順・完了条件のみを記載する。

---

## 0. 実装前の前提条件・未確定事項・既存環境の確認

### 0.1. 既存プロジェクトの確認済み構成
* **起動ファイル**: `index.ts`（`http.createServer(app)` を使用し、末尾で `export default app;`）
* **DB 接続モジュール**: `db.ts`（`import 'dotenv/config';` で `.env` の `DATABASE_URL` を読み込み、`max: 2` で `pool` をエクスポート）
* **既存 npm scripts**: `npm run dev`（`tsx watch ./index.ts`）
* **型チェックコマンド**: `npx tsc --noEmit`
* **既存ルーティング**: `/`、`/api/db-check`、`/db-sample`、`todoRouter`、`/ai`、`/ai/v2`、`/api/ai`、`/api/ai/v2`、`/chat`、`/api/chat`、`/chat/v2`、`/api/chat/v2`、および末尾の 404 / 500 ハンドラー

### 0.2. 実装前に確定すべき未確定事項
1. **「睡眠日付（`sleep_date`）」の基準日ラベル**: 深夜またぎ（例：12月16日 `23:30` → 12月17日 `06:30`）を「起床日基準（12月17日の記録）」とするか「就寝日基準（12月16日の記録）」とするか（推奨：起床日基準）。
2. **既存 TOP 画面（`views/index.ejs`）への導線追加有無**: `/sleep` へのリンクを TOP 画面に追加するか、URL 直接アクセスのみとするか。
3. **Vercel 側の設定状況**: リポジトリ内の `vercel.json` の有無・内容、および Vercel 環境変数（`DATABASE_URL`、追加機能時は `GEMINI_API_KEY`）の確認。

### 0.3. 作業スケジュール目安（2027年1月13日 期限）
| 期間 | 対象タスク | 到達目標 |
| :--- | :--- | :--- |
| 〜 2026/12/20 | `TASK-SLEEP-001` 〜 `003` | ブランチ準備・DB構築・最小構成 `/sleep` 画面と Vercel 初回デプロイ確認 |
| 〜 2026/12/27 | `TASK-SLEEP-004` 〜 `005` | 目標スケジュール設定（必須）・睡眠ログ新規登録（通常／時刻不明／昼寝） |
| 〜 2027/01/05 | `TASK-SLEEP-006` 〜 `007` | 睡眠ログ一覧・編集・削除・目標達成自動判定・週間サマリー集計 |
| 〜 2027/01/10 | `TASK-SLEEP-008` | 必須機能の入力検証強化・異常系/セキュリティテスト・既存機能回帰テスト・Vercel 本番確認 |
| 〜 2027/01/13 | 予備日・仕上げ | 不具合修正・ドキュメント更新（余裕があれば追加機能 `TASK-SLEEP-009` 以降に着手） |

---

## 1. タスク一覧（必須機能 MVP ＋ 追加機能）

### `TASK-SLEEP-001`：作業ブランチ作成と検証用 DB 接続・新規テーブル作成
* **対応要件ID / 設計ID**: `REQ-SLEEP-008`, `REQ-SLEEP-009`, `REQ-SLEEP-010` / `DES-SLEEP-007`, `DES-SLEEP-008`, `DES-SLEEP-009`
* **目的**: 既存ブランチを保護した作業環境を整え、既存テーブルに触れずに `sleep_` プレフィックス付きの新規テーブルを検証用 Neon DB に作成する。
* **依存関係**: なし（最初に実施）
* **対象ファイル**:
  * 新規: `sql/sleep/060_create_sleep_tables.sql`
* **変更概要（定義 SQL と安全な実行手順）**:
  * 以下の DDL を `sql/sleep/060_create_sleep_tables.sql` に保存する（`IF NOT EXISTS` を付け、既存テーブルは一切変更・削除しない）。
  ```sql
  CREATE TABLE IF NOT EXISTS sleep_goals (
    id SMALLINT PRIMARY KEY CHECK (id = 1),
    target_bedtime VARCHAR(5) NOT NULL,
    target_wakeup_time VARCHAR(5) NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

  CREATE TABLE IF NOT EXISTS sleep_logs (
    id BIGSERIAL PRIMARY KEY,
    sleep_date DATE NOT NULL UNIQUE,
    is_time_unknown BOOLEAN NOT NULL DEFAULT FALSE,
    bedtime VARCHAR(5) NULL,
    wakeup_time VARCHAR(5) NULL,
    duration_minutes INTEGER NOT NULL CHECK (duration_minutes BETWEEN 1 AND 1439),
    nap_minutes INTEGER NOT NULL DEFAULT 0 CHECK (nap_minutes BETWEEN 0 AND 360),
    satisfaction SMALLINT NOT NULL CHECK (satisfaction BETWEEN 1 AND 5),
    memo VARCHAR(200) NOT NULL DEFAULT '',
    is_achieved BOOLEAN NULL,
    habit_tags TEXT NOT NULL DEFAULT '[]',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

  CREATE INDEX IF NOT EXISTS idx_sleep_logs_sleep_date
    ON sleep_logs (sleep_date DESC);

  CREATE TABLE IF NOT EXISTS sleep_ai_advices (
    id BIGSERIAL PRIMARY KEY,
    summary_period VARCHAR(50) NOT NULL,
    advice_text TEXT NOT NULL,
    status VARCHAR(20) NOT NULL CHECK (status IN ('SUCCESS', 'DEMO')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );
  ```
  * **接続先確認と実行手順**:
    1. PowerShell で `git checkout -b feature/sleep-app` を実行する。
    2. `.env` が `.gitignore` で除外されていること、および `.env` の `DATABASE_URL` が検証用 Neon DB を指していることを確認する。
    3. Neon コンソールの SQL Editor を開き、`sql/sleep/060_create_sleep_tables.sql` の内容を貼り付けて実行する。
* **確認方法**:
  * Neon の SQL Editor で `SELECT table_name FROM information_schema.tables WHERE table_name LIKE 'sleep_%';` を実行し、3テーブルが存在することを確認する。
  * `git status` で `.env` が追跡対象に含まれていないことを確認する。
* **完了条件**:
  * `sleep_goals`, `sleep_logs`, `sleep_ai_advices` が作成され、既存テーブルに変化がないこと。
  * `sql/sleep/060_create_sleep_tables.sql` が Git コミットされていること。

---

### `TASK-SLEEP-002`：最小構成の `/sleep` 画面・ルーティング・既存 `index.ts` 統合
* **対応要件ID / 設計ID**: `REQ-SLEEP-001`, `REQ-SLEEP-009` / `DES-SLEEP-001`, `DES-SLEEP-008`
* **目的**: 最小構成の Router / Controller / View / CSS / JS を作成し、`GET /sleep` が表示される状態を作る。
* **依存関係**: `TASK-SLEEP-001`
* **対象ファイル**:
  * 新規: `src/apps/sleep/sleepRouter.ts`
  * 新規: `src/apps/sleep/sleepController.ts`
  * 新規: `views/sleep/index.ejs`
  * 新規: `public/sleep/sleep.css`
  * 新規: `public/sleep/sleep.js`
  * **変更（最小限）**: `index.ts`
    * **変更理由**: Express アプリから `/sleep` および `/api/sleep` を利用可能にするため。`app.use('/chat/v2', ...)` の下（汎用 404 ハンドラーより前）に `import` と `app.use(...)` のみを追加し、既存ルート・起動処理・エラーハンドラーは変更しない。
  * **変更（任意・要確認）**: `views/index.ejs`（TOP 画面に `/sleep` へのリンクを1行追加する場合のみ）
* **変更概要**:
  * `GET /sleep` で `views/sleep/index.ejs`（タイトル・5エリアの骨格のみ、`<%= ... %>` エスケープ徹底）を描画する。
* **確認方法**:
  * `npx tsc --noEmit` を実行し、型エラーが 0件であること。
  * `npm run dev` で起動し、`http://localhost:3000/sleep` が HTTP `200` で表示されること。
  * 既存回帰確認：`http://localhost:3000/`、`http://localhost:3000/api/db-check`、`/todo`、`/ai`、`/ai/v2`、`/chat`、`/chat/v2`、未定義URL（`404`）が正常動作すること。
* **完了条件**:
  * `/sleep` が表示され、既存機能への影響がないこと。変更を Git コミットしていること。

---

### `TASK-SLEEP-003`：安全な最小構成での Vercel 初回デプロイ確認
* **対応要件ID / 設計ID**: `REQ-SLEEP-009`, `REQ-SLEEP-010` / `DES-SLEEP-008`, `DES-SLEEP-009`
* **目的**: 機能実装を広げる前に、最小構成（`GET /sleep`）が Vercel 上で問題なく公開・動作することを確認する。
* **依存関係**: `TASK-SLEEP-002`
* **対象ファイル**: なし（デプロイ設定・環境変数の確認のみ。`vercel.json` が必要な場合のみ追加検討）
* **変更概要**:
  * 作業ブランチを GitHub へプッシュし、Vercel の Preview デプロイを生成する。
  * **※ 重大なエラー（500 / クラッシュ / DB接続不可）が残る場合は本番公開しない。**
* **確認方法**:
  * Vercel の Preview URL で `/sleep` が表示されること。
  * 新規以外の既存 URL（`/`, `/api/db-check`, `/todo`, `/ai`, `/chat`）が正常動作すること。
  * Vercel の Runtime Logs にエラーや秘密情報露出がないこと。
  * `/api/db-check` が `connected` を返し、DB 接続先が正しいこと。
* **完了条件**:
  * Vercel Preview 上で `/sleep`・既存機能・DB 接続・ログがすべて正常であること。

---

### `TASK-SLEEP-004`：目標スケジュール設定・更新と達成判定再計算（`sleepModel` / `sleepService` 基盤）
* **対応要件ID / 設計ID**: `REQ-SLEEP-002`, `REQ-SLEEP-005`, `REQ-SLEEP-008` / `DES-SLEEP-002`, `DES-SLEEP-005`, `DES-SLEEP-007`
* **目的**: 初回必須の目標就寝・起床時刻の保存・更新と、更新時の既存通常モードログ達成判定の一括再計算を実装する。
* **依存関係**: `TASK-SLEEP-003`
* **対象ファイル**:
  * 新規: `src/apps/sleep/sleepModel.ts`
  * 新規: `src/apps/sleep/sleepService.ts`
  * 変更: `src/apps/sleep/sleepController.ts`, `src/apps/sleep/sleepRouter.ts`
  * 変更: `views/sleep/index.ejs`, `public/sleep/sleep.js`
* **変更概要**:
  * `GET /api/sleep/dashboard`（初期データ取得）と `PUT /api/sleep/goal`（目標設定・更新）を実装する。
  * 目標未設定（`sleep_goals` が 0件）時は案内を表示し、記録フォームを非活性化する。
  * 目標変更時は `sleep_goals` 更新と `sleep_logs` の `is_achieved` 再計算をトランザクションで一括実行する。
* **確認方法**:
  * `npx tsc --noEmit` と `npm run dev` を実行。
  * 初回未設定時に案内表示・記録ロック状態になること。
  * 目標（例：`23:30` / `06:30`）を保存後、F5 再読み込みしても値が保持されること。
  * 同一時刻（`23:30` / `23:30`）や不正形式（`25:00`）で `400` エラーとなること。
  * 既存機能回帰確認後、Git コミット。
* **完了条件**:
  * 目標の初回登録・更新・永続化・入力検証が正常に動作し、コミット済みであること。

---

### `TASK-SLEEP-005`：睡眠ログの新規登録（通常／時刻不明・入力補助 UI・昼寝対応）
* **対応要件ID / 設計ID**: `REQ-SLEEP-003`, `REQ-SLEEP-005`, `REQ-SLEEP-008` / `DES-SLEEP-003`, `DES-SLEEP-005`, `DES-SLEEP-007`
* **目的**: 睡眠ログの新規登録 API（`POST /api/sleep/logs`）と入力フォーム（ワンタップ現在時刻セット、クイック選択、時刻不明切替、お昼寝時間）を実装する。
* **依存関係**: `TASK-SLEEP-004`
* **対象ファイル**:
  * 変更: `src/apps/sleep/sleepModel.ts`, `src/apps/sleep/sleepService.ts`, `src/apps/sleep/sleepController.ts`, `src/apps/sleep/sleepRouter.ts`
  * 変更: `views/sleep/index.ejs`, `public/sleep/sleep.js`, `public/sleep/sleep.css`
* **変更概要**:
  * 通常モードでは就寝・起床時刻（JST 文字列基準・日跨ぎ `+1440分` 対応）から夜間睡眠時間と達成判定（誤差0分・昼寝非影響）を算出する。
  * 時刻不明モードでは `bedtime = NULL`, `wakeup_time = NULL`, `is_achieved = NULL` として夜間睡眠時間（`1〜1439`分）を保存する。
  * 同一日付重複（PostgreSQL エラーコード `23505`）は `409 Conflict` で返却する。
* **確認方法**:
  * `npx tsc --noEmit` と `npm run dev` を実行。
  * 通常モード（日跨ぎ `23:30`→`06:30`・昼寝 `30`分）が夜間 `420`分・昼寝 `30`分・達成で保存されること。
  * 時刻不明モードが時刻なしで保存され、「判定対象外」になること。
  * 目標未設定時の API 直叩きが `400`、同一日付重複が `409` で拒否されること。
  * 既存機能回帰確認後、Git コミット。
* **完了条件**:
  * 通常／時刻不明・昼寝対応・入力補助・重複制御が正常に動作し、コミット済みであること。

---

### `TASK-SLEEP-006`：睡眠ログの一覧表示・編集・削除
* **対応要件ID / 設計ID**: `REQ-SLEEP-004`, `REQ-SLEEP-008` / `DES-SLEEP-004`, `DES-SLEEP-007`
* **目的**: 記録した睡眠ログの日付降順一覧表示、モード切替を含む編集（`PUT /api/sleep/logs/:id`）、および確認ダイアログ付き削除（`DELETE /api/sleep/logs/:id`）を実装する。
* **依存関係**: `TASK-SLEEP-005`
* **対象ファイル**:
  * 変更: `src/apps/sleep/sleepModel.ts`, `src/apps/sleep/sleepService.ts`, `src/apps/sleep/sleepController.ts`, `src/apps/sleep/sleepRouter.ts`
  * 変更: `views/sleep/index.ejs`, `public/sleep/sleep.js`, `public/sleep/sleep.css`
* **変更概要**:
  * クライアント描画は必ず `document.createElement` と `textContent` を使用し、`innerHTML` を禁止する。
  * 編集時に他レコードと日付重複した場合は `409`、存在しない ID の編集・削除は `404` を返す。
* **確認方法**:
  * `npx tsc --noEmit` と `npm run dev` を実行。
  * 一覧が日付降順で表示され、昼寝時間・時刻不明表示・達成バッジが正しく出ること。
  * 編集（通常⇔時刻不明切替、昼寝時間修正）と削除（確認ダイアログ後）が動作すること。
  * 既存機能回帰確認後、Git コミット。
* **完了条件**:
  * 睡眠ログの CRUD がすべて正常に動作し、コミット済みであること。

---

### `TASK-SLEEP-007`：今週（日曜〜土曜）週間サマリー集計・連続達成日数表示
* **対応要件ID / 設計ID**: `REQ-SLEEP-001`, `REQ-SLEEP-005` / `DES-SLEEP-001`, `DES-SLEEP-005`
* **目的**: 今週（基準日 JST を含む直近の日曜日〜土曜日）の平均睡眠時間（未記録日除外・夜間＋昼寝合計）、目標達成率、連続達成日数（ストリーク）を集計・表示する。
* **依存関係**: `TASK-SLEEP-006`
* **対象ファイル**:
  * 変更: `src/apps/sleep/sleepService.ts`, `views/sleep/index.ejs`, `public/sleep/sleep.js`, `public/sleep/sleep.css`
* **変更概要**:
  * 平均睡眠時間は記録がある日のみを分母に `duration_minutes + nap_minutes` の平均を算出する（0件時は `--時間--分`）。
  * 達成率は `is_achieved IS NOT NULL` のみ分母とする（0件時は `--%`）。
  * ストリークは最新記録日から降順に数え、日付の飛び・未達成日で 0リセット、時刻不明日はカウントを進めず対象外とする。
* **確認方法**:
  * `npx tsc --noEmit` と `npm run dev` を実行。
  * 3日分（例：夜間6h+昼寝0m、夜間6h30m+昼寝30m、夜間8h+昼寝0m）を登録し、平均が `7時間00分` になること。
  * 記録・編集・削除のたびにサマリーが即時再計算されること。
  * 既存機能回帰確認後、Git コミット。
* **完了条件**:
  * 週間サマリー3指標が要件どおり正確に算出・表示され、コミット済みであること。

---

### `TASK-SLEEP-008`：MVP 総合テスト・セキュリティ確認・Vercel デプロイ確認
* **対応要件ID / 設計ID**: `REQ-SLEEP-001`〜`005`, `REQ-SLEEP-008`〜`010` / `DES-SLEEP-001`〜`005`, `DES-SLEEP-007`〜`009`
* **目的**: 必須機能（MVP）の全受入条件（`AC-SLEEP-001`〜`008`）をローカルおよび Vercel で確認し、1月13日時点の完成状態へ到達させる。
* **依存関係**: `TASK-SLEEP-007`
* **対象ファイル**: なし（不具合発見時のみ該当ファイルを最小修正）
* **変更概要**:
  * 異常系入力テスト（満足度 `0`/`6`、昼寝 `-1`/`361`、メモ 201文字、日付重複）、XSS 文字列（`<script>alert(1)</script>`）、SQL 特殊文字（`'; DROP TABLE sleep_logs; --`）を確認する。
  * Vercel へデプロイし、JST/UTC 日付ズレがないこと、既存機能すべてが正常動作すること、`.env` や機密情報が露出していないことを確認する。
* **確認方法**:
  * 要件定義書 9 節の `AC-SLEEP-001` 〜 `AC-SLEEP-008` を1件ずつ確認する。
  * `git status` で `.env` が含まれていないことを確認する。
* **完了条件**:
  * 重大な不具合・セキュリティ問題が 0件であり、ローカル・Vercel 双方で MVP が安定稼働していること。

---

### `TASK-SLEEP-009`（追加機能・MVP 完了後）：AI 睡眠コーチング分析と行動タグ・履歴保存
* **対応要件ID / 設計ID**: `REQ-SLEEP-006`, `REQ-SLEEP-007` / `DES-SLEEP-006`
* **目的**: 余裕がある場合に追加機能として、Gemini API を用いた週間分析アドバイス（`POST /api/sleep/advice`）、デモ応答フォールバック、行動タグ・履歴一覧（`GET /api/sleep/advices`）を実装する。
* **依存関係**: `TASK-SLEEP-008` 完了後
* **対象ファイル**: `src/apps/sleep/sleepModel.ts`, `sleepService.ts`, `sleepController.ts`, `sleepRouter.ts`, `views/sleep/index.ejs`, `public/sleep/sleep.js`
* **確認方法**:
  * `GEMINI_API_KEY` 未設定時にもデモ応答でエラーなく表示されること。
  * 通信中のボタン無効化と `finally` での解除が機能すること。
* **完了条件**:
  * 追加機能が既存機能および MVP を壊さずに動作し、コミット済みであること。

---

## 2. 実施記録（2026年12月17日時点）

* **確認日時**: 2026-12-17
* **作業ブランチ**: `feature/sleep-app`
* **対象コミットハッシュ**: （push 後に `git log -1 --oneline` の結果を記入）
* **ローカル URL**: `http://localhost:3000/sleep`
* **Vercel URL（Preview）**: （Vercel Dashboard → Deployments の `feature/sleep-app` に表示される Preview URL を記入）

### 2.1. 実施済み TASK と確認結果

| TASK ID | 状態 | 確認した操作と結果 | 未確認事項・理由 |
| :--- | :--- | :--- | :--- |
| **TASK-SLEEP-001** | 完了 | `sql/sleep/060_create_sleep_tables.sql` を作成し、Neon SQL Editor で実行。`sleep_goals`, `sleep_logs`, `sleep_ai_advices` の3テーブルが作成されたことを確認した。 | なし |
| **TASK-SLEEP-002** | 完了 | `src/apps/sleep/sleepRouter.ts`, `sleepController.ts`, `views/sleep/index.ejs`, `public/sleep/sleep.css`, `sleep.js` を作成し、`index.ts` に最小限のマウントを追加。`npx tsc --noEmit` 成功後、`http://localhost:3000/sleep` で最小構成の画面表示を確認した。 | 既存全画面（`/`, `/todo`, `/ai`, `/chat`, `404`）の一括回帰テストは未実施（次回実施）。 |
| **TASK-SLEEP-003** | 完了 | `feature/sleep-app` を push し、Vercel の Preview URL 上で `/sleep` 画面が表示されることを確認した。 | Vercel 本番環境（`main`）への反映および Vercel 上での全CRUD確認は未実施（開発途中のため Preview のみ）。 |
| **TASK-SLEEP-004** | 完了 | `sleepModel.ts`, `sleepService.ts` を追加し、`GET /api/sleep/dashboard`・`PUT /api/sleep/goal` を実装。CSS 変数抜けによるボタン不可視を修正後、目標スケジュール設定画面の表示と保存動作を確認した。 | 同一時刻・不正形式の異常系エラー表示の網羅確認は未実施（次回テスト仕様書で実施）。 |
| **TASK-SLEEP-005** | 実装済み（一部確認） | `POST /api/sleep/logs` および入力補助 UI・時刻不明モード・昼寝時間対応フォームを追加。CSS 未読み込み（`<head>` 欠落）を特定し修正版を反映。 | 正常系（日跨ぎ・昼寝・時刻不明）および異常系（重複日付 `409` 等）の網羅確認は未実施。 |
| **TASK-SLEEP-006** | 未完了（途中） | 一覧表示・編集・削除の設計・コード生成まで実施したが、時間都合により検証途中で作業を切り上げた。 | 動作確認・結合確認は未実施のため次回実施。 |
| **TASK-SLEEP-007** | 未実施 | — | 時間都合により未着手（次回以降に実装）。 |
| **TASK-SLEEP-008** | 未実施 | — | MVP 全機能完了後に実施予定。 |
| **TASK-SLEEP-009** | 未実施 | — | 追加機能のため、必須機能完成後に余裕があれば実施。 |

### 2.2. 未確認の理由と残課題

* **未確認の理由**: 授業時間内に `TASK-SLEEP-001`〜`005` の基盤・主要操作と Vercel Preview 初回デプロイ確認を優先したため、`TASK-SLEEP-006` 以降の実装および異常系・既存機能一括回帰テストは未実施とした。
* **実行していない確認**: 合格とは記載せず、すべて「未実施」として記録した。

### 2.3. 次回の作業（2027年1月13日に向けて）

1. `TASK-SLEEP-006`（睡眠ログの一覧表示・編集・削除）の反映・型チェック・動作確認を完了する。
2. `TASK-SLEEP-007`（今週：日曜〜土曜の週間サマリー集計・連続達成日数表示）を実装する。
3. 本実施記録をもとに `05_test_spec.md`（テスト仕様書）と `06_test_results.md`（テスト結果記録書）を作成し、正常系・異常系・セキュリティ・既存機能（TOP / TODO / AI / チャット / 404）の一括回帰テストをローカルおよび Vercel で実施する。


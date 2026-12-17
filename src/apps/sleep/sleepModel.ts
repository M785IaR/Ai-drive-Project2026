import { pool } from '../../../db';

export type SleepGoalRow = {
  id: number;
  target_bedtime: string;
  target_wakeup_time: string;
  updated_at: string;
};

export type SleepLogRow = {
  id: number;
  sleep_date: string;
  is_time_unknown: boolean;
  bedtime: string | null;
  wakeup_time: string | null;
  duration_minutes: number;
  nap_minutes: number;
  satisfaction: number;
  memo: string;
  is_achieved: boolean | null;
};

/**
 * SleepCoach AI データアクセス層
 * 既存 db.ts の pool を共有し、パラメータ化クエリのみを使用する
 */
export class SleepModel {
  /**
   * 現在の目標睡眠スケジュールを取得する（未設定時は null）
   */
  static async getGoal(): Promise<SleepGoalRow | null> {
    const result = await pool.query<SleepGoalRow>(
      `SELECT id, target_bedtime, target_wakeup_time, updated_at
       FROM sleep_goals
       WHERE id = 1`
    );
    return result.rows[0] ?? null;
  }

  /**
   * 通常モード（時刻あり）の睡眠ログを一覧取得する（達成判定再計算用）
   */
  static async getTimedLogsForRecalc(): Promise<
    Array<{ id: number; bedtime: string; wakeup_time: string }>
  > {
    const result = await pool.query<{
      id: number;
      bedtime: string;
      wakeup_time: string;
    }>(
      `SELECT id, bedtime, wakeup_time
       FROM sleep_logs
       WHERE is_time_unknown = FALSE
         AND bedtime IS NOT NULL
         AND wakeup_time IS NOT NULL`
    );
    return result.rows;
  }

  /**
   * 目標スケジュールを登録・更新し、既存通常モードログの is_achieved を一括再計算する
   */
  static async upsertGoalAndRecalculate(
    targetBedtime: string,
    targetWakeupTime: string,
    computeAchieved: (bedtime: string, wakeupTime: string) => boolean
  ): Promise<SleepGoalRow> {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      const goalResult = await client.query<SleepGoalRow>(
        `INSERT INTO sleep_goals (id, target_bedtime, target_wakeup_time, updated_at)
         VALUES (1, $1, $2, NOW())
         ON CONFLICT (id)
         DO UPDATE SET
           target_bedtime = EXCLUDED.target_bedtime,
           target_wakeup_time = EXCLUDED.target_wakeup_time,
           updated_at = NOW()
         RETURNING id, target_bedtime, target_wakeup_time, updated_at`,
        [targetBedtime, targetWakeupTime]
      );

      const logsResult = await client.query<{
        id: number;
        bedtime: string;
        wakeup_time: string;
      }>(
        `SELECT id, bedtime, wakeup_time
         FROM sleep_logs
         WHERE is_time_unknown = FALSE
           AND bedtime IS NOT NULL
           AND wakeup_time IS NOT NULL`
      );

      for (const row of logsResult.rows) {
        const achieved = computeAchieved(row.bedtime, row.wakeup_time);
        await client.query(
          `UPDATE sleep_logs
           SET is_achieved = $1, updated_at = NOW()
           WHERE id = $2`,
          [achieved, row.id]
        );
      }

      await client.query('COMMIT');
      return goalResult.rows[0];
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  /**
   * 睡眠ログを新規登録する（同一日付重複時は PostgreSQL エラーコード 23505 が発生する）
   */
  static async createLog(params: {
    sleepDate: string;
    isTimeUnknown: boolean;
    bedtime: string | null;
    wakeupTime: string | null;
    durationMinutes: number;
    napMinutes: number;
    satisfaction: number;
    memo: string;
    isAchieved: boolean | null;
  }): Promise<SleepLogRow> {
    const result = await pool.query<SleepLogRow>(
      `INSERT INTO sleep_logs (
         sleep_date,
         is_time_unknown,
         bedtime,
         wakeup_time,
         duration_minutes,
         nap_minutes,
         satisfaction,
         memo,
         is_achieved
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING
         id,
         sleep_date::text AS sleep_date,
         is_time_unknown,
         bedtime,
         wakeup_time,
         duration_minutes,
         nap_minutes,
         satisfaction,
         memo,
         is_achieved`,
      [
        params.sleepDate,
        params.isTimeUnknown,
        params.bedtime,
        params.wakeupTime,
        params.durationMinutes,
        params.napMinutes,
        params.satisfaction,
        params.memo,
        params.isAchieved,
      ]
    );
    return result.rows[0];
  }
}
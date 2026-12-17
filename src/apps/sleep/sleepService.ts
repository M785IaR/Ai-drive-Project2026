import { SleepGoalRow, SleepLogRow, SleepModel } from './sleepModel';

const TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

export class SleepValidationError extends Error {
  statusCode: number;
  code: string;

  constructor(message: string, statusCode = 400, code = 'VALIDATION_ERROR') {
    super(message);
    this.name = 'SleepValidationError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export type SleepGoalDto = {
  targetBedtime: string;
  targetWakeupTime: string;
  updatedAt: string;
};

export type SleepLogDto = {
  id: number;
  sleepDate: string;
  isTimeUnknown: boolean;
  bedtime: string | null;
  wakeupTime: string | null;
  durationMinutes: number;
  napMinutes: number;
  satisfaction: number;
  memo: string;
  isAchieved: boolean | null;
};

/**
 * YYYY-MM-DD 形式かつ実在するカレンダー日付か検証する
 */
function assertValidDateString(value: unknown): string {
  if (typeof value !== 'string') {
    throw new SleepValidationError('対象日付を YYYY-MM-DD 形式で入力してください。');
  }
  const trimmed = value.trim();
  const match = DATE_PATTERN.exec(trimmed);
  if (!match) {
    throw new SleepValidationError('対象日付は YYYY-MM-DD 形式で入力してください。');
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() + 1 !== month ||
    check.getUTCDate() !== day
  ) {
    throw new SleepValidationError('実在する日付を入力してください。');
  }
  return trimmed;
}

/**
 * 就寝時刻・起床時刻から夜間睡眠時間（分）を算出する（日跨ぎ +1440分 対応）
 */
export function calcDurationMinutes(bedtime: string, wakeupTime: string): number {
  const bedMin = timeToMinutes(bedtime);
  const wakeMin = timeToMinutes(wakeupTime);
  if (bedMin === wakeMin) {
    throw new SleepValidationError('就寝時刻と起床時刻に同じ時刻は指定できません。');
  }
  let duration = wakeMin - bedMin;
  if (duration <= 0) {
    duration += 1440;
  }
  return duration;
}

function toLogDto(row: SleepLogRow): SleepLogDto {
  return {
    id: Number(row.id),
    sleepDate: String(row.sleep_date).slice(0, 10),
    isTimeUnknown: row.is_time_unknown,
    bedtime: row.bedtime,
    wakeupTime: row.wakeup_time,
    durationMinutes: row.duration_minutes,
    napMinutes: row.nap_minutes,
    satisfaction: row.satisfaction,
    memo: row.memo,
    isAchieved: row.is_achieved,
  };
}

/**
 * HH:MM 形式の時刻文字列を 0時からの経過分（0〜1439）へ変換する
 */
export function timeToMinutes(hhmm: string): number {
  const match = TIME_PATTERN.exec(hhmm);
  if (!match) {
    throw new SleepValidationError('時刻は HH:MM 形式（00:00〜23:59）で入力してください。');
  }
  return Number(match[1]) * 60 + Number(match[2]);
}

/**
 * 基準時刻（target）に対する実時刻（actual）の前後差を -720〜+720 分で返す
 * （0時をまたぐ就寝時刻でも正しく早寝/遅寝を判定するため）
 */
function diffMinutesCircular(actualMinutes: number, targetMinutes: number): number {
  let diff = actualMinutes - targetMinutes;
  if (diff > 720) diff -= 1440;
  if (diff < -720) diff += 1440;
  return diff;
}

/**
 * 目標達成判定（誤差0分・お昼寝時間は非影響）
 * 「実就寝 <= 目標就寝」かつ「実起床 <= 目標起床」なら true
 */
export function judgeAchieved(
  bedtime: string,
  wakeupTime: string,
  targetBedtime: string,
  targetWakeupTime: string
): boolean {
  const bedDiff = diffMinutesCircular(timeToMinutes(bedtime), timeToMinutes(targetBedtime));
  const wakeDiff = diffMinutesCircular(timeToMinutes(wakeupTime), timeToMinutes(targetWakeupTime));
  return bedDiff <= 0 && wakeDiff <= 0;
}

function toGoalDto(row: SleepGoalRow): SleepGoalDto {
  return {
    targetBedtime: row.target_bedtime,
    targetWakeupTime: row.target_wakeup_time,
    updatedAt: row.updated_at,
  };
}

export class SleepService {
  /**
   * ダッシュボード初期データを取得する
   */
  static async getDashboardData(): Promise<{
    goal: SleepGoalDto | null;
    summary: {
      avgSleepMinutes: number | null;
      achievementRate: number | null;
      streakDays: number;
    };
    logs: SleepLogDto[];
  }> {
    const [goalRow, logRows] = await Promise.all([
      SleepModel.getGoal(),
      SleepModel.getRecentLogs(30),
    ]);
    return {
      goal: goalRow ? toGoalDto(goalRow) : null,
      summary: {
        avgSleepMinutes: null,
        achievementRate: null,
        streakDays: 0,
      },
      logs: logRows.map(toLogDto),
    };
  }

  /**
   * 目標睡眠スケジュールを検証・保存し、既存ログの達成判定を再計算する
   */
  static async saveGoal(rawBedtime: unknown, rawWakeupTime: unknown): Promise<SleepGoalDto> {
    if (typeof rawBedtime !== 'string' || typeof rawWakeupTime !== 'string') {
      throw new SleepValidationError('目標就寝時刻と目標起床時刻を入力してください。');
    }

    const targetBedtime = rawBedtime.trim();
    const targetWakeupTime = rawWakeupTime.trim();

    if (!TIME_PATTERN.test(targetBedtime) || !TIME_PATTERN.test(targetWakeupTime)) {
      throw new SleepValidationError('時刻は HH:MM 形式（00:00〜23:59）で入力してください。');
    }

    if (targetBedtime === targetWakeupTime) {
      throw new SleepValidationError('目標就寝時刻と目標起床時刻は異なる時刻を設定してください。');
    }

    const saved = await SleepModel.upsertGoalAndRecalculate(
      targetBedtime,
      targetWakeupTime,
      (bedtime, wakeupTime) =>
        judgeAchieved(bedtime, wakeupTime, targetBedtime, targetWakeupTime)
    );

    return toGoalDto(saved);
  }

  /**
   * 睡眠ログを検証して新規登録する（通常／時刻不明・昼寝対応）
   */
  static async createLog(rawInput: {
    sleepDate?: unknown;
    isTimeUnknown?: unknown;
    bedtime?: unknown;
    wakeupTime?: unknown;
    durationMinutes?: unknown;
    napMinutes?: unknown;
    satisfaction?: unknown;
    memo?: unknown;
  }): Promise<SleepLogDto> {
    const goal = await SleepModel.getGoal();
    if (!goal) {
      throw new SleepValidationError(
        '先に目標の就寝・起床時刻を設定してください。',
        400,
        'GOAL_REQUIRED'
      );
    }

    const sleepDate = assertValidDateString(rawInput.sleepDate);
    const isTimeUnknown = Boolean(rawInput.isTimeUnknown);

    let bedtime: string | null = null;
    let wakeupTime: string | null = null;
    let durationMinutes: number;
    let isAchieved: boolean | null = null;

    if (isTimeUnknown) {
      const parsedDuration = Number(rawInput.durationMinutes);
      if (
        !Number.isInteger(parsedDuration) ||
        parsedDuration < 1 ||
        parsedDuration > 1439
      ) {
        throw new SleepValidationError(
          '時刻不明モードでは夜間睡眠時間を 1分〜1439分（23時間59分）の整数で入力してください。'
        );
      }
      durationMinutes = parsedDuration;
      isAchieved = null;
    } else {
      if (typeof rawInput.bedtime !== 'string' || typeof rawInput.wakeupTime !== 'string') {
        throw new SleepValidationError('就寝時刻と起床時刻を入力してください。');
      }
      const trimmedBed = rawInput.bedtime.trim();
      const trimmedWake = rawInput.wakeupTime.trim();
      if (!TIME_PATTERN.test(trimmedBed) || !TIME_PATTERN.test(trimmedWake)) {
        throw new SleepValidationError('時刻は HH:MM 形式（00:00〜23:59）で入力してください。');
      }
      bedtime = trimmedBed;
      wakeupTime = trimmedWake;
      durationMinutes = calcDurationMinutes(bedtime, wakeupTime);
      isAchieved = judgeAchieved(
        bedtime,
        wakeupTime,
        goal.target_bedtime,
        goal.target_wakeup_time
      );
    }

    const rawNap = rawInput.napMinutes;
    const napMinutes =
      rawNap === undefined || rawNap === null || rawNap === '' ? 0 : Number(rawNap);
    if (!Number.isInteger(napMinutes) || napMinutes < 0 || napMinutes > 360) {
      throw new SleepValidationError('お昼寝時間は 0〜360 分の整数で入力してください。');
    }

    const satisfaction = Number(rawInput.satisfaction);
    if (!Number.isInteger(satisfaction) || satisfaction < 1 || satisfaction > 5) {
      throw new SleepValidationError('睡眠満足度は 1〜5 の整数で選択してください。');
    }

    const memoRaw = typeof rawInput.memo === 'string' ? rawInput.memo.trim() : '';
    if (Array.from(memoRaw).length > 200) {
      throw new SleepValidationError('一言メモは 200文字以内で入力してください。');
    }

    try {
      const saved = await SleepModel.createLog({
        sleepDate,
        isTimeUnknown,
        bedtime,
        wakeupTime,
        durationMinutes,
        napMinutes,
        satisfaction,
        memo: memoRaw,
        isAchieved,
      });
      return toLogDto(saved);
    } catch (error) {
      const pgError = error as { code?: string };
      if (pgError?.code === '23505') {
        throw new SleepValidationError(
          'この日付の記録はすでに登録されています。該当行を編集してください。',
          409,
          'DUPLICATE_DATE'
        );
      }
      throw error;
    }
  }

  /**
   * 睡眠ログを更新する（通常 ⇔ 時刻不明の切替・達成判定再計算を含む）
   */
  static async updateLog(
    rawId: unknown,
    rawInput: {
      sleepDate?: unknown;
      isTimeUnknown?: unknown;
      bedtime?: unknown;
      wakeupTime?: unknown;
      durationMinutes?: unknown;
      napMinutes?: unknown;
      satisfaction?: unknown;
      memo?: unknown;
    }
  ): Promise<SleepLogDto> {
    const id = Number(rawId);
    if (!Number.isInteger(id) || id <= 0) {
      throw new SleepValidationError('不正なIDです。', 400, 'INVALID_ID');
    }

    const goal = await SleepModel.getGoal();
    if (!goal) {
      throw new SleepValidationError(
        '先に目標の就寝・起床時刻を設定してください。',
        400,
        'GOAL_REQUIRED'
      );
    }

    const sleepDate = assertValidDateString(rawInput.sleepDate);
    const isTimeUnknown = Boolean(rawInput.isTimeUnknown);

    let bedtime: string | null = null;
    let wakeupTime: string | null = null;
    let durationMinutes: number;
    let isAchieved: boolean | null = null;

    if (isTimeUnknown) {
      const parsedDuration = Number(rawInput.durationMinutes);
      if (
        !Number.isInteger(parsedDuration) ||
        parsedDuration < 1 ||
        parsedDuration > 1439
      ) {
        throw new SleepValidationError(
          '時刻不明モードでは夜間睡眠時間を 1分〜1439分（23時間59分）の整数で入力してください。'
        );
      }
      durationMinutes = parsedDuration;
      isAchieved = null;
    } else {
      if (typeof rawInput.bedtime !== 'string' || typeof rawInput.wakeupTime !== 'string') {
        throw new SleepValidationError('就寝時刻と起床時刻を入力してください。');
      }
      const trimmedBed = rawInput.bedtime.trim();
      const trimmedWake = rawInput.wakeupTime.trim();
      if (!TIME_PATTERN.test(trimmedBed) || !TIME_PATTERN.test(trimmedWake)) {
        throw new SleepValidationError('時刻は HH:MM 形式（00:00〜23:59）で入力してください。');
      }
      bedtime = trimmedBed;
      wakeupTime = trimmedWake;
      durationMinutes = calcDurationMinutes(bedtime, wakeupTime);
      isAchieved = judgeAchieved(
        bedtime,
        wakeupTime,
        goal.target_bedtime,
        goal.target_wakeup_time
      );
    }

    const rawNap = rawInput.napMinutes;
    const napMinutes =
      rawNap === undefined || rawNap === null || rawNap === '' ? 0 : Number(rawNap);
    if (!Number.isInteger(napMinutes) || napMinutes < 0 || napMinutes > 360) {
      throw new SleepValidationError('お昼寝時間は 0〜360 分の整数で入力してください。');
    }

    const satisfaction = Number(rawInput.satisfaction);
    if (!Number.isInteger(satisfaction) || satisfaction < 1 || satisfaction > 5) {
      throw new SleepValidationError('睡眠満足度は 1〜5 の整数で選択してください。');
    }

    const memoRaw = typeof rawInput.memo === 'string' ? rawInput.memo.trim() : '';
    if (Array.from(memoRaw).length > 200) {
      throw new SleepValidationError('一言メモは 200文字以内で入力してください。');
    }

    try {
      const updated = await SleepModel.updateLog(id, {
        sleepDate,
        isTimeUnknown,
        bedtime,
        wakeupTime,
        durationMinutes,
        napMinutes,
        satisfaction,
        memo: memoRaw,
        isAchieved,
      });
      if (!updated) {
        throw new SleepValidationError('対象の記録が見つかりません。', 404, 'NOT_FOUND');
      }
      return toLogDto(updated);
    } catch (error) {
      const pgError = error as { code?: string };
      if (pgError?.code === '23505') {
        throw new SleepValidationError(
          'この日付の記録はすでに登録されています。別の日付を指定してください。',
          409,
          'DUPLICATE_DATE'
        );
      }
      throw error;
    }
  }

  /**
   * 睡眠ログを削除する
   */
  static async deleteLog(rawId: unknown): Promise<void> {
    const id = Number(rawId);
    if (!Number.isInteger(id) || id <= 0) {
      throw new SleepValidationError('不正なIDです。', 400, 'INVALID_ID');
    }
    const deleted = await SleepModel.deleteLog(id);
    if (!deleted) {
      throw new SleepValidationError('対象の記録が見つかりません。', 404, 'NOT_FOUND');
    }
  }
}
import { SleepGoalRow, SleepModel } from './sleepModel';

const TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;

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
   * ダッシュボード初期データを取得する（TASK-SLEEP-004時点は goal のみ実データ）
   */
  static async getDashboardData(): Promise<{
    goal: SleepGoalDto | null;
    summary: {
      avgSleepMinutes: number | null;
      achievementRate: number | null;
      streakDays: number;
    };
    logs: [];
  }> {
    const goalRow = await SleepModel.getGoal();
    return {
      goal: goalRow ? toGoalDto(goalRow) : null,
      summary: {
        avgSleepMinutes: null,
        achievementRate: null,
        streakDays: 0,
      },
      logs: [],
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
}
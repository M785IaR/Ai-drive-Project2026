import { Request, Response, NextFunction } from 'express';

/**
 * SleepCoach AI 画面・API コントローラー
 * TASK-SLEEP-002: まずは最小構成の GET /sleep 画面表示のみ実装
 */
export class SleepController {
  /**
   * 睡眠管理ダッシュボード画面（GET /sleep）を描画する
   */
  static renderSleepPage(_req: Request, res: Response, next: NextFunction): void {
    try {
      res.status(200).render('sleep/index', {
        title: 'SleepCoach AI - 早寝早起き・睡眠管理',
      });
    } catch (error) {
      next(error);
    }
  }
}
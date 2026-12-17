import { Request, Response, NextFunction } from 'express';
import { SleepService, SleepValidationError } from './sleepService';

/**
 * SleepCoach AI 画面・API コントローラー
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

  /**
   * ダッシュボード初期データ取得（GET /api/sleep/dashboard）
   */
  static async getDashboard(_req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await SleepService.getDashboardData();
      res.status(200).json({
        success: true,
        ...data,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * 目標睡眠スケジュールの初回設定・更新（PUT /api/sleep/goal）
   */
  static async updateGoal(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const { targetBedtime, targetWakeupTime } = req.body ?? {};
      const goal = await SleepService.saveGoal(targetBedtime, targetWakeupTime);
      const dashboard = await SleepService.getDashboardData();

      res.status(200).json({
        success: true,
        goal,
        summary: dashboard.summary,
        logs: dashboard.logs,
      });
    } catch (error) {
      if (error instanceof SleepValidationError) {
        res.status(error.statusCode).json({
          success: false,
          error: {
            code: error.code,
            message: error.message,
          },
        });
        return;
      }
      next(error);
    }
  }

  /**
   * 睡眠ログの新規登録（POST /api/sleep/logs）
   */
  static async createLog(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const log = await SleepService.createLog(req.body ?? {});
      const dashboard = await SleepService.getDashboardData();

      res.status(201).json({
        success: true,
        log,
        summary: dashboard.summary,
        logs: dashboard.logs,
      });
    } catch (error) {
      if (error instanceof SleepValidationError) {
        res.status(error.statusCode).json({
          success: false,
          error: {
            code: error.code,
            message: error.message,
          },
        });
        return;
      }
      next(error);
    }
  }

  /**
   * 睡眠ログの更新（PUT /api/sleep/logs/:id）
   */
  static async updateLog(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const log = await SleepService.updateLog(req.params.id, req.body ?? {});
      const dashboard = await SleepService.getDashboardData();

      res.status(200).json({
        success: true,
        log,
        summary: dashboard.summary,
        logs: dashboard.logs,
      });
    } catch (error) {
      if (error instanceof SleepValidationError) {
        res.status(error.statusCode).json({
          success: false,
          error: {
            code: error.code,
            message: error.message,
          },
        });
        return;
      }
      next(error);
    }
  }

  /**
   * 睡眠ログの削除（DELETE /api/sleep/logs/:id）
   */
  static async deleteLog(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      await SleepService.deleteLog(req.params.id);
      const dashboard = await SleepService.getDashboardData();

      res.status(200).json({
        success: true,
        summary: dashboard.summary,
        logs: dashboard.logs,
      });
    } catch (error) {
      if (error instanceof SleepValidationError) {
        res.status(error.statusCode).json({
          success: false,
          error: {
            code: error.code,
            message: error.message,
          },
        });
        return;
      }
      next(error);
    }
  }
}
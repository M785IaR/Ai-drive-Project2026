import { Router } from 'express';
import { SleepController } from './sleepController';

/**
 * 画面表示用ルーター（/sleep にマウント）
 */
export const sleepViewRouter = Router();
sleepViewRouter.get('/', SleepController.renderSleepPage);

/**
 * API用ルーター（/api/sleep にマウント）
 */
export const sleepApiRouter = Router();
sleepApiRouter.get('/dashboard', SleepController.getDashboard);
sleepApiRouter.put('/goal', SleepController.updateGoal);
sleepApiRouter.post('/logs', SleepController.createLog);
sleepApiRouter.put('/logs/:id', SleepController.updateLog);
sleepApiRouter.delete('/logs/:id', SleepController.deleteLog);
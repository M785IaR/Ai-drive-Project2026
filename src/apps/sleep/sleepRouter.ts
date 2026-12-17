import { Router } from 'express';
import { SleepController } from './sleepController';

/**
 * 画面表示用ルーター（/sleep にマウント）
 */
export const sleepViewRouter = Router();

sleepViewRouter.get('/', SleepController.renderSleepPage);
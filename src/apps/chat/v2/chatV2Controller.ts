import { Request, Response, NextFunction } from 'express';
import { ChatV2Model } from './chatV2Model';
import { CHAT_V2_LIMITS, ChatV2Service } from './chatV2Service';

export class ChatV2Controller {
  static async renderPage(
    _req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      res.status(200).render('chat/v2/index', {
        maxRooms: CHAT_V2_LIMITS.MAX_ROOMS,
        maxMembers: CHAT_V2_LIMITS.MAX_MEMBERS_PER_ROOM,
      });
    } catch (error) {
      next(error);
    }
  }

  static async getRooms(
    _req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const rooms = await ChatV2Model.listActiveRooms();
      res.status(200).json({
        success: true,
        rooms,
        maxRooms: CHAT_V2_LIMITS.MAX_ROOMS,
      });
    } catch (error) {
      next(error);
    }
  }

  static async createRoom(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const rawRoomName = req.body?.roomName;
      const rawPassword = req.body?.password;

      if (typeof rawRoomName !== 'string' || typeof rawPassword !== 'string') {
        res.status(400).json({
          success: false,
          error: {
            code: 'INVALID_INPUT',
            message: 'ルーム名とパスワードを文字列で入力してください。',
          },
        });
        return;
      }

      const trimmedName = rawRoomName.trim();
      const nameLen = Array.from(trimmedName).length;
      const passLen = Array.from(rawPassword).length;

      if (
        nameLen < CHAT_V2_LIMITS.MIN_ROOM_NAME_LEN ||
        nameLen > CHAT_V2_LIMITS.MAX_ROOM_NAME_LEN
      ) {
        res.status(400).json({
          success: false,
          error: {
            code: 'INVALID_INPUT',
            message: `ルーム名は前後空白を除き${CHAT_V2_LIMITS.MIN_ROOM_NAME_LEN}〜${CHAT_V2_LIMITS.MAX_ROOM_NAME_LEN}文字で入力してください。`,
          },
        });
        return;
      }

      if (
        rawPassword.trim().length === 0 ||
        passLen < CHAT_V2_LIMITS.MIN_PASSWORD_LEN ||
        passLen > CHAT_V2_LIMITS.MAX_PASSWORD_LEN
      ) {
        res.status(400).json({
          success: false,
          error: {
            code: 'INVALID_INPUT',
            message: `パスワードは空白のみ不可・${CHAT_V2_LIMITS.MIN_PASSWORD_LEN}〜${CHAT_V2_LIMITS.MAX_PASSWORD_LEN}文字で入力してください。`,
          },
        });
        return;
      }

      const passwordHash = await ChatV2Service.hashPassword(rawPassword);
      const result = await ChatV2Model.createRoom(trimmedName, passwordHash);

      if (!result.ok) {
        res.status(409).json({
          success: false,
          error: {
            code: result.code,
            message: result.message,
          },
        });
        return;
      }

      res.status(201).json({
        success: true,
        room: result.room,
      });
    } catch (error) {
      next(error);
    }
  }

  static async joinRoom(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const roomId = Number(req.params.roomId);
      if (!Number.isInteger(roomId) || roomId <= 0) {
        res.status(400).json({
          success: false,
          error: { code: 'INVALID_INPUT', message: 'ルームIDが不正です。' },
        });
        return;
      }

      const rawUserName = req.body?.userName;
      const rawPassword = req.body?.password;
      const existingToken =
        typeof req.body?.memberToken === 'string' ? req.body.memberToken.trim() : undefined;

      if (typeof rawUserName !== 'string' || typeof rawPassword !== 'string') {
        res.status(400).json({
          success: false,
          error: { code: 'INVALID_INPUT', message: '表示名とパスワードを入力してください。' },
        });
        return;
      }

      const trimmedUserName = rawUserName.trim();
      const userNameLen = Array.from(trimmedUserName).length;
      if (
        userNameLen < CHAT_V2_LIMITS.MIN_USER_NAME_LEN ||
        userNameLen > CHAT_V2_LIMITS.MAX_USER_NAME_LEN
      ) {
        res.status(400).json({
          success: false,
          error: {
            code: 'INVALID_INPUT',
            message: `表示名は前後空白を除き${CHAT_V2_LIMITS.MIN_USER_NAME_LEN}〜${CHAT_V2_LIMITS.MAX_USER_NAME_LEN}文字で入力してください。`,
          },
        });
        return;
      }

      if (rawPassword.length === 0) {
        res.status(400).json({
          success: false,
          error: { code: 'INVALID_INPUT', message: 'パスワードを入力してください。' },
        });
        return;
      }

      const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
      const attemptKey = ChatV2Service.buildAttemptKey(roomId, clientIp);

      if (await ChatV2Model.isAuthLocked(attemptKey)) {
        res.status(429).json({
          success: false,
          error: {
            code: 'AUTH_LOCKED',
            message: `パスワードの試行回数が上限に達しました。${CHAT_V2_LIMITS.AUTH_LOCK_MINUTES}分後に再度お試しください。`,
          },
        });
        return;
      }

      const roomAuth = await ChatV2Model.findActiveRoomForAuth(roomId);
      if (!roomAuth) {
        res.status(404).json({
          success: false,
          error: {
            code: 'ROOM_NOT_FOUND',
            message: '指定されたルームは存在しないか、有効期限が切れています。',
          },
        });
        return;
      }

      const matched = await ChatV2Service.verifyPassword(rawPassword, roomAuth.passwordHash);
      if (!matched) {
        await ChatV2Model.recordAuthFailure(attemptKey);
        res.status(401).json({
          success: false,
          error: {
            code: 'INVALID_PASSWORD',
            message: 'パスワードが一致しません。',
          },
        });
        return;
      }

      await ChatV2Model.clearAuthFailures(attemptKey);

      const joinRes = await ChatV2Model.tryJoinRoom(roomId, trimmedUserName, existingToken);
      if (!joinRes.ok) {
        const statusCode = joinRes.code === 'ROOM_FULL' ? 409 : 404;
        res.status(statusCode).json({
          success: false,
          error: {
            code: joinRes.code,
            message: joinRes.message,
          },
        });
        return;
      }

      res.status(200).json({
        success: true,
        roomId: joinRes.roomId,
        roomName: joinRes.roomName,
        memberToken: joinRes.memberToken,
        userName: joinRes.userName,
        memberCount: joinRes.memberCount,
        maxMembers: joinRes.maxMembers,
      });
    } catch (error) {
      next(error);
    }
  }

  static async leaveRoom(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const roomId = Number(req.params.roomId);
      const token =
        typeof req.body?.memberToken === 'string'
          ? req.body.memberToken.trim()
          : req.header('X-Chat-Member-Token')?.trim() || '';

      if (Number.isInteger(roomId) && roomId > 0 && token) {
        await ChatV2Model.leaveRoomByToken(roomId, token);
      }
      res.status(200).json({ success: true });
    } catch (error) {
      next(error);
    }
  }

  static async getMessages(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const roomId = Number(req.params.roomId);
      const token = req.header('X-Chat-Member-Token')?.trim() || '';

      if (!Number.isInteger(roomId) || roomId <= 0 || !token) {
        res.status(403).json({
          success: false,
          error: {
            code: 'NOT_JOINED',
            message: 'このルームの履歴を閲覧する権限がありません。先に入室してください。',
          },
        });
        return;
      }

      const member = await ChatV2Model.isValidMember(roomId, token);
      if (!member.valid) {
        res.status(403).json({
          success: false,
          error: {
            code: 'NOT_JOINED',
            message: '入室資格が無効または期限切れです。一覧から入り直してください。',
          },
        });
        return;
      }

      const messages = await ChatV2Model.getRecentMessages(roomId, 20);
      res.status(200).json({
        success: true,
        roomId,
        messages,
      });
    } catch (error) {
      next(error);
    }
  }
}
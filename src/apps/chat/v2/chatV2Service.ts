import crypto from 'crypto';
import { promisify } from 'util';
import { Server as SocketIOServer } from 'socket.io';
import { ChatV2Model } from './chatV2Model';

const scryptAsync = promisify(crypto.scrypt);

export const CHAT_V2_LIMITS = {
  MAX_ROOMS: 5,
  MAX_MEMBERS_PER_ROOM: 5,
  MIN_ROOM_NAME_LEN: 1,
  MAX_ROOM_NAME_LEN: 30,
  MIN_PASSWORD_LEN: 4,
  MAX_PASSWORD_LEN: 32,
  MIN_USER_NAME_LEN: 1,
  MAX_USER_NAME_LEN: 20,
  MIN_MESSAGE_LEN: 1,
  MAX_MESSAGE_LEN: 500,
  ROOM_TTL_HOURS: 24,
  SEAT_TTL_SECONDS: 60,
  MAX_AUTH_ATTEMPTS: 5,
  AUTH_LOCK_MINUTES: 5,
} as const;

export function getV2RoomChannel(roomId: number): string {
  return `v2:room:${roomId}`;
}

export class ChatV2Service {
  static async hashPassword(plainPassword: string): Promise<string> {
    const salt = crypto.randomBytes(16).toString('hex');
    const derivedKey = (await scryptAsync(plainPassword, salt, 64)) as Buffer;
    return `${salt}:${derivedKey.toString('hex')}`;
  }

  static async verifyPassword(plainPassword: string, storedHash: string): Promise<boolean> {
    const parts = storedHash.split(':');
    if (parts.length !== 2) return false;
    const [salt, keyHex] = parts;
    const keyBuffer = Buffer.from(keyHex, 'hex');
    const derivedKey = (await scryptAsync(plainPassword, salt, 64)) as Buffer;
    if (keyBuffer.length !== derivedKey.length) return false;
    return crypto.timingSafeEqual(keyBuffer, derivedKey);
  }

  static buildAttemptKey(roomId: number, clientIp: string): string {
    const ipHash = crypto
      .createHash('sha256')
      .update(clientIp || 'unknown')
      .digest('hex')
      .slice(0, 32);
    return `room:${roomId}:ip:${ipHash}`;
  }
}

export function registerChatV2Socket(io: SocketIOServer): void {
  io.on('connection', (socket) => {
    let currentRoomId: number | null = null;
    let currentToken: string | null = null;

    socket.on('v2:join', async (payload, ack) => {
      try {
        const roomId = Number(payload?.roomId);
        const token =
          typeof payload?.memberToken === 'string' ? payload.memberToken.trim() : '';

        if (!Number.isInteger(roomId) || roomId <= 0 || !token) {
          if (typeof ack === 'function') {
            ack({ ok: false, code: 'INVALID_INPUT', message: '入室情報が不正です。' });
          }
          return;
        }

        const bound = await ChatV2Model.bindSocketToMember(roomId, token, socket.id);
        if (!bound.ok) {
          if (typeof ack === 'function') {
            ack({
              ok: false,
              code: 'NOT_JOINED',
              message: '入室資格が無効または期限切れです。一覧から入り直してください。',
            });
          }
          return;
        }

        if (currentRoomId !== null && currentRoomId !== roomId) {
          await socket.leave(getV2RoomChannel(currentRoomId));
        }

        currentRoomId = roomId;
        currentToken = token;
        const channel = getV2RoomChannel(roomId);
        await socket.join(channel);

        if (typeof ack === 'function') {
          ack({
            ok: true,
            roomId,
            memberCount: bound.memberCount,
            maxMembers: CHAT_V2_LIMITS.MAX_MEMBERS_PER_ROOM,
          });
        }

        io.to(channel).emit('v2:presence', {
          roomId,
          memberCount: bound.memberCount,
          maxMembers: CHAT_V2_LIMITS.MAX_MEMBERS_PER_ROOM,
        });
      } catch (error) {
        console.error('[ChatV2] v2:join failed:', error);
        if (typeof ack === 'function') {
          ack({ ok: false, code: 'INTERNAL_ERROR', message: '接続処理中にエラーが発生しました。' });
        }
      }
    });

    socket.on('v2:send', async (payload, ack) => {
      try {
        const roomId = Number(payload?.roomId || currentRoomId);
        const token =
          typeof payload?.memberToken === 'string'
            ? payload.memberToken.trim()
            : currentToken || '';
        const rawMessage = payload?.message;

        if (!Number.isInteger(roomId) || roomId <= 0 || !token) {
          if (typeof ack === 'function') {
            ack({
              ok: false,
              code: 'NOT_JOINED',
              message: '入室資格がありません。先に入室してください。',
            });
          }
          return;
        }

        if (typeof rawMessage !== 'string') {
          if (typeof ack === 'function') {
            ack({
              ok: false,
              code: 'INVALID_INPUT',
              message: 'コメントを文字列で入力してください。',
            });
          }
          return;
        }

        const trimmedMessage = rawMessage.trim();
        const msgLen = Array.from(trimmedMessage).length;
        if (
          msgLen < CHAT_V2_LIMITS.MIN_MESSAGE_LEN ||
          msgLen > CHAT_V2_LIMITS.MAX_MESSAGE_LEN
        ) {
          if (typeof ack === 'function') {
            ack({
              ok: false,
              code: 'INVALID_INPUT',
              message: `コメントは前後空白を除き${CHAT_V2_LIMITS.MIN_MESSAGE_LEN}〜${CHAT_V2_LIMITS.MAX_MESSAGE_LEN}文字で入力してください。`,
            });
          }
          return;
        }

        const member = await ChatV2Model.isValidMember(roomId, token);
        if (!member.valid || !member.userName) {
          if (typeof ack === 'function') {
            ack({
              ok: false,
              code: 'NOT_JOINED',
              message: '入室資格が無効または期限切れです。一覧から入り直してください。',
            });
          }
          return;
        }

        // DB 保存確定後にのみ同一ルームの参加者全員へ配信
        const saved = await ChatV2Model.createMessage(roomId, member.userName, trimmedMessage);
        io.to(getV2RoomChannel(roomId)).emit('v2:message', saved);

        if (typeof ack === 'function') {
          ack({ ok: true, item: saved });
        }
      } catch (error) {
        console.error('[ChatV2] v2:send failed:', error);
        if (typeof ack === 'function') {
          ack({
            ok: false,
            code: 'DB_ERROR',
            message: 'メッセージの保存・送信に失敗しました。時間をおいて再度お試しください。',
          });
        }
      }
    });

    socket.on('v2:leave', async (payload, ack) => {
      try {
        const roomId = Number(payload?.roomId || currentRoomId);
        const token =
          typeof payload?.memberToken === 'string'
            ? payload.memberToken.trim()
            : currentToken;

        if (Number.isInteger(roomId) && roomId > 0) {
          await socket.leave(getV2RoomChannel(roomId));
          if (token) {
            const remaining = await ChatV2Model.leaveRoomByToken(roomId, token);
            io.to(getV2RoomChannel(roomId)).emit('v2:presence', {
              roomId,
              memberCount: remaining,
              maxMembers: CHAT_V2_LIMITS.MAX_MEMBERS_PER_ROOM,
            });
          }
        }
        currentRoomId = null;
        currentToken = null;
        if (typeof ack === 'function') ack({ ok: true });
      } catch (error) {
        console.error('[ChatV2] v2:leave failed:', error);
        if (typeof ack === 'function') ack({ ok: false });
      }
    });

    socket.on('v2:heartbeat', async (payload, ack) => {
      try {
        const roomId = Number(payload?.roomId || currentRoomId);
        const token =
          typeof payload?.memberToken === 'string'
            ? payload.memberToken.trim()
            : currentToken || '';

        if (!Number.isInteger(roomId) || roomId <= 0 || !token) {
          if (typeof ack === 'function') {
            ack({ ok: false, code: 'SESSION_EXPIRED', message: '入室セッションが無効です。' });
          }
          return;
        }

        const refreshed = await ChatV2Model.refreshMemberHeartbeat(roomId, token, socket.id);
        if (!refreshed.ok) {
          if (typeof ack === 'function') {
            ack({
              ok: false,
              code: 'SESSION_EXPIRED',
              message: '入室セッションまたはルームの有効期限が切れました。',
            });
          }
          return;
        }

        if (typeof ack === 'function') {
          ack({
            ok: true,
            memberCount: refreshed.memberCount,
            maxMembers: CHAT_V2_LIMITS.MAX_MEMBERS_PER_ROOM,
          });
        }
      } catch (error) {
        console.error('[ChatV2] v2:heartbeat failed:', error);
        if (typeof ack === 'function') {
          ack({ ok: false, code: 'INTERNAL_ERROR', message: '生存確認の更新に失敗しました。' });
        }
      }
    });

    socket.on('disconnect', async () => {
      try {
        const left = await ChatV2Model.leaveRoomBySocketId(socket.id);
        if (left) {
          io.to(getV2RoomChannel(left.roomId)).emit('v2:presence', {
            roomId: left.roomId,
            memberCount: left.remainingCount,
            maxMembers: CHAT_V2_LIMITS.MAX_MEMBERS_PER_ROOM,
          });
        }
      } catch (error) {
        console.error('[ChatV2] disconnect cleanup failed:', error);
      }
    });
  });
}
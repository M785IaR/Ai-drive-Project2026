import crypto from 'crypto';
import { pool } from '../../../../db';
import { CHAT_V2_LIMITS } from './chatV2Service';

export interface ChatV2RoomSummary {
  id: number;
  roomName: string;
  memberCount: number;
  maxMembers: number;
  isFull: boolean;
  expiresAt: string;
  createdAt: string;
}

export interface ChatV2RoomAuthRecord {
  id: number;
  roomName: string;
  passwordHash: string;
}

export type CreateRoomResult =
  | { ok: true; room: ChatV2RoomSummary }
  | { ok: false; code: 'ROOM_LIMIT_EXCEEDED' | 'DUPLICATE_ROOM_NAME'; message: string };

export type JoinRoomResult =
  | {
      ok: true;
      roomId: number;
      roomName: string;
      memberToken: string;
      userName: string;
      memberCount: number;
      maxMembers: number;
    }
  | {
      ok: false;
      code: 'ROOM_NOT_FOUND' | 'ROOM_FULL' | 'SESSION_EXPIRED';
      message: string;
    };

export class ChatV2Model {
  static async listActiveRooms(): Promise<ChatV2RoomSummary[]> {
    const client = await pool.connect();
    try {
      await client.query('DELETE FROM chat_v2_rooms WHERE expires_at <= NOW()');
      await client.query('DELETE FROM chat_v2_room_members WHERE expires_at <= NOW()');

      const sql = `
        SELECT
          r.id,
          r.room_name,
          r.expires_at,
          r.created_at,
          COUNT(m.member_token)::int AS member_count
        FROM chat_v2_rooms r
        LEFT JOIN chat_v2_room_members m
          ON m.room_id = r.id AND m.expires_at > NOW()
        WHERE r.expires_at > NOW()
        GROUP BY r.id
        ORDER BY r.id ASC
      `;
      const res = await client.query(sql);
      return res.rows.map((row) => {
        const memberCount = Number(row.member_count);
        return {
          id: Number(row.id),
          roomName: row.room_name,
          memberCount,
          maxMembers: CHAT_V2_LIMITS.MAX_MEMBERS_PER_ROOM,
          isFull: memberCount >= CHAT_V2_LIMITS.MAX_MEMBERS_PER_ROOM,
          expiresAt: new Date(row.expires_at).toISOString(),
          createdAt: new Date(row.created_at).toISOString(),
        };
      });
    } finally {
      client.release();
    }
  }

  static async createRoom(
    roomName: string,
    passwordHash: string
  ): Promise<CreateRoomResult> {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query("SELECT pg_advisory_xact_lock(hashtext('chat_v2_rooms_global'))");
      await client.query('DELETE FROM chat_v2_rooms WHERE expires_at <= NOW()');

      const countRes = await client.query('SELECT COUNT(*)::int AS cnt FROM chat_v2_rooms');
      if (Number(countRes.rows[0].cnt) >= CHAT_V2_LIMITS.MAX_ROOMS) {
        await client.query('ROLLBACK');
        return {
          ok: false,
          code: 'ROOM_LIMIT_EXCEEDED',
          message: `作成できるルームは最大${CHAT_V2_LIMITS.MAX_ROOMS}部屋までです。`,
        };
      }

      const dupRes = await client.query(
        'SELECT 1 FROM chat_v2_rooms WHERE room_name = $1 LIMIT 1',
        [roomName]
      );
      if ((dupRes.rowCount ?? 0) > 0) {
        await client.query('ROLLBACK');
        return {
          ok: false,
          code: 'DUPLICATE_ROOM_NAME',
          message: '同じ名前のルームがすでに存在します。別のルーム名を入力してください。',
        };
      }

      const insertSql = `
        INSERT INTO chat_v2_rooms (room_name, password_hash, expires_at)
        VALUES ($1, $2, NOW() + ($3 || ' hours')::INTERVAL)
        RETURNING id, room_name, expires_at, created_at
      `;
      const insertRes = await client.query(insertSql, [
        roomName,
        passwordHash,
        String(CHAT_V2_LIMITS.ROOM_TTL_HOURS),
      ]);
      await client.query('COMMIT');

      const row = insertRes.rows[0];
      return {
        ok: true,
        room: {
          id: Number(row.id),
          roomName: row.room_name,
          memberCount: 0,
          maxMembers: CHAT_V2_LIMITS.MAX_MEMBERS_PER_ROOM,
          isFull: false,
          expiresAt: new Date(row.expires_at).toISOString(),
          createdAt: new Date(row.created_at).toISOString(),
        },
      };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  static async findActiveRoomForAuth(roomId: number): Promise<ChatV2RoomAuthRecord | null> {
    const res = await pool.query(
      `SELECT id, room_name, password_hash
       FROM chat_v2_rooms
       WHERE id = $1 AND expires_at > NOW()`,
      [roomId]
    );
    if ((res.rowCount ?? 0) === 0) return null;
    const row = res.rows[0];
    return {
      id: Number(row.id),
      roomName: row.room_name,
      passwordHash: row.password_hash,
    };
  }

  static async isAuthLocked(attemptKey: string): Promise<boolean> {
    const res = await pool.query(
      `SELECT 1 FROM chat_v2_auth_attempts
       WHERE attempt_key = $1 AND locked_until IS NOT NULL AND locked_until > NOW()`,
      [attemptKey]
    );
    return (res.rowCount ?? 0) > 0;
  }

  static async recordAuthFailure(attemptKey: string): Promise<void> {
    await pool.query(
      `INSERT INTO chat_v2_auth_attempts (attempt_key, fail_count, locked_until, updated_at)
       VALUES ($1, 1, NULL, NOW())
       ON CONFLICT (attempt_key) DO UPDATE SET
         fail_count = CASE
           WHEN chat_v2_auth_attempts.locked_until IS NOT NULL AND chat_v2_auth_attempts.locked_until <= NOW() THEN 1
           ELSE chat_v2_auth_attempts.fail_count + 1
         END,
         locked_until = CASE
           WHEN (
             CASE
               WHEN chat_v2_auth_attempts.locked_until IS NOT NULL AND chat_v2_auth_attempts.locked_until <= NOW() THEN 1
               ELSE chat_v2_auth_attempts.fail_count + 1
             END
           ) >= $2 THEN NOW() + ($3 || ' minutes')::INTERVAL
           ELSE NULL
         END,
         updated_at = NOW()`,
      [attemptKey, CHAT_V2_LIMITS.MAX_AUTH_ATTEMPTS, String(CHAT_V2_LIMITS.AUTH_LOCK_MINUTES)]
    );
  }

  static async clearAuthFailures(attemptKey: string): Promise<void> {
    await pool.query('DELETE FROM chat_v2_auth_attempts WHERE attempt_key = $1', [attemptKey]);
  }

  static async tryJoinRoom(
    roomId: number,
    userName: string,
    existingToken?: string
  ): Promise<JoinRoomResult> {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        "SELECT pg_advisory_xact_lock(hashtext('chat_v2_room:' || $1::text))",
        [roomId]
      );

      const roomRes = await client.query(
        'SELECT id, room_name FROM chat_v2_rooms WHERE id = $1 AND expires_at > NOW()',
        [roomId]
      );
      if ((roomRes.rowCount ?? 0) === 0) {
        await client.query('ROLLBACK');
        return {
          ok: false,
          code: 'ROOM_NOT_FOUND',
          message: '指定されたルームは存在しないか、有効期限が切れています。',
        };
      }
      const roomName: string = roomRes.rows[0].room_name;

      // 期限切れ座席の削除
      await client.query(
        'DELETE FROM chat_v2_room_members WHERE room_id = $1 AND expires_at <= NOW()',
        [roomId]
      );

      let activeToken = '';
      if (existingToken) {
        const existingRes = await client.query(
          'SELECT member_token FROM chat_v2_room_members WHERE room_id = $1 AND member_token = $2',
          [roomId, existingToken]
        );
        if ((existingRes.rowCount ?? 0) > 0) {
          activeToken = existingToken;
          await client.query(
            `UPDATE chat_v2_room_members
             SET user_name = $1, expires_at = NOW() + ($2 || ' seconds')::INTERVAL
             WHERE room_id = $3 AND member_token = $4`,
            [userName, String(CHAT_V2_LIMITS.SEAT_TTL_SECONDS), roomId, activeToken]
          );
        }
      }

      if (!activeToken) {
        const countRes = await client.query(
          'SELECT COUNT(*)::int AS cnt FROM chat_v2_room_members WHERE room_id = $1',
          [roomId]
        );
        if (Number(countRes.rows[0].cnt) >= CHAT_V2_LIMITS.MAX_MEMBERS_PER_ROOM) {
          await client.query('ROLLBACK');
          return {
            ok: false,
            code: 'ROOM_FULL',
            message: `現在満席（定員${CHAT_V2_LIMITS.MAX_MEMBERS_PER_ROOM}名）のため入室できません。`,
          };
        }

        activeToken = crypto.randomUUID();
        await client.query(
          `INSERT INTO chat_v2_room_members (member_token, room_id, user_name, expires_at)
           VALUES ($1, $2, $3, NOW() + ($4 || ' seconds')::INTERVAL)`,
          [activeToken, roomId, userName, String(CHAT_V2_LIMITS.SEAT_TTL_SECONDS)]
        );
      }

      const afterRes = await client.query(
        'SELECT COUNT(*)::int AS cnt FROM chat_v2_room_members WHERE room_id = $1',
        [roomId]
      );
      await client.query('COMMIT');

      return {
        ok: true,
        roomId,
        roomName,
        memberToken: activeToken,
        userName,
        memberCount: Number(afterRes.rows[0].cnt),
        maxMembers: CHAT_V2_LIMITS.MAX_MEMBERS_PER_ROOM,
      };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  static async rejoinWithToken(
    roomId: number,
    memberToken: string
  ): Promise<JoinRoomResult> {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        "SELECT pg_advisory_xact_lock(hashtext('chat_v2_room:' || $1::text))",
        [roomId]
      );

      const res = await client.query(
        `UPDATE chat_v2_room_members m
         SET expires_at = NOW() + ($1 || ' seconds')::INTERVAL
         FROM chat_v2_rooms r
         WHERE m.room_id = r.id
           AND m.room_id = $2
           AND m.member_token = $3
           AND m.expires_at > NOW()
           AND r.expires_at > NOW()
         RETURNING r.id AS room_id, r.room_name, m.user_name`,
        [String(CHAT_V2_LIMITS.SEAT_TTL_SECONDS), roomId, memberToken]
      );

      if ((res.rowCount ?? 0) === 0) {
        await client.query('ROLLBACK');
        return {
          ok: false,
          code: 'SESSION_EXPIRED',
          message: '入室セッションの有効期限が切れました。一覧から再度パスワードを入力して入室してください。',
        };
      }

      const countRes = await client.query(
        `SELECT COUNT(*)::int AS cnt
         FROM chat_v2_room_members
         WHERE room_id = $1 AND expires_at > NOW()`,
        [roomId]
      );

      await client.query('COMMIT');
      const row = res.rows[0];
      return {
        ok: true,
        roomId: Number(row.room_id),
        roomName: row.room_name,
        memberToken,
        userName: row.user_name,
        memberCount: Number(countRes.rows[0].cnt),
        maxMembers: CHAT_V2_LIMITS.MAX_MEMBERS_PER_ROOM,
      };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  static async bindSocketToMember(
    roomId: number,
    memberToken: string,
    socketId: string
  ): Promise<{ ok: boolean; memberCount: number }> {
    const client = await pool.connect();
    try {
      await client.query('DELETE FROM chat_v2_room_members WHERE room_id = $1 AND expires_at <= NOW()', [
        roomId,
      ]);
      const updateRes = await client.query(
        `UPDATE chat_v2_room_members
         SET socket_id = $1, expires_at = NOW() + ($2 || ' seconds')::INTERVAL
         WHERE room_id = $3 AND member_token = $4 AND expires_at > NOW()`,
        [socketId, String(CHAT_V2_LIMITS.SEAT_TTL_SECONDS), roomId, memberToken]
      );
      if ((updateRes.rowCount ?? 0) === 0) {
        return { ok: false, memberCount: 0 };
      }
      const countRes = await client.query(
        'SELECT COUNT(*)::int AS cnt FROM chat_v2_room_members WHERE room_id = $1 AND expires_at > NOW()',
        [roomId]
      );
      return { ok: true, memberCount: Number(countRes.rows[0].cnt) };
    } finally {
      client.release();
    }
  }

  static async refreshMemberHeartbeat(
    roomId: number,
    memberToken: string,
    socketId: string
  ): Promise<{ ok: boolean; memberCount: number }> {
    const client = await pool.connect();
    try {
      const updateRes = await client.query(
        `UPDATE chat_v2_room_members m
         SET socket_id = $1, expires_at = NOW() + ($2 || ' seconds')::INTERVAL
         FROM chat_v2_rooms r
         WHERE m.room_id = r.id
           AND m.room_id = $3
           AND m.member_token = $4
           AND m.expires_at > NOW()
           AND r.expires_at > NOW()`,
        [socketId, String(CHAT_V2_LIMITS.SEAT_TTL_SECONDS), roomId, memberToken]
      );
      if ((updateRes.rowCount ?? 0) === 0) {
        return { ok: false, memberCount: 0 };
      }
      const countRes = await client.query(
        'SELECT COUNT(*)::int AS cnt FROM chat_v2_room_members WHERE room_id = $1 AND expires_at > NOW()',
        [roomId]
      );
      return { ok: true, memberCount: Number(countRes.rows[0].cnt) };
    } finally {
      client.release();
    }
  }

  static async leaveRoomByToken(roomId: number, memberToken: string): Promise<number> {
    const client = await pool.connect();
    try {
      await client.query(
        'DELETE FROM chat_v2_room_members WHERE room_id = $1 AND member_token = $2',
        [roomId, memberToken]
      );
      const countRes = await client.query(
        'SELECT COUNT(*)::int AS cnt FROM chat_v2_room_members WHERE room_id = $1 AND expires_at > NOW()',
        [roomId]
      );
      return Number(countRes.rows[0].cnt);
    } finally {
      client.release();
    }
  }

  static async leaveRoomBySocketId(
    socketId: string
  ): Promise<{ roomId: number; remainingCount: number } | null> {
    const client = await pool.connect();
    try {
      const delRes = await client.query(
        'DELETE FROM chat_v2_room_members WHERE socket_id = $1 RETURNING room_id',
        [socketId]
      );
      if ((delRes.rowCount ?? 0) === 0) return null;
      const roomId = Number(delRes.rows[0].room_id);
      const countRes = await client.query(
        'SELECT COUNT(*)::int AS cnt FROM chat_v2_room_members WHERE room_id = $1 AND expires_at > NOW()',
        [roomId]
      );
      return { roomId, remainingCount: Number(countRes.rows[0].cnt) };
    } finally {
      client.release();
    }
  }

  static async isValidMember(roomId: number, memberToken: string): Promise<{ valid: boolean; userName?: string }> {
    const res = await pool.query(
      `SELECT m.user_name
       FROM chat_v2_room_members m
       INNER JOIN chat_v2_rooms r ON r.id = m.room_id
       WHERE m.room_id = $1
         AND m.member_token = $2
         AND m.expires_at > NOW()
         AND r.expires_at > NOW()`,
      [roomId, memberToken]
    );
    if ((res.rowCount ?? 0) === 0) {
      return { valid: false };
    }
    return { valid: true, userName: res.rows[0].user_name };
  }

  static async createMessage(
    roomId: number,
    userName: string,
    message: string
  ): Promise<{ id: number; roomId: number; userName: string; message: string; createdAt: string }> {
    const res = await pool.query(
      `INSERT INTO chat_v2_messages (room_id, user_name, message)
       VALUES ($1, $2, $3)
       RETURNING id, room_id, user_name, message, created_at`,
      [roomId, userName, message]
    );
    const row = res.rows[0];
    return {
      id: Number(row.id),
      roomId: Number(row.room_id),
      userName: row.user_name,
      message: row.message,
      createdAt: new Date(row.created_at).toISOString(),
    };
  }

  static async getRecentMessages(
    roomId: number,
    limit = 20
  ): Promise<Array<{ id: number; roomId: number; userName: string; message: string; createdAt: string }>> {
    const res = await pool.query(
      `SELECT id, room_id, user_name, message, created_at
       FROM (
         SELECT id, room_id, user_name, message, created_at
         FROM chat_v2_messages
         WHERE room_id = $1
         ORDER BY id DESC
         LIMIT $2
       ) AS recent
       ORDER BY id ASC`,
      [roomId, limit]
    );
    return res.rows.map((row) => ({
      id: Number(row.id),
      roomId: Number(row.room_id),
      userName: row.user_name,
      message: row.message,
      createdAt: new Date(row.created_at).toISOString(),
    }));
  }
}
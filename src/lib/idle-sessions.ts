import type { Database } from '@/lib/db';

/** A workout with nothing logged for this long is considered over. */
export const IDLE_LIMIT_MS = 60 * 60 * 1000;
/** Without a log to prove otherwise, only a span this long is treated as obviously forgotten. */
const RUNAWAY_LIMIT_MS = 4 * IDLE_LIMIT_MS;

/**
 * Real times of a finished session that was left running, or `null` when it looks fine.
 * `loggedAt` holds every known log timestamp of the session, oldest first.
 */
export function repairedSessionTimes(startedAt: string, endedAt: string, loggedAt: string[]) {
  const start = Date.parse(startedAt);
  const end = Date.parse(endedAt);
  if (end - start <= IDLE_LIMIT_MS) return null;
  if (loggedAt.length === 0) return end - start > RUNAWAY_LIMIT_MS ? { startedAt, endedAt: startedAt } : null;

  // Logs outside the session mean its times were edited by hand, so leave those alone.
  const logs = loggedAt.filter((at) => at >= startedAt && at <= endedAt);
  const first = logs[0];
  if (!first) return null;
  const nextStart = Date.parse(first) - start > RUNAWAY_LIMIT_MS ? first : startedAt;
  const lastBeforeBreak = logs.find((at, index) => {
    const next = logs[index + 1];
    return (next ? Date.parse(next) : end) - Date.parse(at) > IDLE_LIMIT_MS;
  });
  const nextEnd = lastBeforeBreak ?? endedAt;
  if (nextStart === startedAt && nextEnd === endedAt) return null;
  return { startedAt: nextStart, endedAt: nextEnd };
}

/** Schema migration: starts tracking the last log time and repairs sessions that were never stopped. */
export async function migrateIdleSessions(db: Database) {
  await db.execAsync(`
    ALTER TABLE workout_sessions ADD COLUMN last_logged_at TEXT;
    ALTER TABLE workout_sessions ADD COLUMN unrepaired_started_at TEXT;
    ALTER TABLE workout_sessions ADD COLUMN unrepaired_ended_at TEXT;
  `);
  const sessions = await db.getAllAsync<{ id: string; started_at: string; ended_at: string | null }>(
    'SELECT id, started_at, ended_at FROM workout_sessions',
    [],
  );
  const activity = await db.getAllAsync<{ session_id: string; at: string }>(
    `SELECT workout_session_id AS session_id, first_logged_at AS at FROM session_exercises WHERE first_logged_at IS NOT NULL
      UNION ALL
     SELECT workout_session_id, started_at FROM session_rest_periods
      ORDER BY at`,
    [],
  );
  const logsBySession = new Map<string, string[]>();
  for (const row of activity) {
    const logs = logsBySession.get(row.session_id);
    if (logs) logs.push(row.at);
    else logsBySession.set(row.session_id, [row.at]);
  }

  for (const session of sessions) {
    const logs = logsBySession.get(session.id) ?? [];
    const lastLog = logs[logs.length - 1];
    if (lastLog) await db.runAsync('UPDATE workout_sessions SET last_logged_at = ? WHERE id = ?', [lastLog, session.id]);
    // Sessions still open are closed by `finishIdleWorkouts` once the app is running.
    if (!session.ended_at) continue;
    const times = repairedSessionTimes(session.started_at, session.ended_at, logs);
    if (!times) continue;
    await db.runAsync(
      `UPDATE workout_sessions
          SET started_at = ?, ended_at = ?, unrepaired_started_at = ?, unrepaired_ended_at = ?
        WHERE id = ?`,
      [times.startedAt, times.endedAt, session.started_at, session.ended_at, session.id],
    );
    await db.runAsync(
      `UPDATE session_rest_periods SET ended_at = MAX(started_at, ?)
        WHERE workout_session_id = ? AND (ended_at IS NULL OR ended_at > ?)`,
      [times.endedAt, session.id, times.endedAt],
    );
  }
}

import { getDatabase, migrateDatabase, setDatabaseForTesting } from '@/lib/db';
import { IDLE_LIMIT_MS, repairedSessionTimes } from '@/lib/idle-sessions';
import {
  applyRestTimerOperation,
  fetchActiveWorkout,
  finishIdleWorkouts,
  persistActiveSet,
} from '@/services/active-workout';
import { createExercise, fetchExercises } from '@/services/exercises';
import { fetchHistoryDetail, fetchHistoryPage } from '@/services/history';
import { saveWorkout, startWorkout } from '@/services/workouts';
import { createTestDatabase } from '../jest/node-sqlite';

beforeEach(() => {
  setDatabaseForTesting(createTestDatabase());
});

/** ISO time `hours:minutes` after 2026-01-01T10:00Z. */
const at = (hours: number, minutes = 0) =>
  new Date(Date.UTC(2026, 0, 1, 10 + hours, minutes)).toISOString();

async function startBench() {
  await createExercise('Bench press', '');
  const [bench] = await fetchExercises();
  const workoutId = await saveWorkout({ name: 'Push', entries: [{ exerciseId: bench!.id, defaultSets: 2 }] });
  const { sessionId } = await startWorkout(workoutId);
  const data = await fetchActiveWorkout();
  return { sessionId, setId: data!.exercises[0]!.sets[0]!.id };
}

async function lastLoggedAt(sessionId: string) {
  const db = await getDatabase();
  const row = await db.getFirstAsync<{ last_logged_at: string | null }>(
    'SELECT last_logged_at FROM workout_sessions WHERE id = ?',
    [sessionId],
  );
  return row!.last_logged_at;
}

describe('finishing idle workouts', () => {
  test('ends a workout at its last log after an hour of nothing', async () => {
    const { sessionId, setId } = await startBench();
    await persistActiveSet(setId, { kg: 100, reps: 5, completed: true });
    await applyRestTimerOperation(sessionId, { kind: 'start', durationMs: 90_000 });
    const logged = (await lastLoggedAt(sessionId))!;

    expect(await finishIdleWorkouts(Date.parse(logged) + IDLE_LIMIT_MS - 1000)).toEqual([]);
    expect(await fetchActiveWorkout()).not.toBeNull();

    expect(await finishIdleWorkouts(Date.parse(logged) + 30 * IDLE_LIMIT_MS)).toEqual([sessionId]);
    expect(await fetchActiveWorkout()).toBeNull();
    const detail = await fetchHistoryDetail(sessionId);
    expect(detail.endedAt).toBe(logged);
    expect(detail.exercises[0]!.sets).toEqual([{ setIndex: 0, kg: 100, reps: 5 }]);
    expect(detail.restPeriods.every((period) => period.endedAt === logged)).toBe(true);
  });

  test('does not count re-saving unchanged values as activity', async () => {
    const { sessionId, setId } = await startBench();
    await persistActiveSet(setId, { kg: 100, reps: 5, completed: false });
    const db = await getDatabase();
    await db.runAsync('UPDATE workout_sessions SET last_logged_at = ? WHERE id = ?', [at(0), sessionId]);

    await persistActiveSet(setId, { kg: 100, reps: 5, completed: false });
    expect(await lastLoggedAt(sessionId)).toBe(at(0));
    await persistActiveSet(setId, { reps: 6 });
    expect(await lastLoggedAt(sessionId)).not.toBe(at(0));
  });

  test('discards a forgotten workout with nothing logged', async () => {
    await startBench();
    expect(await finishIdleWorkouts(Date.now() + 2 * IDLE_LIMIT_MS)).toHaveLength(1);
    expect(await fetchActiveWorkout()).toBeNull();
    expect((await fetchHistoryPage(1)).totalSessions).toBe(0);
  });
});

describe('repairing old sessions', () => {
  test.each([
    ['left running for 30 hours', at(30), [at(0, 5), at(0, 40)], { startedAt: at(0), endedAt: at(0, 40) }],
    ['touched again the next day', at(30), [at(0, 5), at(0, 40), at(29, 59)], { startedAt: at(0), endedAt: at(0, 40) }],
    ['started a day before training', at(25), [at(24), at(24, 30)], { startedAt: at(24), endedAt: at(25) }],
    ['empty and clearly forgotten', at(30), [], { startedAt: at(0), endedAt: at(0) }],
    ['finished normally', at(1, 30), [at(0, 5), at(0, 50)], null],
    ['empty but plausible', at(2), [], null],
    ['moved to another day by hand', at(2), [at(48)], null],
  ])('%s', (_, endedAt, logs, expected) => {
    expect(repairedSessionTimes(at(0), endedAt, logs)).toEqual(expected);
  });

  test('runs once when upgrading a version 1 database', async () => {
    const db = createTestDatabase();
    await migrateDatabase(db);
    await db.execAsync(`
      ALTER TABLE workout_sessions DROP COLUMN last_logged_at;
      ALTER TABLE workout_sessions DROP COLUMN unrepaired_started_at;
      ALTER TABLE workout_sessions DROP COLUMN unrepaired_ended_at;
      PRAGMA user_version = 1;
      INSERT INTO exercises (id, name, created_at) VALUES ('e', 'Bench', '${at(0)}');
      INSERT INTO workout_sessions (id, started_at, ended_at) VALUES ('done', '${at(0)}', '${at(30)}');
      INSERT INTO workout_sessions (id, started_at, ended_at) VALUES ('open', '${at(40)}', NULL);
      INSERT INTO session_exercises (id, workout_session_id, exercise_id, order_index, first_logged_at)
        VALUES ('a', 'done', 'e', 0, '${at(0, 5)}'), ('b', 'open', 'e', 0, '${at(40, 5)}');
      INSERT INTO session_rest_periods (id, workout_session_id, started_at, ended_at, planned_target_ms)
        VALUES ('r', 'done', '${at(0, 45)}', NULL, 90000);
    `);

    await migrateDatabase(db);

    expect(
      await db.getAllAsync('SELECT id, ended_at, last_logged_at, unrepaired_ended_at FROM workout_sessions ORDER BY id', []),
    ).toEqual([
      { id: 'done', ended_at: at(0, 45), last_logged_at: at(0, 45), unrepaired_ended_at: at(30) },
      { id: 'open', ended_at: null, last_logged_at: at(40, 5), unrepaired_ended_at: null },
    ]);
    expect(await db.getFirstAsync('SELECT ended_at FROM session_rest_periods', [])).toEqual({ ended_at: at(0, 45) });
  });
});

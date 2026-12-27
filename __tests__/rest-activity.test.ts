import { getDatabase, setDatabaseForTesting } from '@/lib/db';
import { takeRestActions, type LockScreenRestAction } from '@/lib/rest-activity';
import { buildRestActivityState } from '@/lib/rest-activity-state';
import { fetchActiveWorkout } from '@/services/active-workout';
import { createExercise, fetchExercises } from '@/services/exercises';
import { saveWorkout, startWorkout } from '@/services/workouts';
import { createTestDatabase } from '../jest/node-sqlite';

jest.mock('@/lib/rest-activity', () => ({ takeRestActions: jest.fn(() => []) }));

beforeEach(() => {
  setDatabaseForTesting(createTestDatabase());
});

async function start() {
  await createExercise('Leg curl', '');
  await createExercise('Leg extension', '');
  const exercises = await fetchExercises();
  const workoutId = await saveWorkout({
    name: 'Legs',
    entries: exercises.map((exercise) => ({ exerciseId: exercise.id, defaultSets: 2 })),
  });
  const { sessionId } = await startWorkout(workoutId);
  return { sessionId, data: (await fetchActiveWorkout())! };
}

test('stores lock screen presses at the time they happened', async () => {
  const { sessionId } = await start();
  const pressedAt = Date.now() - 60_000;
  const press = (kind: LockScreenRestAction['kind'], offset: number): LockScreenRestAction => ({
    kind,
    at: pressedAt + offset,
    sessionId,
    durationMs: 150_000,
  });
  jest.mocked(takeRestActions).mockReturnValueOnce([press('start', 0), press('pause', 30_000)]);

  const data = await fetchActiveWorkout();

  expect(data!.rest).toEqual({ targetMs: 150_000, remainingMs: 120_000, paused: true, endsAt: null });
  const db = await getDatabase();
  const session = await db.getFirstAsync<{ last_logged_at: string }>(
    'SELECT last_logged_at FROM workout_sessions WHERE id = ?',
    [sessionId],
  );
  expect(session!.last_logged_at).toBe(new Date(pressedAt).toISOString());
});

test('replays a pause, resume and finish from the notification without restarting a rest', async () => {
  const { sessionId } = await start();
  const now = Date.now();
  jest.mocked(takeRestActions).mockReturnValueOnce([
    { sessionId, kind: 'start', durationMs: 90_000, at: now - 60_000 },
    { sessionId, kind: 'pause', at: now - 40_000 },
    { sessionId, kind: 'resume', at: now - 10_000 },
  ]);
  expect((await fetchActiveWorkout())!.rest).toMatchObject({
    endsAt: new Date(now + 60_000).toISOString(),
    paused: false,
    targetMs: 90_000,
  });
  jest.mocked(takeRestActions).mockReturnValueOnce([{ sessionId, kind: 'stop', at: now }]);
  expect((await fetchActiveWorkout())!.rest.targetMs).toBeNull();
});

test('shows the next open set and the exercise after it', async () => {
  const { sessionId, data } = await start();
  const [first, second] = data.exercises;
  const build = (exercises: typeof data.exercises) =>
    buildRestActivityState({
      sessionId,
      workoutName: data.workoutName,
      exercises,
      selectedId: first!.id,
      rest: data.rest,
      restDurations: {},
      defaultRestSeconds: 150,
    });

  expect(build(data.exercises)).toMatchObject({
    exerciseName: first!.name,
    setLabel: 'Set 1 of 2',
    nextExercise: second!.name,
    restSeconds: 150,
    targetMs: null,
  });

  const inProgress = {
    ...first!,
    sets: first!.sets.map((set, index) => ({ ...set, completed: index === 0 })),
    pastSessions: [{
      sessionId: 'previous', startedAt: data.startedAt, endedAt: data.startedAt, workoutName: 'Legs',
      sets: [{ kg: 70, reps: 8 }, { kg: 70, reps: 6 }],
    }],
  };
  expect(build([inProgress, second!])).toMatchObject({
    exerciseName: first!.name, setLabel: 'Set 2 of 2', detail: 'Last 70 kg × 6', nextExercise: second!.name,
  });
  const firstDone = [{ ...first!, sets: first!.sets.map((set) => ({ ...set, completed: true })) }, second!];
  expect(build(firstDone)).toMatchObject({ exerciseName: second!.name, nextExercise: null });
});

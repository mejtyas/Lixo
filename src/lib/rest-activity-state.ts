import type { RestActivityState } from '@/lib/rest-activity';
import type { ActiveExercise, RestTimerState } from '@/services/active-workout';

type Input = {
  sessionId: string;
  workoutName: string;
  exercises: ActiveExercise[];
  selectedId: string | null;
  rest: RestTimerState;
  restDurations: Record<string, number>;
  defaultRestSeconds: number;
};

const hasOpenSet = (exercise: ActiveExercise) => exercise.sets.some((set) => !set.completed);

/** What the lock screen shows: the set to do next and the exercise that follows it. */
export function buildRestActivityState(input: Input): RestActivityState {
  const { exercises, rest } = input;
  const selectedIndex = Math.max(0, exercises.findIndex((exercise) => exercise.id === input.selectedId));
  // The selected exercise first, then the ones after it, wrapping around to skipped ones.
  const open = [...exercises.slice(selectedIndex), ...exercises.slice(0, selectedIndex)].filter(hasOpenSet);
  const current = open[0] ?? exercises[selectedIndex];
  const next = open.find((exercise) => exercise.id !== current?.id);

  const sets = current ? [...current.sets].sort((a, b) => a.setIndex - b.setIndex) : [];
  const position = sets.findIndex((set) => !set.completed);
  const set = sets[position];
  const previous = set ? current?.pastSessions[0]?.sets[set.setIndex] : undefined;

  return {
    sessionId: input.sessionId,
    workoutName: input.workoutName,
    exerciseName: current?.name ?? input.workoutName,
    setLabel: set ? `Set ${position + 1} of ${sets.length}` : sets.length ? 'All sets done' : '',
    detail: previous
      ? `Last ${previous.kg ?? 0} kg × ${previous.reps}`
      : set && set.kg !== null
        ? `${set.kg} kg`
        : '',
    nextExercise: next?.name ?? null,
    restSeconds: (current && input.restDurations[current.exerciseId]) || input.defaultRestSeconds,
    targetMs: rest.targetMs,
    endsAtMs: rest.targetMs !== null && !rest.paused && rest.endsAt ? Date.parse(rest.endsAt) : null,
    pausedRemainingMs: rest.targetMs !== null && rest.paused ? rest.remainingMs : null,
  };
}

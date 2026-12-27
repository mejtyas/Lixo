import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import {
  clearActiveMirror,
  readActiveMirror,
  writeActiveMirror,
  type ActiveMirror,
  type MirrorSet,
} from '@/lib/active-mirror';
import { cancelRestNotification, scheduleRestCompleteNotification, signalRestComplete } from '@/lib/notifications';
import { getDefaultRestSeconds } from '@/lib/preferences';
import { endRestActivity, onRestAction, syncAndroidRestNotification } from '@/lib/rest-activity';
import { isLoggedSetReps } from '@/lib/validation';
import {
  addSet,
  applyLockScreenRestActions,
  applyRestTimerOperation,
  deleteSet,
  endActiveWorkout,
  persistActiveSet,
  type ActiveExercise,
  type ActiveSet,
  type ActiveWorkoutData,
  type RestTimerOperation,
  type RestTimerState,
} from '@/services/active-workout';
import { errorMessage } from '@/services/shared';

const SAVE_DEBOUNCE_MS = 400;

function mergeMirror(exercises: ActiveExercise[], sets: Record<string, MirrorSet>) {
  return exercises.map((exercise) => ({
    ...exercise,
    sets: exercise.sets.map((set) => (sets[set.id] ? { ...set, ...sets[set.id] } : set)),
  }));
}

export function useActiveWorkout(data: ActiveWorkoutData) {
  const [exercises, setExercises] = useState(data.exercises);
  const [rest, setRest] = useState<RestTimerState>(data.rest);
  // `data` can be cached, so the timer is only trusted once it has been read again.
  const [restSynced, setRestSynced] = useState(false);
  const [restDurations, setRestDurations] = useState<Record<string, number>>({});
  const [defaultRestSeconds, setDefaultRestSeconds] = useState(150);
  const [error, setError] = useState<string | null>(null);
  const [ending, setEnding] = useState(false);
  const snapshotsRef = useRef(new Map<string, MirrorSet>());
  const timersRef = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const persistChainsRef = useRef(new Map<string, Promise<boolean>>());
  const addingSetRef = useRef(new Set<string>());
  const removingSetRef = useRef(new Set<string>());
  const restBusyRef = useRef(false);
  const finishedRef = useRef(false);
  const mirrorWriteRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const exercisesRef = useRef(exercises);
  const restRef = useRef(rest);
  const restDurationsRef = useRef(restDurations);

  useEffect(() => {
    exercisesRef.current = exercises;
  }, [exercises]);
  useEffect(() => {
    restRef.current = rest;
  }, [rest]);
  useEffect(() => {
    restDurationsRef.current = restDurations;
  }, [restDurations]);

  const persistMirror = useCallback(() => {
    if (mirrorWriteRef.current) clearTimeout(mirrorWriteRef.current);
    mirrorWriteRef.current = setTimeout(() => {
      mirrorWriteRef.current = null;
      const sets = Object.fromEntries(snapshotsRef.current.entries());
      const currentRest = restRef.current;
      const updatedAt = Date.now();
      const mirror: ActiveMirror = {
        version: 4,
        sessionId: data.sessionId,
        updatedAt,
        sets,
        rest: currentRest.endsAt && !currentRest.paused
          ? { ...currentRest, remainingMs: Math.max(0, Date.parse(currentRest.endsAt) - updatedAt) }
          : currentRest,
        restDurations: restDurationsRef.current,
      };
      void writeActiveMirror(mirror).catch(() => undefined);
    }, 80);
  }, [data.sessionId]);

  const persistOne = useCallback((setId: string) => {
    const previous = persistChainsRef.current.get(setId) ?? Promise.resolve(true);
    const operation = previous.then(async () => {
      const snapshot = snapshotsRef.current.get(setId);
      if (!snapshot) return true;
      try {
        await persistActiveSet(setId, snapshot);
        return true;
      } catch (cause) {
        setError(errorMessage(cause, 'Could not save a set. Your local copy is retained.'));
        return false;
      }
    });
    persistChainsRef.current.set(setId, operation);
    void operation.then(() => {
      if (persistChainsRef.current.get(setId) === operation) persistChainsRef.current.delete(setId);
    });
    return operation;
  }, []);

  const schedulePersist = useCallback(
    (setId: string) => {
      const existing = timersRef.current.get(setId);
      if (existing) clearTimeout(existing);
      const timer = setTimeout(() => {
        timersRef.current.delete(setId);
        void persistOne(setId);
      }, SAVE_DEBOUNCE_MS);
      timersRef.current.set(setId, timer);
    },
    [persistOne],
  );

  const flushAll = useCallback(async () => {
    for (const timer of timersRef.current.values()) clearTimeout(timer);
    timersRef.current.clear();
    const saved = await Promise.all([...snapshotsRef.current.keys()].map(persistOne));
    persistMirror();
    return saved.every(Boolean);
  }, [persistMirror, persistOne]);

  useEffect(() => {
    let active = true;
    void Promise.all([readActiveMirror(data.sessionId), getDefaultRestSeconds()]).then(
      async ([mirror, defaultSeconds]) => {
        if (!active) return;
        setDefaultRestSeconds(defaultSeconds);
        if (!mirror) return;
        setExercises((current) => mergeMirror(current, mirror.sets));
        setRestDurations(mirror.restDurations ?? {});
        Object.entries(mirror.sets).forEach(([id, value]) => snapshotsRef.current.set(id, value));
        await Promise.allSettled(Object.keys(mirror.sets).map(persistOne));
      },
    );
    return () => {
      active = false;
    };
  }, [data.sessionId, persistOne]);

  const applyRest = useCallback(
    async (operation: RestTimerOperation) => {
      if (restBusyRef.current) return null;
      restBusyRef.current = true;
      try {
        const previous = restRef.current;
        await applyLockScreenRestActions();
        const next = await applyRestTimerOperation(data.sessionId, operation);
        setRest(next);
        restRef.current = next;
        setRestSynced(true);
        const expired = previous.targetMs !== null && next.targetMs === null && operation.kind === 'pull';
        try {
          await cancelRestNotification();
          if (finishedRef.current) return next;
          if (next.endsAt && !next.paused && next.remainingMs > 0) {
            // Waiting for notification permission must not block timer controls.
            void scheduleRestCompleteNotification(Date.parse(next.endsAt)).catch(() => undefined);
          } else if (!expired) {
            // The native receiver owns expiry. Cancelling here can suppress its alert.
            syncAndroidRestNotification(null, next.paused ? next.remainingMs : null);
          }
        } catch {
          // The timer still works without the alert.
        }
        if (expired) await signalRestComplete();
        if (operation.kind !== 'pull') persistMirror();
        return next;
      } catch (cause) {
        setError(errorMessage(cause, 'Could not update the rest timer.'));
        return null;
      } finally {
        restBusyRef.current = false;
      }
    },
    [data.sessionId, persistMirror],
  );

  useEffect(() => {
    if (!restSynced || rest.targetMs === null || rest.paused || !rest.endsAt) return;
    const deadline = Date.parse(rest.endsAt);
    if (!Number.isFinite(deadline)) return;
    let cancelled = false;
    const reconcile = async () => {
      if (finishedRef.current || restRef.current !== rest) return;
      // Pull the persisted timer in case a lock screen control changed it.
      const next = await applyRest({ kind: 'pull' });
      if (!next && !cancelled) timer = setTimeout(reconcile, 1000);
    };
    let timer = setTimeout(reconcile, Math.max(0, deadline - Date.now()));
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [applyRest, rest, restSynced]);

  useEffect(() => {
    void applyRest({ kind: 'pull' });
    return onRestAction(() => void applyRest({ kind: 'pull' }));
  }, [applyRest]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void applyRest({ kind: 'pull' });
      else void flushAll();
    });
    return () => subscription.remove();
  }, [applyRest, flushAll]);

  useEffect(() => {
    return () => {
      if (mirrorWriteRef.current) clearTimeout(mirrorWriteRef.current);
      if (!finishedRef.current) void flushAll();
    };
  }, [flushAll]);

  const patchSets = useCallback(
    (updates: Map<string, Partial<ActiveSet>>) => {
      setExercises((current) =>
        current.map((exercise) => ({
          ...exercise,
          sets: exercise.sets.map((set) => {
            const patch = updates.get(set.id);
            if (!patch) return set;
            const next = { ...set, ...patch };
            snapshotsRef.current.set(set.id, {
              kg: next.kg,
              reps: next.reps,
              completed: next.completed,
            });
            schedulePersist(set.id);
            return next;
          }),
        })),
      );
      persistMirror();
    },
    [persistMirror, schedulePersist],
  );

  const changeSetValue = useCallback(
    (exercise: ActiveExercise, setId: string, field: 'kg' | 'reps', value: number | null) => {
      const updates = new Map<string, Partial<ActiveSet>>([[setId, { [field]: value }]]);
      const sorted = [...exercise.sets].sort((a, b) => a.setIndex - b.setIndex);
      const first = sorted[0];
      if (field === 'kg' && first?.id === setId && value !== null) {
        sorted.slice(1, 3).forEach((follower) => {
          if (follower.kg === null || follower.kg === first.kg) updates.set(follower.id, { kg: value });
        });
      }
      patchSets(updates);
    },
    [patchSets],
  );

  const restSecondsFor = useCallback(
    (exerciseId: string) => restDurationsRef.current[exerciseId] ?? defaultRestSeconds,
    [defaultRestSeconds],
  );

  const startRestForExercise = useCallback(
    (exerciseId: string) => applyRest({ kind: 'start', durationMs: restSecondsFor(exerciseId) * 1000 }),
    [applyRest, restSecondsFor],
  );

  const completeSet = useCallback(
    (exerciseId: string, setId: string, force?: boolean) => {
      const exercise = exercisesRef.current.find((item) => item.exerciseId === exerciseId);
      const set = exercise?.sets.find((item) => item.id === setId);
      if (!set) return;
      const completed = force ?? !set.completed;
      patchSets(new Map([[setId, { completed }]]));
      if (completed) void startRestForExercise(exerciseId);
    },
    [patchSets, startRestForExercise],
  );

  const blurSetValue = useCallback(
    (exerciseId: string, setId: string, field: 'kg' | 'reps') => {
      const storedSet = exercisesRef.current.flatMap((exercise) => exercise.sets).find((item) => item.id === setId);
      const snapshot = snapshotsRef.current.get(setId);
      const set = storedSet && snapshot ? { ...storedSet, ...snapshot } : storedSet;
      if (field === 'reps' && set && set.kg !== null && isLoggedSetReps(set.reps) && !set.completed) {
        completeSet(exerciseId, setId, true);
      } else {
        const timer = timersRef.current.get(setId);
        if (timer) clearTimeout(timer);
        timersRef.current.delete(setId);
        void persistOne(setId);
      }
    },
    [completeSet, persistOne],
  );

  const appendSet = useCallback(async (sessionExerciseId: string) => {
    if (addingSetRef.current.has(sessionExerciseId)) return;
    addingSetRef.current.add(sessionExerciseId);
    try {
      const set = await addSet(sessionExerciseId);
      setExercises((current) =>
        current.map((exercise) =>
          exercise.id === sessionExerciseId ? { ...exercise, sets: [...exercise.sets, set] } : exercise,
        ),
      );
    } catch (cause) {
      setError(errorMessage(cause, 'Could not add set.'));
    } finally {
      addingSetRef.current.delete(sessionExerciseId);
    }
  }, []);

  const removeSet = useCallback(async (setId: string) => {
    if (removingSetRef.current.has(setId)) return;
    removingSetRef.current.add(setId);
    const previous = exercisesRef.current;
    setExercises((current) =>
      current.map((exercise) => ({ ...exercise, sets: exercise.sets.filter((set) => set.id !== setId) })),
    );
    try {
      const timer = timersRef.current.get(setId);
      if (timer) clearTimeout(timer);
      timersRef.current.delete(setId);
      await persistChainsRef.current.get(setId);
      await deleteSet(setId);
      snapshotsRef.current.delete(setId);
      persistMirror();
    } catch (cause) {
      setExercises(previous);
      setError(errorMessage(cause, 'Could not delete set.'));
    } finally {
      removingSetRef.current.delete(setId);
    }
  }, [persistMirror]);

  const setExerciseRestSeconds = useCallback(
    (exerciseId: string, seconds: number) => {
      const clamped = Math.min(3600, Math.max(10, Math.round(seconds)));
      setRestDurations((current) => ({ ...current, [exerciseId]: clamped }));
      restDurationsRef.current = { ...restDurationsRef.current, [exerciseId]: clamped };
      persistMirror();
    },
    [persistMirror],
  );

  const syncExercises = useCallback(
    (nextExercises: ActiveExercise[]) => {
      const nextSetIds = new Set(nextExercises.flatMap((exercise) => exercise.sets).map((set) => set.id));
      for (const setId of snapshotsRef.current.keys()) {
        if (nextSetIds.has(setId)) continue;
        snapshotsRef.current.delete(setId);
        const timer = timersRef.current.get(setId);
        if (timer) clearTimeout(timer);
        timersRef.current.delete(setId);
      }
      setExercises((current) => {
        const currentById = new Map(current.flatMap((exercise) => exercise.sets).map((set) => [set.id, set]));
        return nextExercises.map((exercise) => ({
          ...exercise,
          sets: exercise.sets.map((set) => currentById.get(set.id) ?? set),
        }));
      });
      persistMirror();
    },
    [persistMirror],
  );

  const finish = useCallback(async () => {
    setEnding(true);
    setError(null);
    try {
      if (!(await flushAll())) {
        throw new Error('Some sets could not be synced. Check your connection and try finishing again.');
      }
      await cancelRestNotification();
      await endActiveWorkout(data.sessionId);
      finishedRef.current = true;
      endRestActivity();
      if (mirrorWriteRef.current) clearTimeout(mirrorWriteRef.current);
      mirrorWriteRef.current = null;
      snapshotsRef.current.clear();
      await clearActiveMirror(data.sessionId).catch(() => undefined);
      return true;
    } catch (cause) {
      setError(errorMessage(cause, 'Could not finish workout.'));
      return false;
    } finally {
      setEnding(false);
    }
  }, [data.sessionId, flushAll]);

  const summary = useMemo(() => {
    const allSets = exercises.flatMap((exercise) => exercise.sets);
    const completed = allSets.filter((set) => set.completed);
    return {
      setsDone: completed.length,
      totalSets: allSets.length,
      volume: completed.reduce((sum, set) => sum + (set.kg ?? 0) * (set.reps ?? 0), 0),
    };
  }, [exercises]);

  return {
    exercises,
    setExercises,
    rest,
    restSynced,
    restDurations,
    defaultRestSeconds,
    error,
    clearError: () => setError(null),
    ending,
    summary,
    changeSetValue,
    blurSetValue,
    completeSet,
    appendSet,
    removeSet,
    setExerciseRestSeconds,
    syncExercises,
    startRestForExercise,
    applyRest,
    flushAll,
    finish,
  };
}

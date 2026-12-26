import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { AppState } from 'react-native';
import { clearActiveMirror } from '@/lib/active-mirror';
import { queryKeys } from '@/lib/query-keys';
import { endRestActivity } from '@/lib/rest-activity';
import { finishIdleWorkouts, hasActiveWorkout } from '@/services/active-workout';

const CHECK_INTERVAL_MS = 60_000;

/** Stops forgotten workouts on launch, on return to the app and while it stays open. */
export function AutoFinishWorkouts() {
  const queryClient = useQueryClient();

  useEffect(() => {
    const check = async () => {
      try {
        const finished = await finishIdleWorkouts();
        // Covers every way a workout can disappear, so the lock screen never outlives it.
        if (!(await hasActiveWorkout())) endRestActivity();
        if (!finished.length) return;
        await Promise.all(finished.map(clearActiveMirror));
        await queryClient.invalidateQueries({ queryKey: queryKeys.all });
      } catch (cause) {
        // The next check retries.
        console.warn('Could not finish idle workouts', cause);
      }
    };
    void check();
    const interval = setInterval(() => void check(), CHECK_INTERVAL_MS);
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void check();
    });
    return () => {
      clearInterval(interval);
      subscription.remove();
    };
  }, [queryClient]);

  return null;
}

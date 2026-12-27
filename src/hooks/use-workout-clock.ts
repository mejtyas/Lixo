import { useEffect, useState } from 'react';
import { AppState, type AppStateStatus } from 'react-native';

/** Rerender only the visible timer, on its own displayed second boundaries. */
export function useWorkoutClock(referenceMs: number | null) {
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    if (referenceMs === null || !Number.isFinite(referenceMs)) return;
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      const current = Date.now();
      setNow(current);
      // Works for both elapsed time (floor) and remaining time (ceil).
      const offset = (referenceMs - current) % 1000;
      timer = setTimeout(tick, offset > 0 ? offset : offset + 1000);
    };
    const handleState = (state: AppStateStatus | null) => {
      clearTimeout(timer);
      if (state === 'active' || state === null) tick();
    };
    const subscription = AppState.addEventListener('change', handleState);
    handleState(AppState.currentState);
    return () => {
      clearTimeout(timer);
      subscription.remove();
    };
  }, [referenceMs]);

  return now;
}

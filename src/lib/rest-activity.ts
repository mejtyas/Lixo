import { requireOptionalNativeModule } from 'expo';

/**
 * Rest timer on the iOS lock screen and in the Android notification shade.
 * The native module is unavailable on web and in Expo Go.
 */

export type RestActivityState = {
  sessionId: string;
  workoutName: string;
  exerciseName: string;
  setLabel: string;
  detail: string;
  nextExercise: string | null;
  restSeconds: number;
  targetMs: number | null;
  endsAtMs: number | null;
  pausedRemainingMs: number | null;
};

/** A button pressed on the lock screen that is not stored in the database yet. */
export type LockScreenRestAction = {
  kind: 'start' | 'pause' | 'resume' | 'stop';
  at: number;
  sessionId: string;
  durationMs?: number;
};

type NativeRestActivity = {
  sync?(json: string): void;
  syncAndroid?(endsAtMs: number | null, pausedRemainingMs: number | null): boolean;
  end(): void;
  takeActions?(): string;
  addListener(event: 'onRestAction', listener: () => void): { remove(): void };
};

const native = requireOptionalNativeModule<NativeRestActivity>('LixoRestActivity');

export function syncRestActivity(state: RestActivityState) {
  native?.sync?.(JSON.stringify(state));
}

export function syncAndroidRestNotification(endsAtMs: number | null, pausedRemainingMs: number | null) {
  return native?.syncAndroid?.(endsAtMs, pausedRemainingMs) ?? false;
}

export function endRestActivity() {
  native?.end();
}

export function takeRestActions(): LockScreenRestAction[] {
  return JSON.parse(native?.takeActions?.() ?? '[]') as LockScreenRestAction[];
}

export function onRestAction(listener: () => void) {
  const subscription = native?.takeActions ? native.addListener('onRestAction', listener) : undefined;
  return () => subscription?.remove();
}

import { requireOptionalNativeModule } from 'expo';

/**
 * Rest timer on the iOS lock screen and Dynamic Island. Everything here does nothing on Android, web
 * and in Expo Go, which do not contain the native module.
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
  sync(json: string): void;
  end(): void;
  takeActions(): string;
  addListener(event: 'onRestAction', listener: () => void): { remove(): void };
};

const native = requireOptionalNativeModule<NativeRestActivity>('LixoRestActivity');

export function syncRestActivity(state: RestActivityState) {
  native?.sync(JSON.stringify(state));
}

export function endRestActivity() {
  native?.end();
}

export function takeRestActions(): LockScreenRestAction[] {
  if (!native) return [];
  return JSON.parse(native.takeActions()) as LockScreenRestAction[];
}

export function onRestAction(listener: () => void) {
  const subscription = native?.addListener('onRestAction', listener);
  return () => subscription?.remove();
}

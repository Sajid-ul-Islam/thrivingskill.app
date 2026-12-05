import { useEffect, useState } from 'react';
import { AppState, AppStateStatus } from 'react-native';

/**
 * Shared singleton AppState foreground tracker.
 * Lets carousels, countdowns, and idle animations pause immediately when the
 * app is backgrounded without adding a separate native listener per component.
 */
const isForegroundAppState = (state: string | null | undefined): boolean =>
  state !== 'background' && state !== 'inactive';

let currentIsActive = isForegroundAppState(AppState.currentState);
let appStateSub: { remove?: () => void } | null = null;
const listeners = new Set<(active: boolean) => void>();

function ensureAppStateListener(): void {
  if (appStateSub) return;
  currentIsActive = isForegroundAppState(AppState.currentState);
  if (typeof AppState.addEventListener === 'function') {
    appStateSub = AppState.addEventListener('change', (nextState: AppStateStatus) => {
      const active = isForegroundAppState(nextState);
      if (active !== currentIsActive) {
        currentIsActive = active;
        listeners.forEach((cb) => cb(active));
      }
    });
  }
}

export function useAppActive(): boolean {
  const [isActive, setIsActive] = useState<boolean>(currentIsActive);

  useEffect(() => {
    ensureAppStateListener();
    setIsActive(currentIsActive);
    listeners.add(setIsActive);
    return () => {
      listeners.delete(setIsActive);
      if (listeners.size === 0 && appStateSub) {
        appStateSub.remove?.();
        appStateSub = null;
      }
    };
  }, []);

  return isActive;
}

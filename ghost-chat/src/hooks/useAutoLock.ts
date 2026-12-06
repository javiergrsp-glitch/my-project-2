import { useEffect, useRef } from 'react';
import { AppState, AppStateStatus } from 'react-native';

/**
 * Automatically locks the application and invokes `onLock` whenever the app
 * leaves the foreground ('background' or 'inactive'), purging active auth state from RAM.
 */
export function useAutoLock(enabled: boolean, onLock: () => void): void {
  const onLockRef = useRef(onLock);
  onLockRef.current = onLock;

  useEffect(() => {
    if (!enabled) {
      return;
    }

    let previousState: AppStateStatus = AppState.currentState ?? 'active';

    const subscription = AppState.addEventListener('change', (nextState: AppStateStatus) => {
      if (
        previousState === 'active' &&
        (nextState === 'background' || nextState === 'inactive')
      ) {
        onLockRef.current();
      }
      previousState = nextState;
    });

    return () => {
      subscription.remove();
    };
  }, [enabled]);
}

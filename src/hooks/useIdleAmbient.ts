import { useCallback, useEffect, useRef, useState } from 'react';
import type { VisibilityMode } from '../types';

interface UseIdleAmbientOptions {
  idleHideSeconds: number;
  deepHideSeconds: number;
  windowFocused: boolean;
  lockedActive: boolean;
  lockedAmbientSurface: boolean;
}

/**
 * 3-Tier visibility state machine with rock-solid focus-loss auto-hide:
 *   active  --(idleHideSeconds without active caret/drawers, OR after switching to another app)--> ambient (隐藏态)
 *   ambient --(deepHideSeconds with mouse away from cards)---> deep-hidden (深度隐藏态)
 *
 * Key guarantees:
 * - While our window IS focused AND an input has the blinking cursor: NEVER auto-hide.
 * - The instant the user switches to another OS app (windowFocused becomes false / window blurs),
 *   any stale input focus lock is released and the `idleHideSeconds` countdown starts reliably.
 * - Hovering cards in deep-hidden lifts to `ambient` (NEVER `active`), highlighting the pointed card.
 */
export function useIdleAmbient({
  idleHideSeconds,
  deepHideSeconds,
  windowFocused,
  lockedActive,
  lockedAmbientSurface,
}: UseIdleAmbientOptions) {
  const [visibilityMode, setVisibilityMode] = useState<VisibilityMode>('active');
  const idleTimerRef = useRef<number | null>(null);
  const deepTimerRef = useRef<number | null>(null);
  const hoveringSurfaceRef = useRef(false);
  const modeRef = useRef<VisibilityMode>('active');
  const focusedRef = useRef<boolean>(windowFocused);

  modeRef.current = visibilityMode;
  focusedRef.current = windowFocused;

  const clearIdleTimer = useCallback(() => {
    if (idleTimerRef.current !== null) {
      window.clearTimeout(idleTimerRef.current);
      idleTimerRef.current = null;
    }
  }, []);

  const clearDeepTimer = useCallback(() => {
    if (deepTimerRef.current !== null) {
      window.clearTimeout(deepTimerRef.current);
      deepTimerRef.current = null;
    }
  }, []);

  const armDeepTimer = useCallback(() => {
    clearDeepTimer();
    if (lockedActive || lockedAmbientSurface || hoveringSurfaceRef.current) return;
    const ms = Math.max(3, Math.min(120, deepHideSeconds)) * 1000;
    deepTimerRef.current = window.setTimeout(() => {
      if (
        modeRef.current === 'ambient' &&
        !hoveringSurfaceRef.current &&
        !lockedAmbientSurface &&
        !lockedActive
      ) {
        setVisibilityMode('deep-hidden');
      }
    }, ms);
  }, [clearDeepTimer, deepHideSeconds, lockedActive, lockedAmbientSurface]);

  const armIdleTimer = useCallback(() => {
    clearIdleTimer();
    if (lockedActive) return;
    const ms = Math.max(3, Math.min(60, idleHideSeconds)) * 1000;
    idleTimerRef.current = window.setTimeout(() => {
      const active = document.activeElement;
      // Only block auto-hide when the window ACTUALLY holds OS focus AND an input has the cursor!
      const isActivelyTyping =
        focusedRef.current &&
        document.hasFocus() &&
        (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement);
      if (!isActivelyTyping && modeRef.current === 'active') {
        setVisibilityMode('ambient');
      }
    }, ms);
  }, [clearIdleTimer, idleHideSeconds, lockedActive]);

  /** Wake all the way to Active Mode (called ONLY on Alt+Space, typing, or clicking the entry pill). */
  const wakeToActive = useCallback(() => {
    clearDeepTimer();
    setVisibilityMode('active');
    armIdleTimer();
  }, [armIdleTimer, clearDeepTimer]);

  /** Enter Ambient Mode directly (e.g., from TopBar hide button). */
  const enterAmbientNow = useCallback(() => {
    clearIdleTimer();
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    hoveringSurfaceRef.current = false;
    setVisibilityMode('ambient');
    armDeepTimer();
  }, [armDeepTimer, clearIdleTimer]);

  /** Enter Deep-Hidden Mode directly (e.g., from mini pill ghost button). */
  const enterDeepHiddenNow = useCallback(() => {
    clearIdleTimer();
    clearDeepTimer();
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    hoveringSurfaceRef.current = false;
    setVisibilityMode('deep-hidden');
  }, [clearDeepTimer, clearIdleTimer]);

  /** Mouse enters any card, lane header, or floating pill while hidden -> lifts deep-hidden -> ambient (NEVER active!). */
  const onEnterAmbientSurface = useCallback(() => {
    hoveringSurfaceRef.current = true;
    clearDeepTimer();
    if (modeRef.current === 'deep-hidden') {
      setVisibilityMode('ambient');
    } else if (modeRef.current === 'active') {
      armIdleTimer();
    }
  }, [armIdleTimer, clearDeepTimer]);

  /** Mouse leaves hidden surface -> re-arm deep-hide timer. */
  const onLeaveAmbientSurface = useCallback(() => {
    hoveringSurfaceRef.current = false;
    if (modeRef.current === 'ambient') {
      armDeepTimer();
    }
  }, [armDeepTimer]);

  // React cleanly to focus loss, mode changes, and lock state changes
  useEffect(() => {
    if (!windowFocused) {
      hoveringSurfaceRef.current = false;
    }
    if (lockedActive) {
      clearIdleTimer();
      clearDeepTimer();
      setVisibilityMode('active');
      return;
    }
    if (visibilityMode === 'active') {
      clearDeepTimer();
      armIdleTimer();
    } else if (visibilityMode === 'ambient') {
      clearIdleTimer();
      if (lockedAmbientSurface || hoveringSurfaceRef.current) {
        clearDeepTimer();
      } else {
        armDeepTimer();
      }
    } else {
      clearIdleTimer();
      clearDeepTimer();
    }
  }, [
    armDeepTimer,
    armIdleTimer,
    clearDeepTimer,
    clearIdleTimer,
    lockedActive,
    lockedAmbientSurface,
    visibilityMode,
    windowFocused,
  ]);

  // Global window listeners (strictly cleaned up on unmount)
  useEffect(() => {
    const onPointerMove = () => {
      if (modeRef.current === 'active') {
        armIdleTimer();
      }
    };
    const onMouseLeave = () => {
      hoveringSurfaceRef.current = false;
      if (modeRef.current === 'active' && !lockedActive) {
        armIdleTimer();
      } else if (modeRef.current === 'ambient' && !lockedAmbientSurface) {
        armDeepTimer();
      }
    };
    const onWindowBlur = () => {
      hoveringSurfaceRef.current = false;
      focusedRef.current = false;
      if (modeRef.current === 'active' && !lockedActive) {
        armIdleTimer();
      } else if (modeRef.current === 'ambient' && !lockedAmbientSurface) {
        armDeepTimer();
      }
    };

    window.addEventListener('pointermove', onPointerMove, { passive: true });
    document.documentElement.addEventListener('mouseleave', onMouseLeave);
    window.addEventListener('blur', onWindowBlur);

    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      document.documentElement.removeEventListener('mouseleave', onMouseLeave);
      window.removeEventListener('blur', onWindowBlur);
      clearIdleTimer();
      clearDeepTimer();
    };
  }, [armDeepTimer, armIdleTimer, clearDeepTimer, clearIdleTimer, lockedActive, lockedAmbientSurface]);

  return {
    visibilityMode,
    isHidden: visibilityMode !== 'active',
    isDeepHidden: visibilityMode === 'deep-hidden',
    wakeToActive,
    enterAmbientNow,
    enterDeepHiddenNow,
    onEnterAmbientSurface,
    onLeaveAmbientSurface,
  };
}

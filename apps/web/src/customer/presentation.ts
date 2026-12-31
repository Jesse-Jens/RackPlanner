import { useEffect, useState } from 'react';
import { useStore } from '../store.ts';

/**
 * Shows only the drawing, with larger text, for a projector. It uses the whole screen where the browser
 * allows that; an iPhone does not, and there the page itself still changes.
 */
export function usePresentation(): { on: boolean; start: () => void; stop: () => void } {
  const [on, setOn] = useState(false);
  useEffect(() => {
    document.documentElement.classList.toggle('presenting', on);
    if (!on) return;
    const onChange = () => {
      if (!document.fullscreenElement) setOn(false);
    };
    // On a full screen the browser takes Escape itself.
    const onKey = (event: KeyboardEvent) => {
      const busy = document.fullscreenElement || document.querySelector('dialog[open]');
      if (event.key === 'Escape' && !busy && !useStore.getState().selection) setOn(false);
    };
    document.addEventListener('fullscreenchange', onChange);
    window.addEventListener('keydown', onKey, { capture: true });
    return () => {
      document.documentElement.classList.remove('presenting');
      document.removeEventListener('fullscreenchange', onChange);
      window.removeEventListener('keydown', onKey, { capture: true });
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    };
  }, [on]);
  return {
    on,
    start() {
      setOn(true);
      // Not every browser has it, whatever its types say.
      void document.documentElement.requestFullscreen?.().catch(() => {});
    },
    stop: () => setOn(false),
  };
}

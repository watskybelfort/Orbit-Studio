import { useSyncExternalStore } from 'react';

/**
 * Una preferencia de Windows (animaciones, transparencia, contraste), al día
 * aunque se cambie con Orbit abierto. El CSS la obedece solo; esto es para poder
 * decirlo donde hay un interruptor que, si no, parecería roto.
 */
export function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (changed) => {
      const media = window.matchMedia(query);
      media.addEventListener('change', changed);
      return () => media.removeEventListener('change', changed);
    },
    () => window.matchMedia(query).matches,
  );
}

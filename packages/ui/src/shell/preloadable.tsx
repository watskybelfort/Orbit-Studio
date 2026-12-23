/**
 * Un panel con su código aparte que aun así abre lleno.
 *
 * El código de 17 de las 21 ventanas se pide aparte para que no lo pague el
 * arranque. Hecho con `lazy` y `Suspense` salía caro al abrir: cuando React ya
 * ha enseñado el hueco de un `Suspense`, retiene lo que llega hasta 300 ms
 * después (`FALLBACK_THROTTLE_MS`), así que la primera vez cada ventana estaba
 * vacía entre 304 y 339 ms aunque su código tardara diez. Precargarlo no bastaba:
 * `lazy` suspende una vez aunque el módulo ya esté.
 *
 * Aquí no se suspende. Con el código en memoria, el panel se pinta en el mismo
 * fotograma que el marco; si no ha llegado, en cuanto llega.
 */

import { useEffect, useState, type ComponentType, type ReactNode } from 'react';
import { WindowSkeleton } from './WindowSkeleton';

export interface PreloadablePanel {
  (): ReactNode;
  /** Pide el código. Llamarlo de más no lo pide otra vez; si falló, sí. */
  preload(): Promise<void>;
}

export function preloadable<K extends string>(
  load: () => Promise<Record<K, ComponentType>>,
  name: K,
): PreloadablePanel {
  let loaded: ComponentType | null = null;
  let pending: Promise<void> | null = null;

  const preload = (): Promise<void> => {
    pending ??= load().then(
      (module) => {
        loaded = module[name];
      },
      (error: unknown) => {
        pending = null; // «Volver a abrir» tiene que poder pedirlo de nuevo
        throw error;
      },
    );
    return pending;
  };

  function Panel() {
    const [state, setState] = useState<{ Ready: ComponentType | null; failed?: { error: unknown } }>(() => ({ Ready: loaded }));
    const { Ready, failed } = state;

    useEffect(() => {
      if (Ready) return;
      let alive = true;
      preload().then(
        () => {
          if (alive) setState({ Ready: loaded });
        },
        (error: unknown) => {
          if (alive) setState({ Ready: null, failed: { error } });
        },
      );
      return () => {
        alive = false;
      };
    }, [Ready]);

    if (failed) throw failed.error; // a la barrera de la ventana (`ErrorBoundary`)
    return Ready ? <Ready /> : <WindowSkeleton />;
  }

  return Object.assign(Panel, { preload });
}

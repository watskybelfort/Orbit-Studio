/**
 * La silueta de una ventana mientras llega su código. Sale solo si tarda (ver el
 * CSS): lo normal es que el panel esté en el primer fotograma, y un parpadeo de
 * barras grises sería peor que nada.
 */

import './window-skeleton.css';

export function WindowSkeleton() {
  return (
    <div className="iw-skeleton" aria-hidden="true">
      <span />
      <span />
      <span />
      <span />
      <span />
    </div>
  );
}

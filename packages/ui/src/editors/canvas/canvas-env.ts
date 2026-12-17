/**
 * Lo que cambia el aspecto de un lienzo FUERA de React y que, con el
 * transporte parado, nadie más recoge: el dpr (la ventana pasa a otra pantalla)
 * y las fuentes web que terminan de cargar (el texto se pintó con la de
 * reserva). Antes lo curaba de rebote el bucle de reproducción, que repintaba
 * todo en cada fotograma; desde que el bucle solo mueve el cursor
 * (`playhead-layer.ts`), hay que escucharlo.
 *
 * Recibe la ventana como parámetro (la del lienzo: puede ser una desacoplada)
 * y solo usa `matchMedia`, `devicePixelRatio` y `document.fonts`, así que se
 * prueba en Node con una ventana de mentira.
 *
 * Con la escala de interfaz ≠ 100 % el `devicePixelRatio` que ve la app está
 * multiplicado por ella (`theme/ui-scale.ts`) y la consulta de resolución no
 * casa con la pantalla: ahí el aviso de dpr no salta. No es grave —cambiar la
 * escala ya repinta por el contador de tema, y el bucle de reproducción
 * comprueba el búfer en cada fotograma (`isBackingStale`)—, pero es el límite.
 */

/** Lo que hace falta de una `Window`. */
export interface CanvasView {
  devicePixelRatio: number;
  matchMedia(query: string): {
    addEventListener(type: 'change', cb: () => void): void;
    removeEventListener(type: 'change', cb: () => void): void;
  };
  document: {
    fonts?: {
      addEventListener(type: 'loadingdone', cb: () => void): void;
      removeEventListener(type: 'loadingdone', cb: () => void): void;
    };
  };
}

/** Avisa con `onChange` cuando cambia el dpr o termina de cargar una fuente. Devuelve la baja. */
export function watchCanvasEnvironment(view: CanvasView, onChange: () => void): () => void {
  let query: ReturnType<CanvasView['matchMedia']> | null = null;
  const onDpr = () => {
    watch();
    onChange();
  };
  // La consulta es «¿sigue siendo ESTE dpr?»: al cambiar hay que rehacerla
  // con el nuevo, o el siguiente cambio ya no avisaría.
  const watch = () => {
    query?.removeEventListener('change', onDpr);
    query = view.matchMedia(`(resolution: ${view.devicePixelRatio || 1}dppx)`);
    query.addEventListener('change', onDpr);
  };
  watch();
  const fonts = view.document.fonts;
  fonts?.addEventListener('loadingdone', onChange);
  return () => {
    query?.removeEventListener('change', onDpr);
    query = null;
    fonts?.removeEventListener('loadingdone', onChange);
  };
}

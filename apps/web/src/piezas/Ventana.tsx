/**
 * La ventana de Orbit, fotografiada de verdad y en el idioma de la página. Hay
 * una por tema y solo se baja la que se ve: la otra no tiene caja, y
 * `loading="lazy"` no pide lo que no la tiene.
 *
 * Para poner otras fotos se repite herramientas/captura.mjs y no se toca nada
 * aquí: test/capturas.test.ts comprueba que están todas y a su tamaño.
 */

import type { Idioma } from '../datos/rutas';
import { TEXTOS } from '../textos';

/** Lo que mide la app en la foto; el archivo grande lleva el doble de puntos. */
export const FOTO = { ancho: 1440, alto: 900 } as const;
/** A qué ancho se ve, para que el navegador baje la que le toca (estilo/app.css). */
const MEDIDAS = '(max-width: 767px) 860px, min(100vw - 80px, 1320px)';

export function Ventana({ idioma }: { idioma: Idioma }) {
  const t = TEXTOS[idioma].app;
  const foto = (tema: string) => `/src/capturas/app-${idioma}-${tema}`;
  return (
    <div className="ventana-marco">
      <figure className="ventana">
        {(['oscuro', 'claro'] as const).map((tema) => (
          <picture key={tema} className={`solo-${tema}`}>
            <source type="image/avif" srcSet={`${foto(tema)}-1440.avif 1440w, ${foto(tema)}-2880.avif 2880w`} sizes={MEDIDAS} />
            <img src={`${foto(tema)}-1440.webp`} width={FOTO.ancho} height={FOTO.alto} alt={t.imagen} loading="lazy" decoding="async" />
          </picture>
        ))}
        {/* En un móvil se arrastra de lado, y se para en el rack, en el centro de la playlist y en el mixer. */}
        <span className="parada" />
        <span className="parada" />
        <span className="parada" />
      </figure>
    </div>
  );
}

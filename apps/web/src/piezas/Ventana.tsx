/**
 * La ventana de Orbit, fotografiada de verdad (herramientas/captura.mjs). Hay
 * una por tema y solo se baja la que se ve: la otra no tiene caja, y
 * `loading="lazy"` no pide lo que no la tiene.
 */

import type { Idioma } from '../datos/rutas';
import { TEXTOS } from '../textos';

const ANCHO = 1440;
const ALTO = 900;

export function Ventana({ idioma }: { idioma: Idioma }) {
  const t = TEXTOS[idioma].app;
  return (
    <div className="ventana-marco">
      <figure className="ventana">
        {(['oscuro', 'claro'] as const).map((tema) => (
          <picture key={tema} className={`solo-${tema}`}>
            <img src={`/src/capturas/app-${tema}.webp`} width={ANCHO} height={ALTO} alt={t.imagen} loading="lazy" decoding="async" />
          </picture>
        ))}
      </figure>
    </div>
  );
}

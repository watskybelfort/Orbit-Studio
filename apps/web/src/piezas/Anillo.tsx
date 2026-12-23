/**
 * El anillo en reposo: el emblema, en grande y en el HTML. Se ve sin JavaScript.
 * Lleva escrito el compás que va a sonar, así que al pulsarlo se abre en ese
 * mismo fotograma aunque el motor todavía esté llegando (islas/beat.ts).
 */

import { EMBLEMA } from '../../../../packages/ui/src/marca/trazos';
import { BEAT } from '../datos/beat';
import type { Idioma } from '../datos/rutas';
import { TEXTOS } from '../textos';

/** Las cinco ondas, una a una: al cargar crecen por separado. */
const ONDAS = EMBLEMA.ondas.split(/(?=M)/);
/** Ni un golpe: el de la página perdida. Se abre solo y suena en cuanto alguien pone el primero. */
const VACIO = { golpes: BEAT.compas.golpes.map((carril) => carril.map(() => 0)), bajo: [] };

export function Anillo({ idioma, vacio = false }: { idioma: Idioma; vacio?: boolean }) {
  const t = TEXTOS[idioma].beat;
  return (
    <div
      className="anillo"
      id="anillo"
      data-vacio={vacio || undefined}
      data-compas={JSON.stringify(vacio ? VACIO : BEAT.compas)}
      data-tempo={BEAT.tempo}
      data-nombre={t.compas}
      data-carriles={JSON.stringify(Object.values(t.carriles))}
      data-paso={t.paso}
    >
      <svg viewBox={EMBLEMA.caja} fill="none" strokeWidth={EMBLEMA.grosor} strokeLinecap="round" aria-hidden="true" focusable="false">
        <linearGradient id="orbita" gradientUnits="userSpaceOnUse" {...EMBLEMA.degradado}>
          <stop stopColor="var(--brand-ring-a)" />
          <stop offset="1" stopColor="var(--brand-ring-b)" />
        </linearGradient>
        <path d={EMBLEMA.aro} stroke="url(#orbita)" />
        <g className="orbita">
          <circle className="satelite" {...EMBLEMA.satelite} fill="var(--brand-ink)" />
        </g>
        <g stroke="var(--brand-ink)">
          {ONDAS.map((d) => <path key={d} className="onda" d={d} />)}
        </g>
      </svg>
    </div>
  );
}

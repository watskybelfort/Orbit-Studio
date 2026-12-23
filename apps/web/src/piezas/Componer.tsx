/**
 * El compositor: seis géneros en grande y, debajo, la Playlist con las notas del
 * beat que suena. Llega con el de la portada ya escrito. Lo mueve islas/componer.ts.
 */

import { GENEROS } from '../compositor/kits';
import { FILAS, LARGO, trazoDe } from '../compositor/filas';
import type { Idioma } from '../datos/rutas';
import { beatDePortada, TONO } from '../estudio/beat';
import { TEXTOS } from '../textos';
import { nombreDeTono } from '../voz/notas';

const { proyecto, partes, largo } = beatDePortada();
const TRAZOS = FILAS.map(({ papel }) => trazoDe(proyecto, partes, papel, largo));

export function Componer({ idioma }: { idioma: Idioma }) {
  const t = TEXTOS[idioma].componer;
  return (
    <section className="componer" id="componer" aria-labelledby="componer-titular">
      <div className="componer-texto">
        <h2 id="componer-titular">{t.titular}</h2>
        <p>{t.texto}</p>
        <p className="componer-dato" id="componer-dato" role="status" data-mio={t.mio} data-fallo={t.fallo}>{t.mio}, {proyecto.tempo} BPM, {nombreDeTono(TONO, idioma)}</p>
        <div className="componer-botones">
          <button className="boton tintado" id="otro" type="button">{t.otro}</button>
          <button className="boton tintado" id="otra-melodia" type="button" data-espera>{t.otraMelodia}</button>
          <button className="boton tintado" id="volver" type="button" data-espera>{t.volver}</button>
        </div>
      </div>
      <div className="generos" role="group" aria-label={t.lista}>
        {GENEROS.map((g) => <button key={g} type="button" data-genero={g} aria-pressed="false">{t.generos[g]}</button>)}
      </div>
      <div className="filas" role="img" aria-label={t.dibujo}>
        {FILAS.map(({ papel }, i) => (
          <div className="fila" key={papel} data-papel={papel}>
            <span>{t.filas[papel]}</span>
            <div className="fila-pista">
              <svg viewBox={`0 0 ${LARGO} 1`} preserveAspectRatio="none" data-vacia={TRAZOS[i] ? undefined : ''} focusable="false"><path d={TRAZOS[i]} /></svg>
            </div>
          </div>
        ))}
        <div className="cabezal"><i hidden /></div>
      </div>
      <p className="componer-app">{t.app}</p>
    </section>
  );
}

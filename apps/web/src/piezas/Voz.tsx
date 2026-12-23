/**
 * «Enciende el micro»: la tira con los últimos cinco segundos y el anillo con la
 * nota de ahora. Llega con un ejemplo ya medido, así que se entiende sin tocar
 * nada, sin micro y sin JavaScript. Lo mueve islas/voz.ts.
 */

import { IconHeadphones, IconMic, IconPlay, IconStop } from '../../../../packages/ui/src/icons';
import { arco, DURA_NOTAS, gradosDeNota, notaDelPaso, sitioDeNombre, trozosEn } from '../anillo/notas';
import { ORBITA } from '../anillo/geometria';
import type { Idioma } from '../datos/rutas';
import { TONO } from '../estudio/beat';
import { TEXTOS } from '../textos';
import { ejemplo } from '../voz/ejemplo';
import { enCents, escalaDe, nombreDeTono, nombresEnTono } from '../voz/notas';
import { AGUDO, cantarEjemplo, leerNota, puntoEn, TODAS, trazar, VENTANA } from '../voz/tira';
import { TOMA } from '../voz/toma';

/** Cómo llega el afinador: a tope, que es como se oye en el trap y donde mejor se ve lo que hace. */
const AJUSTE = { fuerza: 100, afinado: true };

const cantado = cantarEjemplo(ejemplo(), AJUSTE, 0);
const TRAZOS = trazar(cantado, 0);
const ULTIMA = leerNota(cantado.slice(-12))!;
const AHORA = puntoEn(cantado, 0)!;
const ESCALA = escalaDe(TONO);
const desdeLaTonica = (midi: number) => (((midi - TONO.root) % 12) + 12) % 12;

function Tira({ idioma }: { idioma: Idioma }) {
  const nombres = nombresEnTono(TONO, idioma);
  return (
    <div className="tira">
      <div className="tira-notas">
        {/* Una fila por semitono. Las del tono llevan su raya y su nombre; sobre ellas cae la línea azul. */}
        <ol className="tira-filas">
          {Array.from({ length: TODAS }, (_, i) => {
            const grado = desdeLaTonica(AGUDO - i);
            return <li key={i} data-tono={grado === 0 ? 'tonica' : ESCALA.includes(grado) ? '' : undefined}>{ESCALA.includes(grado) && nombres[(AGUDO - i) % 12]}</li>;
          })}
        </ol>
        <div className="tira-lineas">
          <svg viewBox={`0 0 ${VENTANA} ${TODAS}`} preserveAspectRatio="none" fill="none" focusable="false">
            <path className="entre" d={TRAZOS.entre} />
            <path className="tuya" d={TRAZOS.voz} />
            <path className="de-orbit" d={TRAZOS.orbit} />
          </svg>
        </div>
        <i className="tira-cabeza tuya" />
        <i className="tira-cabeza de-orbit" />
      </div>
    </div>
  );
}

function Notas({ idioma }: { idioma: Idioma }) {
  const t = TEXTOS[idioma].voz;
  const nombres = nombresEnTono(TONO, idioma);
  const [tu, orbit] = [AHORA.input - TONO.root, AHORA.output - TONO.root];
  return (
    <div className="notas" data-tonica={TONO.root} data-escala={TONO.scale} data-cents={t.cents} data-canta={t.canta}>
      <svg viewBox="-32 -32 64 64" fill="none" focusable="false">
        <circle className="notas-orbita" r={ORBITA} />
        <g className="notas-huecos">
          {trozosEn(DURA_NOTAS, ESCALA).map((d, s) => <path key={s} d={d} data-suena={notaDelPaso(s) === desdeLaTonica(ULTIMA.nota) ? '' : undefined} />)}
        </g>
        <path className="notas-arco" d={arco(ORBITA, tu, orbit)} />
        {/* La posición va en un atributo, y no en `style`, que la política de seguridad no deja pasar. */}
        <g className="notas-punto tuyo" transform={`rotate(${gradosDeNota(tu)})`}><circle cy={-ORBITA} r="1.05" /></g>
        <g className="notas-punto de-orbit" transform={`rotate(${gradosDeNota(orbit)})`}><circle cy={-ORBITA} r="1.45" /></g>
        <g className="notas-nombres">
          {Array.from({ length: 12 }, (_, i) => (
            <text key={i} {...sitioDeNombre(i)} data-suena={desdeLaTonica(ULTIMA.nota) === i ? '' : undefined}>{ESCALA.includes(i) ? nombres[(TONO.root + i) % 12] : ''}</text>
          ))}
        </g>
      </svg>
      <div className="notas-centro">
        <strong>{nombres[ULTIMA.nota % 12]}</strong>
        <span className="tuya"><i />{t.tu}<b>{enCents(ULTIMA.voz, t.cents)}</b></span>
        <span className="de-orbit"><i />Orbit<b>{enCents(ULTIMA.orbit, t.cents)}</b></span>
      </div>
    </div>
  );
}

export function Voz({ idioma }: { idioma: Idioma }) {
  const t = TEXTOS[idioma].voz;
  return (
    <section className="voz" id="voz" aria-labelledby="voz-titular" data-ejemplo={JSON.stringify(ejemplo())}>
      <div className="voz-texto">
        <h2 id="voz-titular"><span>{t.titular1}</span> <span>{t.titular2}</span></h2>
        <p>{t.texto}</p>
      </div>
      <div className="voz-encender">
        <button className="boton" id="micro" type="button">
          <span className="cara de-abrir"><IconMic size={20} />{t.probar}</span>
          <span className="cara de-cerrar"><IconStop size={18} fill="currentColor" />{t.apagar}</span>
        </button>
        {TOMA && (
          <button className="boton tintado" id="toma" type="button" data-toma={TOMA}>
            <span className="cara de-abrir"><IconPlay size={18} fill="currentColor" />{t.toma}</span>
            <span className="cara de-cerrar"><IconStop size={18} fill="currentColor" />{t.para}</span>
          </button>
        )}
        <p className="voz-aviso"><IconHeadphones size={20} />{t.audifonos}</p>
        <p className="voz-fallo" id="voz-fallo" role="alert" hidden data-fallos={JSON.stringify(t.fallos)} />
      </div>
      <p className="voz-rotulo"><b>Orbit Tune</b><span id="voz-tono">{nombreDeTono(TONO, idioma)}</span><span id="voz-estado" data-ejemplo={t.ejemplo} data-abierto={t.abierto} data-tuya={t.tuya} data-toma={t.grabada}>{t.ejemplo}</span></p>
      <figure className="voz-dibujo" role="img" aria-label={t.dibujo}>
        <Tira idioma={idioma} />
        <Notas idioma={idioma} />
      </figure>
      <div className="voz-ajustes">
        <label className="fuerza">
          <span className="solo-voz">{t.fuerza}</span>
          <span aria-hidden="true">{t.natural}</span>
          <input id="fuerza" type="range" min="0" max="100" step="1" defaultValue={AJUSTE.fuerza} />
          <span aria-hidden="true">{t.robot}</span>
        </label>
        <fieldset className="segmentado" id="afinado">
          <legend className="solo-voz">{t.afinador}</legend>
          <label><input type="radio" name="afinado" value="si" defaultChecked /><span>{t.afinado}</span></label>
          <label><input type="radio" name="afinado" value="no" /><span>{t.sinAfinar}</span></label>
        </fieldset>
      </div>
      <p className="voz-app">{t.app}</p>
      <p className="solo-voz" id="voz-dice" role="status" />
    </section>
  );
}

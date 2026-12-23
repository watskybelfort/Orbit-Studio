/** «Llévate tu beat»: el proyecto, el MIDI o un enlace, y su volumen de verdad mientras suena. */

import type { Project } from '@orbit/core';
import type { MeterFrame } from '@orbit/engine';
import { LiveLoudnessMeter } from '../../../../packages/ui/src/state/loudness-meter';
import { escribirEnlace } from '../compositor/enlace';
import { enMidi, enOrbit } from '../compositor/llevar';
import { ARCO_LUFS, parteDe } from '../compositor/medidor';
import { type Beat, beatDePortada } from '../estudio/beat';
import { sesion } from './sesion';

/** Cada cuánto cambia la cifra. Más deprisa no se lee. */
const LEER_MS = 250;

function bajar(datos: BlobPart, tipo: string, nombre: string): void {
  const url = URL.createObjectURL(new Blob([datos], { type: tipo }));
  const a = document.createElement('a');
  a.href = url;
  a.download = nombre;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function montarLlevar(caja: HTMLElement): void {
  const q = <T extends Element = HTMLElement>(s: string) => caja.querySelector<T>(s)!;
  const [dice, cifra] = [q('#llevar-dice'), q('#lufs')];
  const [hasta, pasado] = [q<SVGPathElement>('.lufs-hasta'), q<SVGPathElement>('.lufs-pasado')];

  /** El beat de la página. Si el motor viene de camino, puede traer el de un enlace: se le espera. Si no llega, el de la portada. */
  const llevarse = async (hacer: (beat: Beat, proyecto: Project) => void) => {
    const estudio = sesion.estudio ?? (await sesion.preparar().catch(() => null));
    const beat = estudio?.beat ?? beatDePortada();
    hacer(beat, estudio?.store.project ?? beat.proyecto);
  };

  /* El aro se recoge en su principio y vuelve a abrirse: algo ha salido de aquí. La descarga no espera a esto. */
  const reducido = matchMedia('(prefers-reduced-motion: reduce)');
  const abrir = (desde: string[], ms: number) => {
    if (!reducido.matches) q('.lufs-hueco').animate({ strokeDasharray: [...desde, '1 2'] }, { duration: ms, easing: 'cubic-bezier(.2, .7, .3, 1)' });
  };
  abrir(['0 2'], 857);

  const decir = (que: 'orbit' | 'midi' | 'copiado' | 'fallo') => (dice.textContent = dice.dataset[que]!);

  q('#bajar-orbit').addEventListener('click', () => void llevarse((beat, proyecto) => {
    bajar(enOrbit(beat, proyecto), 'application/octet-stream', `${beat.nombre}.orbit`);
    decir('orbit');
    abrir(['1 2', '0 2'], 857);
  }));
  q('#bajar-midi').addEventListener('click', () => void llevarse((beat, proyecto) => {
    bajar(enMidi(beat, proyecto) as Uint8Array<ArrayBuffer>, 'audio/midi', `${beat.nombre}.mid`);
    decir('midi');
    abrir(['1 2', '0 2'], 857);
  }));
  q('#copiar-enlace').addEventListener('click', () => void llevarse((beat, proyecto) => {
    navigator.clipboard.writeText(location.origin + location.pathname + escribirEnlace(beat, proyecto)).then(() => decir('copiado'), () => decir('fallo'));
  }));
  q('#lufs-play').addEventListener('click', () => {
    if (sesion.estado === 'parado') sesion.tocar().catch(() => (dice.textContent = dice.dataset.sinRed!));
    else sesion.parar();
  });

  /* ── El medidor ────────────────────────────────────────────────────────── */

  const medidor = new LiveLoudnessMeter();
  let leido = 0;
  function pintar(lufs: number | null): void {
    const v = lufs === null ? 0 : parteDe(lufs);
    hasta.style.strokeDasharray = `${Math.min(v, ARCO_LUFS.marca)} 2`;
    pasado.style.strokeDasharray = `0 ${ARCO_LUFS.marca} ${Math.max(0, v - ARCO_LUFS.marca)} 2`;
    cifra.textContent = lufs === null || lufs < ARCO_LUFS.suelo ? cifra.dataset.nada! : `${Math.round(lufs)} LUFS`.replace('-', '−');
  }
  function oir(cuadro: MeterFrame, ahora: number): void {
    if (!cuadro.scope || !cuadro.playing) return;
    medidor.configure(sesion.estudio!.engine.sampleRate);
    medidor.pushMono(cuadro.scope);
    if (ahora - leido < LEER_MS) return;
    leido = ahora;
    pintar(medidor.snapshot().shortTerm);
  }

  let aLaVista = false;
  let midiendo = false;
  /** Solo se mide lo que se está viendo y sonando. */
  function medir(): void {
    const { estudio, estado } = sesion;
    const toca = aLaVista && estado === 'sonando';
    if (!estudio || toca === midiendo) return;
    midiendo = toca;
    estudio.engine.setScope(toca);
    if (toca) {
      medidor.reset();
      leido = performance.now();
      estudio.medidores.add(oir);
    } else {
      estudio.medidores.delete(oir);
      pintar(null);
    }
  }
  sesion.alCambiar(medir);
  new IntersectionObserver(([e]) => {
    aLaVista = e!.isIntersecting;
    medir();
  }).observe(q('.lufs'));
}

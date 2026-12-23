/**
 * El compositor de la página. Al pulsar un género, el beat se compone y se
 * imprime en ese momento, y entra a sonar en el compás siguiente (estudio/).
 * Mientras tanto el cabezal no está: aún no se oye lo que se ve.
 */

import { FILAS, LARGO, trazoDe } from '../compositor/filas';
import { componer, type Compuesto, compuestoDe, conComando, otraMelodia } from '../compositor/componer';
import type { Genero } from '../compositor/kits';
import type { Idioma } from '../datos/rutas';
import { type Beat, beatDePortada, sinVoz } from '../estudio/beat';
import { nombreDeTono } from '../voz/notas';
import { sesion } from './sesion';

/** Los clips viejos caen y se van: cuánto tardan y cuánto va de una pista a la otra. */
const CAE = { ms: 107, entre: 13 };
/** Los nuevos se imprimen de izquierda a derecha, en el orden en que se construye un beat. */
const IMPRIME = { ms: 214, entre: 27 };

const nuevaSemilla = () => Math.floor(Math.random() * 2 ** 31);

export function montarComponer(caja: HTMLElement): void {
  const q = <T extends HTMLElement = HTMLElement>(s: string) => caja.querySelector<T>(s)!;
  const idioma = document.documentElement.lang as Idioma;
  const reducido = matchMedia('(prefers-reduced-motion: reduce)');
  const generos = [...caja.querySelectorAll<HTMLButtonElement>('[data-genero]')];
  const [dato, melodia, volver] = [q('#componer-dato'), q<HTMLButtonElement>('#otra-melodia'), q<HTMLButtonElement>('#volver')];
  const dibujos = FILAS.map(({ papel }) => q(`[data-papel="${papel}"]`).querySelector('svg')!);
  const cabezal = q('.cabezal i');

  /** El que se ve. Al pulsar cambia ya; el que suena, en el compás siguiente. */
  let visto: Beat = sesion.estudio?.beat ?? beatDePortada();
  let compuesto: Compuesto | null = compuestoDe(visto);
  /** El de quien visita, tal como lo dejó al pedir el primero. */
  let mio: Beat | null = null;

  /** Al abrir o cerrar el micro el beat es otro objeto, con las mismas partes. */
  const seOye = () => sesion.estudio?.beat.partes === visto.partes;
  const proyecto = () => (seOye() ? sesion.estudio!.store.project : visto.proyecto);

  /* ── Las filas ─────────────────────────────────────────────────────────── */

  const trazos = dibujos.map((s) => s.firstElementChild!.getAttribute('d') ?? '');
  const poner = (i: number, d: string) => {
    trazos[i] = d;
    dibujos[i]!.firstElementChild!.setAttribute('d', d);
    dibujos[i]!.toggleAttribute('data-vacia', !d);
  };

  function escribir(imprimir: boolean): void {
    const p = proyecto();
    const cambian = FILAS.map(({ papel, orden }, i) => ({ i, orden, d: trazoDe(p, visto.partes, papel, visto.largo) })).filter(({ i, d }) => d !== trazos[i]);
    for (const { i, orden, d } of cambian) {
      const dibujo = dibujos[i]!;
      for (const a of dibujo.getAnimations()) a.cancel();
      trazos[i] = d;
      if (!imprimir || reducido.matches) { poner(i, d); continue; }
      // Si solo cambia una fila, no hay a quién esperar.
      const turno = cambian.length > 1 ? orden : 0;
      const cae = dibujo.animate({ transform: ['none', 'translateY(12px)'], opacity: [1, 0] }, { duration: CAE.ms, delay: cambian.length > 1 ? i * CAE.entre : 0, easing: 'ease-in', fill: 'both' });
      cae.onfinish = () => {
        cae.cancel();
        poner(i, d);
        dibujo.animate({ clipPath: ['inset(0 100% 0 0)', 'inset(0)'] }, { duration: IMPRIME.ms, delay: Math.max(0, turno * IMPRIME.entre - (cambian.length > 1 ? i * CAE.entre : 0)), easing: 'cubic-bezier(.2, .7, .3, 1)', fill: 'backwards' });
      };
    }
  }

  /** Una melodía nueva llega por el mismo sitio que un golpe, y esa sí se imprime. */
  let imprimiendo = false;

  function decir(): void {
    const p = proyecto();
    dato.classList.remove('fallo');
    dato.textContent = [compuesto?.beat.nombre ?? dato.dataset.mio, `${p.tempo} BPM`, p.key && nombreDeTono(p.key, idioma)].filter(Boolean).join(', ');
  }

  function ensenar(imprimir: boolean): void {
    for (const b of generos) b.ariaPressed = String(b.dataset.genero === compuesto?.genero);
    caja.toggleAttribute('data-elegido', compuesto !== null);
    for (const b of [melodia, volver]) b.toggleAttribute('data-espera', compuesto === null);
    decir();
    escribir(imprimir);
    mover();
  }

  /* ── Pedir ─────────────────────────────────────────────────────────────── */

  function fallar(): void {
    dato.textContent = dato.dataset.fallo!;
    dato.classList.add('fallo');
  }

  let pedido = 0;
  function pedir(beat: Beat, nuevo: Compuesto | null): void {
    const mioEs = ++pedido;
    visto = beat;
    compuesto = nuevo;
    ensenar(true);
    sesion.tocar(beat).catch(() => { if (mioEs === pedido) fallar(); });
  }

  function nuevo(genero: Genero): void {
    if (!compuesto) mio = sesion.estudio ? { ...sesion.estudio.beat, proyecto: sinVoz(sesion.estudio.store.project) } : visto;
    const c = componer(genero, nuevaSemilla(), generos.find((b) => b.dataset.genero === genero)!.textContent!, idioma);
    pedir(c.beat, c);
  }

  for (const b of generos) b.addEventListener('click', () => nuevo(b.dataset.genero as Genero));
  q('#otro').addEventListener('click', () => nuevo(compuesto?.genero ?? (generos[Math.floor(Math.random() * generos.length)]!.dataset.genero as Genero)));

  melodia.addEventListener('click', () => {
    if (!compuesto) return;
    const comando = otraMelodia(compuesto, proyecto(), nuevaSemilla());
    if (!comando) return;
    if (seOye()) {
      // El que suena se cambia en marcha: el resto ni se entera.
      imprimiendo = true;
      sesion.estudio!.store.dispatch(comando);
      imprimiendo = false;
      escribir(true);
      if (sesion.estado === 'parado') sesion.tocar().catch(fallar);
    } else {
      const beat = conComando(visto, comando);
      compuesto.beat = beat;
      pedir(beat, compuesto);
    }
  });

  volver.addEventListener('click', () => {
    // Quien llegó con un beat de un enlace no dejó ninguno: vuelve al de la portada.
    const beat = mio ?? beatDePortada();
    mio = null;
    pedir(beat, null);
    // El botón que se acaba de pulsar desaparece: el teclado sigue donde estaba.
    q('#otro').focus({ preventScroll: true });
  });

  /* ── El cabezal, y los cambios que llegan de fuera ─────────────────────── */

  let aLaVista = false;
  let cuadro = 0;
  function mover(): void {
    cancelAnimationFrame(cuadro);
    const { estudio } = sesion;
    const va = aLaVista && sesion.estado === 'sonando' && !!estudio?.reloj.enMarcha && seOye();
    cabezal.hidden = !va || reducido.matches;
    if (va) {
      // Un beat de un compás se dibuja cuatro veces, y el cabezal va por la primera.
      cabezal.style.transform = `translateX(${(estudio.reloj.leer(performance.now()) / LARGO) * 100}%)`;
    }
    if (aLaVista && sesion.estado !== 'parado') cuadro = requestAnimationFrame(mover);
  }
  new IntersectionObserver(([e]) => {
    aLaVista = e!.isIntersecting;
    mover();
  }).observe(q('.filas'));

  let enchufado = false;
  function enchufar(): void {
    if (sesion.estudio && !enchufado) {
      enchufado = true;
      // El motor trae el suyo: si aún no se ha pedido otro, es el que se ve.
      if (!pedido) {
        visto = sesion.estudio.beat;
        compuesto = compuestoDe(visto);
        ensenar(false);
      }
      // Un golpe puesto en el anillo también se ve aquí.
      sesion.estudio.store.subscribe(() => { if (seOye() && !imprimiendo) { decir(); escribir(false); } });
    }
    mover();
  }
  sesion.alCambiar(enchufar);
  void sesion.preparar().then(enchufar, () => undefined);
}

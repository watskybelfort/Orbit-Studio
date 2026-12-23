/**
 * «Enciende el micro»: mueve la tira y el anillo de notas, con el ejemplo o con
 * la voz de quien visita. Los trazos salen de `voz/tira.ts` y `anillo/notas.ts`,
 * y el sonido, de `micro.ts`. Aquí solo se juntan.
 *
 * Todo va con un reloj propio, que se para cuando no hay nada que contar: el
 * ejemplo se desliza una vez, y al abrir el micro tu voz entra detrás de él.
 */

import type { ProjectKey } from '@orbit/core';
import { nextCenter, singingCenter } from '../../../../packages/ui/src/editors/autotune/pitch-graph';
import { TuneHistory, type TunePoint } from '../../../../packages/ui/src/editors/autotune/tune-history';
import { ORBITA } from '../anillo/geometria';
import { arco, DURA_NOTAS, gradosDeNota, NOTAS, trozosEn } from '../anillo/notas';
import type { Idioma } from '../datos/rutas';
import type { Estudio } from '../estudio/estudio';
import { enCents, escalaDe, nombreDeTono, nombresEnTono } from '../voz/notas';
import { AGUDO, alturaDe, cantarEjemplo, type Ejemplo, FILAS, leerNota, puntoEn, TODAS, trazar, VENTANA } from '../voz/tira';
import { abrirVoz, type Fallo, falloDe, pedirMicro, pedirToma, soltar, type VozAbierta } from './micro';
import { sesion } from './sesion';

/** Los puntos llegan del motor de 46 en 46 ms: se enseñan con este retraso, y así nunca faltan por el borde. */
const RETRASO = 70;
/** Cada cuánto cambian las cifras. Más deprisa no se leen. */
const LEER_MS = 120;
/** De cuánto rato es la cifra: la mediana de lo que lleva la nota, hasta aquí. */
const NOTA_MS = 300;
/** Con más silencio que esto, ya no es una pausa entre dos frases. */
const CALLADO_MS = 1500;
/** Lo que tarda un punto del anillo en llegar a su nota, para que el salto del robot se siga con la vista. */
const TAU = 28;

type Modo = 'ejemplo' | 'abriendo' | 'abierto' | 'tuya';

export function montarVoz(caja: HTMLElement): void {
  const q = <T extends Element = HTMLElement>(s: string) => caja.querySelector<T>(s)!;
  const idioma = document.documentElement.lang as Idioma;
  const reducido = matchMedia('(prefers-reduced-motion: reduce)');
  const ejemplo = JSON.parse(caja.dataset.ejemplo!) as Ejemplo;

  const boton = q<HTMLButtonElement>('#micro');
  const botonToma = caja.querySelector<HTMLButtonElement>('#toma');
  const testigo = document.querySelector<HTMLButtonElement>('#micro-abierto')!;
  const fuerza = q<HTMLInputElement>('#fuerza');
  const [estado, tonoEscrito, fallo, dice] = ['#voz-estado', '#voz-tono', '#voz-fallo', '#voz-dice'].map((s) => q(s)) as [HTMLElement, HTMLElement, HTMLElement, HTMLElement];
  const fallos = JSON.parse(fallo.dataset.fallos!) as Record<Fallo, string>;

  const [tira, hoja, lineas] = [q('.tira'), q('.tira-notas'), q<SVGSVGElement>('.tira-lineas svg')];
  const filas = [...caja.querySelectorAll('.tira-filas li')] as HTMLElement[];
  const cabezas = { tuya: q('.tira-cabeza.tuya'), orbit: q('.tira-cabeza.de-orbit') };
  const trazos = { entre: q('.entre'), voz: q('path.tuya'), orbit: q('path.de-orbit') };

  const notas = q('.notas');
  const huecos = [...caja.querySelectorAll<SVGPathElement>('.notas-huecos path')];
  const nombres = [...caja.querySelectorAll<SVGTextElement>('.notas-nombres text')];
  const puntos = { tuyo: q('.notas-punto.tuyo'), orbit: q('.notas-punto.de-orbit'), arco: q('.notas-arco') };
  const [grande, tuyas, suyas] = [q('.notas-centro strong'), q('.notas-centro .tuya b'), q('.notas-centro .de-orbit b')];
  const { cents, canta } = notas.dataset as { cents: string; canta: string };

  const ajuste = { fuerza: fuerza.valueAsNumber, afinado: true };
  let modo: Modo = 'ejemplo';
  let abierta: VozAbierta | null = null;
  let aLaVista = false;

  /* ── El reloj ──────────────────────────────────────────────────────────── */

  /** Dónde está el borde derecho de la tira. Se queda quieto si no hay nada que contar. */
  let ahora = 0;
  /** Lo que hay que restarle al reloj del navegador para que siga donde se paró. */
  let desfase = 0;
  /** Hasta dónde corre: el final de la vuelta del ejemplo, o sin fin con el micro abierto. */
  let hasta = 0;
  const corre = () => ahora < hasta;

  /* ── El tono: nombres, filas y escala ──────────────────────────────────── */

  let tono: ProjectKey | undefined;
  let escala: readonly number[] = [];
  let letras: string[] = [];
  const grado = (midi: number) => (((midi - tono!.root) % NOTAS) + NOTAS) % NOTAS;

  function afinarA(nuevo: ProjectKey): void {
    if (nuevo.root === tono?.root && nuevo.scale === tono.scale) return;
    tono = nuevo;
    escala = escalaDe(nuevo);
    letras = nombresEnTono(nuevo, idioma);
    tonoEscrito.textContent = nombreDeTono(nuevo, idioma);
    filas.forEach((li, i) => {
      const g = grado(AGUDO - i);
      if (escala.includes(g)) li.dataset.tono = g ? '' : 'tonica';
      else delete li.dataset.tono;
      li.textContent = escala.includes(g) ? letras[(AGUDO - i) % NOTAS]! : '';
    });
    nombres.forEach((t, i) => (t.textContent = escala.includes(i) ? letras[(nuevo.root + i) % NOTAS]! : ''));
    posar(posada);
  }

  /* ── El anillo ─────────────────────────────────────────────────────────── */

  /** Por dónde va de pasos a notas. */
  let posada = DURA_NOTAS;
  function posar(T: number): void {
    posada = T;
    trozosEn(T, escala).forEach((d, i) => huecos[i]!.setAttribute('d', d));
  }

  let encendida = -1;
  function encender(g: number): void {
    if (g === encendida) return;
    encendida = g;
    // Los huecos van por pasos, y uno de cada cuatro ya no está: el de la nota `g` es el `g + g/3`.
    huecos.forEach((h, s) => h.toggleAttribute('data-suena', g >= 0 && s === g + Math.floor(g / 3)));
    nombres.forEach((t, i) => t.toggleAttribute('data-suena', i === g));
  }

  const donde = { tuyo: 0, orbit: 0 };
  function girar(p: TunePoint, dt: number): void {
    const cuanto = notas.hasAttribute('data-callado') || reducido.matches ? 1 : 1 - Math.exp(-dt / TAU);
    for (const [cual, midi] of [['tuyo', p.input], ['orbit', p.output]] as const) {
      const falta = ((((midi - tono!.root - donde[cual]) % NOTAS) + NOTAS * 1.5) % NOTAS) - NOTAS / 2;
      donde[cual] += falta * cuanto;
      puntos[cual].setAttribute('transform', `rotate(${gradosDeNota(donde[cual]).toFixed(2)})`);
    }
    puntos.arco.setAttribute('d', arco(ORBITA, donde.tuyo, donde.orbit));
  }

  /* ── La tira ───────────────────────────────────────────────────────────── */

  /** Lo que se está viendo, del más viejo al más nuevo: el ejemplo y, detrás, lo que se haya cantado. */
  let vistos: TunePoint[] = [];
  const cantado = new TuneHistory();
  /** El instante del borde derecho cuando se calcularon los trazos. El resto lo hace un desplazamiento. */
  let base = 0;
  let centro = AGUDO + 0.5 - FILAS / 2 - 21;

  function dibujar(): void {
    base = ahora;
    const viejo = ahora - VENTANA - RETRASO;
    const mio = cantado.since(viejo);
    // El ejemplo entra entero dos veces seguidas: la segunda es la vuelta que se desliza.
    const suyo = ahora - VENTANA < corte ? [0, VENTANA].flatMap((fin) => cantarEjemplo(ejemplo, ajuste, fin)).filter((p) => p.t > viejo && p.t <= corte) : [];
    vistos = [...suyo, ...mio];
    // Con «reducir movimiento», ni rastro que se deslice: solo dónde está cada una ahora.
    const t = trazar(reducido.matches && corre() ? [] : vistos, base);
    for (const [cual, d] of Object.entries(t)) trazos[cual as keyof typeof t].setAttribute('d', d);
    deslizar();
  }
  const deslizar = () => (lineas.style.transform = `translateX(${(-(ahora - base) / VENTANA) * 100}%)`);
  /** Hasta dónde vale el ejemplo: al abrir el micro, lo que quedaba por salir ya no sale. */
  let corte = Infinity;

  function centrar(dt: number): void {
    const va = nextCenter(centro, singingCenter(vistos, ahora), dt / 1000);
    // La tira se acaba: más allá de sus filas no hay nada que enseñar.
    const nuevo = Math.min(AGUDO + 0.5 - FILAS / 2, Math.max(AGUDO + 0.5 - TODAS + FILAS / 2, va));
    if (nuevo === centro) return;
    centro = nuevo;
    hoja.style.transform = `translateY(calc(var(--semitono) * ${(centro + FILAS / 2 - AGUDO - 0.5).toFixed(3)}))`;
  }

  /* ── Las cifras ────────────────────────────────────────────────────────── */

  let leido = 0;
  let sonaba = 0;
  const escribir = (el: HTMLElement, texto: string) => { if (el.textContent !== texto) el.textContent = texto; };

  function leer(ms: number): void {
    leido = ms;
    const l = leerNota(vistos.filter((p) => p.t > ahora - NOTA_MS && p.t <= ahora));
    if (!l) {
      if (ms - sonaba > CALLADO_MS && corre()) {
        notas.dataset.espera = '';
        escribir(grande, canta);
      }
      return;
    }
    sonaba = ms;
    delete notas.dataset.espera;
    escribir(grande, letras[l.nota % NOTAS]!);
    escribir(tuyas, enCents(l.voz, cents));
    escribir(suyas, enCents(l.orbit, cents));
  }

  /* ── Un cuadro ─────────────────────────────────────────────────────────── */

  let cuadro = 0;
  let antes = 0;
  /** Cuándo empezaron los pasos a ser notas. */
  let juntando: number | null = null;

  function enseñar(ms: number, dt: number): void {
    deslizar();
    const p = puntoEn(vistos, ahora);
    if (p) {
      girar(p, dt);
      encender(grado(Math.round(p.output)));
      cabezas.tuya.style.transform = `translateY(calc(var(--semitono) * ${alturaDe(p.input).toFixed(3)}))`;
      cabezas.orbit.style.transform = `translateY(calc(var(--semitono) * ${alturaDe(p.output).toFixed(3)}))`;
    } else encender(-1);
    for (const el of [notas, tira]) el.toggleAttribute('data-callado', !p);
    if (ms - leido >= LEER_MS || !corre()) leer(ms);
  }

  function pintar(ms: number): void {
    const dt = Math.min(50, ms - antes);
    antes = ms;
    if (juntando !== null) {
      posar(Math.min(DURA_NOTAS, ms - juntando));
      if (posada === DURA_NOTAS) {
        juntando = null;
        delete notas.dataset.pasos;
        // Ya es una octava: que se vea para qué sirve. Una vez, y se queda como estaba.
        if (modo === 'ejemplo') correrHasta(VENTANA, ms);
      }
    }
    if (corre()) {
      ahora = Math.min(hasta, ms - desfase);
      if (modo === 'abierto') centrar(dt);
      enseñar(ms, dt);
    }
    cuadro = aLaVista && (juntando !== null || corre()) ? requestAnimationFrame(pintar) : 0;
  }

  /** Pone el reloj en marcha desde donde está. */
  function correrHasta(cuando: number, ms = performance.now()): void {
    desfase = ms - ahora;
    hasta = cuando;
    sonaba = ms;
    dibujar();
    despertar();
  }

  function despertar(): void {
    if (cuadro || !aLaVista) return;
    antes = performance.now();
    // Lo que estuvo fuera de la vista no cuenta: sigue por donde iba.
    if (corre() && modo !== 'abierto') desfase = antes - ahora;
    cuadro = requestAnimationFrame(pintar);
  }

  /** Lo que no se mueve: el ejemplo, o lo último que cantaste. */
  function quieto(): void {
    hasta = ahora;
    dibujar();
    enseñar(performance.now(), 0);
  }

  /* ── El micro ──────────────────────────────────────────────────────────── */

  /** Cuenta las veces que se pide o se apaga: si el permiso llega tarde, ya no vale. */
  let turno = 0;
  let conToma = false;
  /** El último micro, mientras termina de cerrarse. */
  let cerrando = Promise.resolve();

  function pasarA(nuevo: Modo): void {
    modo = nuevo;
    caja.dataset.modo = nuevo;
    if (nuevo !== 'abriendo') estado.textContent = estado.dataset[nuevo === 'ejemplo' ? 'ejemplo' : conToma ? 'toma' : nuevo]!;
    boton.toggleAttribute('data-abierto', nuevo === 'abierto' && !conToma);
    botonToma?.toggleAttribute('data-abierto', nuevo === 'abierto' && conToma);
    testigo.hidden = nuevo !== 'abierto' || conToma;
  }

  function oirMotor({ tune, tuneLatency }: { tune?: Float32Array; tuneLatency?: number }, ms: number): void {
    cantado.ingest(tune, ms - desfase + RETRASO, tuneLatency);
    dibujar();
  }

  function apagar(por?: Fallo): void {
    turno++;
    if (modo === 'abriendo') pasarA(corte < Infinity ? 'tuya' : 'ejemplo');
    if (por) avisar(por);
    if (!abierta) return;
    cerrando = abierta.cerrar();
    abierta = null;
    sesion.estudio!.medidores.delete(oirMotor);
    delete notas.dataset.espera;
    dice.textContent = '';
    if (!cantado.lastVoiced(ahora - VENTANA)) {
      // No llegó a cantar: vuelve el ejemplo.
      cantado.clear();
      corte = Infinity;
      ahora = 0;
    }
    pasarA(corte < Infinity ? 'tuya' : 'ejemplo');
    quieto();
  }

  function avisar(por: Fallo | null): void {
    fallo.hidden = !por;
    fallo.textContent = por ? fallos[por] : '';
  }

  /** `traer` consigue la voz: la del micro, o la de una toma. */
  async function abrir(traer: (estudio: Estudio) => Promise<MediaStream>, deToma: boolean): Promise<void> {
    apagar();
    const mio = turno;
    avisar(null);
    const venia = modo;
    pasarA('abriendo');
    let corriente: MediaStream | null = null;
    try {
      const estudio = await sesion.preparar();
      // El motor se enciende dentro del clic y antes de pedir el micro: Safari no deja hacerlo después.
      await estudio.engine.init();
      await cerrando;
      corriente = await traer(estudio);
      // Con permiso ya, el beat: cantar sin nada debajo no es cantar.
      if (mio === turno) await sesion.tocar();
      if (mio !== turno) return soltar(corriente);
      conToma = deToma;
      abierta = abrirVoz(estudio, corriente, ajuste, apagar);
      estudio.medidores.add(oirMotor);
      afinarA(estudio.store.project.key!);
      corte = Math.min(corte, ahora);
      pasarA('abierto');
      dice.textContent = estado.textContent;
      correrHasta(Infinity);
      if (!enchufado) enchufado = estudio.store.subscribe(() => alCambiarBeat(estudio));
    } catch (error) {
      soltar(corriente);
      if (mio !== turno) return;
      pasarA(venia);
      avisar(falloDe(error));
      // Se encendió solo para esto.
      if (sesion.estado === 'parado') void sesion.estudio?.engine.audioContext?.suspend();
    }
  }

  /** Con otro beat debajo, la voz se afina en su tono, y con la fuerza que tenía puesta. */
  let enchufado: (() => void) | null = null;
  function alCambiarBeat({ store }: Estudio): void {
    if (!abierta || !store.project.key) return;
    const { root, scale } = tono!;
    afinarA(store.project.key);
    if (root !== tono!.root || scale !== tono!.scale) abierta.ajustar(ajuste);
  }

  const alternar = (toma: boolean) => {
    if (modo === 'abriendo' || (modo === 'abierto' && conToma === toma)) return apagar();
    void abrir(toma ? async (e) => (await sesion.tocar(), pedirToma(e, botonToma!.dataset.toma!, () => apagar())) : pedirMicro, toma);
  };
  boton.addEventListener('click', () => alternar(false));
  botonToma?.addEventListener('click', () => alternar(true));
  testigo.addEventListener('click', () => { apagar(); boton.focus({ preventScroll: true }); });
  // Al parar el beat, al irse a otra pestaña (islas/beat.ts lo para) o al salir de aquí, el micro se apaga.
  sesion.alCambiar((e) => { if (e === 'parado' && modo === 'abierto') apagar(); });
  new IntersectionObserver(([e]) => { if (!e!.isIntersecting) apagar(); }, { rootMargin: '-35% 0px' }).observe(caja);

  /* ── Los mandos ────────────────────────────────────────────────────────── */

  const llenar = () => fuerza.style.setProperty('--lleno', `${fuerza.value}%`);
  llenar();
  function ajustar(): void {
    abierta?.ajustar(ajuste);
    if (modo === 'ejemplo' || modo === 'abriendo') {
      dibujar();
      enseñar(performance.now(), 0);
    }
  }
  fuerza.addEventListener('input', () => {
    llenar();
    ajuste.fuerza = fuerza.valueAsNumber;
    ajustar();
  });
  q('#afinado').addEventListener('change', (e) => {
    ajuste.afinado = (e.target as HTMLInputElement).value === 'si';
    fuerza.disabled = !ajuste.afinado;
    caja.toggleAttribute('data-sin-afinar', !ajuste.afinado);
    ajustar();
  });

  /* ── Llegar ────────────────────────────────────────────────────────────── */

  afinarA({ root: Number(notas.dataset.tonica), scale: notas.dataset.escala!, source: 'manual' });
  pasarA('ejemplo');
  quieto();
  // Fuera de la vista no se pinta.
  new IntersectionObserver(([e]) => {
    aLaVista = e!.isIntersecting;
    if (juntando !== null || corre()) despertar();
  }).observe(q('.voz-dibujo'));
  if (reducido.matches) return;
  // Esto se carga antes de llegar: si aún no se ve, el anillo espera siendo el compás de la portada.
  if (notas.getBoundingClientRect().top > innerHeight) {
    notas.dataset.pasos = '';
    posar(0);
  }
  const llegar = new IntersectionObserver(([e]) => {
    if (!e!.isIntersecting) return;
    llegar.disconnect();
    if (modo !== 'ejemplo') return;
    if ('pasos' in notas.dataset) {
      juntando = performance.now();
      despertar();
    } else correrHasta(VENTANA);
  }, { threshold: 0.6 });
  llegar.observe(notas);
}

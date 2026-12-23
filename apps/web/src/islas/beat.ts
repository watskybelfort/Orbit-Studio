/**
 * El anillo de la portada: lo enseña, lo mueve y deja tocarlo. El dibujo está en
 * `anillo/pintar.ts`; el sonido, en `estudio/`. Aquí solo se juntan.
 *
 * Al pulsar se abre en ese fotograma, aunque el motor todavía esté llegando: el
 * compás ya viene escrito en el HTML. Mientras, el cabezal late.
 */

import { COMPAS, type Compas, leerCompas } from '../anillo/compas';
import { angulo, BOMBO, CAJA, enPunto, HATS, mover, PASOS, type Hueco } from '../anillo/geometria';
import { DURA, type Escena, FORMA_DEL_LOGO, leerPaleta, Pintor } from '../anillo/pintar';
import { sesion } from './sesion';

/** Al parar corre hacia atrás, algo más deprisa que a la ida. */
const VUELVE = DURA / 480;
/** Una corchea a 140 BPM: el fundido si alguien se va a otra pestaña. */
const CORCHEA = 0.214;
/** La fuerza de un golpe puesto a mano mientras llega el motor. La misma que pondrá él. */
const FUERZA = 0.85;
/** Con «reducir movimiento» el cabezal no gira: se queda donde el logo tiene el punto, y el paso se marca con luz. */
const QUIETO = 2 / PASOS;
/** Cuánto se acercan las ondas a lo que suena en un fotograma de 16 ms: suben de golpe y bajan despacio. */
const SUBE = 0.6;
const BAJA = 0.24;

const mismo = (a: Hueco | null, b: Hueco | null) => a?.carril === b?.carril && a?.paso === b?.paso;

export function montarAnillo(caja: HTMLElement): void {
  const raiz = document.documentElement;
  const reducido = matchMedia('(prefers-reduced-motion: reduce)');
  const aviso = document.querySelector<HTMLElement>('#aviso');
  const pista = document.querySelector<HTMLElement>('#pista');
  const boton = document.querySelector<HTMLButtonElement>('#play');
  /** El de la página perdida ya está abierto, sin golpes y callado: el primero que se pone lo enciende. */
  const vacio = 'vacio' in caja.dataset;
  // Ya, y no al abrirlo: con el navegador ocioso el motor puede llegar antes que el tamaño del anillo.
  if (vacio) sesion.empezarVacia();
  const estaAbierto = () => vacio || sesion.estado !== 'parado';

  const lienzo = document.createElement('canvas');
  lienzo.setAttribute('aria-hidden', 'true');
  const pintor = new Pintor(lienzo.getContext('2d')!);
  let paleta = leerPaleta();

  const escena: Escena = {
    T: 0,
    compas: JSON.parse(caja.dataset.compas!) as Compas,
    tempo: Number(caja.dataset.tempo),
    luz: [0, 1, 2].map(() => new Float32Array(PASOS)),
    fraccion: 0,
    paso: null,
    niveles: Float32Array.from(FORMA_DEL_LOGO),
    latido: 0,
    alto: 0,
    encima: null,
    foco: null,
  };

  /* ── Un cuadro ─────────────────────────────────────────────────────────── */

  let cuadro = 0;
  let antes = 0;
  let paso = -1;
  /** Qué compás del beat suena. El de la portada tiene uno; los del compositor, cuatro. */
  let compas = 0;
  let vueltas = 0;
  let enCentro = false;
  let tocado = false;
  let aLaVista = true;
  /** Hasta cuándo hay algo que mover aparte del beat y la apertura: luces que se apagan, el puntero que pasa. */
  let hasta = 0;

  function sonar(ahora: number): void {
    const { estudio } = sesion;
    if (sesion.estado !== 'sonando' || !estudio?.reloj.enMarcha) return;
    const beats = estudio.reloj.leer(ahora);
    const va = (beats % COMPAS) / COMPAS;
    escena.fraccion = reducido.matches ? QUIETO : va;
    const nuevo = Math.floor(va * PASOS) % PASOS;
    const cual = Math.floor(beats / COMPAS);
    if (cual !== compas) {
      compas = cual;
      leer();
    }
    if (nuevo === paso) return;
    if (nuevo < paso && ++vueltas === 1 && !tocado) pista!.hidden = false;
    // Si se perdió algún fotograma, los golpes de en medio también se encienden.
    for (let s = (paso + 1) % PASOS, n = 0; n < PASOS; s = (s + 1) % PASOS, n++) {
      escena.luz.forEach((l, i) => { if (escena.compas.golpes[i]![s]) l[s] = 1; });
      if (s === nuevo) break;
    }
    if (escena.compas.golpes[0]![nuevo]) raiz.dataset.golpe = '';
    paso = nuevo;
    escena.paso = reducido.matches ? nuevo : null;
  }

  const oidas = new Float32Array(escena.niveles.length);

  /** Las cinco ondas: lo que suena, o la forma del logo si aún no suena nada. */
  function ondear(dt: number): void {
    const suena = sesion.estudio?.reloj.enMarcha && !reducido.matches;
    if (suena) sesion.estudio!.bandas(oidas);
    escena.niveles.forEach((v, i) => {
      const meta = suena ? oidas[i]! : FORMA_DEL_LOGO[i]!;
      escena.niveles[i] = v + (meta - v) * (1 - (1 - (meta > v ? SUBE : BAJA)) ** (dt / 16));
    });
  }

  function pintar(ahora: number): void {
    const dt = Math.min(34, ahora - antes);
    antes = ahora;
    const abierto = estaAbierto();
    const encendido = sesion.estado !== 'parado';
    escena.T = reducido.matches ? DURA : Math.max(0, Math.min(DURA, escena.T + (abierto ? dt : -dt * VUELVE)));
    sonar(ahora);
    ondear(dt);
    const espera = encendido && !sesion.estudio?.reloj.enMarcha && !reducido.matches;
    escena.latido = espera ? 0.5 - 0.5 * Math.cos((ahora / 429) * Math.PI) : 0;
    escena.alto = Math.max(0, Math.min(1, escena.alto + (encendido && enCentro ? dt : -dt) / 100));
    pintor.pintar(lienzo.width, paleta, escena);
    for (const l of escena.luz) for (let s = 0; s < PASOS; s++) l[s] = l[s]! * 0.86 ** ((dt * 60) / 1000);
    const abriendose = !reducido.matches && escena.T !== (abierto ? DURA : 0);
    if (encendido || abriendose || ahora < hasta) cuadro = aLaVista ? requestAnimationFrame(pintar) : 0;
    else {
      cuadro = 0;
      if (!abierto) delete caja.dataset.abierto;
    }
  }

  /** Pone en marcha el dibujo, y lo mantiene al menos `ms`. */
  function despertar(ms = 0): void {
    hasta = Math.max(hasta, performance.now() + ms);
    if (cuadro || !aLaVista || !('abierto' in caja.dataset)) return;
    antes = performance.now();
    cuadro = requestAnimationFrame(pintar);
  }

  /* ── Los golpes ────────────────────────────────────────────────────────── */

  /** Lo que se toca antes de que llegue el motor, para dárselo en cuanto esté. */
  const cola: [Hueco, boolean][] = [];
  let teclas: HTMLButtonElement[][] = [];

  const hay = (h: Hueco) => escena.compas.golpes[h.carril]![h.paso]! > 0;

  function marcar(): void {
    teclas.forEach((fila, carril) => fila.forEach((b, s) => { b.ariaPressed = String(hay({ carril, paso: s })); }));
  }

  function poner(h: Hueco, si: boolean): void {
    tocado = true;
    pista!.hidden = true;
    if (sesion.estudio) {
      enchufar();
      sesion.estudio.golpe(h, si);
    } else {
      cola.push([h, si]);
      escena.compas.golpes[h.carril]![h.paso] = si ? FUERZA : 0;
      marcar();
    }
    // En el vacío, el primer golpe es también el play.
    if (sesion.estado === 'parado') tocar();
  }

  /** Lo que hay en el proyecto que suena, a la escena. */
  function leer(): void {
    const { store, beat } = sesion.estudio!;
    escena.compas = leerCompas(store.project, beat.partes, compas);
    escena.tempo = store.project.tempo;
    marcar();
    despertar();
  }

  /** Desde que llega el estudio, el anillo pinta lo que hay en su proyecto. */
  let enchufado = false;
  function enchufar(): void {
    if (enchufado) return;
    enchufado = true;
    sesion.estudio!.store.subscribe(leer);
    for (const [h, si] of cola.splice(0)) sesion.estudio!.golpe(h, si);
    leer();
  }

  /* ── Encender y parar ──────────────────────────────────────────────────── */

  function tocar(): void {
    sesion.tocar().then(
      () => aviso!.classList.add('solo-voz'),
      () => {
        // O la red ha fallado, y basta con volver a pulsar, o este navegador no puede con el motor: entonces, el mismo beat grabado.
        const puede = 'AudioWorkletNode' in window;
        if (!puede) raiz.dataset.sinMotor = '';
        aviso!.textContent = (puede ? aviso!.dataset.sinRed : aviso!.dataset.sinMotor) ?? '';
        aviso!.classList.remove('solo-voz');
      },
    );
  }
  const alternar = () => (sesion.estado === 'parado' ? tocar() : sesion.parar());

  function abrir(): void {
    montar();
    caja.dataset.abierto = '';
    capa.inert = false;
  }

  sesion.alCambiar((estado) => {
    const encendido = estado !== 'parado';
    raiz.toggleAttribute('data-beat', encendido);
    if (encendido) {
      abrir();
      escena.fraccion = reducido.matches ? QUIETO : 0;
    } else {
      delete raiz.dataset.golpe;
      pista!.hidden = true;
      escena.paso = null;
      escena.encima = null;
      paso = -1;
      compas = 0;
      vueltas = 0;
      if (!vacio) {
        if (capa.contains(document.activeElement)) boton?.focus();
        capa.inert = true;
      }
    }
    if (estado === 'sonando') enchufar();
    if (estado !== 'abriendo') aviso!.textContent = (encendido ? aviso!.dataset.suena : aviso!.dataset.parado) ?? '';
    despertar(700);
  });

  boton?.addEventListener('click', alternar);
  for (const el of [caja, boton]) {
    for (const cuando of ['pointerenter', 'touchstart', 'focusin']) el?.addEventListener(cuando, () => void sesion.preparar().catch(() => undefined), { once: true, passive: true });
  }
  // Una pestaña escondida que sigue sonando es una pestaña que se cierra.
  document.addEventListener('visibilitychange', () => { if (document.hidden) sesion.parar(CORCHEA); });

  /* ── El puntero ────────────────────────────────────────────────────────── */

  let raton = false;
  /** Con el botón apretado se pinta: todos los huecos que se crucen quedan como el primero. */
  let pintando: boolean | null = null;

  function donde(e: MouseEvent): Hueco | 'centro' | null {
    const r = caja.getBoundingClientRect();
    return enPunto(((e.clientX - r.left) / r.width) * 64 - 32, ((e.clientY - r.top) / r.height) * 64 - 32);
  }

  function pulsar(e: MouseEvent): void {
    if (!estaAbierto()) return tocar();
    const sitio = donde(e);
    if (sitio === 'centro') return alternar();
    if (!sitio) return;
    pintando = !hay(sitio);
    poner(sitio, pintando);
  }

  caja.addEventListener('pointerdown', (e) => {
    raton = e.pointerType === 'mouse';
    if (raton && e.button === 0) pulsar(e);
  });
  // El dedo, al soltar: empezar aquí un desplazamiento de la página no es tocar el anillo. El teclado llega con `detail` 0.
  caja.addEventListener('click', (e) => { if (!raton && e.detail > 0) { pulsar(e); pintando = null; } });
  addEventListener('pointerup', () => (pintando = null));
  caja.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse' || !estaAbierto()) return;
    const sitio = donde(e);
    enCentro = sitio === 'centro';
    const hueco = typeof sitio === 'object' ? sitio : null;
    caja.toggleAttribute('data-fuera', sitio === null);
    if (hueco && pintando !== null && !mismo(hueco, escena.encima) && hay(hueco) !== pintando) poner(hueco, pintando);
    escena.encima = hueco;
    despertar(150);
  });
  caja.addEventListener('pointerleave', () => {
    enCentro = false;
    escena.encima = null;
    despertar(150);
  });

  /* ── El teclado y el lector de pantalla ────────────────────────────────── */

  const capa = document.createElement('div');
  capa.className = 'huecos';
  capa.setAttribute('role', 'group');
  capa.setAttribute('aria-label', caja.dataset.nombre!);
  capa.inert = true;

  /** 48 botones de verdad y una sola parada de tabulador. No reciben el puntero: lo atiende la banda entera. */
  function montar(): void {
    if (teclas.length) return;
    const nombres = JSON.parse(caja.dataset.carriles!) as string[];
    teclas = [BOMBO.r, CAJA.r, HATS.r].map((r, carril) => Array.from({ length: PASOS }, (_, s) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.tabIndex = carril || s ? -1 : 0;
      b.setAttribute('aria-label', `${nombres[carril]}, ${caja.dataset.paso} ${s + 1}`);
      const a = angulo(s + 0.5);
      b.style.left = `${50 + (Math.cos(a) * r) / 0.64}%`;
      b.style.top = `${50 + (Math.sin(a) * r) / 0.64}%`;
      b.addEventListener('click', (e) => { if (e.detail === 0) poner({ carril, paso: s }, !hay({ carril, paso: s })); });
      const enfocar = (foco: Hueco | null) => { escena.foco = foco; despertar(50); };
      b.addEventListener('focus', () => enfocar(b.matches(':focus-visible') ? { carril, paso: s } : null));
      b.addEventListener('blur', () => enfocar(null));
      capa.append(b);
      return b;
    }));
    marcar();
  }

  capa.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') return sesion.parar();
    const { foco } = escena;
    const nuevo = foco && mover(foco, e.key);
    if (!nuevo) return;
    e.preventDefault();
    teclas[foco.carril]![foco.paso]!.tabIndex = -1;
    const b = teclas[nuevo.carril]![nuevo.paso]!;
    b.tabIndex = 0;
    b.focus();
  });

  /* ── Tamaño, tema y vista ──────────────────────────────────────────────── */

  const repintar = () => {
    if (!cuadro) pintor.pintar(lienzo.width, paleta, escena);
  };
  new ResizeObserver(([e]) => {
    // En un móvil el anillo es pequeño: a la densidad de su pantalla son menos puntos que en un PC a dos.
    const ancho = e!.contentRect.width;
    lienzo.width = lienzo.height = Math.max(1, Math.round(ancho * Math.min(ancho < 480 ? 3 : 2, devicePixelRatio)));
    // El vacío se abre solo, en cuanto tiene tamaño.
    if (vacio && !('abierto' in caja.dataset)) {
      abrir();
      pista!.hidden = false;
      despertar();
    }
    repintar();
  }).observe(caja);
  new MutationObserver(() => {
    paleta = leerPaleta();
    repintar();
  }).observe(raiz, { attributes: true, attributeFilter: ['data-theme'] });
  // Fuera de la vista el beat sigue; lo que no se ve no se pinta.
  new IntersectionObserver(([e]) => {
    aLaVista = e!.isIntersecting;
    despertar();
  }).observe(caja);

  caja.append(lienzo, capa);
}

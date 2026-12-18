/**
 * Plan de time-stretch: los arranques de grain de un clip de audio, calculados
 * FUERA del hilo de audio para que `process()` solo los lea.
 *
 * **Por qué.** Medido en vivo por CDP (6 partes MIDI + 84 clips de loops
 * cuadrados a 141 BPM y +2 st, ~6 sonando a la vez): `wsolaAlign` se comía
 * 2,0 s de cada 12 del hilo de audio. Cada grain (22 ms) busca su mejor
 * empalme entre ~220 candidatos de ~240 puntos: unas 55 000 multiplicaciones
 * por grain y por clip, dentro de `process()`.
 *
 * **Por qué se puede.** Para un sample, un origen de grains, un tempo y un
 * tono dados, la cadena de empalmes es una función PURA del índice de grain
 * (ver `readGrainPair` en `kernel-core.ts`): el estado del kernel es solo una
 * memoria. Así que se puede calcular antes, en otro hilo, y el kernel no
 * notará la diferencia: este módulo y el camino en línea del kernel llaman a
 * la MISMA `GrainChain` (`render/stretch.ts`), con los mismos argumentos.
 * Igualdad bit a bit por construcción CUANDO el respaldo recorre la cadena
 * desde el ataque (más allá de un salto, ver «Respaldo»), comprobada en
 * `test/stretch-plan-v1.test.ts` y por el golden (el render offline usa el
 * plan; la línea base se grabó con el cálculo en línea).
 *
 * **Quién pide y quién calcula.** El kernel es el único que sabe el `step` de
 * cada clip (sale de la integral de tempo de runtime, en `cacheClipSeconds`),
 * así que es él quien PIDE: al poner un snapshot calcula la clave de cada clip
 * estirado y, si no tiene su plan, la anota en un buzón que el worklet manda
 * por el puerto (`stretchRequest`). El hilo de la UI (`engine.ts`) lo calcula
 * a trozos con `StretchPlanner` y lo devuelve (`stretchPlan`). El render
 * offline lo sirve en el acto con `serveStretchRequests`.
 *
 * **Respaldo.** Mientras el plan no llega —o si no cubre un grain, o si el
 * tempo cambió y la clave ya es otra— el kernel calcula en línea. NO siempre
 * suena igual: avanzando desde el ataque de un tramo es exacto, pero tras un
 * salto lejos del ataque (seek, cambio de tempo con el clip sonando) arranca
 * APROXIMADO (`GRAIN_FALLBACK_SPAN` en `render/stretch.ts`) y vuelve a la
 * cadena exacta cuando llega el plan, con un empalme sin alinear esa vez. El
 * export siempre usa el plan. Ver `test/stretch-plan-v1.test.ts` («sin plan,
 * el respaldo se desvía»).
 *
 * **Memoria.** Un `Float64Array` por grain de salida (22 ms): ~2 730 números
 * por minuto de clip, unos 22 KB/min, más 32 bytes por ataque del sample
 * (~4 KB/min en un loop de batería). Un tema de 3 min estirado entero: ~80 KB.
 */

import { GrainChain } from './stretch';

/** Números por tramo en `StretchPlanData.meta`: [desplazamiento, gLo, gHi, gSilent]. */
export const PLAN_META = 4;

/** Lo que el plan necesita del sample: el mismo audio y los mismos ataques que el kernel. */
export interface StretchSource {
  left: Float32Array;
  right: Float32Array;
  rate: number;
  transients: Float64Array;
}

/**
 * Lo que el kernel pide para un clip (o para todos los que comparten clave).
 * Todos los números son EXACTAMENTE los que usa `process()`: la clave es su
 * texto, y un número de JS pasa a texto y vuelve sin perder un bit.
 */
export interface StretchPlanRequest {
  key: string;
  sampleId: string;
  /** Muestras del sample y número de ataques: para no casar un plan con otro audio. */
  frames: number;
  transientCount: number;
  /** Origen de grains del clip, en muestras de la fuente. */
  srcBase: number;
  /** Avance de la fuente por muestra de salida y lectura dentro del grain. */
  step: number;
  read: number;
  /** Medio grain en muestras de salida, margen de WSOLA y cola del tramo anterior. */
  hop: number;
  tolerance: number;
  tail: number;
  /** Ventana de salida que hay que cubrir (muestras desde el origen de grains). */
  outFrom: number;
  outTo: number;
}

/**
 * El plan. Para el tramo `k` (desde -1), en `meta[(k + 1) * PLAN_META]`:
 * dónde empiezan sus arranques en `starts`, el primer y el último grain
 * cubiertos (`gHi < gLo` = tramo sin cubrir) y el primer grain que en la
 * cadena normal ya cae pasado el ataque siguiente (`gSilent`; Infinity si
 * nunca). Los arranques son los de la cadena «pastEnd» (la de la cola): hasta
 * `gSilent` coinciden con la normal, y a partir de ahí la normal es Infinity.
 */
export interface StretchPlanData {
  key: string;
  sampleId: string;
  frames: number;
  transientCount: number;
  outFrom: number;
  outTo: number;
  meta: Float64Array;
  starts: Float64Array;
}

/** La clave de un plan: todo lo que decide un arranque de grain. */
export function stretchPlanKey(
  sampleId: string,
  frames: number,
  transientCount: number,
  srcBase: number,
  step: number,
  read: number,
  hop: number,
  tolerance: number,
  tail: number,
): string {
  return `${sampleId}\u0000${frames}|${transientCount}|${srcBase}|${step}|${read}|${hop}|${tolerance}|${tail}`;
}

/** Grains por paso del generador: ~1 ms de trabajo en un portátil. */
const GRAINS_PER_YIELD = 16;

/**
 * Calcula el plan cediendo el control cada pocos grains (para trocear el
 * trabajo en el hilo de la UI). Devuelve null si el sample no casa con la
 * petición (otro audio con el mismo id).
 */
export function* stretchPlanSteps(
  src: StretchSource,
  req: StretchPlanRequest,
): Generator<void, StretchPlanData | null, void> {
  const T = src.transients;
  const nT = T.length;
  if (Math.min(src.left.length, src.right.length) !== req.frames || nT !== req.transientCount) return null;
  const { srcBase, step, read, hop, tolerance, tail } = req;
  if (!(step > 0) || !(hop > 0)) return null;
  const chain = new GrainChain();
  const segs = nT + 1;
  const meta = new Float64Array(segs * PLAN_META);
  // Primera pasada: qué grains de cada tramo puede pedir el kernel.
  const gLos = new Float64Array(segs);
  const gHis = new Float64Array(segs).fill(-1);
  let total = 0;
  for (let s = 0; s < segs; s++) {
    const k = s - 1;
    // El kernel nunca usa un ataque que no esté por delante del origen.
    if (k >= 0 && !(T[k]! > srcBase)) continue;
    chain.load(T, nT, k, srcBase, step, hop, read);
    const segOut = chain.out;
    const segEnd = chain.boundary === Infinity ? Infinity : (chain.boundary - srcBase) / step;
    // El tramo suena desde su salida hasta el ataque siguiente, y su cola
    // `tail` muestras más (y el tramo -1, también por delante de 0).
    const lo = Math.max(req.outFrom, k < 0 ? -Infinity : segOut);
    const hi = Math.min(req.outTo, segEnd + tail);
    if (!(hi >= lo)) continue;
    // Un grain de margen a cada lado: el kernel lee g y g-1, y su `u` sale de
    // otra resta que puede caer al otro lado de un múltiplo de hop.
    const gLo = Math.max(0, Math.floor((lo - segOut) / hop) - 1);
    const gHi = Math.floor((hi - segOut) / hop) + 1;
    if (!(gHi >= gLo) || !Number.isFinite(gHi)) continue;
    gLos[s] = gLo;
    gHis[s] = gHi;
    total += gHi - gLo + 1;
  }
  const starts = new Float64Array(total);
  let off = 0;
  let sinceYield = 0;
  for (let s = 0; s < segs; s++) {
    const m = s * PLAN_META;
    const gLo = gLos[s]!;
    const gHi = gHis[s]!;
    meta[m] = off;
    meta[m + 1] = gLo;
    meta[m + 2] = gHi;
    meta[m + 3] = Infinity;
    if (gHi < gLo) continue;
    const k = s - 1;
    chain.load(T, nT, k, srcBase, step, hop, read);
    meta[m + 3] = chain.firstSilent(hop, step);
    // La cadena exacta: desde el ataque del tramo, sin anclas (ver
    // `GRAIN_FALLBACK_SPAN`). Lo anterior a gLo se calcula y no se guarda.
    let prev = chain.anchor(0, hop, step, true);
    if (gLo === 0) starts[off] = prev;
    for (let j = 1; j <= gHi; j++) {
      prev = chain.link(src.left, src.right, j, prev, hop, step, read, tolerance, true);
      if (j >= gLo) starts[off + j - gLo] = prev;
      if (++sinceYield >= GRAINS_PER_YIELD) {
        sinceYield = 0;
        yield;
        // Entre trozos el generador no comparte `chain` con nadie, pero el
        // tramo se recarga por si acaso: es barato y deja el bucle sin estado oculto.
        chain.load(T, nT, k, srcBase, step, hop, read);
      }
    }
    off += gHi - gLo + 1;
  }
  return {
    key: req.key,
    sampleId: req.sampleId,
    frames: req.frames,
    transientCount: req.transientCount,
    outFrom: req.outFrom,
    outTo: req.outTo,
    meta,
    starts,
  };
}

/** El plan de una vez, sin trocear (render offline, tests). */
export function buildStretchPlan(src: StretchSource, req: StretchPlanRequest): StretchPlanData | null {
  const it = stretchPlanSteps(src, req);
  for (;;) {
    const r = it.next();
    if (r.done) return r.value;
  }
}

/** Lo mínimo del kernel que hace falta para servirle planes (evita importar `kernel-core`). */
export interface StretchPlanHost {
  takeStretchRequest(): StretchPlanRequest[] | null;
  handleMessage(msg: { type: 'stretchPlan'; plan: StretchPlanData }): void;
}

/**
 * Sirve en el acto lo que el kernel haya pedido (render offline, banco,
 * tests): sin hilos de por medio, el plan está antes del primer `process()`.
 */
export function serveStretchRequests(
  core: StretchPlanHost,
  sources: ReadonlyMap<string, StretchSource> | ((sampleId: string) => StretchSource | undefined),
): number {
  const get = typeof sources === 'function' ? sources : (id: string) => sources.get(id);
  let served = 0;
  for (let round = 0; round < 4; round++) {
    const items = core.takeStretchRequest();
    if (!items) break;
    for (const req of items) {
      const src = get(req.sampleId);
      if (!src) continue;
      const plan = buildStretchPlan(src, req);
      if (!plan) continue;
      core.handleMessage({ type: 'stretchPlan', plan });
      served++;
    }
  }
  return served;
}

/** Tope de la caché de planes del planificador (se tiran los más viejos). */
const PLANNER_CACHE_BYTES = 32 * 1024 * 1024;

function planBytes(p: StretchPlanData): number {
  return p.meta.byteLength + p.starts.byteLength;
}

/**
 * El planificador del hilo de la UI: recibe las peticiones del kernel, calcula
 * los planes a trozos (`budgetMs` por tarea, para no congelar la interfaz) y
 * los entrega con `deliver`.
 *
 * Cada petición SUSTITUYE a la anterior: es la lista completa de lo que le
 * falta al kernel para el snapshot vigente, así que lo que ya no sale (un
 * tempo que se dejó atrás arrastrando el deslizador) se abandona. El trabajo
 * a medias de una clave que sigue pedida no se tira.
 *
 * Guarda los planes ya hechos (hasta 32 MB): volver a un tempo anterior, un
 * deshacer o un plan que el kernel soltó se reenvían sin recalcular. Se
 * entregan COPIADOS (sin transferir) por eso mismo.
 */
export class StretchPlanner {
  private queue: StretchPlanRequest[] = [];
  /** Pedidos cuyo audio aún no está en este hilo (se está trayendo del kernel). */
  private waiting: StretchPlanRequest[] = [];
  private job: {
    req: StretchPlanRequest;
    src: StretchSource;
    it: Generator<void, StretchPlanData | null, void>;
  } | null = null;
  private cache = new Map<string, StretchPlanData>();
  private cacheBytes = 0;
  private scheduled = false;

  constructor(
    private readonly source: (sampleId: string) => StretchSource | undefined,
    private readonly deliver: (plan: StretchPlanData) => void,
    private readonly schedule: (run: () => void) => void = (run) => setTimeout(run, 0),
    private readonly budgetMs = 6,
    private readonly now: () => number = () =>
      typeof performance !== 'undefined' ? performance.now() : Date.now(),
  ) {}

  /** Lo que el kernel pide ahora (sustituye la cola). */
  request(items: readonly StretchPlanRequest[]): void {
    const next: StretchPlanRequest[] = [];
    for (const req of items) {
      const hit = this.cache.get(req.key);
      if (hit && hit.outFrom <= req.outFrom && hit.outTo >= req.outTo) {
        // Al final del Map: es el más reciente para el desalojo.
        this.cache.delete(req.key);
        this.cache.set(req.key, hit);
        this.deliver(hit);
        continue;
      }
      next.push(req);
    }
    this.queue = next;
    this.waiting = [];
    if (this.job && !next.some((r) => r.key === this.job!.req.key && r.outFrom >= this.job!.req.outFrom && r.outTo <= this.job!.req.outTo)) {
      this.job = null;
    }
    this.kick();
  }

  /** El audio de `sampleId` cambió o se soltó: nada de lo calculado con él vale. */
  forgetSample(sampleId: string): void {
    for (const [key, plan] of this.cache) {
      if (plan.sampleId !== sampleId) continue;
      this.cacheBytes -= planBytes(plan);
      this.cache.delete(key);
    }
    this.queue = this.queue.filter((r) => r.sampleId !== sampleId);
    this.waiting = this.waiting.filter((r) => r.sampleId !== sampleId);
    if (this.job?.req.sampleId === sampleId) this.job = null;
  }

  /** Ya está el audio de `sampleId`: lo que esperaba por él vuelve a la cola. */
  sourceReady(sampleId: string): void {
    const back = this.waiting.filter((r) => r.sampleId === sampleId);
    if (back.length === 0) return;
    this.waiting = this.waiting.filter((r) => r.sampleId !== sampleId);
    this.queue.push(...back);
    this.kick();
  }

  /** Olvida todo (cambio de proyecto, `dispose`). */
  clear(): void {
    this.queue = [];
    this.waiting = [];
    this.job = null;
    this.cache.clear();
    this.cacheBytes = 0;
  }

  /** ¿Queda trabajo? (tests) */
  get busy(): boolean {
    return this.job !== null || this.queue.length > 0;
  }

  private kick(): void {
    if (this.scheduled || !this.busy) return;
    this.scheduled = true;
    this.schedule(() => {
      this.scheduled = false;
      this.pump();
    });
  }

  /** Un trozo de trabajo de, como mucho, `budgetMs`. */
  pump(): void {
    const until = this.now() + this.budgetMs;
    while (this.now() < until) {
      if (!this.job) {
        const req = this.queue.shift();
        if (!req) break;
        const src = this.source(req.sampleId);
        if (!src) {
          // Sin audio aquí: espera a `sourceReady` (lo está trayendo
          // `StretchSourceStore` del kernel) o a la próxima petición.
          this.waiting.push(req);
          continue;
        }
        this.job = { req, src, it: stretchPlanSteps(src, req) };
      }
      const job = this.job;
      const r = job.it.next();
      if (!r.done) continue;
      this.job = null;
      const plan = r.value;
      // Si el audio cambió mientras se calculaba, el plan es de otro sample.
      if (!plan || this.source(job.req.sampleId) !== job.src) continue;
      this.remember(plan);
      this.deliver(plan);
    }
    this.kick();
  }

  private remember(plan: StretchPlanData): void {
    const old = this.cache.get(plan.key);
    if (old) {
      this.cacheBytes -= planBytes(old);
      this.cache.delete(plan.key);
    }
    this.cache.set(plan.key, plan);
    this.cacheBytes += planBytes(plan);
    for (const [key, p] of this.cache) {
      if (this.cacheBytes <= PLANNER_CACHE_BYTES || key === plan.key) break;
      this.cacheBytes -= planBytes(p);
      this.cache.delete(key);
    }
  }
}

// Carriles: una copia de trabajo por agente, sobre el mismo repo.
//
//   node tools/qa/carril.mjs nuevo mixer    crea la copia en la carpeta temporal y dice dónde
//   node tools/qa/carril.mjs subir mixer    trae lo último, comprueba tipos y sube a main
//   node tools/qa/carril.mjs turno npx vitest run packages/core    lo pesado, por turnos
//   node tools/qa/carril.mjs lista
//   node tools/qa/carril.mjs quitar mixer   la quita; se niega si queda algo sin subir
//
// Con varios agentes en UN árbol, el cambio a medias de uno rompe la app, los
// tipos y las pruebas de todos, y un commit por ruta se lleva lo ajeno. Aquí
// cada uno tiene su árbol y lo que sube es solo suyo.
//
// Un `git worktree` a secas no vale: es un monorepo con node_modules en la raíz.
// Se enlaza cada dependencia (sin instalar nada) y los paquetes @orbit apuntan a
// la PROPIA copia: enlazar node_modules entero haría que `@orbit/core` fuese el
// del repo principal, y se probaría el código de otro sin saberlo.
//
// En un carril NO se ejecuta `npm install`: npm escribiría, a través de los
// enlaces, en las dependencias de verdad.
//
// Los turnos son por el dueño del PC, que está trabajando a la vez: pruebas,
// tipos y compilaciones de todos los carriles se reparten entre uno y cuatro
// huecos según la memoria y los hilos libres, van con prioridad baja (lo suyo
// pasa antes), y cada Vitest usa cuatro procesos, no uno por hilo. Lo corto (los
// tipos, o de uno a tres archivos de pruebas) tiene su propia fila, con prioridad
// normal y dos hilos: detrás de las baterías largas, comprobar un archivo de diez
// segundos esperaba ocho minutos.
//
// Dos ajustes más, medidos con el PC lleno. `npx` tarda de 8 a 30 s solo en
// arrancar: se llama directo al programa (2 s). Y con prioridad baja una prueba
// sana puede pasar de los 5 s que da Vitest por defecto: por turnos se le dan 20.
// La puerta de una versión se pasa con lo de siempre: `--testTimeout=5000`.
//
// Vitest guarda además lo ya compilado en el `node_modules` del carril. Medido con
// el PC lleno: tres archivos de pruebas de `ui`, 57 s y 19 caídas por tiempo sin
// ella; 16 s y ninguna con ella. La clave lleva el contenido entero de cada archivo,
// así que un cambio no puede pasar por bueno código viejo. Lo único que no ve es
// que `x.ts` pase a llamarse `x.tsx`: falla diciendo que no encuentra `x.ts`, y se
// arregla con `npx vitest run --clearCache`. La puerta de una versión se pasa sin
// ella: `turno npx vitest run --experimental.fsModuleCache=false`.
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { constants, cpus, freemem, setPriority, tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** Ruta de un carril, o un error. Es lo único que decide QUÉ se puede quitar. */
export function lanePath(base, name) {
  if (typeof name !== 'string' || !/^[a-z][a-z0-9-]{0,23}$/.test(name)) {
    throw new Error(`nombre de carril no válido: ${JSON.stringify(name)} (minúsculas, números y guiones)`);
  }
  if (!isAbsolute(base) || basename(base) !== 'orbit-carriles') throw new Error(`carpeta de carriles no válida: ${base}`);
  const path = resolve(base, name);
  if (dirname(path) !== resolve(base)) throw new Error(`${path} no cuelga de ${base}`);
  return path;
}

const links = (dir) => (existsSync(dir) ? readdirSync(dir).map((f) => join(dir, f)).filter((f) => lstatSync(f).isSymbolicLink()) : []);

/** Enlaza las dependencias del repo en la copia, y los paquetes propios a sí misma. */
export function linkModules(root, lane) {
  const from = join(root, 'node_modules');
  const to = join(lane, 'node_modules');
  mkdirSync(join(to, '@orbit'), { recursive: true });
  for (const name of readdirSync(from)) {
    if (name === '@orbit' || name.startsWith('.vite') || name === '.cache') continue;
    const source = join(from, name);
    if (lstatSync(source).isDirectory()) symlinkSync(source, join(to, name), 'junction');
    else if (lstatSync(source).isFile()) copyFileSync(source, join(to, name));
  }
  const realRoot = realpathSync(root);
  for (const name of readdirSync(join(from, '@orbit'))) {
    const inside = relative(realRoot, realpathSync(join(from, '@orbit', name)));
    if (inside.startsWith('..') || isAbsolute(inside)) throw new Error(`@orbit/${name} no apunta dentro del repo`);
    if (existsSync(join(lane, inside))) symlinkSync(join(lane, inside), join(to, '@orbit', name), 'junction');
  }
}

/** Suelta los enlaces sin seguirlos. Devuelve los que queden: tiene que ser []. */
export function unlinkModules(lane) {
  const dirs = [join(lane, 'node_modules', '@orbit'), join(lane, 'node_modules')];
  for (const dir of dirs) for (const link of links(dir)) unlinkSync(link);
  return dirs.flatMap(links);
}

const alive = (pid) => {
  try {
    process.kill(pid, 0); // señal 0: no mata, solo pregunta si existe
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
};

/** Cuántas tareas pesadas a la vez, según los GB libres. */
export const turnsFor = (freeGb) => Math.max(1, Math.min(4, Math.floor(freeGb / 2)));

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/** Hilos sin usar entre dos fotos de `os.cpus()`. */
export function idleThreads(before, after) {
  let idle = 0;
  let all = 0;
  after.forEach((cpu, i) => {
    for (const [kind, ms] of Object.entries(cpu.times)) {
      all += ms - before[i].times[kind];
      if (kind === 'idle') idle += ms - before[i].times[kind];
    }
  });
  return all > 0 ? (idle / all) * after.length : 0;
}

/** Espera `ms` y dice cuántos hilos han sobrado mientras. */
const measureIdle = async (ms) => {
  const before = cpus();
  await sleep(ms);
  return idleThreads(before, cpus());
};

/** Los que esperan en `dir`, por orden de llegada. Quien lleva medio minuto sin dar señales ya no cuenta. */
function queue(dir) {
  return readdirSync(dir).filter((f) => f.endsWith('.espera')).sort().filter((f) => {
    try {
      if (Date.now() - statSync(join(dir, f)).mtimeMs < 30_000) return true;
      unlinkSync(join(dir, f));
    } catch {
      // se acaba de ir él solo
    }
    return false;
  });
}

/** ¿Hay alguien dentro o esperando en esta fila? */
export function rowBusy(dir) {
  return queue(dir).length > 0 || readdirSync(dir).some((f) => {
    try {
      return f.endsWith('.turno') && alive(Number(readFileSync(join(dir, f), 'utf8')));
    } catch {
      return false; // lo acaban de soltar
    }
  });
}

/** El sitio que guardó quien se cansó de esperar hace poco desde esta misma copia, o null. */
function savedPlace(file) {
  try {
    const fresh = Date.now() - statSync(file).mtimeMs < 10 * 60_000;
    const since = Number(readFileSync(file, 'utf8'));
    unlinkSync(file);
    return fresh && since > 0 ? since : null;
  } catch {
    return null; // no había, o lo acaba de usar otra orden de la misma copia
  }
}

let arrivals = 0;

/**
 * Espera un hueco, ejecuta `work` y lo suelta pase lo que pase. Pasa antes quien lleva
 * más tiempo esperando: sin cola, una subida esperó ocho minutos viendo pasar a otros
 * que llegaron después. El primer hueco vale
 * siempre; los demás, solo si hay memoria y sobran los cuatro hilos que usa un Vitest:
 * con el procesador lleno, dos a la vez tardan lo mismo y además caen por tiempo.
 * Quien agota la espera guarda su sitio a nombre de `who`: al volver no empieza de cero.
 * `least` dice cuántos huecos valen siempre.
 */
export async function withTurn(dir, work, { free = () => freemem() / 2 ** 30, idle = measureIdle, waitMs = 1000, tries = 540, who = basename(process.cwd()), least = () => 1 } = {}) {
  mkdirSync(dir, { recursive: true });
  const place = join(dir, `${who}.sitio`);
  const since = savedPlace(place) ?? Date.now();
  const ticket = `${since}-${process.pid}-${String(++arrivals).padStart(4, '0')}.espera`;
  const slot = await waitSlot(dir, ticket, { free, idle, waitMs, tries, least }).catch((e) => {
    writeFileSync(place, String(since));
    throw e;
  }).finally(() => {
    if (existsSync(join(dir, ticket))) unlinkSync(join(dir, ticket));
  });
  try {
    return await work();
  } finally {
    unlinkSync(slot);
  }
}

async function waitSlot(dir, ticket, { free, idle, waitMs, tries, least }) {
  let threads = 0; // sin medir todavía
  for (let i = 0; i < tries; i++) {
    writeFileSync(join(dir, ticket), ''); // sigo aquí
    const open = [];
    const slots = Math.max(least(), threads >= 4 ? turnsFor(free()) : 1);
    for (let n = 0; n < slots; n++) {
      const slot = join(dir, `${n}.turno`);
      try {
        if (alive(Number(readFileSync(slot, 'utf8')))) continue;
        unlinkSync(slot); // murió sin soltarlo
      } catch {
        // no existe, o lo acaban de soltar
      }
      open.push(slot);
    }
    if (queue(dir).indexOf(ticket) < open.length) {
      for (const slot of open) {
        try {
          writeFileSync(slot, String(process.pid), { flag: 'wx' });
          return slot;
        } catch {
          // lo cogió otro en este instante
        }
      }
    }
    threads = await idle(waitMs);
  }
  throw new Error('nueve minutos sin turno: hay demasiado en marcha. Tu sitio en la cola queda guardado diez minutos: vuelve a lanzarlo');
}

/** Lo que se le pide a Vitest en un turno, si la orden no dice ya otra cosa. */
const VITEST_EXTRAS = { fsModuleCache: '--experimental.fsModuleCache', testTimeout: '--testTimeout=20000', hookTimeout: '--hookTimeout=30000' };

/** La orden de un turno, con lo que se le pide a Vitest. Vale también dentro de un `bash -c`. */
export function turnCommand(args) {
  const line = args.join(' ');
  const extras = Object.entries(VITEST_EXTRAS).filter(([name]) => !line.includes(name)).map(([, flag]) => flag);
  if (args.includes('vitest')) return [...args, ...extras];
  return args.map((a, i) => (args[i - 1] === '-c' ? a.replace(/\bvitest run\b/g, ['$&', ...extras].join(' ')) : a));
}

const PROGRAMS = { vitest: 'vitest/vitest.mjs', tsc: 'typescript/bin/tsc', eslint: 'eslint/bin/eslint.js' };
/** Una orden lanzada desde la raíz de la copia, sin pasar por npx. */
export const withoutNpx = (line) => line.replace(/\bnpx (vitest|tsc|eslint)\b/g, (_, name) => `node node_modules/${PROGRAMS[name]}`);

const programAt = (path) => Object.keys(PROGRAMS).find((name) => path.replaceAll('\\', '/').replace(/^\.\//, '') === `node_modules/${PROGRAMS[name]}`);
/** La misma orden dicha con npx: así lo demás solo tiene una forma que reconocer. */
export function withNpx(args) {
  const program = args[0] === 'node' && args[1] && programAt(args[1]);
  if (program) return ['npx', program, ...args.slice(2)];
  return args.map((a) => a.replace(/\bnode (\S+)/g, (all, path) => (programAt(path) ? `npx ${programAt(path)}` : all)));
}

/** ¿Es corta? Los tipos, Vitest con uno a tres archivos por su nombre o ESLint con hasta doce. Lo que encadena órdenes no lo es. */
export function isShort(args) {
  const line = args.join(' ');
  if (/&&|;|\|\|/.test(line)) return false;
  const words = line.split(/\s+\d?[|>]/)[0].split(/\s+/);
  if (words.includes('tsc')) return true;
  const [program, most, file] = words.includes('eslint') ? ['eslint', 12, /\.(tsx?|m?js|cjs)$/] : ['vitest', 3, /\.test\.tsx?$/];
  if (!words.includes(program)) return false;
  const what = words.slice(words.indexOf(program) + 1).filter((w) => w !== 'run' && !w.startsWith('-'));
  return what.length > 0 && what.length <= most && what.every((w) => file.test(w));
}

async function main([command, name, ...rest]) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
  const base = join(realpathSync.native(tmpdir()), 'orbit-carriles');
  const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const pending = (lane) => ({ dirty: git(lane, 'status', '--porcelain'), ahead: git(lane, 'rev-list', 'origin/main..HEAD') });

  const turns = join(dirname(base), 'orbit-turnos');
  // Los carriles comparten las referencias de git: dos `fetch` a la vez chocan. De uno en uno.
  const gitTurn = (work) => withTurn(join(turns, 'git'), work, { free: () => 2, waitMs: 300, tries: 1500 });

  // Con la fila larga vacía, su hueco vale para otra corta: sigue habiendo dos cosas a la vez como mucho.
  const shortTurn = (work) => withTurn(join(turns, 'corto'), work, { free: () => Math.min(4, freemem() / 2 ** 30), least: () => (rowBusy(turns) ? 1 : 2) });

  const light = { ...process.env, VITEST_MAX_WORKERS: '2', GOMAXPROCS: '2' }; // los tipos son un programa de Go

  // Lo que quien coordina dice a mitad del trabajo: sale al final de cada orden, donde se lee.
  const notice = () => {
    const file = join(turns, 'AVISO.txt');
    if (existsSync(file)) console.error(readFileSync(file, 'utf8').trim());
  };

  if (command === 'turno') {
    const args = withNpx([name, ...rest]);
    const short = isShort(args);
    // En Windows, los procesos hijos heredan la prioridad baja.
    if (!short) setPriority(0, constants.priority.PRIORITY_BELOW_NORMAL);
    const env = short ? light : { ...process.env, VITEST_MAX_WORKERS: '4' };
    const line = turnCommand(args).map((a) => (/[\s"]/.test(a) ? JSON.stringify(a) : a)).join(' ');
    const here = realpathSync.native(process.cwd()) === realpathSync.native(root);
    const run = () => spawnSync(here ? withoutNpx(line) : line, { shell: true, stdio: 'inherit', env }).status ?? 1;
    process.exitCode = await (short ? shortTurn(run) : withTurn(turns, run));
    return notice();
  }
  if (command === 'nuevo') {
    const lane = lanePath(base, name);
    if (existsSync(lane)) return console.log(`ya existe: ${lane}`);
    mkdirSync(base, { recursive: true });
    await gitTurn(() => {
      git(root, 'fetch', '-q', 'origin');
      git(root, 'worktree', 'add', '-q', '--detach', lane, 'origin/main');
    });
    linkModules(root, lane);
    return console.log(lane);
  }
  if (command === 'subir') {
    const lane = lanePath(base, name);
    if (git(lane, 'status', '--porcelain', '--untracked-files=no')) throw new Error('hay cambios sin commit: haz commit o deshazlos tú');
    for (let attempt = 1; attempt <= 5; attempt++) {
      await gitTurn(() => git(lane, 'pull', '-q', '--rebase', 'origin', 'main')); // si choca, se resuelve a mano y se vuelve a llamar
      await shortTurn(() => execFileSync(process.execPath, [join(root, 'node_modules', 'typescript', 'bin', 'tsc'), '--noEmit'], { cwd: lane, stdio: 'inherit', env: light }));
      try {
        await gitTurn(() => git(lane, 'push', '-q', 'origin', 'HEAD:main'));
        console.log(`subido: ${git(lane, 'log', '-1', '--format=%h %s')}`);
        return notice();
      } catch (e) {
        if (attempt === 5) throw e; // otro carril subió entre medias: otra vuelta
      }
    }
  }
  if (command === 'quitar') {
    const lane = lanePath(base, name);
    if (!existsSync(lane)) return console.log('no existe');
    const real = realpathSync.native(lane);
    if (dirname(real) !== base || !lstatSync(join(real, '.git')).isFile()) throw new Error(`${real} no es un carril: no se toca`);
    const { dirty, ahead } = pending(lane);
    if (dirty || ahead) throw new Error(`queda trabajo sin subir en ${lane}:\n${dirty}\n${ahead}`);
    const left = unlinkModules(lane);
    if (left.length) throw new Error(`quedan enlaces: no se borra nada (${left[0]})`);
    await gitTurn(() => git(root, 'worktree', 'remove', lane)); // sin --force: git también se niega si hay algo sin guardar
    return console.log(`quitado ${name}`);
  }
  for (const lane of existsSync(base) ? readdirSync(base).map((f) => join(base, f)) : []) {
    const { dirty, ahead } = pending(lane);
    console.log(`${lane.split(sep).pop()}: ${dirty ? dirty.split('\n').length : 0} archivos sin commit, ${ahead ? ahead.split('\n').length : 0} commits sin subir`);
  }
  return undefined;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await main(process.argv.slice(2));
  } catch (e) {
    console.error(`FALLO: ${e.stderr || e.message}`);
    process.exit(1);
  }
}

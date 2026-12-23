// Todo lo que tiene que cumplirse antes de publicar la web. No publica nada.
//
//   npm run web:check
//
// Falla si algo pesa de más, si hay un enlace roto, un texto fuera de las reglas,
// una cabecera o la política de contenido abiertas (test/), o si un paquete que
// viaja en la página, o que la pinta, tiene un fallo de seguridad alto o crítico.
import { execSync, spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';

const raiz = resolve(fileURLToPath(import.meta.url), '../../../..');
const web = resolve(raiz, 'apps/web');

/** El paquete de npm del que sale un módulo, o nada si es de casa. */
export const paqueteDe = (modulo) => /.*node_modules[\\/]((?:@[^\\/]+[\\/])?[^\\/]+)/.exec(modulo)?.[1].replaceAll('\\', '/') ?? null;

/** De lo que dice `npm audit`, lo que toca a la web y lo que es de otra parte del repo. */
export function repartir(vulnerabilities, paquetes) {
  const graves = Object.values(vulnerabilities).filter((v) => /^(high|critical)$/.test(v.severity));
  return { suyas: graves.filter((v) => paquetes.has(v.name)), ajenas: graves.filter((v) => !paquetes.has(v.name)) };
}

async function paquetesDeLaWeb() {
  const r = await build({ root: web, configFile: resolve(web, 'vite.config.ts'), logLevel: 'error', build: { write: false } });
  const modulos = [r].flat().flatMap(({ output }) => output).flatMap((f) => (f.type === 'chunk' ? f.moduleIds : []));
  // Pintan las páginas al construir. No viajan, pero escriben el HTML.
  return new Set([...modulos.map(paqueteDe).filter(Boolean), 'react', 'react-dom', 'scheduler']);
}

/** `npm audit` sale con error cuando encuentra algo: lo que importa es su respuesta. */
function auditar() {
  let texto;
  try {
    texto = execSync('npm audit --omit=dev --json', { cwd: raiz, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  } catch (e) {
    texto = e.stdout;
  }
  const { vulnerabilities } = JSON.parse(texto || '{}');
  if (!vulnerabilities) throw new Error('npm audit no ha contestado: sin red no se puede dar por buena.');
  return vulnerabilities;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const pruebas = spawnSync(process.execPath, [resolve(raiz, 'node_modules/vitest/vitest.mjs'), 'run', 'apps/web/test'], { cwd: raiz, stdio: 'inherit' });
  const paquetes = await paquetesDeLaWeb();
  const { suyas, ajenas } = repartir(auditar(), paquetes);
  console.log(`\nPaquetes de fuera en la web: ${[...paquetes].sort().join(', ')}.`);
  for (const v of suyas) console.error(`GRAVE en la web: ${v.name} (${v.severity}, ${v.range})`);
  if (ajenas.length) console.log(`Aviso, fuera de la web: ${ajenas.map((v) => `${v.name} (${v.severity})`).join(', ')}.`);
  const mal = pruebas.status !== 0 || suyas.length > 0;
  console.log(mal ? '\nLa web NO está para publicar.' : '\nLa web cumple. Publicarla lo hace una persona.');
  process.exit(mal ? 1 : 0);
}

/**
 * `npm run ci:status` — cómo quedó el último push, en una línea.
 *
 * Nace de esto: la v3.8.0 se taggeó y publicó (`Release` en verde) mientras
 * `CI` sobre el MISMO commit llevaba seis pushes seguidos en rojo — y nadie lo
 * vio, porque mirarlo significaba acordarse de la sintaxis de
 * `gh run list -w CI -c <sha> --json conclusion,status,url` y teclearla a
 * mano. Un comando que no hay que recordar es un comando que sí se usa.
 *
 * Este script y el chequeo dentro de `release.yml` (ver el comentario de ese
 * archivo) comparten la MISMA pregunta — «¿cómo está `CI` para este SHA?» —
 * así que comparten el mismo código: este archivo es lo que corre en ambos
 * sitios, para que la lógica de qué cuenta como verde/rojo/pendiente no viva
 * duplicada y pueda desalinearse.
 *
 * Uso:
 *   npm run ci:status                    # el HEAD local (el último push, si ya se hizo)
 *   npm run ci:status -- <sha-o-ref>      # cualquier commit, rama o tag
 *
 * Salida: una línea humana por stdout, y el código de salida dice el estado
 * para quien lo use desde un script (`release.yml` lo hace):
 *   0 = verde · 1 = roja · 2 = sin ejecución de CI para ese commit · 3 = en curso
 */

import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

/**
 * Las Actions del repo están desactivadas a mano (`disabled_manually`): la
 * verificación y la publicación se hacen desde el PC. Sin esto, `gh run list
 * --workflow=CI` fallaba con «could not find any workflows named CI» y el
 * script culpaba a `gh` («¿instalado y autenticado?») cuando estaba bien
 * (auditoría 05-H16).
 */
export const CI_DISABLED_MESSAGE =
  'CI — desactivada en GitHub (Actions apagadas a mano): la verificación es local, ' +
  '`npm run typecheck && npm run test`. No es un fallo de `gh`.';

/** ¿El estado del workflow CI dice que está apagado? (`gh workflow list --all --json name,state`) */
export function ciWorkflowDisabled(workflowsJson: string): boolean {
  try {
    const list = JSON.parse(workflowsJson) as { name?: unknown; state?: unknown }[];
    const ci = list.find((w) => w.name === 'CI');
    return typeof ci?.state === 'string' && ci.state.startsWith('disabled');
  } catch {
    return false;
  }
}

/** ¿El error de `gh run list` es el de un workflow que no existe o está apagado? */
export function looksLikeMissingWorkflow(message: string): boolean {
  return /could not find any workflows|workflow .* (not found|disabled)|disabled_manually/i.test(message);
}

type EstadoRun = {
  conclusion: string;
  status: string;
  url: string;
  headSha: string;
  createdAt: string;
};

/**
 * Corre un comando y devuelve su stdout.
 *
 * **`stderr` se CAPTURA, no se ignora**, y eso costó una release aprenderlo: la
 * primera versión tiraba stderr a la basura "para que el mensaje propio fuera
 * el que importa", y cuando esto falló dentro del runner de la release lo único
 * que quedó escrito fue "Command failed" — una herramienta de diagnóstico
 * escondiendo su diagnóstico. Ahora el error nativo viaja dentro del mensaje.
 *
 * Y en Windows hay que probar también `gh.exe`: `execFileSync` resuelve el PATH
 * pero NO aplica PATHEXT, así que busca un archivo llamado literalmente `gh` y
 * en un runner de Windows solo existe `gh.exe`. Es exactamente por lo que el
 * paso de la v3.10.0 no consiguió el dato aunque el token estaba puesto.
 */
function sh(cmd: string, args: string[]): string {
  const candidatos = process.platform === 'win32' && !cmd.endsWith('.exe') ? [cmd, `${cmd}.exe`] : [cmd];
  let ultimo: unknown;
  for (const bin of candidatos) {
    try {
      return execFileSync(bin, args, {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      }).trim();
    } catch (err) {
      ultimo = err;
      // Solo tiene sentido reintentar con otro nombre si el binario no estaba;
      // si existió y devolvió error, el segundo intento daría lo mismo.
      const codigo = (err as { code?: string }).code;
      if (codigo !== 'ENOENT') break;
    }
  }
  const e = ultimo as { stderr?: string | Buffer; message?: string };
  const nativo = String(e.stderr ?? '').trim();
  throw new Error(nativo ? `${e.message ?? 'fallo'} — ${nativo}` : (e.message ?? 'fallo'));
}

/** Resuelve lo que sea (SHA corto, rama, tag, HEAD) al SHA completo de 40 hex. */
function resolverSha(ref: string): string {
  try {
    return sh('git', ['rev-parse', ref]);
  } catch {
    throw new Error(
      `"${ref}" no es un commit que exista en el checkout local (¿hace falta un \`git fetch\`?).`,
    );
  }
}

function listarRuns(shaCompleto: string): EstadoRun[] {
  const raw = sh('gh', [
    'run',
    'list',
    '--workflow=CI',
    '--commit',
    shaCompleto,
    '--limit',
    '5',
    '--json',
    'conclusion,status,url,headSha,createdAt',
  ]);
  return JSON.parse(raw) as EstadoRun[];
}

function main(): void {
  const ref = process.argv[2] ?? 'HEAD';
  let sha: string;
  try {
    sha = resolverSha(ref);
  } catch (err) {
    // stdout, no stderr: `release.yml` captura esta línea con `$(...)` y
    // tiene que quedarle ALGO que anunciar incluso cuando la consulta falla.
    console.log(`CI — no se pudo resolver "${ref}": ${(err as Error).message}`);
    process.exit(2);
  }
  const corto = sha.slice(0, 7);

  let runs: EstadoRun[];
  try {
    runs = listarRuns(sha);
  } catch (err) {
    // Primero: ¿está la CI apagada en GitHub? Entonces no hay nada que
    // consultar y la pista de «¿gh instalado?» sería falsa (05-H16).
    const message = (err as Error).message;
    let disabled = false;
    try {
      disabled = ciWorkflowDisabled(sh('gh', ['workflow', 'list', '--all', '--json', 'name,state']));
    } catch {
      disabled = looksLikeMissingWorkflow(message);
    }
    if (disabled) {
      console.log(CI_DISABLED_MESSAGE);
      process.exit(2);
      return;
    }
    // Si no: casi siempre `gh` sin instalar o sin `gh auth login` — no un rojo
    // real, así que se reporta distinto de un rojo de verdad. stdout por la
    // misma razón que en `resolverSha`.
    console.log(
      `CI — no pude consultar \`gh run list\` (¿"gh" instalado y autenticado?): ${
        (err as Error).message
      }`,
    );
    process.exit(2);
    return;
  }

  // Puede haber varios runs para el mismo SHA (un re-run manual, por ejemplo);
  // el más nuevo es el que importa. `gh run list` ya entrega orden descendente
  // por fecha de creación, pero se ordena explícito para no depender de eso.
  const run = [...runs].sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];

  if (!run) {
    console.log(
      `CI — sin ejecución para ${corto}: o el push todavía no llegó, o ese commit nunca se` +
        ' empujó a main (una rama local no dispara CI).',
    );
    process.exit(2);
    return;
  }

  if (run.status !== 'completed') {
    console.log(`CI — ${corto} EN CURSO (${run.status}). ${run.url}`);
    process.exit(3);
    return;
  }

  if (run.conclusion === 'success') {
    console.log(`CI — ${corto} VERDE. ${run.url}`);
    process.exit(0);
    return;
  }

  console.log(`CI — ${corto} ROJA (${run.conclusion}). ${run.url}`);
  process.exit(1);
}

// Solo al correrlo como script: el test importa las funciones puras.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();

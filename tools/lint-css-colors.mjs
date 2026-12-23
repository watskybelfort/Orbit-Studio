/**
 * `npm run lint:css` — la regla dura 4 aplicada a los `.css`.
 *
 * ESLint cubre los `.tsx` y `.ts` de `packages/ui/src` con
 * `orbit/no-hardcoded-colors`, pero los `.css` no los ve, y ahí es donde
 * estaban casi todos: veintitantos literales repartidos por ocho archivos,
 * más cinco `var(--x, #hex)` con fallback, que son peores porque funcionan
 * hasta que el token no está definido y entonces pintan un color que no es de
 * ningún tema.
 *
 * **Por qué un script y no una regla de ESLint.** Para que ESLint entienda CSS
 * hay que traer `@eslint/css` y su parser, y `tools/eslint/index.js` dice
 * explícitamente que el plugin de reglas duras va sin dependencias. Esto son
 * cien líneas sin ninguna, del mismo estilo que el resto de `tools/`.
 *
 * **La excepción, que es la de la regla 4**: los editores que pintan en
 * `<canvas>` declaran su paleta por tema (`--au-*`, `--pr-*`, `--pl-*`, y `--vt-*` de la vista de notas de voz del Editor de audio) con
 * valores literales a propósito, porque `getComputedStyle()` no resuelve una
 * custom property que referencia otra. Esas declaraciones se saltan; cualquier
 * otra cosa que parezca un color fuera de `theme/` es un error.
 *
 * **La web** (`apps/web`) va con la misma regla: sus valores viven en
 * `estilo/tokens.css` y la paleta de su anillo, que también es un canvas, es
 * `--an-*`.
 *
 * De paso, en todas las hojas y también en las del tema: el cristal que cuesta más
 * de lo que debe (`css-cristal.mjs`).
 */

import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { glassMistakes } from './css-cristal.mjs';
// Mismo predicado que la regla de ESLint para .tsx/.ts: una definición, dos
// lectores. Ver el docblock de `eslint/color-literal.js`.
import { looksLikeColor } from './eslint/color-literal.js';

/** Las paletas de canvas de la regla 4: literales a propósito. */
const CANVAS_PALETTE_PROP = /^--(?:au|pr|pl|vt|an)-/i;

/** Donde los colores SÍ viven: es la excepción que hace verdadera a la regla. */
const TOKENS = ['packages/ui/src/theme/', 'apps/web/src/estilo/tokens.css'];

/** Borra comentarios conservando los saltos, para no mover los números de línea. */
function stripComments(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));
}

function lineOf(text, index) {
  let line = 1;
  for (let i = 0; i < index; i++) if (text[i] === '\n') line++;
  return line;
}

const files = execSync('git ls-files "packages/ui/src/**/*.css" "apps/web/src/**/*.css"')
  .toString()
  .trim()
  .split('\n')
  .filter(Boolean);

let violations = 0;
let glass = 0;
for (const rel of files) {
  const text = stripComments(readFileSync(rel, 'utf8'));
  for (const { index, why } of glassMistakes(text)) {
    glass++;
    console.error(`${rel}:${lineOf(text, index)}  ${why}`);
  }
  if (TOKENS.some((t) => rel.startsWith(t))) continue;
  const declRe = /(--[\w-]+|[a-zA-Z-]+)\s*:\s*([^;{}]+);/g;
  let m;
  while ((m = declRe.exec(text))) {
    const [, prop, value] = m;
    if (CANVAS_PALETTE_PROP.test(prop)) continue;
    if (looksLikeColor(value)) {
      violations++;
      console.error(`${rel}:${lineOf(text, m.index)}  ${prop}: ${value.trim()}`);
    }
  }
}

if (violations) {
  console.error(
    `\n${violations} color(es) hardcodeado(s) fuera de ${TOKENS.join(' y ')} (regla dura 4 de CLAUDE.md).\n` +
      'Si el color no tiene token, el arreglo es crear el token — no un `var(--x, #hex)` con fallback.',
  );
}
if (violations || glass) process.exit(1);
console.log(`lint:css — ${files.length} archivos, ningún color fuera de los tokens`);

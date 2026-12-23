/**
 * Dos descuidos con el cristal que no se ven, solo se pagan. Los mira `npm run lint:css`.
 *
 * - `corner-shape` en una regla que desenfoca: el recorte deja de ser una esquina
 *   redonda, que la gráfica hace gratis, y el desenfoque pasa a costar de 3 a 9 veces
 *   más (medido en docs/AUDIT/2026-12-23/08-ios-referencia.md §6.4).
 * - `backdrop-filter: url(…)`: un filtro SVG en cada fotograma, por la CPU.
 *
 * Mira regla a regla. Que las junten dos reglas distintas sobre el mismo elemento lo
 * vigila `packages/ui/test/glass-contrast.test.ts`, que sí sabe quién gana.
 */

/** @param {string} css Sin comentarios. @returns {{ index: number, why: string }[]} */
export function glassMistakes(css) {
  const found = [];
  for (const rule of css.matchAll(/[^{}]*\{([^{}]*)\}/g)) {
    const value = (name) => new RegExp(`(?:^|[;\\s])${name}\\s*:\\s*([^;]+)`).exec(rule[1])?.[1].trim();
    const blur = value('(?:-webkit-)?backdrop-filter');
    if (!blur || blur === 'none') continue;
    const index = rule.index + rule[0].search(/\S/);
    const corner = value('corner-shape');
    if (corner && corner !== 'round') found.push({ index, why: 'desenfoque y curva continua en la misma regla: con cristal, la esquina va redonda' });
    if (/\burl\(/.test(blur)) found.push({ index, why: '`backdrop-filter` con `url()`: un filtro SVG en cada fotograma' });
  }
  return found;
}

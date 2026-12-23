/**
 * Los estados de una pieza, puestos a la vista sin tocarla.
 *
 * «Encima», «pulsado» y «con foco» solo existen con el ratón o el teclado delante. Para
 * verlos todos a la vez, cada regla que los menciona se copia detrás de sí misma, en su
 * misma capa, preguntando por `data-ver` en vez de por el estado. Lo que se enseña es el
 * CSS de verdad: si una pieza no tiene su «pulsado», aquí tampoco sale.
 */

const FORCED: readonly [RegExp, string][] = [
  [/:hover/g, "[data-ver~='encima']"],
  [/:active/g, "[data-ver~='pulsado']"],
  [/:focus-visible|:focus(?![-\w])/g, "[data-ver~='foco']"],
];

/** El selector que ve el estado forzado, o el mismo si no menciona ninguno. */
export function forcedSelector(selector: string): string {
  return FORCED.reduce((s, [state, mark]) => s.replace(state, mark), selector);
}

/** Copia las reglas con estado de todas las hojas del documento. */
export function mirrorStates(doc: Document): void {
  const walk = (owner: CSSStyleSheet | CSSGroupingRule): void => {
    for (let i = 0; i < owner.cssRules.length; i++) {
      const rule = owner.cssRules[i]!;
      if (rule instanceof CSSStyleRule) {
        const forced = forcedSelector(rule.selectorText);
        // Detrás de un pseudoelemento no cabe un atributo: las barras de desplazamiento se quedan sin copia.
        if (forced === rule.selectorText || /::[\w-]+(\([^)]*\))?\[/.test(forced)) continue;
        // Justo detrás: a igual peso, gana como ganaba el original.
        owner.insertRule(rule.cssText.replace(rule.selectorText, forced), ++i);
      } else if (rule instanceof CSSGroupingRule) walk(rule);
    }
  };
  for (const sheet of doc.styleSheets) walk(sheet);
}

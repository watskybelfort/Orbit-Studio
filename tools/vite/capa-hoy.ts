import type { AtRule, ChildNode, Plugin } from 'postcss';

/**
 * Mete en `@layer hoy` el CSS que no dice en qué capa vive.
 *
 * `packages/ui/src/theme/v4.css` ordena las capas: `hoy`, `kit`, `modulo`. Así una
 * pieza nueva gana a todo lo anterior con un selector corto, sin pelear contra
 * los `html[data-style='soft']` de `theme/suave/`. Para eso no puede quedar nada
 * de antes fuera, porque lo que va sin capa gana a las tres.
 *
 * Mira regla a regla y no archivo a archivo: un módulo a medio pasar, con lo de
 * hoy y su `@layer modulo { … }`, se reparte bien. La única hoja que se queda
 * como está es la que declara el orden: sus tokens van sin capa a propósito.
 *
 * Se borra cuando la capa `hoy` quede vacía.
 */
export const capaHoy = (): Plugin => ({
  postcssPlugin: 'orbit-capa-hoy',
  Once(root, { AtRule }) {
    const isLayer = (node: ChildNode): node is AtRule => node.type === 'atrule' && node.name === 'layer';
    if (root.some((node) => isLayer(node) && !node.nodes)) return;
    let hoy: AtRule | null = null;
    root.each((node) => {
      if (isLayer(node)) {
        hoy = null;
        return;
      }
      if (!hoy) {
        if (node.type === 'comment') return;
        hoy = new AtRule({ name: 'layer', params: 'hoy' });
        node.before(hoy);
      }
      hoy.append(node);
    });
  },
});

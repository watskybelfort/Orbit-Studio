/**
 * Los estilos de una ventana suelta: los de la principal, y al día.
 *
 * La hija nace en `about:blank`, sin ninguna hoja. Copiarlas UNA vez al abrirla
 * no basta: el CSS de un panel viaja con su código, que se pide después, y solo
 * llegaba a la principal. Al reabrir Orbit con «Separar stems» fuera, 20 de sus
 * 22 clases salían sin estilo (MEN-09).
 */

const SHEETS = 'style, link[rel="stylesheet"]';

/** Lo más que se espera a que carguen las hojas antes de enseñar el editor. */
const MAX_WAIT_MS = 1000;

export interface StyleMirror {
  /** Cuando ya se aplican las hojas copiadas hasta ahora. Una que no llega no lo bloquea. */
  ready(): Promise<void>;
  /** Deja de seguir a la principal. */
  stop(): void;
}

export function mirrorStyles(from: Document, into: Document): StyleMirror {
  // Sin URL propia, `about:blank` no resuelve ninguna ruta relativa: ni el
  // `href` de un <link> ni el `url()` de una fuente dentro de un <style>.
  const base = into.createElement('base');
  base.href = from.baseURI;
  into.head.appendChild(base);

  const copies = new Map<Element, HTMLElement>();
  const loading: Promise<void>[] = [];

  const copyOf = (node: HTMLElement): HTMLElement => {
    const copy = node.cloneNode(true) as HTMLElement;
    if (node.tagName === 'LINK') {
      // El `.href` del original ya está resuelto; el atributo puede ser relativo.
      (copy as HTMLLinkElement).href = (node as HTMLLinkElement).href;
      loading.push(
        new Promise((done) => {
          copy.addEventListener('load', () => done(), { once: true });
          copy.addEventListener('error', () => done(), { once: true });
        }),
      );
    }
    return copy;
  };

  // En el mismo orden que allí: entre dos reglas iguales gana la última. Las
  // que ya están no se mueven, que sacar un <link> y volverlo a poner lo recarga.
  const sync = (): void => {
    const originals = [...from.head.querySelectorAll<HTMLElement>(SHEETS)];
    for (const [node, copy] of copies) {
      if (originals.includes(node as HTMLElement)) continue;
      copy.remove();
      copies.delete(node);
    }
    let previous: HTMLElement = base;
    for (const node of originals) {
      let copy = copies.get(node);
      if (!copy) {
        copy = copyOf(node);
        copies.set(node, copy);
      } else if (node.tagName === 'STYLE' && copy.textContent !== node.textContent) {
        copy.textContent = node.textContent; // recarga en caliente, en desarrollo
      }
      if (previous.nextSibling !== copy) into.head.insertBefore(copy, previous.nextSibling);
      previous = copy;
    }
  };
  sync();

  const observer = new MutationObserver(sync);
  observer.observe(from.head, { childList: true, subtree: true, characterData: true });

  return {
    ready: async () => {
      if (loading.length === 0) return;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const limit = new Promise<void>((done) => {
        timer = setTimeout(done, MAX_WAIT_MS);
      });
      await Promise.race([Promise.all(loading), limit]);
      clearTimeout(timer);
    },
    stop: () => observer.disconnect(),
  };
}

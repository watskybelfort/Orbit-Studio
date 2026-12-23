// Qué vale cada token de un tema, leído de sus hojas CSS.
//
// Una cascada pequeña: solo mira las reglas que apuntan a la raíz (`:root`,
// `html`, `[data-theme='light']`, `:not([data-style='classic'])`…). Lo demás no
// define tokens, y se salta. Manda lo mismo que en el navegador: primero lo que
// va sin capa, luego la especificidad y, a igualdad, lo que va detrás.
import { leerColor } from './color.mjs';

/** Los bloques de una hoja, sin comentarios: [lo de antes de la llave, lo de dentro]. */
function* bloques(css) {
  const texto = css.replace(/\/\*[\s\S]*?\*\//g, '');
  let i = 0;
  while (i < texto.length) {
    const abre = texto.indexOf('{', i);
    if (abre < 0) return;
    let hondo = 1;
    let j = abre + 1;
    while (hondo && j < texto.length) {
      if (texto[j] === '{') hondo++;
      if (texto[j] === '}') hondo--;
      j++;
    }
    // Antes de la llave puede haber sentencias sueltas (`@import …;`).
    const cabeza = texto.slice(i, abre).split(';').at(-1).trim();
    const dentro = texto.slice(abre + 1, j - 1).trim();
    if (cabeza.startsWith('@layer')) yield* bloques(dentro);
    else yield [cabeza, dentro];
    i = j;
  }
}

/** Los `@supports` de una hoja, tal cual: la web los necesita y no son de ningún tema. */
export const supports = (css) => [...bloques(css)].filter(([c]) => c.startsWith('@supports')).map(([c, d]) => `${c} { ${d.replace(/\s+/g, ' ')} }`);

/** Especificidad de un selector si apunta a la raíz con esos atributos; si no, `null`. */
function acierta(selector, atributos) {
  let resto = selector.trim();
  let peso = 0;
  const quitar = (re) => {
    const m = re.exec(resto);
    if (m) resto = resto.slice(m[0].length);
    return m;
  };
  while (resto) {
    if (quitar(/^html/)) peso += 1;
    else if (quitar(/^:root/)) peso += 10;
    else {
      const m = quitar(/^(:not\()?\[([\w-]+)=['"]?([\w-]+)['"]?\]\)?/);
      if (!m) return null;
      if ((atributos[m[2]] === m[3]) === Boolean(m[1])) return null;
      peso += 10;
    }
  }
  return peso;
}

/**
 * Los tokens de un tema, con las hojas en el orden en que las carga la app.
 * Devuelve cómo leerlos: el texto tal cual y el color ya calculado.
 */
export function leerTema(hojas, { tema = 'dark', estilo = 'soft' } = {}) {
  const atributos = { 'data-theme': tema, 'data-style': estilo };
  const valores = new Map();
  for (const css of hojas) {
    // La hoja que ordena las capas se queda fuera de ellas y les gana (tools/vite/capa-hoy.ts).
    const sinCapa = /^\s*@layer[^{;]+;/m.test(css) ? 1000 : 0;
    for (const [cabeza, dentro] of bloques(css)) {
      const pesos = cabeza.split(',').map((s) => acierta(s, atributos)).filter((p) => p !== null);
      if (!pesos.length) continue;
      const peso = sinCapa + Math.max(...pesos);
      for (const [, nombre, texto] of dentro.matchAll(/(--[\w-]+)\s*:\s*([^;]+?)\s*(?:;|$)/g)) {
        if (peso >= (valores.get(nombre)?.peso ?? 0)) valores.set(nombre, { texto: texto.replace(/\s+/g, ' '), peso });
      }
    }
  }

  const texto = (nombre) => {
    const v = valores.get(nombre);
    if (!v) throw new Error(`el tema «${tema}» no tiene ${nombre}`);
    return v.texto;
  };
  const abrir = (t, vistos = []) =>
    t.replace(/var\((--[\w-]+)\)/g, (_, nombre) => {
      if (vistos.includes(nombre)) throw new Error(`${nombre} se define a sí mismo`);
      return abrir(texto(nombre), [...vistos, nombre]);
    });
  return {
    nombres: () => [...valores.keys()],
    texto,
    esColor: (nombre) => /^(#[0-9a-f]{3,8}$|transparent$|(rgba?|oklch|color-mix)\()/i.test(abrir(texto(nombre))),
    color: (nombre) => leerColor(abrir(texto(nombre))),
  };
}

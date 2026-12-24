/**
 * Cómo se aprieta la interfaz cuando la ventana es pequeña (C-18 del crítico).
 *
 * A 1280×720 la barra superior ocupaba cuatro filas (~245 px de 720), cabían
 * dos pistas en la Playlist y el Mixer cortaba los faders. Lo agravaba la
 * escala automática: en una pantalla de 3440 px la interfaz arranca al 115 %
 * (C-19), y esa escala se aplicaba igual a una ventana de 1280×720 —a 115 %
 * esa ventana es, para el layout, una de 1113×626—.
 *
 * Aquí viven, en un solo sitio y sin DOM, las dos reglas:
 *
 * 1. **La escala automática no agranda una ventana pequeña.** La escala de
 *    partida que propone la pantalla (`suggestedUiScale`) se recorta para que
 *    al layout le queden al menos `SCALE_UP_MIN_LAYOUT` px (1600×900, lo que
 *    cabe holgado con la barra en una fila y el Mixer entero). Nunca baja de
 *    100 %: encoger es decisión del usuario (Ajustes → Tamaño de interfaz), y
 *    si el usuario eligió escala, manda la suya y esto no se aplica.
 *
 * 2. **Qué colapsa la barra de editores a qué ancho** (`NAV_BREAKPOINTS`, en
 *    px de layout del contenedor de la barra, el `@container
 *    studio-navigation` de `studio-navigation.css` y `theme/suave`; el test
 *    comprueba que el CSS dice estos mismos números):
 *    - `≤ 1400`: fuera las teclas (F5…) y los iconos de los editores.
 *    - `≤ 1250`: la búsqueda se queda en la lupa (sin «Buscar acciones»).
 *    - `≤ 1150`: las utilidades (Navegador, Claude, Ajustes, Guía) se
 *      quedan en su icono, con el nombre en el tooltip, y «Más herramientas»
 *      en «Más» (solo en el acabado suave: el clásico no pinta esos iconos).
 *    - `≤ 1050`: fuera la tecla de la búsqueda.
 *
 *    Medido en la app (px de layout): editores 750 + utilidades 606 + huecos
 *    ≈ 1390, así que a 1280 la barra se partía en dos filas. Sin teclas ni
 *    iconos los editores bajan a ≈ 525 y caben en una fila a 1280 (100 %);
 *    a 1113 (1280 al 115 %, si el usuario lo elige) caben con la lupa sola y
 *    las utilidades en icono. Los menús y el transporte van en la otra fila:
 *    el menú «≡» recoge los siete menús (ver `toolbar-fit.ts`).
 */

import { clampUiScale, UI_SCALE_DEFAULT } from '../theme/ui-scale';

/** Tamaño de la ventana en px CSS sin la escala de la interfaz (los «de verdad»). */
export interface WindowSize {
  width: number;
  height: number;
}

/** Lo mínimo que debe quedarle al layout para que la escala automática agrande. */
export const SCALE_UP_MIN_LAYOUT: Readonly<WindowSize> = { width: 1600, height: 900 };

/** Escala máxima que admite la ventana sin quedarse sin sitio (≥ 100 %, pasos de 5 %). */
export function windowScaleCap(win: WindowSize | null): number {
  if (!win || !(win.width > 0) || !(win.height > 0)) return Number.POSITIVE_INFINITY;
  const ratio = Math.min(win.width / SCALE_UP_MIN_LAYOUT.width, win.height / SCALE_UP_MIN_LAYOUT.height);
  // Hacia abajo: un 1,149 no puede redondear a 1,15 y dejar al layout sin su mínimo.
  return Math.max(UI_SCALE_DEFAULT, Math.floor(ratio * 20 + 1e-9) / 20);
}

/**
 * Escala automática (la que se usa mientras el usuario no elige): la que
 * propone la pantalla, recortada por la que admite la ventana.
 */
export function autoUiScale(suggested: number, win: WindowSize | null): number {
  return clampUiScale(Math.max(UI_SCALE_DEFAULT, Math.min(suggested, windowScaleCap(win))));
}

/**
 * Lo que se encoge en la barra de dos filas (`TopBar`), por su ancho en px de layout.
 * Los mismos números están en `topbar.css`, y la prueba los compara.
 */
export const BAR_BREAKPOINTS = {
  /** La búsqueda, solo lupa. */
  search: 1720,
  /** La tonalidad, acortada, y los separadores más juntos. */
  key: 1560,
  /** Los editores, solo icono; la tonalidad, en el cuadro del tempo. */
  editors: 1436,
  /** Exportar, solo icono. */
  export: 1280,
  /** El compás, también en el cuadro. */
  signature: 1160,
  /** Los menús, en «≡». */
  menus: 1040,
  /** La Guía y el modo enfoque, solo en sus menús. */
  tight: 960,
} as const;

/** Umbrales de la barra de editores (px de layout del contenedor). */
export const NAV_BREAKPOINTS = {
  /** Sin teclas ni iconos en los editores. */
  editorsBare: 1400,
  /** La búsqueda, solo lupa. */
  searchIcon: 1250,
  /** Sin la tecla de la búsqueda. */
  searchNoKey: 1050,
  /** Utilidades solo con icono; «Más herramientas» → «Más». */
  utilitiesIcons: 1150,
} as const;

export type NavCollapse = keyof typeof NAV_BREAKPOINTS;

/** Qué está colapsado a un ancho dado (lo mismo que hacen las container queries). */
export function navCollapsed(width: number): Record<NavCollapse, boolean> {
  return {
    editorsBare: width <= NAV_BREAKPOINTS.editorsBare,
    searchIcon: width <= NAV_BREAKPOINTS.searchIcon,
    searchNoKey: width <= NAV_BREAKPOINTS.searchNoKey,
    utilitiesIcons: width <= NAV_BREAKPOINTS.utilitiesIcons,
  };
}

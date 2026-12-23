/**
 * El logo, desde que la ventana existe.
 *
 * Hasta que la página carga y pinta pasa de medio segundo a varios. Electron puede
 * enseñar una imagen nativa sin esperarla, así que la ventana sale ya, con su logo.
 *
 * La imagen va DEBAJO de la página, que mientras tanto es transparente. Encima no
 * sirve: en cuanto empieza la carga, la página la tapa aunque no haya pintado nada.
 * Lo primero que pinta la página es el mismo logo, en el mismo sitio y sobre el mismo
 * fondo (`renderer/index.html`): al quitar este no se nota.
 */

import { ImageView, nativeImage, type BrowserWindow } from 'electron';
import { join } from 'node:path';
import { WINDOW_BG } from './window-bg';

/**
 * El logo se centra en la ventana medida de 8 en 8. Así cae en un píxel entero con
 * cualquier escala de Windows, y no se mueve con los 2 px que Windows da un poco después
 * de maximizar. La página hace la misma cuenta con el mismo tamaño (`renderer/index.html`).
 */
const snap = (size: number): number => Math.floor((size + 3.5) / 8) * 8;

/** Pone el logo en el centro de la ventana. Devuelve cómo quitarlo; el fondo lo repone quien llama. */
export function showBootLogo(win: BrowserWindow, scheme: 'dark' | 'light'): () => void {
  const view = new ImageView(); // centra la imagen ella sola
  const png = scheme === 'light' ? 'portada-claro.png' : 'portada.png';
  view.setImage(nativeImage.createFromPath(join(__dirname, '../../resources', png))); // coge sola @1.25x, @1.5x o @2x
  view.setBackgroundColor(WINDOW_BG.soft[scheme]);
  const page = win.contentView;
  const fill = (): void => {
    const { width, height } = page.getBounds();
    view.setBounds({ x: -8, y: -8, width: snap(width) + 16, height: snap(height) + 16 }); // 8 de más por lado: sin rendijas
  };
  fill();
  page.on('bounds-changed', fill);
  page.addChildView(view);
  win.setBackgroundColor('#00000000');
  return () => {
    if (win.isDestroyed()) return;
    page.off('bounds-changed', fill);
    page.removeChildView(view);
  };
}

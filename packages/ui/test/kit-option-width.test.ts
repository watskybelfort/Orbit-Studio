/**
 * El botón de un selector mide lo que su opción más larga: si midiera la elegida, la
 * barra se movería cada vez que eliges otra. Los anchos de verdad se midieron en la app
 * con la letra de la interfaz (Inter 500, 13 px); aquí se comprueba que la cuenta no se
 * queda corta, que es lo que haría saltar el botón, ni se pasa de largo.
 */
import { describe, expect, it } from 'vitest';
import { MAX_CH, widestLabel } from '../src/kit/option-width';

/** Etiqueta → lo que mide de verdad, en `ch`. */
const MEASURED: [string, number][] = [
  ['Menor natural', 10.31], ['Menor armónica', 12.11], ['Micro del sistema', 12.99], ['Interfaz USB 1-2', 11.93],
  ['Trap', 3.35], ['Reggaetón', 7.97], ['Boom bap', 7.48], ['Techno', 5.49], ['44,1 kHz', 6.24], ['48 kHz', 5.29],
  ['WAV de 24 bits', 11.27], ['MP3 de 320 kbps', 13.01], ['Todos los canales', 13.24], ['Canal 10', 6.26],
  ['Sin cuantizar', 9.61], ['1/16', 2.82], ['1/16 tresillo', 8.15], ['Teclado del PC', 11.05],
  ['Focusrite USB Audio', 15.15], ['Automático', 8.47], ['Español', 5.87], ['English', 5.36], ['Mezcla', 5.3],
  ['Inter (de fábrica)', 12.33], ['Segoe UI', 6.69], ['2 compases', 9],
];

describe('ancho de un selector', () => {
  it.each(MEASURED)('«%s» cabe, y sobra menos de un 15 %%', (label, real) => {
    const width = widestLabel([label]);
    expect(width).toBeGreaterThanOrEqual(real);
    expect(width).toBeLessThan(real * 1.15 + 0.3);
  });

  it('manda la más larga, esté elegida o no', () => {
    expect(widestLabel(['Trap', 'Reggaetón', 'Techno'])).toBe(widestLabel(['Reggaetón']));
  });

  it('un nombre sin fin no se lleva la barra entera, y una lista vacía no rompe la cuenta', () => {
    expect(widestLabel(['Micrófono de la cámara web integrada (Realtek High Definition)'])).toBe(MAX_CH);
    expect(widestLabel([])).toBe(1);
  });
});

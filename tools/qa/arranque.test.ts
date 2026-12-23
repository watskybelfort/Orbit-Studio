/**
 * Las cuentas del medidor de arranque. Abrir la app de verdad se hace a mano
 * (`node tools/qa/arranque.mjs`): aquí solo lo que puede dar un aviso falso, o
 * callarse uno de verdad.
 */

import { describe, expect, it } from 'vitest';
// @ts-expect-error -- guion .mjs sin tipos
import { compara, marcasDelRegistro, mediana, resumen } from './arranque.mjs';

const linea = (hora: string, texto: string): string => `2026-01-02T03:04:${hora}Z ${texto}`;

describe('el registro del main', () => {
  const uno = [
    linea('05.000', 'INFO [main] arranca Orbit 4.0.0 (Electron 45.8.2)'),
    linea('05.600', 'INFO [main] ventana lista'),
    linea('06.000', 'ERROR [renderer] render-process-gone crashed -1'),
  ];
  const otro = [
    linea('20.000', 'INFO [main] arranca Orbit 4.0.0 (Electron 45.8.2)'),
    linea('20.450', 'INFO [main] ventana lista'),
  ];

  it('lee el último arranque, no el primero ni una mezcla', () => {
    const m = marcasDelRegistro([...uno, ...otro].join('\n'));
    expect(m.ventana - m.electron).toBe(450);
    expect(m.caida).toBe(false);
  });

  it('dice si la página de ese arranque se cayó', () => {
    expect(marcasDelRegistro([...otro, ...uno].join('\n')).caida).toBe(true);
  });

  it('un registro muy largo no le hace perder el arranque', () => {
    const ruido = Array.from({ length: 500 }, () => linea('21.000', 'WARN [renderer] algo'));
    const m = marcasDelRegistro([...uno, ...otro, ...ruido].join('\n'));
    expect(m.ventana - m.electron).toBe(450);
  });
});

describe('las medidas', () => {
  it('la mediana ignora un arranque desgraciado', () => {
    expect(mediana([1, 1, 1, 9, 1])).toBe(1);
    expect(mediana([1, 2, 3, 4])).toBe(2.5);
    expect(resumen([{ lista: 1, trabajo: 5 }, { lista: 3, trabajo: 1 }, { lista: 2, trabajo: 2 }])).toEqual({ lista: 2, trabajo: 2 });
  });

  it('avisa si abrir cuesta bastante más, y no por lo que baila', () => {
    expect(compara({ trabajo: 2.0 }, { trabajo: 1.6 }).peor).toBe(true);
    expect(compara({ trabajo: 1.7 }, { trabajo: 1.6 }).peor).toBe(false);
  });

  it('solo guarda la medida si mejora: una peor no borra la buena', () => {
    expect(compara({ trabajo: 1.7 }, { trabajo: 1.6 }).guarda).toBe(false);
    expect(compara({ trabajo: 1.5 }, { trabajo: 1.6 }).guarda).toBe(true);
    expect(compara({ trabajo: 1.5 }, null).guarda).toBe(true);
  });
});

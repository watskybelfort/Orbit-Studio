/**
 * La comparación del golden con su línea base, compartida por los dos bancos: los
 * proyectos construidos (`golden.test.ts`) y los guardados (`corpus-*.test.ts`).
 */

import { expect } from 'vitest';
import { compare, explain, METRIC_TOLERANCE_DB, type Fingerprint } from './fingerprint';
import { isBitExactVerified, unverifiedArchWarning } from './platform';

export function expectSameSound(name: string, covers: string, expected: Fingerprint | undefined, actual: Fingerprint): void {
  expect(expected, `sin línea base para "${name}"`).toBeDefined();
  const cmp = compare(expected!, actual);

  // Se comprueban las MÉTRICAS primero a propósito. Las dos fallan a la
  // vez cuando cambia el sonido, y en ese caso lo que hay que leer es
  // "el grave subió 3 dB en la ventana 4", no "el sha256 cambió". Vitest
  // corta en la primera aserción que falla, así que el orden decide qué
  // mensaje llega a la persona.
  //
  // Y el informe va en el MENSAJE de la aserción, no dentro del valor
  // comparado: metido en un objeto, vitest lo esconde tras un "1 matching
  // property omitted from actual" y el diff que costó calcular no lo ve
  // nadie. Comprobado — la primera versión de este test lo hacía así.
  expect(
    cmp.metricDiffs.length,
    `medidas fuera de la tolerancia de ${METRIC_TOLERANCE_DB} dB\n` + explain(name, covers, cmp),
  ).toBe(0);

  expect(actual.samples, `${name}: el render cambió de largo`).toBe(expected!.samples);

  expect(
    actual.hash,
    `${name}: el hash cambió aunque el sonido medido es el mismo.\n` +
      explain(name, covers, cmp) +
      (isBitExactVerified() ? '' : `\n\n${unverifiedArchWarning()}`),
  ).toBe(expected!.hash);
}

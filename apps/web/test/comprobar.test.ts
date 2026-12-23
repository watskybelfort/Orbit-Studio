/** `web:check` solo se fía de lo que viaja: un fallo grave en el servidor de colaboración no es de la página, y uno en ella sí la para. */

import { expect, it } from 'vitest';
import { paqueteDe, repartir } from '../herramientas/comprobar.mjs';

it('saca el paquete de la ruta de un módulo', () => {
  expect(paqueteDe('C:\\repo\\node_modules\\nanoid\\index.browser.js')).toBe('nanoid');
  expect(paqueteDe('/repo/node_modules/a/node_modules/@casa/b/x.js?commonjs')).toBe('@casa/b');
  expect(paqueteDe('/repo/packages/core/src/index.ts')).toBeNull();
});

it('para por lo grave que viaja en la página, y avisa de lo demás', () => {
  const f = (name: string, severity: string) => ({ name, severity, range: '*' });
  const { suyas, ajenas } = repartir({ a: f('nanoid', 'high'), b: f('ws', 'critical'), c: f('react', 'moderate') }, new Set(['nanoid', 'react']));
  expect(suyas.map((v) => v.name)).toEqual(['nanoid']);
  expect(ajenas.map((v) => v.name)).toEqual(['ws']);
});

import { describe, expect, it } from 'vitest';
import { createQuitOrder } from '../src/main/quit-order';

/** Una app de mentira: `quit()` vuelve a pasar por `before-quit`, como la de Electron. */
function fakeApp(onClose: 'closes' | 'asks') {
  const log: string[] = [];
  let alive = true;
  const finish = () => {
    alive = false;
    log.push('principal cerrada');
    order.mainClosed();
  };
  const quit = () => {
    let stopped = false;
    order.asked({ preventDefault: () => { stopped = true; } });
    if (!stopped) log.push('fuera');
  };
  const order = createQuitOrder({
    mainAlive: () => alive,
    closeMain: () => (onClose === 'closes' ? finish() : log.push('pregunta')),
    quit,
  });
  return { log, order, quit, finish };
}

describe('salir de Orbit', () => {
  it('cierra la principal y después sale', () => {
    const app = fakeApp('closes');
    app.quit();
    expect(app.log).toEqual(['principal cerrada', 'fuera']);
  });

  it('si pregunta por los cambios, sale al contestar', () => {
    const app = fakeApp('asks');
    app.quit();
    expect(app.log).toEqual(['pregunta']);
    app.finish();
    expect(app.log).toEqual(['pregunta', 'principal cerrada', 'fuera']);
  });

  it('si se cancela, cerrar la ventana más tarde no sale (en Mac la app sigue)', () => {
    const app = fakeApp('asks');
    app.quit();
    app.order.stayed();
    app.finish();
    expect(app.log).toEqual(['pregunta', 'principal cerrada']);
  });

  it('sin ventana principal no estorba', () => {
    const app = fakeApp('closes');
    app.finish();
    app.quit();
    expect(app.log).toEqual(['principal cerrada', 'fuera']);
  });
});

/**
 * «Haz esto en la siguiente tarea» para el trabajo a trozos del hilo de la UI
 * (planes de stretch, IR del Convolver), SIN el estrangulado de los
 * temporizadores de una página oculta (00-H6, auditoría 2026-12-17).
 *
 * Con la ventana minimizada, Chromium deja que los `setTimeout` encadenados
 * corran como mucho una vez por segundo (y tras cinco minutos, una vez por
 * minuto). El planificador de stretch se reprogramaba con `setTimeout(run, 0)`
 * tras cada trozo de 6 ms: minimizado calculaba ~6 ms por segundo, y un cambio
 * de tempo hecho por Claude con la ventana oculta dejaba al kernel en el
 * cálculo en línea —el coste de la v3.21— todo lo que tardara. El switch
 * `disable-renderer-backgrounding` de Electron mantiene la prioridad del
 * proceso, pero no toca ese estrangulado.
 *
 * Un mensaje a uno mismo por un `MessageChannel` es una tarea normal de la
 * cola de eventos: no es un temporizador y no se estrangula. Donde no hay
 * `MessageChannel` (algún entorno de pruebas viejo) se cae a `setTimeout`.
 */

type Run = () => void;

let channel: MessageChannel | null = null;
const queue: Run[] = [];

function flushOne(): void {
  const run = queue.shift();
  // Una tarea por mensaje, como `setTimeout(run, 0)`: entre trozo y trozo el
  // hilo de la UI puede pintar y atender eventos.
  if (run) run();
}

/** Programa `run` para la siguiente tarea del hilo, sin estrangular minimizado. */
export function scheduleUnthrottled(run: Run): void {
  if (typeof MessageChannel === 'undefined') {
    setTimeout(run, 0);
    return;
  }
  if (!channel) {
    channel = new MessageChannel();
    channel.port1.onmessage = flushOne;
    // En Node, un puerto con escucha mantiene vivo el proceso: que no lo haga.
    (channel.port1 as { unref?: () => void }).unref?.();
    (channel.port2 as { unref?: () => void }).unref?.();
  }
  queue.push(run);
  channel.port2.postMessage(null);
}

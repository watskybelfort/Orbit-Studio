/**
 * Cola de UNA tarea a la vez, para las tools del puente.
 *
 * El executor y el renderer asumen un proyecto estable durante una llamada:
 * dos `generate_pack` en paralelo elegían el mismo slug y el segundo pisaba al
 * primero, y `load_sample` se atribuía los canales que había creado otra
 * llamada. El protocolo MCP permite paralelismo, y lo normal es tener varias
 * sesiones de Claude Code abiertas sobre el mismo Orbit, así que la
 * serialización tiene que ser de TODO el puente, no de cada conexión.
 *
 * La usan los dos extremos: el host WS del main (una cola para todas las
 * conexiones) y el renderer (`state/claude.ts`), que es quien sabe cuándo ha
 * terminado DE VERDAD una tool —el main da una llamada por perdida a los 60 s
 * y avanza su cola, pero la tool sigue viva en el renderer—.
 *
 * Una tarea que falla no rompe la cola: la siguiente arranca igual. Pura y sin
 * dependencias (browser-safe y Node).
 */
export type SerialQueue = <T>(task: () => Promise<T>) => Promise<T>;

export function createSerialQueue(): SerialQueue {
  let tail: Promise<unknown> = Promise.resolve();
  return <T>(task: () => Promise<T>): Promise<T> => {
    const run = tail.then(task, task);
    // La cola sigue aunque esta tarea falle; el error es de quien la encargó.
    tail = run.catch(() => undefined);
    return run;
  };
}

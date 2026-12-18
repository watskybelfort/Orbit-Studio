/**
 * Cola de una tool a la vez (auditoría 2026-12-17, puente, hallazgo 3).
 */
import { describe, expect, it } from 'vitest';
import { createSerialQueue } from '../src/tool-queue';

const tick = () => new Promise((r) => setTimeout(r, 5));

describe('createSerialQueue', () => {
  it('no deja que dos tareas se solapen y respeta el orden de llegada', async () => {
    const serial = createSerialQueue();
    const log: string[] = [];
    let running = 0;
    let maxRunning = 0;
    const task = (name: string) => async () => {
      running++;
      maxRunning = Math.max(maxRunning, running);
      log.push(`+${name}`);
      await tick();
      log.push(`-${name}`);
      running--;
      return name;
    };
    const results = await Promise.all([serial(task('a')), serial(task('b')), serial(task('c'))]);
    expect(results).toEqual(['a', 'b', 'c']);
    expect(maxRunning).toBe(1);
    expect(log).toEqual(['+a', '-a', '+b', '-b', '+c', '-c']);
  });

  it('una tarea que falla devuelve su error y no corta la cola', async () => {
    const serial = createSerialQueue();
    const failed = serial(() => Promise.reject(new Error('rota')));
    const next = serial(() => Promise.resolve('sigue'));
    await expect(failed).rejects.toThrow('rota');
    await expect(next).resolves.toBe('sigue');
  });
});

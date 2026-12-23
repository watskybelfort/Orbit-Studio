import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ProjectStore, createChannel, type Command } from '@orbit/core';
import {
  isEmptyGesture,
  paintGestureCommand,
  startPaintGesture,
  touchErase,
  touchPaint,
} from '../src/editors/rack/paint-gesture';
import { playStepOf, STEP } from '../src/editors/rack/steps';

const keyOf = () => 36;
const nameOf = (id: string) => (id === 'k' ? 'Kick' : 'Hat');
let n = 0;
const makeId = () => `n${++n}`;

describe('pintar pasos arrastrando = un solo undo (auditoría 03-H2)', () => {
  it('16 celdas cruzadas son UN addNotes', () => {
    let g = startPaintGesture('p');
    for (let i = 0; i < 16; i++) g = touchPaint(g, 'k', i);
    const done = paintGestureCommand(g, keyOf, nameOf, makeId);
    expect(done?.command.type).toBe('addNotes');
    const cmd = done!.command as Extract<Command, { type: 'addNotes' }>;
    expect(cmd.notes.map((x) => x.start)).toEqual(Array.from({ length: 16 }, (_, i) => i * STEP));
    expect(done!.label).toContain('16');
  });

  it('volver a pasar por una celda no la duplica (mismo gesto, misma referencia)', () => {
    const g = touchPaint(startPaintGesture('p'), 'k', 3);
    expect(touchPaint(g, 'k', 3)).toBe(g);
    expect(touchErase(g, 'k', 3, ['x'])).toBe(g);
  });

  it('una celda borrada al empezar no se vuelve a pintar en el mismo gesto', () => {
    const g = touchErase(startPaintGesture('p'), 'k', 0, ['a']);
    expect(touchPaint(g, 'k', 0)).toBe(g);
  });

  it('cruzar dos filas da un batch: sigue siendo un solo paso de undo', () => {
    let g = startPaintGesture('p');
    g = touchPaint(g, 'k', 0);
    g = touchPaint(g, 'h', 0);
    g = touchErase(g, 'h', 4, ['old']);
    const done = paintGestureCommand(g, keyOf, nameOf, makeId);
    expect(done?.command.type).toBe('batch');
  });

  it('un canal que ya no existe se salta; un gesto vacío no despacha', () => {
    expect(isEmptyGesture(startPaintGesture('p'))).toBe(true);
    expect(paintGestureCommand(startPaintGesture('p'), keyOf, nameOf)).toBeNull();
    const g = touchPaint(startPaintGesture('p'), 'gone', 1);
    expect(paintGestureCommand(g, () => null, nameOf)).toBeNull();
  });

  it('contra el store real: pintar 16 y un Ctrl+Z los quita todos', () => {
    const store = new ProjectStore();
    const channel = createChannel('drums', 0);
    store.dispatch({ type: 'addChannel', channel });
    const patternId = store.project.patternOrder[0]!;
    let g = startPaintGesture(patternId);
    for (let i = 0; i < 16; i++) g = touchPaint(g, channel.id, i);
    const done = paintGestureCommand(g, () => 36, () => channel.name)!;
    store.dispatch(done.command, { label: done.label });
    expect(store.project.patterns[patternId]!.notes[channel.id]).toHaveLength(16);
    store.undo();
    expect(store.project.patterns[patternId]!.notes[channel.id] ?? []).toHaveLength(0);
  });
});

describe('el rack no se re-renderiza entero por paso (auditoría 03-H4)', () => {
  it('playStepOf: -1 parado o fuera del modo patrón, el paso sonando si no', () => {
    expect(playStepOf({ playing: false, playMode: 'pattern', positionBeats: 1 }, 4)).toBe(-1);
    expect(playStepOf({ playing: true, playMode: 'song', positionBeats: 1 }, 4)).toBe(-1);
    expect(playStepOf({ playing: true, playMode: 'pattern', positionBeats: 1 }, 4)).toBe(4);
    expect(playStepOf({ playing: true, playMode: 'pattern', positionBeats: 5.3 }, 4)).toBe(5);
    expect(playStepOf({ playing: true, playMode: 'pattern', positionBeats: 1 }, 0)).toBe(-1);
  });

  it('la raíz del rack no lee el paso; lo leen las celdas, la mini-preview y el graph', () => {
    const src = readFileSync(new URL('../src/editors/rack/ChannelRack.tsx', import.meta.url), 'utf8');
    const root = src.slice(src.indexOf('export function ChannelRack()'), src.indexOf('function ChannelRow('));
    expect(root).not.toContain('playStepOf');
    expect(root).not.toMatch(/positionBeats/);
    expect(src).toMatch(/function StepCell[\s\S]*useUiStore\(\(s\) => playStepOf\(s, patternLength\) === index\)/);
    expect(src).toMatch(/function MiniPlayhead[\s\S]*useUiStore\(\(s\) => playStepOf\(s, patternLength\)\)/);
    const graph = readFileSync(new URL('../src/editors/rack/VelocityGraph.tsx', import.meta.url), 'utf8');
    expect(graph).toContain('useUiStore((s) => playStepOf(s, patternLength))');
  });

  it('las celdas ya no despachan cada una su addNotes', () => {
    const src = readFileSync(new URL('../src/editors/rack/ChannelRack.tsx', import.meta.url), 'utf8');
    const row = src.slice(src.indexOf('function ChannelRow('), src.indexOf('function MiniPreview('));
    expect(row).not.toContain("type: 'addNotes'");
    expect(row).not.toContain("type: 'removeNotes'");
    expect(row).toContain("touchStep(channel.id, 'add'");
  });
});

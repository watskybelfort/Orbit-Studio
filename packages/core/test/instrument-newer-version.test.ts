/**
 * Un canal con un instrumento de una versión más nueva: se guarda tal cual, tiene
 * nombre, no tiene perillas y nadie se cae al preguntarle por ellas.
 */

import { describe, expect, it } from 'vitest';
import {
  applyCommand, createChannel, createEmptyProject, describeParamRef, instrumentLabel, instrumentSpecs, isAutomatableParamRef,
  isKnownInstrument, paramRefNorm, paramSpecOf, parseProject, serializeProject, INSTRUMENT_LABELS, INSTRUMENT_PARAMS,
  type InstrumentKind, type ParamRef,
} from '../src/index';

const FUTURE = 'granular-2028';

function fromTheFuture() {
  const project = createEmptyProject('Mañana');
  const channel = { ...createChannel('synth', 0, 'Nubes'), kind: FUTURE as InstrumentKind, params: { grano: 40 } };
  applyCommand(project, { type: 'addChannel', channel });
  return { project, channel };
}

describe('un instrumento que esta versión no conoce', () => {
  it('se guarda y se abre sin perder nada', () => {
    const { project, channel } = fromTheFuture();
    expect(parseProject(serializeProject(project)).channels[channel.id]).toEqual(channel);
  });

  it('tiene nombre, no tiene perillas y se sabe que es desconocido', () => {
    expect(isKnownInstrument(FUTURE)).toBe(false);
    expect(instrumentSpecs(FUTURE)).toEqual([]);
    expect(instrumentLabel(FUTURE)).toBe('Instrumento de una versión más nueva');
  });

  it('una curva puesta sobre él se sigue pudiendo leer y nombrar', () => {
    const { project, channel } = fromTheFuture();
    const ref: ParamRef = { kind: 'channel', channelId: channel.id, param: 'grano' };
    expect(paramSpecOf(ref, project)).toBeUndefined();
    expect(() => [paramRefNorm(ref, project), isAutomatableParamRef(ref, project)]).not.toThrow();
    expect(describeParamRef(ref, project)).toContain('Nubes');
  });

  it('los de esta versión siguen con su nombre y sus perillas', () => {
    for (const kind of Object.keys(INSTRUMENT_PARAMS) as InstrumentKind[]) {
      expect(instrumentSpecs(kind)).toBe(INSTRUMENT_PARAMS[kind]);
      expect(instrumentLabel(kind)).toBe(INSTRUMENT_LABELS[kind]);
    }
  });
});

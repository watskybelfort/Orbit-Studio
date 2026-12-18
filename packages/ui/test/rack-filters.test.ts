import { describe, expect, it } from 'vitest';
import { createChannel, type Channel, type InstrumentKind } from '@orbit/core';
import {
  channelFamily,
  familyFromName,
  libraryCategory,
  matchesChannel,
  matchesKind,
  RACK_FILTERS,
} from '../src/editors/rack/filters';

/**
 * Los filtros del rack clasifican por lo que suena (la categoría de la
 * librería), no por el motor que lo reproduce: un kick y un 808 cargados desde
 * el Browser son `sampler`, y antes salían los dos en «Sampler» con «Drums» y
 * «808/Bajos» a cero (crítico externo C-11).
 */
function ch(kind: InstrumentKind, name: string, sampleId?: string): Channel {
  const c = createChannel(kind, 0, name);
  if (sampleId) c.sampleId = sampleId;
  return c;
}

const samples = {
  'drums/trap/kick-01': { name: 'Kick Trap 01', path: 'factory:drums/trap/kick-01.wav' },
  'drums/trap/clap-01': { name: 'Clap Trap 01', path: 'factory:drums/trap/clap-01.wav' },
  'drums/trap/hat-01': { name: 'Hat Trap 01', path: 'factory:drums/trap/hat-01.wav' },
  '808s/808-C-long': { name: '808 C long', path: 'factory:808s/808-C-long.wav' },
  'pack:808s/warehouse-sub': { name: 'Warehouse Sub', path: 'pack:808s/warehouse-sub.wav' },
  'fx/riser-01': { name: 'Riser 01', path: 'factory:fx/riser-01.wav' },
  'user:abc': { name: 'mi_snare_fuerte.wav', path: 'user:C/samples/mi_snare_fuerte.wav' },
  'user:def': { name: 'textura.wav', path: 'user:C/samples/textura.wav' },
};

describe('filtros del rack por familia de sonido (C-11)', () => {
  it('el kit del crítico: kick, clap, hats y 808 del Browser caen en Drums y 808/Bajos', () => {
    const rack = [
      ch('sampler', 'Kick Trap 01', 'drums/trap/kick-01'),
      ch('sampler', 'Clap Trap 01', 'drums/trap/clap-01'),
      ch('sampler', 'Hat Trap 01', 'drums/trap/hat-01'),
      ch('sampler', '808 C long', '808s/808-C-long'),
    ];
    const count = (id: string) => rack.filter((c) => matchesKind(c, id, samples)).length;
    expect(count('drums')).toBe(3);
    expect(count('bass')).toBe(1);
    expect(count('sampler')).toBe(0);
    expect(count('all')).toBe(4);
  });

  it('la categoría sale del id del sample o de su ruta, con pack: incluido', () => {
    expect(libraryCategory('drums/trap/kick-01')).toBe('drums');
    expect(libraryCategory('pack:808s/warehouse-sub')).toBe('808s');
    expect(libraryCategory(undefined, 'factory:percusion-latina/conga-01.wav')).toBe('percusion-latina');
    expect(libraryCategory('user:abc', 'user:C/samples/x.wav')).toBeNull();
    expect(libraryCategory('recording:take-1')).toBeNull();
  });

  it('lo que no viene de la librería se clasifica por el nombre', () => {
    expect(channelFamily(ch('sampler', 'Sampler', 'user:abc'), samples['user:abc'])).toBe('drums');
    expect(channelFamily(ch('sampler', 'Sampler', 'user:def'), samples['user:def'])).toBe('sampler');
    expect(familyFromName('Bass loop 90')).toBe('bass');
    expect(familyFromName('Vocal chop')).toBe('vox');
    expect(familyFromName('Piano Suave')).toBe('melodic');
    expect(familyFromName('Subtle texture')).toBeNull();
    expect(familyFromName('That thing')).toBeNull();
  });

  it('FX de la librería se quedan en Sampler', () => {
    expect(channelFamily(ch('sampler', 'Riser 01', 'fx/riser-01'), samples['fx/riser-01'])).toBe('sampler');
  });

  it('los instrumentos sintéticos siguen por su motor, Prisma incluido', () => {
    expect(channelFamily(ch('drums', 'Orbit Drums'))).toBe('drums');
    expect(channelFamily(ch('sub808', 'Orbit Sub'))).toBe('bass');
    expect(channelFamily(ch('prisma', 'Prisma'))).toBe('melodic');
    expect(channelFamily(ch('nova', 'Nova'))).toBe('melodic');
    expect(channelFamily(ch('vox', 'Vox'))).toBe('vox');
  });

  it('el buscador se combina con la familia', () => {
    const kick = ch('sampler', 'Kick Trap 01', 'drums/trap/kick-01');
    expect(matchesChannel(kick, 'drums', 'kick', samples)).toBe(true);
    expect(matchesChannel(kick, 'drums', 'clap', samples)).toBe(false);
    expect(matchesChannel(kick, 'bass', 'kick', samples)).toBe(false);
  });

  it('cada filtro (menos Todos) tiene una familia', () => {
    expect(RACK_FILTERS.filter((f) => f.family === null).map((f) => f.id)).toEqual(['all']);
  });
});

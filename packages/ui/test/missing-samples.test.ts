/**
 * Abrir en otro PC un proyecto cuya voz no está: se dice, se marca y se puede
 * recuperar sin recargar. Antes `rehydrateSamples()` devolvía la lista y las
 * cuatro puertas que abren un proyecto la tiraban.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Project, SampleRef } from '@orbit/core';
import { readSource } from './read-source';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetModules();
});

async function rig() {
  vi.resetModules();
  /** Lo que hay en el almacén de «este PC». */
  const disk = new Map<string, ArrayBuffer>();
  const findAudios = vi.fn(async (_refs: unknown): Promise<{ found: { id: string; path: string }[]; different: string[] } | null> => null);
  const read = async (file: string) => {
    const bytes = disk.get(file);
    if (!bytes) throw new Error('no está');
    return bytes;
  };
  vi.stubGlobal('window', {
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    orbit: {
      recording: { read },
      folder: { read: async () => { throw new Error('no es tuya'); } },
      library: { read: async () => new ArrayBuffer(8) },
      settings: { get: async () => ({}), set: async () => undefined },
      project: { findAudios },
    },
  });
  vi.stubGlobal('navigator', {});
  const core = await import('@orbit/core');
  const app = await import('../src/state/app');
  const load = vi.spyOn(app.engine, 'loadSample').mockResolvedValue(undefined as never);
  const missing = await import('../src/state/missing-samples');
  const sounds = await import('../src/browser/sound-actions');
  const toasts = await import('../src/state/toasts');
  const ref = (id: string, path: string): SampleRef => ({ id, name: `Audio ${id}`, path, hash: `h-${id}`, duration: 1 });
  /** Voz grabada, un sonido propio y uno registrado que no usa nadie. */
  const abrir = async () => {
    const project: Project = core.createEmptyProject();
    const track = Object.keys(project.playlistTracks)[0]!;
    for (const s of [ref('voz', 'recording:voz.wav'), ref('kick', 'user:D:/mios/kick.wav'), ref('suelto', 'recording:suelto.wav'), ref('caja', 'factory:caja.wav')]) {
      project.samples[s.id] = s;
    }
    for (const id of ['voz', 'kick', 'caja']) {
      project.clips[`c-${id}`] = { id: `c-${id}`, kind: 'audio', playlistTrackId: track, start: 0, length: 4, muted: false, sampleId: id };
    }
    app.store.replaceProject(project);
    await sounds.rehydrateSamples();
  };
  const avisos = () => toasts.useToasts.getState().toasts;
  const faltan = () => Object.keys(missing.useMissingSamples.getState().refs).sort();
  return { core, app, load, missing, toasts, disk, findAudios, abrir, avisos, faltan };
}

// La primera carga de la app, en frío, cuesta segundos: fuera del cronómetro de la primera prueba.
beforeAll(async () => {
  await import('../src/state/app');
  vi.resetModules();
});

describe('abrir un proyecto cuyos audios no están', () => {
  it('avisa con cuántos y cuáles, y el aviso no se va solo', async () => {
    const r = await rig();
    await r.abrir();
    expect(r.faltan()).toEqual(['kick', 'voz']); // el que nadie usa no asusta
    expect(r.avisos()).toHaveLength(1);
    const [aviso] = r.avisos();
    expect(aviso!.text).toBe('Faltan 2 audios de este proyecto y no van a sonar: Audio voz, Audio kick.');
    expect(aviso!.sticky).toBe(true);
    expect(aviso!.actions.map((a) => a.label)).toEqual(['Buscar carpeta…']);
  });

  it('con todo en su sitio no dice nada', async () => {
    const r = await rig();
    r.disk.set('voz.wav', new ArrayBuffer(8));
    await r.abrir();
    expect(r.faltan()).toEqual(['kick']);
    r.app.store.replaceProject(r.core.createEmptyProject());
    expect(r.faltan()).toEqual([]);
    expect(r.avisos()).toEqual([]); // el aviso era del proyecto anterior
  });

  it('devolver el WAV a su sitio y reabrir también vale', async () => {
    const r = await rig();
    await r.abrir();
    r.disk.set('voz.wav', new ArrayBuffer(8));
    await r.abrir();
    expect(r.faltan()).toEqual(['kick']);
  });
});

describe('«Buscar carpeta…»', () => {
  it('sube al motor lo encontrado, apunta el sonido propio a su copia y retira el aviso', async () => {
    const r = await rig();
    await r.abrir();
    r.load.mockClear();
    r.disk.set('voz.wav', new ArrayBuffer(8));
    r.disk.set('importado-k.wav', new ArrayBuffer(8));
    r.findAudios.mockResolvedValue({ found: [{ id: 'voz', path: 'recording:voz.wav' }, { id: 'kick', path: 'recording:importado-k.wav' }], different: [] });
    r.toasts.runToastAction(r.avisos()[0]!.id);
    await vi.waitFor(() => expect(r.faltan()).toEqual([]));
    expect(r.load.mock.calls.map((c) => c[0]).sort()).toEqual(['kick', 'voz']);
    expect(r.app.store.project.samples['kick']!.path).toBe('recording:importado-k.wav');
    expect(r.avisos().map((t) => t.text)).toEqual(['2 audios recuperados. Ya está todo.']);
    r.app.store.undo();
    expect(r.app.store.project.samples['kick']!.path).toBe('user:D:/mios/kick.wav');
  });

  it('una grabación recuperada no deja el proyecto sin guardar', async () => {
    const r = await rig();
    await r.abrir();
    const version = r.app.store.version;
    r.disk.set('voz.wav', new ArrayBuffer(8));
    r.findAudios.mockResolvedValue({ found: [{ id: 'voz', path: 'recording:voz.wav' }], different: ['kick'] });
    await r.missing.findMissingSamples();
    expect(r.app.store.version).toBe(version);
    expect(r.faltan()).toEqual(['kick']);
    expect(r.avisos().map((t) => t.text)).toEqual([
      'Falta 1 audio de este proyecto y no va a sonar: Audio kick.',
      '1 audio recuperado; falta 1. Hay archivos con el mismo nombre, pero son otro audio.',
    ]);
  });

  it('cancelar o fallar deja el aviso en su sitio', async () => {
    const r = await rig();
    await r.abrir();
    r.toasts.runToastAction(r.avisos()[0]!.id);
    await vi.waitFor(() => expect(r.avisos()).toHaveLength(1));
    r.findAudios.mockRejectedValue(new Error('sin permiso'));
    await r.missing.findMissingSamples();
    expect(r.avisos().map((t) => t.text)).toContain('sin permiso');
    expect(r.faltan()).toEqual(['kick', 'voz']);
  });

  it('si mientras tanto se abrió otro proyecto, no se toca', async () => {
    const r = await rig();
    await r.abrir();
    r.load.mockClear();
    r.disk.set('importado-k.wav', new ArrayBuffer(8));
    r.findAudios.mockImplementation(async () => {
      r.app.store.replaceProject(r.core.createEmptyProject());
      return { found: [{ id: 'kick', path: 'recording:importado-k.wav' }], different: [] };
    });
    await r.missing.findMissingSamples();
    expect(r.load).not.toHaveBeenCalled();
    expect(r.avisos()).toEqual([]);
  });
});

describe('«Guardar con sus audios»', () => {
  it('manda el proyecto tal cual, dice qué lleva y no cambia el archivo abierto', async () => {
    const r = await rig();
    await r.abrir();
    const file = await import('../src/state/project-file');
    const { isDirty } = await import('../src/state/autosave');
    file.useProjectFile.setState({ path: 'C:/temas/Mi tema.orbit' });
    const dirty = isDirty();
    const reveal = vi.fn(async () => undefined);
    const saveWithAudios = vi.fn(async (_json: string, _title: string) => ({ path: 'E:\\usb\\Mi tema (2)\\Mi tema.orbit', audios: 1, missing: ['kick', 'suelto'] }));
    Object.assign(window.orbit!.project, { saveWithAudios });
    Object.assign(window.orbit!, { file: { reveal } });
    await file.saveProjectWithAudios();
    expect(saveWithAudios).toHaveBeenCalledWith(r.core.serializeProject(r.app.store.project), 'Mi tema');
    expect(file.useProjectFile.getState().path).toBe('C:/temas/Mi tema.orbit');
    expect(isDirty()).toBe(dirty);
    const aviso = r.avisos().at(-1)!;
    expect(aviso.text).toBe('Copia lista en la carpeta «Mi tema (2)», con 1 audio. No está en este equipo: Audio kick.');
    r.toasts.runToastAction(aviso.id);
    expect(reveal).toHaveBeenCalledWith('E:\\usb\\Mi tema (2)\\Mi tema.orbit');
  });

  it('cancelar no dice nada y un fallo se cuenta', async () => {
    const r = await rig();
    const file = await import('../src/state/project-file');
    Object.assign(window.orbit!.project, { saveWithAudios: async () => null });
    await file.saveProjectWithAudios();
    expect(r.avisos()).toEqual([]);
    Object.assign(window.orbit!.project, { saveWithAudios: async () => { throw new Error('disco lleno'); } });
    await file.saveProjectWithAudios();
    expect(r.avisos().map((t) => t.text)).toEqual(['disco lleno']);
  });
});

describe('dónde se ve', () => {
  it('los nombres largos se resumen', async () => {
    const { missing } = await rig();
    const refs = ['a', 'b', 'c', 'd', 'e'].map((id): SampleRef => ({ id, name: id, path: '', hash: '', duration: 1 }));
    expect(missing.missingNames(refs)).toBe('a, b, c y 2 más');
  });

  it('la Playlist raya el clip, lo dice delante del nombre y se repinta al recuperarlo', async () => {
    const src = readSource('editors/playlist/Playlist.tsx');
    expect(src).toContain('const label = lost ? missingClipLabel(own) : own;');
    expect(src).toContain('} else if (lost && ah > 4) {');
    expect(src).toMatch(/analysisEntries, missingSamples\]\);/);
    const { missingClipLabel } = await import('../src/editors/playlist/clip-label');
    expect(missingClipLabel('Voz')).toBe('Falta el audio · Voz');
  });
});

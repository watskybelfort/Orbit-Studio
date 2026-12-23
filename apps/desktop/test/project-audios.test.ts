import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createEmptyProject, parseProject, serializeProject } from '@orbit/core';
import {
  AUDIOS_DIR,
  audioRefsOf,
  bringProjectAudios,
  findMissingAudios,
  hashInName,
  isAudioFileName,
  projectFolderName,
  writeProjectFolder,
} from '../src/main/project-audios';
import { createRecordingStore } from '../src/main/recording-store';

/**
 * Dos PC de mentira dentro de una temporal nueva: `a` graba y guarda, `b` abre.
 * Nada de esto toca una carpeta de verdad.
 */
let box: string;
let a: string;
let b: string;
beforeEach(async () => {
  box = await mkdtemp(join(tmpdir(), 'orbit-audios-'));
  a = join(box, 'pc-a', 'recordings');
  b = join(box, 'pc-b', 'recordings');
  await mkdir(a, { recursive: true });
  await mkdir(join(box, 'usb'));
});
afterEach(async () => {
  await rm(box, { recursive: true, force: true });
});

const sha1 = (data: string) => createHash('sha1').update(data).digest('hex');
const has = (dir: string) => async (file: string) => (await createRecordingStore(() => dir).locate(file)) !== null;

/** Un proyecto con una voz grabada, un sonido de una carpeta propia y uno de fábrica. */
async function proyecto() {
  const voz = `Toma 1 Voz ${sha1('voz')}.wav`;
  await writeFile(join(a, voz), 'voz');
  const carpeta = join(box, 'mis sonidos');
  await mkdir(carpeta);
  await writeFile(join(carpeta, 'Kick.WAV'), 'kick');
  const project = createEmptyProject();
  project.meta.title = 'Mi tema';
  project.samples = {
    v: { id: 'v', name: 'Voz', path: `recording:${voz}`, hash: sha1('voz'), duration: 1 },
    k: { id: 'k', name: 'Kick', path: `user:${join(carpeta, 'Kick.WAV')}`, hash: sha1('kick'), duration: 1 },
    f: { id: 'f', name: 'Snare', path: 'factory:drums/snare.wav', hash: 'drums/snare', duration: 1 },
  };
  const resolveAudio = async (path: string) =>
    path.startsWith('recording:') ? createRecordingStore(() => a).locate(path.slice(10)) : path.startsWith('user:') ? path.slice(5) : null;
  return { project, json: serializeProject(project), voz, resolveAudio };
}

describe('Guardar con sus audios → abrir en otro PC', () => {
  it('la carpeta lleva el .orbit y sus audios, y el otro PC los tiene al abrir', async () => {
    const p = await proyecto();
    const saved = await writeProjectFolder({ parent: join(box, 'usb'), title: 'Mi tema', json: p.json, resolveAudio: p.resolveAudio });
    expect(saved).toEqual({ path: join(box, 'usb', 'Mi tema', 'Mi tema.orbit'), audios: 2, missing: [] });
    const kick = `importado-${sha1('kick')}.wav`;
    expect((await readdir(join(dirname(saved.path), AUDIOS_DIR))).sort()).toEqual([p.voz, kick].sort());

    const json = await readFile(saved.path, 'utf8');
    expect(json).not.toContain('mis sonidos'); // ninguna ruta de este PC viaja
    const opened = parseProject(json);
    expect(opened.samples['v']!.path).toBe(`recording:${p.voz}`);
    expect(opened.samples['k']!.path).toBe(`recording:${kick}`);
    expect(opened.samples['f']).toEqual(p.project.samples['f']);

    expect(await bringProjectAudios({ orbitPath: saved.path, json, recordingsDir: b, has: has(b) })).toBe(2);
    expect(await readFile(join(b, p.voz), 'utf8')).toBe('voz');
    expect(await readFile(join(b, kick), 'utf8')).toBe('kick');
    // Abrirlo otra vez no vuelve a copiar nada.
    expect(await bringProjectAudios({ orbitPath: saved.path, json, recordingsDir: b, has: has(b) })).toBe(0);
  });

  it('salvo las rutas de los audios propios, el proyecto es idéntico y con el formato de siempre', async () => {
    const p = await proyecto();
    const saved = await writeProjectFolder({ parent: join(box, 'usb'), title: 'x', json: p.json, resolveAudio: p.resolveAudio });
    const written = JSON.parse(await readFile(saved.path, 'utf8'));
    const original = JSON.parse(p.json);
    written.samples.k.path = original.samples.k.path;
    expect(written).toEqual(original);
  });

  it('nunca entra en una carpeta que ya estaba', async () => {
    const p = await proyecto();
    const mine = join(box, 'usb', 'Mi tema');
    await mkdir(mine);
    await writeFile(join(mine, 'Mi tema.orbit'), 'otro');
    const saved = await writeProjectFolder({ parent: join(box, 'usb'), title: 'Mi tema', json: p.json, resolveAudio: p.resolveAudio });
    expect(dirname(saved.path)).toBe(join(box, 'usb', 'Mi tema (2)'));
    expect(await readFile(join(mine, 'Mi tema.orbit'), 'utf8')).toBe('otro');
  });

  it('dice lo que no encontró y guarda el resto, sin dejar escapar la ruta', async () => {
    const p = await proyecto();
    const saved = await writeProjectFolder({
      parent: join(box, 'usb'), title: 'x', json: p.json,
      resolveAudio: async (path) => (path.startsWith('user:') ? null : p.resolveAudio(path)),
    });
    expect(saved).toMatchObject({ audios: 1, missing: ['k'] });
    const json = await readFile(saved.path, 'utf8');
    expect(json).not.toContain('mis sonidos');
    // Y con ese nombre se puede buscar luego por contenido.
    expect(JSON.parse(json).samples.k.path).toBe(`recording:importado-${sha1('kick')}.wav`);
  });

  it('si algo falla a medias, no deja un proyecto que parezca bueno', async () => {
    const p = await proyecto();
    await expect(writeProjectFolder({
      parent: join(box, 'usb'), title: 'x', json: p.json,
      resolveAudio: async (path) => {
        if (path.startsWith('user:')) throw new Error('disco');
        return p.resolveAudio(path);
      },
    })).rejects.toThrow('disco');
    expect(await readdir(join(box, 'usb'))).toEqual([]);
  });
});

describe('al abrir, nada de lo que dice el archivo se cree', () => {
  const orbit = () => join(box, 'usb', 'x.orbit');
  const pide = (path: string, hash = '') => JSON.stringify({ samples: { s: { id: 's', name: 's', path, hash } } });
  const bring = (json: string) => bringProjectAudios({ orbitPath: orbit(), json, recordingsDir: b, has: has(b) });

  it('un nombre que sale de la carpeta, una extensión ajena o un audio cambiado no entran', async () => {
    const audios = join(box, 'usb', AUDIOS_DIR);
    await mkdir(audios);
    await writeFile(join(box, 'usb', 'fuera.wav'), 'fuera');
    await writeFile(join(audios, 'malo.exe'), 'x');
    const name = `Voz ${sha1('voz')}.wav`;
    await writeFile(join(audios, name), 'otra cosa');
    for (const path of ['recording:../fuera.wav', 'recording:..\\fuera.wav', 'recording:malo.exe', `recording:${name}`, `user:${join(audios, name)}`]) {
      expect(await bring(pide(path)), path).toBe(0);
    }
    expect(await readdir(b).catch(() => [])).toEqual([]);
  });

  it('un Audios que es un enlace a otra carpeta no se lee', async () => {
    const otra = join(box, 'otra');
    await mkdir(otra);
    await writeFile(join(otra, 'a.wav'), 'privado');
    await symlink(otra, join(box, 'usb', AUDIOS_DIR), 'junction');
    expect(await bring(pide('recording:a.wav'))).toBe(0);
  });

  it('lo que ya está en el almacén no se pisa, y un .orbit normal no toca nada', async () => {
    expect(await bring(pide('recording:a.wav'))).toBe(0);
    await mkdir(join(box, 'usb', AUDIOS_DIR));
    await writeFile(join(box, 'usb', AUDIOS_DIR, 'a.wav'), 'nuevo');
    await mkdir(b, { recursive: true });
    await writeFile(join(b, 'a.wav'), 'mío');
    expect(await bring(pide('recording:a.wav'))).toBe(0);
    expect(await readFile(join(b, 'a.wav'), 'utf8')).toBe('mío');
  });

  it('un JSON roto o con samples de otra forma no lanza', async () => {
    await mkdir(join(box, 'usb', AUDIOS_DIR));
    for (const json of ['{', 'null', '{"samples":[null,3]}', '{"samples":{"a":{"path":4}}}']) expect(await bring(json)).toBe(0);
    expect(audioRefsOf({ samples: 'x' })).toEqual([]);
  });
});

describe('Buscar carpeta…', () => {
  const ref = (path: string, content: string | null) => ({ id: 'v', path, hash: content === null ? 'id' : sha1(content) });
  const find = (refs: { id: string; path: string; hash: string }[]) =>
    findMissingAudios({ dir: join(box, 'usb'), refs, recordingsDir: b });

  it('encuentra por nombre dentro de subcarpetas y la grabación conserva su ruta', async () => {
    await mkdir(join(box, 'usb', 'sub'));
    await writeFile(join(box, 'usb', 'sub', 'voz.WAV'), 'voz');
    expect(await find([ref('recording:Voz.wav', 'voz')])).toEqual({ found: [{ id: 'v', path: 'recording:Voz.wav' }], different: [] });
    expect(await readFile(join(b, 'Voz.wav'), 'utf8')).toBe('voz');
  });

  it('un archivo renombrado se reconoce por su contenido', async () => {
    await writeFile(join(box, 'usb', 'renombrado.wav'), 'voz');
    expect((await find([ref('recording:Voz.wav', 'voz')])).found).toHaveLength(1);
  });

  it('otro audio con el mismo nombre no se usa, y se dice', async () => {
    await writeFile(join(box, 'usb', 'Voz.wav'), 'otra voz');
    expect(await find([ref('recording:Voz.wav', 'voz')])).toEqual({ found: [], different: ['v'] });
    expect(await readdir(b).catch(() => [])).toEqual([]);
  });

  it('un sonido de una carpeta propia pasa al almacén con el nombre de su contenido', async () => {
    await writeFile(join(box, 'usb', 'Kick.wav'), 'kick');
    expect((await find([ref('user:D:\\sonidos\\Kick.wav', 'kick')])).found).toEqual([{ id: 'v', path: `recording:importado-${sha1('kick')}.wav` }]);
  });

  it('sin huella anotada (proyecto antiguo) basta el nombre', async () => {
    await writeFile(join(box, 'usb', 'Voz.wav'), 'voz');
    expect((await find([ref('recording:Voz.wav', null)])).found).toHaveLength(1);
  });

  it('no sigue enlaces fuera de la carpeta elegida', async () => {
    await mkdir(join(box, 'otra'));
    await writeFile(join(box, 'otra', 'Voz.wav'), 'voz');
    await symlink(join(box, 'otra'), join(box, 'usb', 'enlace'), 'junction');
    expect((await find([ref('recording:Voz.wav', 'voz')])).found).toEqual([]);
  });
});

describe('nombres', () => {
  it('solo un nombre de audio, entero y sin arreglos', () => {
    for (const ok of ['a.wav', 'Toma 15.50.07 Voz.wav', 'ñ.FLAC']) expect(isAudioFileName(ok), ok).toBe(true);
    for (const bad of ['', '.', '..', '.wav', '../a.wav', 'a/b.wav', 'a\\b.wav', 'a.wav:x.wav', 'C:a.wav', 'a.exe', 'a', 'a\u0000.wav', ' a.wav', `${'a'.repeat(260)}.wav`]) {
      expect(isAudioFileName(bad), bad).toBe(false);
    }
    expect(hashInName(`Voz ${'a'.repeat(40)}.wav`)).toBe('a'.repeat(40));
    expect(hashInName(`Voz ${'a'.repeat(41)}.wav`)).toBeNull();
  });

  it('el título da una carpeta válida', () => {
    expect(projectFolderName('AC/DC: "vivo"?')).toBe('AC-DC- -vivo--');
    expect(projectFolderName('..')).toBe('Proyecto');
    expect(projectFolderName('  ')).toBe('Proyecto');
    expect(projectFolderName('con')).toBe('_con');
    expect(projectFolderName('tema...')).toBe('tema');
  });
});

it('el main trae los audios antes de entregar el proyecto, por las dos puertas de abrir', () => {
  const main = readFileSync(new URL('../src/main/index.ts', import.meta.url), 'utf8');
  for (const channel of ['project:open-recent', 'project:open']) {
    const body = main.slice(main.indexOf(`ipcMain.handle('${channel}'`));
    const bring = body.indexOf('await bringAudios(');
    expect(bring, channel).toBeGreaterThan(-1);
    expect(bring, channel).toBeLessThan(body.indexOf('json };'));
  }
});

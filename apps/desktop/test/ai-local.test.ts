/**
 * IA local, lado main: lo que se puede romper sin que se note hasta que un
 * usuario descarga 400 MB o un tema sale cortado.
 *
 * - el descargador solo acepta lo fijado (host, tamaño, sha256) y sigue los
 *   redirects revalidando cada salto;
 * - el troceo de Whisper corta en silencios y las palabras salen en tiempo
 *   absoluto y sin retroceder;
 * - el overlap-add de Demucs reconstruye la señal (ventanas que suman 1);
 * - las guardas del IPC.
 *
 * Sin red ni modelos: `fetch` es de mentira y la inferencia no se ejecuta.
 */

import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AI_MODELS, isAllowedModelHost, modelFileUrl } from '../src/main/ai/model-catalog';
import { createModelStore } from '../src/main/ai/model-store';
import { normalizeWords, overlapWindow, rmsOf, SILENCE_RMS, transcribe, windowCuts } from '../src/main/ai/inference';
import { checkJobId, checkPcm, isAiLanguage } from '../src/main/ai/ai-guards';

describe('catálogo de modelos', () => {
  it('cada archivo está fijado con tamaño y sha256, y la revisión es un commit', () => {
    for (const spec of Object.values(AI_MODELS)) {
      expect(spec.revision).toMatch(/^[0-9a-f]{40}$/);
      expect(spec.license).toBe('MIT');
      for (const f of spec.files) {
        expect(f.sha256).toMatch(/^[0-9a-f]{64}$/);
        expect(f.size).toBeGreaterThan(0);
        expect(f.path).not.toMatch(/\.\.|^\/|\\/);
      }
    }
  });

  it('solo hosts de Hugging Face por https', () => {
    const ok = ['https://huggingface.co/x', 'https://cas-bridge.xethub.hf.co/y', 'https://cdn-lfs-us-1.hf.co/z'];
    const bad = [
      'http://huggingface.co/x',
      'https://huggingface.co.evil.com/x',
      'https://evilhuggingface.co/x',
      'https://127.0.0.1/x',
      'https://user:pw@huggingface.co/x',
      'file:///C:/x',
    ];
    for (const u of ok) expect(isAllowedModelHost(new URL(u)), u).toBe(true);
    for (const u of bad) expect(isAllowedModelHost(new URL(u)), u).toBe(false);
  });

  it('la URL apunta a la revisión fijada', () => {
    const spec = AI_MODELS.htdemucs;
    expect(modelFileUrl(spec, spec.files[0]!)).toBe(
      `https://huggingface.co/${spec.repo}/resolve/${spec.revision}/${spec.files[0]!.path}`,
    );
  });
});

// ── Descargador ──────────────────────────────────────────────────────────────

/** Sustituye el catálogo de demucs por un archivo pequeño de contenido conocido. */
function fakeModel(content: Uint8Array) {
  const spec = AI_MODELS.htdemucs as { files: { path: string; size: number; sha256: string }[] };
  const original = spec.files;
  spec.files = [{ path: 'modelo.onnx', size: content.byteLength, sha256: createHash('sha256').update(content).digest('hex') }];
  return () => {
    spec.files = original;
  };
}

function response(status: number, body?: Uint8Array<ArrayBuffer>, headers: Record<string, string> = {}): Response {
  return new Response(body ? new Blob([body]).stream() : null, { status, headers });
}

describe('descargador de modelos', () => {
  const dirs: string[] = [];
  const tmp = () => {
    const d = mkdtempSync(join(tmpdir(), 'orbit-models-'));
    dirs.push(d);
    return d;
  };
  afterEach(() => {
    vi.unstubAllGlobals();
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });

  const content = new Uint8Array(new TextEncoder().encode('pesos del modelo '.repeat(500)));

  it('descarga siguiendo el redirect al CDN y deja el modelo instalado', async () => {
    const restore = fakeModel(content);
    try {
      const calls: string[] = [];
      vi.stubGlobal('fetch', vi.fn(async (url: URL) => {
        calls.push(url.host);
        if (url.host === 'huggingface.co') return response(302, undefined, { location: 'https://cas-bridge.xethub.hf.co/blob' });
        return response(200, content);
      }));
      const store = createModelStore(tmp());
      const progress: number[] = [];
      const status = await store.download('htdemucs', (p) => progress.push(p.bytesDone));
      expect(status.installed).toBe(true);
      expect(calls).toEqual(['huggingface.co', 'cas-bridge.xethub.hf.co']);
      expect(progress.at(-1)).toBe(content.byteLength);
      expect(readFileSync(join(store.dirOf('htdemucs'), 'modelo.onnx'))).toEqual(Buffer.from(content));
    } finally {
      restore();
    }
  });

  it('un redirect fuera de Hugging Face corta la descarga', async () => {
    const restore = fakeModel(content);
    try {
      vi.stubGlobal('fetch', vi.fn(async () => response(302, undefined, { location: 'https://evil.example/blob' })));
      const store = createModelStore(tmp());
      await expect(store.download('htdemucs', () => undefined)).rejects.toThrow(/no permitido/);
      expect((await store.status('htdemucs')).installed).toBe(false);
    } finally {
      restore();
    }
  });

  it('contenido distinto del fijado (mismo tamaño) no llega a su nombre final', async () => {
    const restore = fakeModel(content);
    try {
      const tampered = content.slice();
      tampered[10] = tampered[10]! ^ 0xff;
      vi.stubGlobal('fetch', vi.fn(async () => response(200, tampered)));
      const store = createModelStore(tmp());
      await expect(store.download('htdemucs', () => undefined)).rejects.toThrow(/sha256/);
      const file = join(store.dirOf('htdemucs'), 'modelo.onnx');
      expect(existsSync(file)).toBe(false);
      expect(existsSync(`${file}.part`)).toBe(false);
    } finally {
      restore();
    }
  });

  it('un byte de más corta sin bufferizar el resto', async () => {
    const restore = fakeModel(content);
    try {
      const bigger = new Uint8Array(content.byteLength + 1);
      bigger.set(content);
      vi.stubGlobal('fetch', vi.fn(async () => response(200, bigger)));
      const store = createModelStore(tmp());
      await expect(store.download('htdemucs', () => undefined)).rejects.toThrow(/más grande/);
    } finally {
      restore();
    }
  });

  it('borrar lo deja sin instalar', async () => {
    const restore = fakeModel(content);
    try {
      vi.stubGlobal('fetch', vi.fn(async () => response(200, content)));
      const store = createModelStore(tmp());
      await store.download('htdemucs', () => undefined);
      expect((await store.remove('htdemucs')).installed).toBe(false);
    } finally {
      restore();
    }
  });
});

// ── Troceo de Whisper ────────────────────────────────────────────────────────

describe('troceo y palabras de Whisper', () => {
  it('corta en el silencio más hondo antes del límite', () => {
    const rate = 1000;
    const pcm = new Float32Array(rate * 70).map((_, i) => Math.sin(i));
    // silencio en 25 s y en 50 s
    pcm.fill(0, 25 * rate, 25 * rate + 200);
    pcm.fill(0, 50 * rate, 50 * rate + 200);
    const cuts = windowCuts(pcm, rate, 28, 6);
    expect(cuts[0]).toBe(0);
    expect(cuts.at(-1)).toBe(pcm.length);
    expect(Math.abs(cuts[1]! - 25.1 * rate)).toBeLessThan(150);
    expect(Math.abs(cuts[2]! - 50.1 * rate)).toBeLessThan(150);
    for (let i = 1; i < cuts.length; i++) expect(cuts[i]! - cuts[i - 1]!).toBeLessThanOrEqual(28 * rate);
  });

  it('audio corto = una sola ventana', () => {
    expect(windowCuts(new Float32Array(16000 * 10), 16000)).toEqual([0, 160000]);
  });

  it('las palabras pasan a tiempo absoluto, sin vacíos ni retrocesos', () => {
    const words = normalizeWords(
      [
        { text: ' hola', timestamp: [0.5, 0.9] },
        { text: ' ', timestamp: [0.9, 1] },
        { text: ' mundo', timestamp: [0.8, null] },
        { text: ' fin', timestamp: [3, 9] },
      ],
      28,
      30,
      28.2,
    );
    expect(words).toEqual([
      { text: 'hola', start: 28.5, end: 28.9 },
      { text: 'mundo', start: 28.8, end: 28.8 },
      { text: 'fin', start: 30, end: 30 },
    ]);
  });
});

describe('silencio', () => {
  it('una ventana muda no llega a Whisper (no se cargan ni los modelos)', async () => {
    // Si llegara, cargaría transformers.js con una carpeta de modelos que no
    // existe y la llamada fallaría: que resuelva vacío prueba que se saltó.
    const res = await transcribe('C:/no-existe', 'whisper-base', new Float32Array(16000 * 3), { language: 'es' }).catch((e: Error) => e);
    expect(res).not.toBeInstanceOf(Error);
    expect((res as { words: unknown[] }).words).toEqual([]);
  });
  it('el umbral deja pasar una voz baja y corta el ruido de fondo', () => {
    const voz = new Float32Array(1600).map((_, i) => 0.02 * Math.sin(i / 3)); // ≈ -37 dBFS
    const ruido = new Float32Array(1600).map((_, i) => 0.0005 * Math.sin(i * 7)); // ≈ -69 dBFS
    expect(rmsOf(voz)).toBeGreaterThan(SILENCE_RMS);
    expect(rmsOf(ruido)).toBeLessThan(SILENCE_RMS);
  });
});

describe('overlap-add de Demucs', () => {
  it('dos ventanas solapadas suman 1 en el solape', () => {
    const n = 400;
    const overlap = 100;
    const w = overlapWindow(n, overlap);
    const stride = n - overlap;
    for (let i = 0; i < overlap; i++) expect(w[stride + i]! + w[i]!).toBeCloseTo(1, 6);
    expect(w[0]).toBe(0);
    expect(w[200]).toBe(1);
  });
});

describe('guardas del IPC de IA', () => {
  it('PCM: tipo, vacío y tope', () => {
    expect(() => checkPcm(new Float64Array(4), 10, 'x')).toThrow(/Float32Array/);
    expect(() => checkPcm([0.1, 0.2], 10, 'x')).toThrow(/Float32Array/);
    expect(() => checkPcm(new Float32Array(0), 10, 'x')).toThrow(/vacío/);
    expect(() => checkPcm(new Float32Array(11), 10, 'x')).toThrow(/largo/);
    expect(checkPcm(new Float32Array(10), 10, 'x').length).toBe(10);
  });

  it('id de trabajo e idioma', () => {
    expect(checkJobId('abc_12-3')).toBe('abc_12-3');
    for (const bad of ['', '../x', 'a/b', 'x'.repeat(65), 7, null]) expect(() => checkJobId(bad)).toThrow();
    expect(isAiLanguage('es')).toBe(true);
    expect(isAiLanguage('klingon')).toBe(false);
    expect(isAiLanguage('__proto__')).toBe(false);
  });
});

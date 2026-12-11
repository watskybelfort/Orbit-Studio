/**
 * Los modelos de IA local que Orbit sabe descargar, FIJADOS archivo a archivo.
 *
 * Cada modelo apunta a una revisión concreta (commit) de su repo en Hugging
 * Face y cada archivo lleva su tamaño y su sha256. La descarga se rechaza si
 * cualquiera de los dos no cuadra: así lo que se ejecuta en la máquina del
 * usuario es exactamente lo que se revisó aquí, aunque mañana el autor suba
 * otra cosa al repo o alguien intercepte la descarga. Cambiar de modelo es
 * cambiar esta tabla, a mano y con el hash nuevo medido.
 *
 * Por qué estos:
 *
 * - **Whisper (`onnx-community/*_timestamped`)**: exportes de OpenAI Whisper
 *   (MIT) con las atenciones cruzadas que hacen falta para el tiempo de cada
 *   palabra — sin eso el teleprompter no puede acompañar la voz. Cuantizados a
 *   int8: el `small` baja de 970 MB a 250 MB y en CPU va casi el doble de
 *   rápido; en voz cantada en español es el primero que entiende de verdad
 *   (el `base`, 77 MB, queda como opción rápida).
 * - **HT-Demucs (`StemSplitio/htdemucs-onnx`)**: el `htdemucs` de Meta (MIT)
 *   exportado a ONNX en UN archivo con la STFT dentro: entra la forma de onda,
 *   salen 4 stems. Pesos en fp16 (166 MB) con el mismo resultado que fp32
 *   (diferencia máx. 4.6e-5 según su ficha).
 */

export type AiModelId = 'whisper-small' | 'whisper-base' | 'htdemucs';

export interface AiModelFile {
  /** Ruta dentro del repo (y dentro de la carpeta local del modelo). */
  path: string;
  size: number;
  sha256: string;
}

export interface AiModelSpec {
  id: AiModelId;
  /** Lo que lee el usuario en Ajustes. */
  label: string;
  /** Para qué sirve, en una línea. */
  purpose: string;
  /**
   * Las dos de arriba en inglés. Van aparte y no con `tr()` porque este
   * catálogo se evalúa al cargar el main, ANTES de que el renderer le diga el
   * idioma (`app:set-locale`); quien las enseña elige al responder.
   */
  labelEn: string;
  purposeEn: string;
  repo: string;
  revision: string;
  license: string;
  files: AiModelFile[];
}

const WHISPER_TOKENIZER_FILES: AiModelFile[] = [
  { path: 'preprocessor_config.json', size: 339, sha256: 'a6a76d28c93edb273669eb9e0b0636a2bddbb1272c3261e47b7ca6dfdbac1b8d' },
  { path: 'tokenizer.json', size: 2480466, sha256: '27fc476bfe7f17299480be2273fc0608e4d5a99aba2ab5dec5374b4482d1a566' },
  { path: 'special_tokens_map.json', size: 2194, sha256: 'e67ae3a0aaa99abcd9f187138e12db1f65c16a14761c50ef10eef2c174a7a691' },
  { path: 'added_tokens.json', size: 34604, sha256: '9715fd2243b6f06a5858b5e32950d2853f73dd5bc201aafcf76f5082a2d8acd1' },
  { path: 'normalizer.json', size: 52666, sha256: 'bf1c507dc8724ca9cf9903640dacfb69dae2f00edee4f21ceba106a7392f26dd' },
  { path: 'vocab.json', size: 1036584, sha256: '50d6a919f0a0601d56a04eb583c780d18553aa388254ba3158eb6a00f13e2c1a' },
  { path: 'merges.txt', size: 493869, sha256: '2df2990a395e35e8dfbc7511e08c12d56018d8d04691e0133e5d63b21e154dc6' },
];

export const AI_MODELS: Readonly<Record<AiModelId, AiModelSpec>> = {
  'whisper-small': {
    id: 'whisper-small',
    label: 'Whisper small (preciso)',
    purpose: 'Transcribe la voz con el tiempo de cada palabra.',
    labelEn: 'Whisper small (accurate)',
    purposeEn: 'Transcribes the vocal with the timing of every word.',
    repo: 'onnx-community/whisper-small_timestamped',
    revision: '65caa70f294b46e1c33ff820aae6b16d048ab818',
    license: 'MIT',
    files: [
      { path: 'config.json', size: 2227, sha256: '457854d452f17661e197d74aee12b8e74fb75ba30ebfaa7426d0d61ea1e08a18' },
      { path: 'generation_config.json', size: 3893, sha256: 'f538b28220c6a6d6f1af1458d4141cacb4ef4963df3de98a19490440c412ddf0' },
      { path: 'tokenizer_config.json', size: 282683, sha256: '2a4c4281cf9f51ac6ccc406fdc711a087afe6530f671fa7b80953edc498275ce' },
      ...WHISPER_TOKENIZER_FILES,
      { path: 'onnx/encoder_model_quantized.onnx', size: 92240498, sha256: '9f5635b596e6084045c7426ca6f6f99db8ce606ea895397c3b4a3c0aa3f9b070' },
      { path: 'onnx/decoder_model_merged_quantized.onnx', size: 156795750, sha256: 'c831996a6d5a535cf17447b0d7ecc36da6b72696e6fb906852ba6136b9199abb' },
    ],
  },
  'whisper-base': {
    id: 'whisper-base',
    label: 'Whisper base (rápido)',
    purpose: 'Transcribe más rápido y con menos descarga, pero se equivoca más.',
    labelEn: 'Whisper base (fast)',
    purposeEn: 'Transcribes faster with a smaller download, but makes more mistakes.',
    repo: 'onnx-community/whisper-base_timestamped',
    revision: '608c49e61301901684bc36cac8f74b95ff6b5a8e',
    license: 'MIT',
    files: [
      { path: 'config.json', size: 2243, sha256: 'f4d0608f7d918166da7edb3e188de5ef1bfe70d9802e785d271fd88111e9cf4b' },
      { path: 'generation_config.json', size: 3832, sha256: '61070cf8de25b1e9256e8e102ded49d8d24a8369ed36ef84fdf21549e68125a0' },
      { path: 'tokenizer_config.json', size: 282682, sha256: '2e036e4dbacfdeb7242c7d4ec4149f4a16e86026048f94d1637e3a8ee9c6a573' },
      ...WHISPER_TOKENIZER_FILES,
      { path: 'onnx/encoder_model_quantized.onnx', size: 23159167, sha256: '2714484ebe1bae7c1646e8eadb768bb9d415cf11763466d21f23039a29c62e6f' },
      { path: 'onnx/decoder_model_merged_quantized.onnx', size: 53712708, sha256: 'cf9a8d5bcddc0917a0078135b484cedcaf44f28909cd91910abd29dced9171db' },
    ],
  },
  htdemucs: {
    id: 'htdemucs',
    label: 'HT-Demucs (separación)',
    purpose: 'Separa un tema en batería, bajo, voz y el resto.',
    labelEn: 'HT-Demucs (separation)',
    purposeEn: 'Splits a song into drums, bass, vocals and the rest.',
    repo: 'StemSplitio/htdemucs-onnx',
    revision: 'd54ed9eb60e258ea82131c6ee14578628816456a',
    license: 'MIT',
    files: [
      { path: 'htdemucs_fp16weights.onnx', size: 165612636, sha256: 'd05c269d0178d2a72ad484b10b11dd370193fc923201c3b27a99f848745db70a' },
    ],
  },
};

export const AI_MODEL_IDS = Object.keys(AI_MODELS) as AiModelId[];

export function isAiModelId(value: unknown): value is AiModelId {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(AI_MODELS, value);
}

/** Bytes totales de un modelo (lo que se enseña antes de descargar). */
export function modelBytes(spec: AiModelSpec): number {
  return spec.files.reduce((sum, f) => sum + f.size, 0);
}

/**
 * Hosts a los que puede ir la descarga. Hugging Face sirve los archivos
 * grandes redirigiendo a su CDN (`cas-bridge.xethub.hf.co`, `cdn-lfs*.hf.co`),
 * así que se acepta cualquier subdominio de esos dos, y nada más: ni http, ni
 * un redirect a otro sitio, ni una IP.
 */
export function isAllowedModelHost(url: URL): boolean {
  if (url.protocol !== 'https:') return false;
  if (url.username || url.password) return false;
  const host = url.hostname.toLowerCase();
  return host === 'huggingface.co' || host.endsWith('.huggingface.co') || host === 'hf.co' || host.endsWith('.hf.co');
}

export function modelFileUrl(spec: AiModelSpec, file: AiModelFile): string {
  // El path del catálogo es fijo y sin `..`; se codifica cada segmento igual.
  const path = file.path.split('/').map(encodeURIComponent).join('/');
  return `https://huggingface.co/${spec.repo}/resolve/${spec.revision}/${path}`;
}

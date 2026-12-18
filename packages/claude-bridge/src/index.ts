// @orbit/claude-bridge — servidor MCP: Claude como colaborador del proyecto
//
// Este índice solo exporta lo browser-safe (tools + executor, para el
// renderer). El lado Node (host WS para Electron main y relay MCP stdio) se
// importa por subruta: '@orbit/claude-bridge/node/ws-host'.
export const BRIDGE_VERSION = '0.1.0';

export { TOOLS, findTool, type ToolDef, type ToolInputSchema } from './tools';
export { createSerialQueue, type SerialQueue } from './tool-queue';
export {
  ToolExecutor,
  type GeneratePackFn,
  type GeneratedPackInfo,
  type LibraryFn,
  type LibrarySound,
  type SaveFileFn,
  type BridgeRenderOptions,
  type RenderFn,
  type RenderInputs,
  type ResolveRenderInputsFn,
} from './executor';
export {
  ComposerTools,
  MAX_LEARN_SAMPLES,
  parseKeyRoot,
  parseScale,
  type ComposerHost,
} from './composer-tools';
export {
  CEILING_DB,
  GENRE_LABELS,
  GENRE_PROFILES,
  MONO_BELOW_HZ,
  STREAMING_LUFS,
  adviceCommands,
  adviseMix,
  formatAdvice,
  guessGenre,
  resolveMixGenre,
} from './mix-advisor';
export {
  BEAT_FADER_DB,
  DEFAULT_VOICE_LUFS,
  VOICE_NAME,
  VOICE_OVER_BEAT_LABEL,
  findBeatTracks,
  findVoiceTrack,
  planVoiceOverBeat,
  type TrackRef,
  type VoiceOverBeatOptions,
  type VoiceOverBeatResult,
} from './voice-over-beat';
export type {
  ChainStep,
  GainStep,
  MixAdvice,
  MixContext,
  MixGenre,
  MixGenreSource,
  MixIssue,
  MixIssueId,
  ResolvedMixGenre,
  TrackSlots,
} from './mix-advisor';

// @orbit/engine — motor de audio DSP (AudioWorklet + render offline)
export const ENGINE_VERSION = '0.1.0';

export * from './protocol';
export { compileProject, topoOrder, type PlayMode } from './compile';
export {
  countSampleRefs,
  sampleIsUsed,
  sampleKeepSet,
  type KeepSetOptions,
  type SampleRefCount,
} from './compile';
export { KernelCore, MAX_BLOCK, lfoWave } from './kernel-core';
export { AudioEngine, SampleLoadCancelledError, outputDeviceSupported } from './engine';
export {
  renderProject,
  renderStems,
  renderChannelStems,
  trackStemProject,
  channelStemProject,
  RenderCancelledError,
  RenderLimitError,
  type RenderOptions,
  type RenderResult,
  type StemBatchResult,
} from './render/offline';
export { encodeWav, type WavDepth } from './render/wav';
export { neededSampleIds, neededPluginIds } from './render/inputs';
export { secondsAtBeat, type TempoSegment } from './tempo';
export { encodeOggFlac, lacing, oggCrc, type OggFlacOptions } from './render/ogg';
export { encodeFlac, encodeFlacStream, type FlacDepth } from './render/flac';
export {
  encodeOggOpus,
  parseOggOpus,
  parseOggPages,
  opusDuration,
  type OggOpusOptions,
  type OpusPacket,
} from './render/ogg-opus';
export {
  encodeOpusFile,
  encodeOpusPackets,
  tocByte,
  PRE_SKIP,
  type EncodeOptions as OpusEncodeOptions,
} from './render/opus/encoder';
export { analyzeMix, gainToTarget, type MixAnalysis } from './render/analysis';
export {
  analyzeAudio,
  analyzeStereo,
  estimateKey,
  estimateTempo,
  onsetEnvelope,
  countAttacks,
  detectTempo,
  splitDrums,
  chromagram,
  tonalProfile,
  keyFromProfile,
  detectKey,
  camelotOf,
  keyName,
  NOTE_NAMES,
  KEY_MODE_LABELS,
  MAX_GRID_BEATS,
  type AudioAnalysis,
  type AudioAnalysisOptions,
  type BeatGrid,
  type ChromaOptions,
  type KeyCandidate,
  type KeyEstimate,
  type KeyMode,
  type LoudnessEstimate,
  type NoteName,
  type OnsetEnvelope,
  type OnsetOptions,
  type TempoCandidate,
  type TempoEstimate,
  type TempoOptions,
  type DrumSplit,
  type DrumSplitOptions,
} from './analysis';
export {
  correctPitch,
  detectPitchTrack,
  scalePitchClasses,
  type CorrectPitchOptions,
  type PitchTrack,
} from './render/pitch';
export {
  detectTransients,
  evenSlices,
  type TransientOptions,
  type TransientResult,
} from './render/transients';
export { detectRootNote } from './analysis/root';
export type { SampleData } from './dsp/voices';
// «Afinar al tema»: armonía por tramo, detector YIN/pYIN, voz en notas y
// síntesis con formantes. Lo usan el worker de afinación (ui) y el MCP.
export {
  chordAt,
  chordLabel,
  harmonyFromAudio,
  harmonyFromNotes,
  type BeatGridInput,
  type ChordQuality,
  type ChordSpan,
  type HarmonyAnalysis,
  type HarmonyKey,
  type HarmonySource,
} from './analysis';
export {
  TUNE_STYLE_PRESETS,
  correctionParams,
  renderVocalTune,
  tuneToSong,
  type CorrectionParams,
  type TunePhase,
  type TuneStylePreset,
  type TuneSynth,
  type TuneToSongOptions,
  type TuneToSongResult,
  type VocalNote,
} from './render/vocal-notes';

// @orbit/core — modelo de proyecto, comandos y formato .orbit

export * from './model/types';
export { automationCurveValue } from './model/automation-curve';
export * from './model/params';
export * from './model/effect-presets';
export { formatParamValue, paramKeyLabel, paramLabel, paramNeutral, paramOptionLabel, paramShortLabel, paramStep, paramTooltip } from './model/param-text';
export * from './model/paramref';
export * from './model/slot-ref';
export * from './model/effect-mix';
export * from './model/effect-traits';
export * from './model/nova';
export * from './model/prisma';
export * from './model/templates';
export * from './model/slices';
export * from './model/keymap';
export * from './model/slide';
export * from './model/keymap-automap';


export * from './model/input-routing';
export * from './model/lyrics';
export * from './model/vocal-tune';
export * from './model/autotune-presets';
export * from './model/effect-presets';
export * from './model/printed-take';
export * from './model/channel-drop';
export * from './model/channel-sound';
export * from './model/unique-pattern';
export * from './model/groups';
export * from './model/routing';
export * from './model/sends';
export * from './model/diff';
export * from './model/notes';
export * from './model/note-repeat';
export * from './model/swing';
export * from './model/fades';
export * from './model/defaults';
export * from './model/entity-id';
export * from './model/in-use';
export * from './model/project-validate';
export * from './model/unset';
export * from './model/entity-schema';
export * from './model/command-schema';
export * from './arrangement';
export * from './commands';
export * from './command-writes';
export * from './command-version';
export * from './touched';
export * from './effect-chain';
export * from './chain-commands';
export * from './duck';
export * from './effect-preset-apply';
export * from './store';
export * from './history-tree';
export * from './format';
export * from './version-files';
export { newId } from './ids';
export * from './i18n';
export * from './format-number';
export { encodeMidi, type EncodeMidiOptions } from './midi/encode';
export { decodeMidi, type DecodedBend, type DecodedMidi, type DecodedMidiTrack } from './midi/decode';
export {
  arpeggiate,
  chop,
  chordify,
  flam,
  glue,
  humanize,
  legato,
  noteEditCommands,
  riff,
  rotate,
  shiftVelocity,
  strum,
  type ArpeggiateOptions,
  type ArpLevels,
  type ArpMode,
  type ChopOptions,
  type ChordifyOptions,
  type FlamOptions,
  type GlueOptions,
  type HumanizeOptions,
  type LegatoOptions,
  type RiffCharacter,
  type RiffOptions,
  type RotateOptions,
  type StrumOptions,
} from './note-tools';
export { beatsInBar, meterBeatUnit } from './model/meter';

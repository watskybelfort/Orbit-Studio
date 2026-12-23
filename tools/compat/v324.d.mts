/**
 * Orbit v3.24.0 de verdad: su lector de archivos, su validador, su store y su
 * cliente de sala, para probar que lo de hoy no le rompe nada (90 §8.2 y §8.4).
 *
 * `v324.mjs` se hizo UNA vez, con esbuild, desde la etiqueta `v3.24.0`
 * (`packages/core` y `packages/collab`, con yjs fuera). No se edita ni se rehace:
 * es lo que tiene instalado la gente.
 */
import type { Command, Project, ProjectStore as Store } from '../../packages/core/src/index';
import type { CommandLogBinding as Binding, CollabSession as Session } from '../../packages/collab/src/index';

export function parseProject(json: string): Project;
export function serializeProject(project: Project): string;
export function createEmptyProject(title?: string): Project;
export function applyCommand(project: Project, cmd: Command): Command;
export function commandProblem(value: unknown): string | null;
export const ProjectStore: typeof Store;
export const EFFECT_PARAMS: Record<string, unknown>;
export const INSTRUMENT_PARAMS: Record<string, unknown>;
export const CommandLogBinding: typeof Binding;
export const CollabSession: typeof Session;

/** Lo que una gráfica o una perilla necesitan de su efecto: leer, mover, y qué se automatiza. */

import type { Id, ParamRef, ParamSpec } from '@orbit/core';

export interface SlotControls {
  specs: readonly ParamSpec[];
  spec(key: string): ParamSpec | undefined;
  get(key: string): number;
  /** Mueve uno o varios a la vez. `what` los nombra en Deshacer; los de un mismo `gesture`, dure lo que dure, son un paso. */
  set(values: Readonly<Record<string, number>>, what: string, gesture?: string): void;
  /** Su destino de automatización, si lo tiene. */
  ref(key: string): ParamRef | undefined;
}

/** Lo que recibe la gráfica de un efecto. */
export interface GraphProps {
  id: Id;
  controls: SlotControls;
  params: Record<string, number>;
  /** Suena: en la entrada, que solo se graba, no hay nada que escuchar. */
  live: boolean;
}

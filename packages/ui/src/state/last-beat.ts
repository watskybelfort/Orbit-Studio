/**
 * El último beat montado en esta sesión, desde el panel o por Claude: de él salen
 * «Otra melodía» y, en una sala, el género del tema. Va aparte del estado del
 * Compositor para que leerlo no arrastre el panel entero a quien graba.
 */

import { create } from 'zustand';
import type { ComposedBeat } from '@orbit/sound-library';

export const useLastBeat = create<{ beat: ComposedBeat | null }>(() => ({ beat: null }));

/**
 * El cartel de «versión nueva» tapaba la barra de navegación.
 *
 * Estaba anclado con `top: calc(var(--titlebar-h) + 54px)` = 92 px, que cae
 * justo sobre la fila de Ajustes, Guía y Buscar: la cuenta que lo colocó
 * sumaba la titlebar y la toolbar, pero no la fila del menú. Arriba no hay un
 * hueco libre, así que el cartel vive en la esquina inferior derecha, donde
 * convive con el `app-notice` centrado y no tapa controles globales.
 *
 * Se lee el fuente porque medir píxeles pediría jsdom. Lo que se fija es la decisión
 * que se rompió: contra qué borde va.
 */
import { describe, expect, it } from 'vitest';
import { readSource } from './read-source';

const card = readSource('shell/update-card.css').split('}')[0]!;

describe('Tarjeta de versión nueva: abajo, no encima de la navegación', () => {
  it('se ancla a la esquina inferior derecha, y App la monta', () => {
    expect(card).toMatch(/\.update-card \{[^}]*position: fixed;/);
    expect(card).toMatch(/bottom: 14px;/);
    expect(card).toMatch(/right: 14px;/);
    expect(card).not.toMatch(/\btop:/);
    expect(readSource('App.tsx')).toContain('<UpdateCardHost />');
  });
});

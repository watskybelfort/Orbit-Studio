import { describe, expect, it } from 'vitest';
import { readSource } from './read-source';

describe('06-20: categorías del Browser en el idioma de la interfaz', () => {
  it('usa categoryLabel (sigue el idioma) y no la tabla solo en español', () => {
    const src = readSource('browser/Browser.tsx');
    expect(src).not.toContain('CATEGORY_LABELS');
    expect(src).toContain('<span className="browser-cat-name">{categoryLabel(category)}</span>');
    expect(src).toContain('labelOf={categoryLabel}');
    // Sin artículo pegado: «the Instrumentos» / «los Percusión latina».
    expect(src).not.toMatch(/`the \$\{/);
    expect(src).not.toMatch(/`los \$\{/);
  });
});

describe('borrar un pack avisa a todos los que leen packs', () => {
  it('removePack llama a notifyPacksChanged tras borrarlo', () => {
    const src = readSource('browser/Browser.tsx');
    const body = src.slice(src.indexOf('const removePack = async'), src.indexOf('const removeFolder'));
    expect(body).toMatch(/await window\.orbit\?\.pack\.remove\(slug\);[\s\S]*notifyPacksChanged\(\);/);
  });
});

describe('nombre de las tomas multisample', () => {
  it('el Browser usa takeName de la librería, el mismo que el compositor', () => {
    const src = readSource('browser/sound-actions.ts');
    expect(src).toContain('name: takeName(entry, part.sample),');
    expect(src).not.toContain('nombreDeToma');
  });
});

describe('C-20: dobles clics seguidos al rack son un solo aviso', () => {
  it('addToProject publica con toastGrouped y la clave rack-add', () => {
    const src = readSource('browser/Browser.tsx');
    const body = src.slice(src.indexOf('const addToProject = async'), src.indexOf('const renderEntry'));
    expect(body).toContain("groupKey: 'rack-add'");
    expect(body).toMatch(/toastGrouped\(\{/);
    expect(body).not.toMatch(/toastWithUndo\(/);
  });
});

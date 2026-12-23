/** Un beat del Compositor lo tiene que poder abrir, y recibir en una sala, quien siga con la v3.24 (90 §8.2 y §8.4). */
import { expect, it } from 'vitest';
import { createEmptyProject, forVersion, ProjectStore, PROJECT_GENRES, roomRefusal, serializeProject } from '@orbit/core';
import { composeBeat, planToCommands } from '../src';
import * as v324 from '../../../tools/compat/v324.mjs';

it.each(PROJECT_GENRES)('%s: el beat guardado se abre en la v3.24, y compuesto en su sala llega entero', (genre) => {
  const start = createEmptyProject('Sala');
  const old = new v324.ProjectStore(v324.parseProject(serializeProject(start)));
  const now = new ProjectStore(start);
  now.subscribeCommands((cmd, _origin, _label, _key, inverse) => {
    expect(roomRefusal(cmd, 1)).toBeNull();
    old.dispatch(structuredClone(forVersion(cmd, inverse, now.project, 1)!.cmd));
  });
  now.dispatch({ type: 'batch', commands: planToCommands(now.project, composeBeat({ genre, seed: 3 }), { older: true }).commands });
  expect(v324.parseProject(serializeProject(now.project)).mixer).toEqual(now.project.mixer);
  expect(old.project.mixer).toEqual(now.project.mixer);
  expect(old.project.channels).toEqual(now.project.channels);
  expect(old.project.patterns).toEqual(now.project.patterns);
});

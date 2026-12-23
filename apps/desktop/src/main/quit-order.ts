/**
 * «Salir de Orbit» cierra primero la ventana principal, y con ella todo lo demás.
 *
 * `app.quit()` cierra las ventanas una a una, y en Mac (Cmd+Q) le tocaba antes a las
 * sueltas: cada una avisaba de que volvía a entrar, y al abrir Orbit otra vez el Mixer
 * ya no estaba en el otro monitor. Cerrando la principal, las hijas se van con ella y
 * se quedan apuntadas, igual que al pulsar la «×».
 *
 * Y el «Salir» se recuerda mientras se pregunta si guardar: en Mac, la app sigue viva
 * sin ventanas, así que «Guardar y salir» cerraba la ventana y no salía.
 *
 * Sin importar Electron, para probarlo en Vitest.
 */

export interface QuitDeps {
  mainAlive(): boolean;
  closeMain(): void;
  quit(): void;
}

export interface QuitOrder {
  /** `before-quit`. */
  asked(event: { preventDefault(): void }): void;
  /** Se canceló el cierre: la persona se queda. */
  stayed(): void;
  /** La ventana principal ya no está. */
  mainClosed(): void;
}

export function createQuitOrder(deps: QuitDeps): QuitOrder {
  let pending = false;
  return {
    asked(event) {
      if (!deps.mainAlive()) return;
      event.preventDefault();
      pending = true;
      deps.closeMain();
    },
    stayed() {
      pending = false;
    },
    mainClosed() {
      if (!pending) return;
      pending = false;
      deps.quit();
    },
  };
}

/** En un móvil Orbit no se instala: se manda el enlace al PC. Con el menú de compartir del teléfono, sin pedir correo. */

export function montarEnviar(boton: HTMLButtonElement): void {
  const texto = boton.textContent;
  boton.addEventListener('click', async () => {
    const url = location.origin + location.pathname;
    if (navigator.share) return void navigator.share({ title: document.title, url }).catch(() => undefined);
    await navigator.clipboard.writeText(url);
    boton.textContent = boton.dataset.copiado ?? '';
    setTimeout(() => (boton.textContent = texto), 2000);
  });
}

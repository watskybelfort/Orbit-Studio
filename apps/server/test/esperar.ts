/**
 * Esperar a que algo pase, no a que pase un rato.
 *
 * Con esperas fijas (`sleep(300)`) un PC cargado tumbaba pruebas sanas, y una de ellas
 * acusaba al servidor de lo que no hacía: en `identity-spoof` la segunda invitación aún no
 * había llegado, las dos personas entraban con la primera, y para el servidor la misma
 * invitación es la misma persona. Con una condición se espera lo justo y, si no llega, el
 * error dice QUÉ faltó.
 */
export async function hasta(que: string, cumplido: () => boolean, ms = 4000): Promise<void> {
  const limite = Date.now() + ms;
  while (!cumplido()) {
    if (Date.now() > limite) throw new Error(`en ${ms} ms no pasó esto: ${que}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

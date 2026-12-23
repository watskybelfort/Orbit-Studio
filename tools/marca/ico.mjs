// Un `.ico` con una imagen PNG de 32 bits por tamaño (vale desde Windows Vista).

/** `imagenes`: [{ lado, png }]. */
export function empaquetarIco(imagenes) {
  const cabeza = Buffer.alloc(6 + 16 * imagenes.length);
  cabeza.writeUInt16LE(1, 2);
  cabeza.writeUInt16LE(imagenes.length, 4);
  let donde = cabeza.length;
  imagenes.forEach(({ lado, png }, i) => {
    const e = 6 + 16 * i;
    cabeza.writeUInt8(lado % 256, e); // 256 se escribe 0
    cabeza.writeUInt8(lado % 256, e + 1);
    cabeza.writeUInt16LE(1, e + 4);
    cabeza.writeUInt16LE(32, e + 6);
    cabeza.writeUInt32LE(png.length, e + 8);
    cabeza.writeUInt32LE(donde, e + 12);
    donde += png.length;
  });
  return Buffer.concat([cabeza, ...imagenes.map((x) => x.png)]);
}

/** Las imágenes de un `.ico`, de vuelta. */
export function abrirIco(ico) {
  return Array.from({ length: ico.readUInt16LE(4) }, (_, i) => {
    const e = 6 + 16 * i;
    const donde = ico.readUInt32LE(e + 12);
    return { lado: ico.readUInt8(e) || 256, png: ico.subarray(donde, donde + ico.readUInt32LE(e + 8)) };
  });
}

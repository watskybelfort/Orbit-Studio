// Sustituto de `sharp` SOLO para el paquete de Windows (auditoría 05-H9).
//
// transformers.js hace `import sharp from "sharp"` estático en su módulo de
// imágenes y, si el import sale falsy, lanza al cargarse («Unable to load image
// processing library»). Orbit solo usa audio (Whisper y Demucs): sharp y su
// libvips (`@img/sharp-win32-x64`, 20 MB) viajaban en el instalador para nada.
// electron-builder.yml excluye los de verdad y pone este en su sitio: una
// función —para que el import sea truthy y transformers cargue— que falla con
// un mensaje claro si algo llegara a procesar una imagen.
'use strict';

function sharp() {
  throw new Error('Orbit Studio no incluye sharp: la IA local solo procesa audio.');
}

module.exports = sharp;
module.exports.default = sharp;

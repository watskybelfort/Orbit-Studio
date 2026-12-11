/** La búsqueda orienta por tarea y vocabulario cotidiano, también sin tildes. */
export const SETTINGS_SECTIONS = [
  { id: 'appearance', label: 'Apariencia', description: 'Color, acabado, tamaño y tipografía. Los cambios se aplican al instante.', keywords: 'tema oscuro claro acrílico transparencia tinte acento fuentes escala tamaño zoom radio esquinas personalizar importar exportar estilo ios suave clásico animaciones animación movimiento transiciones vidrio translúcido translucido menús menus popups ventanas' },
  { id: 'workspace', label: 'Escritorio', description: 'Elige cómo se abren y se recuerdan tus ventanas.', keywords: 'idioma language lengua inglés ingles english español espanol traducir espacio trabajo ventanas ventana disposición recordar guardar restaurar restablecer tamaño posición maximizada maximizar al abrir arrancar inicio último proyecto pantalla de inicio pantalla completa f11 semáforo mac windows botones de ventana enfoque compacto zen paneles' },
  { id: 'devices', label: 'Audio y MIDI', description: 'Configura tu micro, entradas de audio y controladores.', keywords: 'micrófono dispositivo grabación escuchar monitor ganancia rutas canales teclado midi velocidad curva pitch latencia calibración loopback cuantización mandos' },
  { id: 'recording', label: 'Grabación', description: 'Dónde cae cada toma, la cuenta atrás y el silencio del final.', keywords: 'grabar grabación toma tomas voz rec modo continuar seguir encima cursor rejilla compás beat cuenta atrás pre-roll preroll clic click metrónomo recortar silencio final anacrusa' },
  { id: 'plugins', label: 'Plugins', description: 'Conecta galerías para encontrar instrumentos y efectos.', keywords: 'galería complementos instrumentos efectos instalar fuentes confianza firma' },
  { id: 'ai', label: 'IA local', description: 'Modelos que transcriben letras y separan stems en este equipo, sin subir nada.', keywords: 'transcribir transcripción letra letras teleprompter whisper voz vocal stems separar separación demucs htdemucs modelo modelos descargar borrar idioma ia inteligencia artificial privacidad local offline batería kick hihat 808 bajo melodía' },
  { id: 'updates', label: 'Actualizaciones', description: 'Decide si quieres recibir avisos de nuevas versiones.', keywords: 'actualizar versión release avisos novedades descargar' },
] as const;

export type SettingsSectionId = (typeof SETTINGS_SECTIONS)[number]['id'];

function normalize(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('es');
}

export function findSettingsSections(query: string) {
  const terms = normalize(query).trim().split(/\s+/).filter(Boolean);
  return SETTINGS_SECTIONS.filter((section) => {
    const text = normalize(`${section.label} ${section.description} ${section.keywords}`);
    return terms.every((term) => text.includes(term));
  });
}

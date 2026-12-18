import { tr } from '@orbit/core';

/** La búsqueda orienta por tarea y vocabulario cotidiano, también sin tildes. */
export const SETTINGS_SECTIONS = [
  { id: 'appearance', label: tr('Apariencia', 'Appearance'), description: tr('Idioma, color, acabado, tamaño y tipografía. Los cambios se aplican al instante.', 'Language, color, finish, size and typography. Changes apply instantly.'), keywords: 'idioma language lengua inglés ingles english español espanol spanish traducir translate general tema oscuro claro acrílico transparencia tinte acento fuentes escala tamaño zoom radio esquinas personalizar importar exportar estilo ios suave clásico animaciones animación movimiento transiciones vidrio translúcido translucido menús menus popups ventanas appearance theme dark light acrylic transparency tint accent fonts typography scale size radius corners customize import export style soft classic animations motion transitions glass translucent windows' },
  { id: 'workspace', label: tr('Escritorio', 'Workspace'), description: tr('Elige cómo se abren y se recuerdan tus ventanas.', 'Choose how your windows open and are remembered.'), keywords: 'espacio trabajo ventanas ventana disposición recordar guardar restaurar restablecer tamaño posición maximizada maximizar al abrir arrancar inicio último proyecto pantalla de inicio pantalla completa f11 semáforo mac windows botones de ventana enfoque compacto zen paneles workspace window layout remember save restore reset size position maximized maximize startup last project start screen fullscreen traffic lights window buttons focus compact panels' },
  { id: 'devices', label: tr('Audio y MIDI', 'Audio & MIDI'), description: tr('Configura tu micro, entradas de audio y controladores.', 'Set up your mic, audio inputs and controllers.'), keywords: 'micrófono dispositivo grabación escuchar monitor ganancia rutas canales teclado midi velocidad curva pitch latencia calibración loopback cuantización mandos microphone mic device input listen gain routing channels keyboard velocity curve latency calibration quantization controllers' },
  { id: 'recording', label: tr('Grabación', 'Recording'), description: tr('Dónde cae cada toma, la cuenta atrás y el silencio del final.', 'Where each take lands, the count-in and the trailing silence.'), keywords: 'grabar grabación toma tomas voz rec modo continuar seguir encima cursor rejilla compás beat cuenta atrás pre-roll preroll clic click metrónomo recortar silencio final anacrusa record recording take takes vocal mode continue overdub grid bar count-in count in metronome trim silence pickup' },
  { id: 'plugins', label: 'Plugins', description: tr('Conecta galerías para encontrar instrumentos y efectos.', 'Connect galleries to find instruments and effects.'), keywords: 'galería complementos instrumentos efectos instalar fuentes confianza firma gallery add-ons instruments effects install sources trust signature' },
  { id: 'ai', label: tr('IA local', 'Local AI'), description: tr('Modelos que transcriben letras y separan stems en este equipo, sin subir nada.', 'Models that transcribe lyrics and separate stems on this computer, without uploading anything.'), keywords: 'transcribir transcripción letra letras teleprompter whisper voz vocal stems separar separación demucs htdemucs modelo modelos descargar borrar idioma ia inteligencia artificial privacidad local offline batería kick hihat 808 bajo melodía transcribe transcription lyrics voice separate separation model models download delete language ai artificial intelligence privacy drums bass melody' },
  { id: 'updates', label: tr('Acerca de', 'About'), description: tr('Avisos de versión nueva y la carpeta de registros de la app.', 'New-version notices and the app’s log folder.'), keywords: 'acerca about registros logs log carpeta folder diagnostico diagnostics errores errors soporte support actualizar versión release avisos novedades descargar update updates version notices news download' },
] as const;

export type SettingsSectionId = (typeof SETTINGS_SECTIONS)[number]['id'];

/** Minúsculas y sin tildes: lo comparten la búsqueda de categorías y la de filas. */
export function normalizeSettingsText(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('es');
}

const normalize = normalizeSettingsText;

export function findSettingsSections(query: string) {
  const terms = normalize(query).trim().split(/\s+/).filter(Boolean);
  return SETTINGS_SECTIONS.filter((section) => {
    const text = normalize(`${section.label} ${section.description} ${section.keywords}`);
    return terms.every((term) => text.includes(term));
  });
}

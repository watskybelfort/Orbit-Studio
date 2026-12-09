/**
 * Ajustes → IA local: los tres modelos (dos Whisper para transcribir, uno
 * HT-Demucs para separar stems), bajarlos o borrarlos, y las preferencias de
 * transcripción.
 *
 * El estado lo lleva `state/ai-local.ts` (la misma fuente que leen el
 * teleprompter y la ventana de stems); aquí solo se dibuja. Qué dice cada
 * chapa y cada botón sale de `ai-section-model.ts`, que se prueba sin DOM.
 */

import { useEffect } from 'react';
import {
  AI_LANGUAGE_OPTIONS,
  cancelAiDownload,
  downloadAiModel,
  loadAiLocal,
  removeAiModel,
  setAiLanguage,
  setWhisperModel,
  useAiLocal,
  type AiModelId,
} from '../state/ai-local';
import {
  AI_MODEL_ORDER,
  WHISPER_OPTIONS,
  aiModelStatus,
  downloadPercent,
  languageFromKey,
  languageToKey,
  modelSizeText,
  removeModelQuestion,
  whisperOptionLabel,
} from './ai-section-model';
import { askYesNo } from '../shell/confirm-dialog';

export function AiSection() {
  const models = useAiLocal((s) => s.models);
  const downloads = useAiLocal((s) => s.downloads);
  const errors = useAiLocal((s) => s.errors);
  const whisperModel = useAiLocal((s) => s.whisperModel);
  const language = useAiLocal((s) => s.language);
  const loaded = useAiLocal((s) => s.loaded);
  const desktop = typeof window !== 'undefined' && Boolean(window.orbit?.ai);

  useEffect(() => {
    void loadAiLocal();
  }, []);

  // Diálogo propio, no `window.confirm` (botones en el idioma del sistema y
  // fuera del tema): borrar toca el disco, así que se pregunta siempre.
  const remove = async (id: AiModelId, label: string) => {
    const ok = await askYesNo({
      title: 'Borrar el modelo',
      body: removeModelQuestion(label),
      confirmLabel: 'Borrar',
      tone: 'danger',
    });
    if (!ok) return;
    void removeAiModel(id);
  };

  return (
    <>
      <h3 className="set-heading">Modelos</h3>
      {!desktop && <p className="set-note">La IA local funciona en la app de escritorio.</p>}
      {desktop && !loaded && <p className="set-note">Comprobando qué modelos hay en este equipo…</p>}
      {AI_MODEL_ORDER.map((id) => {
        const model = models[id];
        if (!model) return null;
        const download = downloads[id];
        const status = aiModelStatus(model, download);
        const error = errors[id];
        return (
          <div key={id} className="ai-model" aria-label={`Modelo ${model.label}`}>
            <div className="ai-model__head">
              <span className="ai-model__name">{model.label}</span>
              <span className={`ai-model__status ${status.kind}`}>{status.label}</span>
            </div>
            <p className="ai-model__purpose">{model.purpose}</p>
            <p className="ai-model__meta">
              {modelSizeText(model)} · Licencia {model.license}
            </p>
            {status.kind === 'downloading' && (
              <div
                className="ai-progress"
                role="progressbar"
                aria-label={`Descarga de ${model.label}`}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={downloadPercent(download)}
              >
                <span className="ai-progress__fill" style={{ width: `${downloadPercent(download)}%` }} />
              </div>
            )}
            <div className="ai-model__actions">
              {status.downloadLabel && (
                <button className="tbtn" onClick={() => void downloadAiModel(id)}>
                  {status.downloadLabel}
                </button>
              )}
              {status.canCancel && (
                <button className="tbtn" onClick={() => void cancelAiDownload(id)}>
                  Cancelar
                </button>
              )}
              {status.canRemove && (
                <button className="set-reset" onClick={() => void remove(id, model.label)}>
                  Borrar…
                </button>
              )}
            </div>
            {error && (
              <p className="set-error" role="alert">
                {error}
              </p>
            )}
          </div>
        );
      })}

      <h3 className="set-heading">Transcripción</h3>
      <div className="set-row">
        <span className="set-label">Modelo</span>
        <select
          className="set-select ai-select"
          aria-label="Modelo de transcripción"
          value={whisperModel}
          onChange={(e) => setWhisperModel(e.target.value === 'whisper-base' ? 'whisper-base' : 'whisper-small')}
        >
          {WHISPER_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {whisperOptionLabel(o.label, models[o.value]?.installed === true || !loaded)}
            </option>
          ))}
        </select>
        <span className="set-value">Small acierta más palabras; base tarda menos en equipos modestos.</span>
      </div>
      <div className="set-row">
        <span className="set-label">Idioma de la letra</span>
        <select
          className="set-select"
          aria-label="Idioma de la letra"
          value={languageToKey(language)}
          onChange={(e) => setAiLanguage(languageFromKey(e.target.value))}
        >
          {AI_LANGUAGE_OPTIONS.map((o) => (
            <option key={languageToKey(o.value)} value={languageToKey(o.value)}>
              {o.label}
            </option>
          ))}
        </select>
        <span className="set-value">Fijarlo evita que una intro sin voz confunda la detección.</span>
      </div>

      <h3 className="set-heading">Privacidad</h3>
      <p className="set-note">
        Todo se procesa en este equipo: el audio nunca sale de aquí. Los modelos se bajan una sola vez
        desde Hugging Face, se comprueba su huella (hash) antes de usarlos y se guardan en la carpeta de
        datos de la app. Borrar un modelo libera ese espacio; se puede volver a descargar cuando quieras.
      </p>
    </>
  );
}

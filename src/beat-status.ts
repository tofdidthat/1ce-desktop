import type { BeatFolder } from './beat-queue-state';

// Estado visível de cada beat na Fila. Só usa dados já existentes no app.
export type BeatStatusTone = 'render' | 'validate' | 'key' | 'disk' | 'idle' | 'error';
export type BeatStatus = { label: string; tone: BeatStatusTone };

export type BeatExportSnapshot = {
  state: string;
  progress?: number | null;
  audioExported?: boolean;
  delivery?: unknown | null;
  keyAnalysis?: { candidate?: unknown } | null;
};
export type BeatAudioSnapshot = { state: string; progress?: number | null };

const RENDER_STATES = ['queued', 'preparing_source', 'rendering', 'validating'];
const DELIVERY_STATES = ['preparing_delivery', 'delivering'];
const FAILED_STATES = ['failed', 'key_failed'];
const KEY_WAIT_AUDIO_STATES = ['queued', 'analyzing', 'decoding'];

const withPercent = (label: string, value?: number | null) =>
  value == null ? label : `${label} · ${Math.round(value)}%`;

export function beatStatus(beat: BeatFolder, exportJob?: BeatExportSnapshot | null, audioJob?: BeatAudioSnapshot | null): BeatStatus {
  if (beat.state !== 'ready') return { label: 'Verificar pasta', tone: 'error' };
  if (audioJob && KEY_WAIT_AUDIO_STATES.includes(audioJob.state)) {
    return audioJob.state === 'queued'
      ? { label: 'Find Key na fila', tone: 'validate' }
      : { label: withPercent('Find Key', audioJob.progress), tone: 'validate' };
  }
  if (exportJob) {
    if (exportJob.delivery) return { label: 'Pronto no disco', tone: 'disk' };
    if (FAILED_STATES.includes(exportJob.state)) return { label: 'Erro', tone: 'error' };
    if (exportJob.state === 'analyzing') return { label: withPercent('Find Key', exportJob.progress), tone: 'validate' };
    if (exportJob.state === 'key_queued') return { label: 'Find Key na fila', tone: 'validate' };
    if (RENDER_STATES.includes(exportJob.state)) return { label: 'Renderizando', tone: 'render' };
    if (DELIVERY_STATES.includes(exportJob.state)) return { label: 'Entregando', tone: 'render' };
    if (exportJob.keyAnalysis && !exportJob.keyAnalysis.candidate) return { label: 'Precisa de tonalidade', tone: 'key' };
    if (exportJob.audioExported) return { label: 'Entrega pendente', tone: 'key' };
    if (['done', 'complete', 'delivered'].includes(exportJob.state)) return { label: 'Pronto no disco', tone: 'disk' };
  }
  if (beat.needsTempoReview) return { label: 'Revisar BPM', tone: 'key' };
  return beat.kind === 'audio'
    ? { label: 'Pronto para revisar', tone: 'idle' }
    : { label: 'Pronto para exportar', tone: 'idle' };
}

import type { ReactNode } from 'react';
import { CircleAlert, CircleCheck, Disc3, KeyRound, X } from 'lucide-react';
import type { BeatStatusTone } from './beat-status';

const ICONS: Record<BeatStatusTone, typeof Disc3> = {
  render: Disc3, validate: KeyRound, key: CircleAlert, disk: CircleCheck, idle: Disc3, error: CircleAlert,
};

// Decorative CD from mockup 01 (opacity instead of outlines).
export function DropDisc() {
  return <svg className="m-disc" width="170" height="170" viewBox="0 0 200 200" aria-hidden="true">
    <defs><radialGradient id="m-disc-g" cx="50%" cy="50%" r="50%">
      <stop offset="0" stopColor="#2a2b33" /><stop offset=".34" stopColor="#a78bfa" stopOpacity=".45" />
      <stop offset=".36" stopColor="#1b1c21" /><stop offset="1" stopColor="#c9c3e0" stopOpacity=".55" />
    </radialGradient></defs>
    <circle cx="100" cy="100" r="96" fill="url(#m-disc-g)" /><circle cx="100" cy="100" r="30" fill="#111216" /><circle cx="100" cy="100" r="7" fill="#15161a" />
  </svg>;
}

export type FilaRowProps = {
  tone: BeatStatusTone; label: string; title: ReactNode; sub: string; bpm: string; keyText: string;
  progress: number | 'run' | null; action: ReactNode; extras?: ReactNode; expanded: boolean; remove?: () => void; removeLabel?: string;
};

export function FilaRow({ tone, label, title, sub, bpm, keyText, progress, action, extras, expanded, remove, removeLabel }: FilaRowProps) {
  const Icon = ICONS[tone];
  return <>
    <div className="m-grid m-item">
      <div className="m-name">
        <div className={`m-thumb ${tone}`}><Icon size={16} strokeWidth={1.8} aria-hidden="true" /></div>
        <div style={{ minWidth: 0 }}><div className="m-t">{title}</div><div className="m-s">{sub}</div></div>
      </div>
      <div className="m-meta">{bpm}<small>{keyText}</small></div>
      <div className="m-state">
        <span className={`m-pill m-s-${tone}`} role="status">{label}</span>
        {progress !== null && <div className={`m-track${progress === 'run' ? ' run' : ''}`}><i style={progress === 'run' ? undefined : { width: `${Math.max(2, Math.min(100, progress))}%` }} /></div>}
      </div>
      <div className="m-act">{action}{remove && <button type="button" className="m-x" aria-label={removeLabel} title="Remove from queue" onClick={remove}><X size={14} /></button>}</div>
    </div>
    {extras && <div className="m-extra" hidden={!expanded}>{extras}</div>}
  </>;
}

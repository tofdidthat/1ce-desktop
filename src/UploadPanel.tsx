import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-dialog';

export type UploadDraft = { audio: string; stems: string; title: string; project: string };
export const emptyUploadDraft: UploadDraft = { audio: '', stems: '', title: '', project: '' };
const fileName = (path: string) => path.split(/[\\/]/).at(-1) || '';

export function UploadPanel({ draft, onDraft, onBusy, disabled }: {
  draft: UploadDraft;
  onDraft: (draft: UploadDraft) => void;
  onBusy: (busy: boolean) => void;
  disabled: boolean;
}) {
  const [account, setAccount] = useState<number | null>(null);
  const [pending, setPending] = useState('');
  const [error, setError] = useState('');
  const [result, setResult] = useState('');
  useEffect(() => {
    if (disabled) return;
    void invoke<number | null>('desktop_upload_account').then(setAccount).catch(() => setAccount(null));
  }, [disabled]);

  useEffect(() => { setResult(''); setError(''); }, [draft.audio, draft.stems, draft.title, draft.project]);

  async function choose(kind: 'audio' | 'stems') {
    try {
      const path = await open({ multiple: false, directory: false, filters: kind === 'audio'
        ? [{ name: 'Audio', extensions: ['mp3', 'wav'] }]
        : [{ name: 'Stems ZIP', extensions: ['zip'] }] });
      if (typeof path !== 'string') return;
      if (kind === 'audio') onDraft({ ...draft, audio: path, stems: '', title: fileName(path).replace(/\.[^.]+$/, '') });
      else onDraft({ ...draft, stems: path });
    } catch { setError('Could not open the file picker.'); }
  }

  async function run(action: 'connect' | 'disconnect' | 'upload') {
    if (pending) return;
    setError('');
    setResult('');
    setPending(action);
    onBusy(true);
    try {
      if (action === 'connect') setAccount(await invoke<number>('authorize_desktop_upload'));
      else if (action === 'disconnect') {
        await invoke('disconnect_desktop_upload');
        setAccount(null);
      } else if (account) {
        const beat = await invoke<{ id: string; reused: boolean }>('upload_private_beat', {
          account, title: draft.title, audioPath: draft.audio, stemsPath: draft.stems || null,
        });
        setResult(beat.reused ? 'This audio is already in your private 1CE library. The existing beat was kept.' : 'Beat saved to your private 1CE library.');
      }
    } catch (cause) {
      setError(String(cause));
      setAccount(await invoke<number | null>('desktop_upload_account').catch(() => null));
    } finally { setPending(''); onBusy(false); }
  }

  const busy = disabled || !!pending;
  return <div className="page-content">
    <header className="page-heading"><div><h1>Upload to 1CE</h1><p className="page-description">Save an MP3 or WAV to your private 1CE library. You can attach a stems ZIP.</p></div></header>
    <section className="project-surface upload-surface" aria-label="1CE upload">
      <div className="surface-toolbar">
        <div className="surface-title"><h2>{account ? `1CE account #${account}` : '1CE account'}</h2></div>
        <button type="button" className="secondary-button" disabled={busy}
          onClick={() => void run(account ? 'disconnect' : 'connect')}>{account ? 'Disconnect' : 'Connect in browser'}</button>
      </div>
      <div className="onece-upload-fields">
        {draft.project && <p>Explorer selection <strong>{draft.project}</strong></p>}
        {draft.project && !draft.audio && <p>Choose the rendered audio for this project. If you haven’t rendered it yet, use Export 1ce.</p>}
        <label>Beat title <input value={draft.title} maxLength={180} disabled={busy} onChange={event => onDraft({ ...draft, title: event.target.value })} /></label>
        <div><button type="button" className="secondary-button" disabled={busy} onClick={() => void choose('audio')}>Choose audio</button> <span title={draft.audio}>{draft.audio ? fileName(draft.audio) : 'No MP3 or WAV selected'}</span></div>
        <div><button type="button" className="secondary-button" disabled={busy || !draft.audio} onClick={() => void choose('stems')}>Choose stems ZIP</button> <span title={draft.stems}>{draft.stems ? fileName(draft.stems) : 'Optional'}</span>{draft.stems && <> <button type="button" className="secondary-button" disabled={busy} onClick={() => onDraft({ ...draft, stems: '' })}>Remove stems</button></>}</div>
        <div><button type="button" className="primary-button" disabled={busy || !account || !draft.audio || !draft.title.trim()} onClick={() => void run('upload')}>Upload private beat</button></div>
        {pending && <p role="status">{pending === 'connect' ? 'Approve the connection in your browser.' : pending === 'upload' ? 'Uploading and verifying files…' : 'Disconnecting…'}</p>}
        {result && <p role="status">{result}</p>}
        {error && <p role="alert">{error}</p>}
      </div>
    </section>
  </div>;
}

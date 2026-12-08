import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { confirm } from '@tauri-apps/plugin-dialog';
import { AudioLines, FileMusic, FolderOpen } from 'lucide-react';
import { reviewedKey, type KeyAnalysis } from './audio-queue';
import { audioStem, generatedTitle, metadataOnly, readReviewPreference, reviewAudioBlob, reviewTitleKey, reviewUploadDraft, selectedAudio, writeReviewPreference, type Local, type Outcome, type Preview } from './beat-review-model';
import type { BeatFolder } from './beat-queue-state';
import type { DeliveryReceipt } from './DeliveryPanel';
import type { UploadDraft } from './queue-upload';
import './beat-review.css';

type Props = {
  beat: BeatFolder;
  beatId: string;
  existingNames: string[];
  initialName: string;
  smartRename: boolean;
  toggleSmartRename: () => void;
  template: string;
  browserPreview: boolean;
  busy: boolean;
  setBusy: (value: boolean) => void;
  onRenamed: (outcome: Outcome, title: string) => Promise<void>;
  onRecovery: () => Promise<void>;
  delivery?: DeliveryReceipt | null;
  onUpload: (draft: UploadDraft) => void;
};

function ReviewPlayer({ label, item, load }: { label: string; item: string; load: () => Promise<ArrayBuffer> }) {
  const [status, setStatus] = useState('');
  const [src, setSrc] = useState('');
  const resource = useRef('');
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (resource.current) URL.revokeObjectURL(resource.current);
    };
  }, []);

  async function prepareAudio() {
    setStatus('Loading audio…');
    try {
      const raw = await load();
      if (!mounted.current) return;
      resource.current = URL.createObjectURL(reviewAudioBlob(raw));
      setSrc(resource.current);
      setStatus('');
    } catch (cause) { if (mounted.current) setStatus(String(cause)); }
  }
  return <div className="review-player">
    {src ? <audio controls aria-label={label} src={src} autoPlay onError={() => setStatus('This audio format could not be played.')} />
      : <button type="button" className="review-button" aria-label={label} disabled={status === 'Loading audio…'} onClick={() => void prepareAudio()}><AudioLines size={15} /> Play {item}</button>}
    {status && <span role="status">{status}</span>}
  </div>;
}

function localSource(local: Local, audio: string): string {
  const candidates = [local.folderName, audioStem(local.projectFile || ''), audioStem(audio)];
  return candidates.find(name => !metadataOnly(name)) || candidates.find(Boolean) || '';
}

export function BeatReview({ beat, beatId, existingNames, initialName, smartRename, toggleSmartRename, template, browserPreview, busy, setBusy, onRenamed, onRecovery, delivery, onUpload }: Props) {
  const [local, setLocal] = useState<Local | null>(null);
  const [audio, setAudio] = useState('');
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null);
  const [name, setName] = useState(initialName);
  const [draftTouched, setDraftTouched] = useState(false);
  const [analysis, setAnalysis] = useState<KeyAnalysis | null>(null);
  const [operating, setOperating] = useState(false);
  const activeOperation = useRef(false);
  const locked = operating || busy;
  const localSelection = { path: beat.folder, audioFile: audio || null, projectFile: local?.projectFile || null };

  const source = local ? localSource(local, audio) : beat.folderName;
  const revision = JSON.stringify([beatId, beat.folder, localSelection.projectFile, audio, name]);
  const currentRevision = useRef(revision);
  currentRevision.current = revision;

  useEffect(() => () => { currentRevision.current = ''; }, []);

  useEffect(() => {
    let disposed = false;
    const read = browserPreview ? Promise.resolve({
      folderName: beat.folderName, projectFile: beat.projectFile, audioFiles: [], bpm: beat.bpm ?? null, needsTempoReview: false,
    }) : invoke<Local>('inspect_review_beat', { path: beat.folder });
    void read.then(value => {
      if (disposed) return;
      setLocal(value);
      setAudio(selectedAudio(value));
    }).catch(cause => { if (!disposed) setNotice({ text: String(cause), error: true }); });
    return () => { disposed = true; };
  }, [beat.folder, browserPreview]);

  useEffect(() => {
    if (!local || draftTouched) return;
    const needsTitle = metadataOnly(source) && metadataOnly(initialName);
    const original = needsTitle ? source : metadataOnly(initialName) ? source : initialName;
    if (!smartRename) {
      setName(original);
      return;
    }
    let title = original;
    if (needsTitle) {
      const assigned = readReviewPreference<Record<string, string>>('generatedTitles', {});
      if (assigned[beatId] && existingNames.some(entry => reviewTitleKey(entry) === reviewTitleKey(assigned[beatId]))) delete assigned[beatId];
      const generated = generatedTitle(beatId, assigned, existingNames);
      writeReviewPreference('generatedTitles', { ...assigned, [beatId]: generated });
      title = [generated, original].filter(Boolean).join(' ');
    }
    title = title.replace(/^@?(?:tofdidthat|0xthf)\s+/i, '').replace(/\s+@0xthf$/i, ' @tofdidthat');
    if (browserPreview) {
      setName(title);
      return;
    }
    let disposed = false;
    void invoke<{ proposed: string }>('preview_beat_name', { title, flpBpm: local.bpm, detectedKey: null, template })
      .then(value => { if (!disposed) setName(value.proposed); })
      .catch(() => { if (!disposed) setName(title); });
    return () => { disposed = true; };
  }, [audio, beatId, browserPreview, draftTouched, existingNames, initialName, local, smartRename, source, template]);

  async function renameLocally() {
    if (locked || browserPreview || activeOperation.current) return;
    const operation = 'rename_local';
    const exact = currentRevision.current;
    const revisionId = crypto.randomUUID();
    activeOperation.current = true;
    setOperating(true);
    setBusy(true);
    setNotice(null);
    try {
      const preview = await invoke<Preview>('prepare_beat_review', { request: {
        beatId, revision: revisionId, operation, local: localSelection, title: name.trim(),
      } });
      if (exact !== currentRevision.current) return;
      const approved = await confirm(['Local files', '', 'Before', ...preview.before, '', 'After', ...preview.after].join('\n'),
        { title: 'Rename locally', kind: 'warning', okLabel: 'Rename locally', cancelLabel: 'Cancel' });
      if (!approved || exact !== currentRevision.current) return;
      const outcome = await invoke<Outcome>('apply_beat_review', { id: preview.id, revision: revisionId, operation });
      if (outcome.newPath) await onRenamed(outcome, name.trim());
    } catch (cause) {
      setNotice({ text: String(cause), error: true });
      await onRecovery();
    } finally {
      activeOperation.current = false;
      setOperating(false);
      setBusy(false);
    }
  }

  async function findKey() {
    if (!audio || locked || browserPreview || activeOperation.current) return;
    activeOperation.current = true;
    setBusy(true);
    setNotice(null);
    setAnalysis(null);
    try {
      const path = beat.kind === 'audio' ? beat.folder : beat.folder + (beat.folder.includes('\\') ? '\\' : '/') + audio;
      setAnalysis(await invoke<KeyAnalysis>('analyze_audio_key', { path }));
    } catch (cause) { setNotice({ text: String(cause), error: true }); }
    finally { activeOperation.current = false; setBusy(false); }
  }

  async function applyKey() {
    const value = analysis && reviewedKey(analysis);
    if (!value || locked) return;
    const exact = currentRevision.current;
    try {
      const base = name.trim() || source;
      const result = await invoke<{ proposed: string }>('preview_review_key', { title: base, flpBpm: local?.bpm ?? null, detectedKey: value, template });
      if (exact !== currentRevision.current) return;
      setDraftTouched(true);
      setName(result.proposed);
      setAnalysis(null);
    } catch (cause) { setNotice({ text: String(cause), error: true }); }
  }

  const editedName = name.trim();
  const localReady = !!local && (beat.kind === 'audio' ? !!audio : !!local.projectFile);
  const localUnchanged = local?.folderName === editedName &&
    (!local.projectFile || local.projectFile === editedName + '.flp') &&
    (!audio || audioStem(audio) === editedName);
  const upload = local ? reviewUploadDraft(beat, local, audio, name, delivery) : null;
  const libraryStatus = !local ? 'Local files must be available to prepare an upload.'
    : upload?.audio ? 'Review the files and save a private beat in Upload.'
    : local.audioFiles.length ? 'Choose a local WAV or MP3 to prepare the upload.'
    : 'Export the project or add a WAV or MP3 to prepare the upload.';

  return <section className="beat-review-panel" aria-labelledby="beat-review-heading">
    <header className="beat-review-header">
      <div><h2 id="beat-review-heading">Beat Review</h2><p title={beat.folder}>{beat.folderName}</p></div>
      <div className="review-destination"><span>Destination</span><strong>1CE Library</strong></div>
    </header>

    <div className="review-comparison">
      <article className="review-version">
        <h3><FolderOpen size={15} /> Local</h3>
        <p title={local?.projectFile || ''}>{local?.projectFile || (local ? 'No FLP selected' : 'Inspecting files…')}</p>
        <label>Local audio
          <select value={audio} disabled={locked || !local?.audioFiles.length} onChange={event => { setAudio(event.target.value); setAnalysis(null); }}>
            <option value="">{local?.audioFiles.length ? 'Choose audio' : 'No WAV or MP3 in this folder'}</option>
            {local?.audioFiles.map(file => <option key={file} value={file}>{file}</option>)}
          </select>
        </label>
        {audio && <ReviewPlayer key={beat.folder + audio} label="Play local audio" item="local audio" load={() => invoke('play_review_audio', { local: localSelection })} />}
        <p>{local?.bpm ? local.bpm + ' BPM' : 'BPM unavailable'}{local?.needsTempoReview && ' · Check FLP tempo'}</p>
      </article>

      <article className="review-version">
        <h3><FileMusic size={15} /> 1CE Library</h3>
        <p>{libraryStatus}</p>
        {upload?.audio && <p title={upload.audio}>{upload.audio.split(/[\\/]/).at(-1)}{upload.stems ? ' + stems ZIP' : ''}</p>}
      </article>
    </div>

    <div className="review-name">
      <div className="review-name-heading">
        <h3>Name preview</h3>
        <label className="review-smart-rename"><input type="checkbox" checked={smartRename} disabled={locked} onChange={() => { setDraftTouched(false); toggleSmartRename(); }} /> Smart Rename</label>
      </div>
      <input type="text" aria-label="Proposed beat name" value={name} maxLength={120} disabled={locked} spellCheck={false} onChange={event => { setDraftTouched(true); setName(event.target.value); }} />
      <div className="review-key">
        <button type="button" className="review-button" disabled={locked || browserPreview || !audio} onClick={() => void findKey()}>Find Key</button>
        {analysis && <span role="status">{analysis.candidate ? analysis.candidate.root + ' ' + analysis.candidate.mode + ' · review estimate' : 'Key inconclusive'}</span>}
        {analysis && reviewedKey(analysis) && <button type="button" className="review-button" disabled={locked} onClick={() => void applyKey()}>Use estimate</button>}
      </div>
    </div>
    <div className="review-actions">
      <button type="button" className="review-button" disabled={locked || browserPreview || !editedName || !localReady || localUnchanged} onClick={() => void renameLocally()}>Rename locally</button>
      <button type="button" className="review-button" disabled={locked || browserPreview || !upload?.audio || !editedName}
        title="Upload this beat to your 1CE Library as private" onClick={() => { if (upload?.audio) onUpload(upload); }}>Upload to 1CE</button>
    </div>
    {notice && <p className={notice.error ? 'review-error' : 'review-notice'} role={notice.error ? 'alert' : 'status'}>{notice.text}</p>}
  </section>;
}

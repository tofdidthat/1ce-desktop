import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { confirm } from '@tauri-apps/plugin-dialog';
import { AudioLines, FileMusic, FolderOpen, RefreshCw } from 'lucide-react';
import { reviewedKey, type KeyAnalysis } from './audio-queue';
import { audioStem, generatedTitle, latestTracks, matchedGroup, metadataOnly, readReviewPreference, reviewAudioBlob, reviewTitleKey, selectedAudio, writeReviewPreference, type Catalog, type Local, type Operation, type Outcome, type Preview, type Project } from './beat-review-model';
import type { BeatFolder } from './beat-queue-state';
import './beat-review.css';

const emptyCatalog: Catalog = { tracks: [], folders: [] };
const actions: Record<Operation, string> = {
  rename_local: 'Rename locally',
  rename_samply: 'Rename on Samply',
  upload_samply: 'Send to Samply',
};

const demoProject = { id: 'example', name: 'Example project' };
const demoCatalog: Catalog = {
  folders: [],
  tracks: [
    { id: 'new', group: 'stack', name: 'bigtruck 140 E', path: 'bigtruck / bigtruck 140 E', parentId: null, created: 2, modified: 2 },
    { id: 'old', group: 'stack', name: 'bigtruck', path: 'bigtruck / bigtruck', parentId: null, created: 1, modified: 1 },
  ],
};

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

export function BeatReview({ beat, beatId, existingNames, initialName, smartRename, toggleSmartRename, template, browserPreview, busy, setBusy, onRenamed, onRecovery }: Props) {
  const [local, setLocal] = useState<Local | null>(null);
  const [audio, setAudio] = useState('');
  const [destination, setDestination] = useState('samply');
  const [projects, setProjects] = useState<Project[]>([]);
  const [project, setProject] = useState(() => browserPreview ? demoProject.id : readReviewPreference('samplyProject', ''));
  const [folder, setFolder] = useState('');
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [remoteGroup, setRemoteGroup] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [remoteError, setRemoteError] = useState('');
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null);
  const [name, setName] = useState(initialName);
  const [draftTouched, setDraftTouched] = useState(false);
  const [analysis, setAnalysis] = useState<KeyAnalysis | null>(null);
  const [operating, setOperating] = useState(false);
  const activeOperation = useRef(false);
  const locked = operating || busy;
  const localSelection = { path: beat.folder, audioFile: audio || null, projectFile: local?.projectFile || null };

  const source = local ? localSource(local, audio) : beat.folderName;
  const linked = readReviewPreference<string>('samplyLink.' + beatId + '.' + project, '');
  const inferred = catalog ? matchedGroup(catalog, [source, beat.folderName, audio, local?.projectFile || '', initialName]) : '';
  const group = remoteGroup ?? (linked || inferred);
  const availableTracks = catalog ? latestTracks(catalog) : [];
  const remote = availableTracks.find(track => track.group === group);
  const revision = JSON.stringify([beatId, beat.folder, localSelection.projectFile, audio, destination, project, folder, remote?.id, remote?.name, remote?.modified, name]);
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
    if (destination !== 'samply') return;
    let disposed = false;
    setRemoteError('');
    const load = browserPreview ? Promise.resolve([demoProject]) : invoke<Project[]>('samply_projects');
    void load.then(items => {
      if (disposed) return;
      setProjects(items);
      setProject(value => items.some(item => item.id === value) ? value : (items.length === 1 ? items[0].id : ''));
      if (!items.length) setRemoteError('No Samply projects available for this connection.');
    }).catch(cause => {
      if (disposed) return;
      setProjects([]);
      setRemoteError(String(cause));
    });
    return () => { disposed = true; };
  }, [destination, browserPreview, refresh]);

  useEffect(() => {
    setCatalog(null);
    if (destination !== 'samply' || !project || !projects.some(item => item.id === project)) return;
    let disposed = false;
    const load = browserPreview ? Promise.resolve(demoCatalog) : invoke<Catalog>('samply_catalog', { project });
    void load.then(value => {
      if (disposed) return;
      setCatalog(value);
      setFolder(current => value.folders.some(item => item.id === current) ? current : '');
      writeReviewPreference('samplyProject', project);
    }).catch(cause => { if (!disposed) setRemoteError(String(cause)); });
    return () => { disposed = true; };
  }, [destination, project, projects, browserPreview, refresh]);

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
      const usedCatalog = catalog ?? emptyCatalog;
      const existing = [...existingNames, ...usedCatalog.tracks.map(track => track.name)];
      if (assigned[beatId] && existing.some(entry => reviewTitleKey(entry) === reviewTitleKey(assigned[beatId]))) delete assigned[beatId];
      const generated = generatedTitle(beatId, assigned, existing);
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
  }, [audio, beatId, browserPreview, catalog, draftTouched, existingNames, initialName, local, smartRename, source, template]);

  async function run(operation: Operation) {
    if (locked || browserPreview || activeOperation.current) return;
    const exact = currentRevision.current;
    const revisionId = crypto.randomUUID();
    activeOperation.current = true;
    setOperating(true);
    setBusy(true);
    setNotice(null);
    try {
      const preview = await invoke<Preview>('prepare_beat_review', { request: {
        beatId, revision: revisionId, operation, local: localSelection, title: name.trim(),
        project: project || null, folder: folder || null, remote: remote ?? null,
      } });
      if (exact !== currentRevision.current) return;
      const projectLabel = projects.find(item => item.id === project)?.name;
      const uploadFolder = operation === 'upload_samply' ? catalog?.folders.find(item => item.id === folder)?.path : undefined;
      const target = operation === 'rename_local' ? 'Local files' : [projectLabel, uploadFolder].filter(Boolean).join(' / ');
      const approved = await confirm([target, '', 'Before', ...preview.before, '', 'After', ...preview.after].join('\n'),
        { title: actions[operation], kind: 'warning', okLabel: actions[operation], cancelLabel: 'Cancel' });
      if (!approved || exact !== currentRevision.current) return;
      const outcome = await invoke<Outcome>('apply_beat_review', { id: preview.id, revision: revisionId, operation });
      if (project && remote) writeReviewPreference('samplyLink.' + beatId + '.' + project, remote.group);
      if (outcome.newPath) await onRenamed(outcome, name.trim());
      if (operation !== 'rename_local') {
        setNotice({ text: operation === 'upload_samply' ? 'Samply accepted the audio. Processing may take a moment.' : 'Samply title updated.' });
        setRefresh(value => value + 1);
      }
    } catch (cause) {
      setNotice({ text: String(cause), error: true });
      if (operation === 'rename_local') await onRecovery();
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
  const samplyReady = destination === 'samply' && !!catalog;
  return <section className="beat-review-panel" aria-labelledby="beat-review-heading">
    <header className="beat-review-header">
      <div><h2 id="beat-review-heading">Beat Review</h2><p title={beat.folder}>{beat.folderName}</p></div>
      <label>Destination
        <select value={destination} disabled={locked} onChange={event => setDestination(event.target.value)}>
          <option value="samply">Samply</option><option value="1ce">1CE Library</option><option value="other">Other destinations</option>
        </select>
      </label>
    </header>

    {destination === 'samply' && projects.length > 0 && <div className="review-destination">
      <label>Samply project
        <select value={project} disabled={locked} onChange={event => { setCatalog(null); setProject(event.target.value); setRemoteGroup(null); setFolder(''); }}>
          <option value="">Choose a project</option>{projects.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </label>
      <button className="review-button icon" type="button" title="Refresh Samply catalog" aria-label="Refresh Samply catalog" disabled={locked} onClick={() => { setCatalog(null); setRefresh(value => value + 1); }}><RefreshCw size={15} /></button>
    </div>}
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
        <h3><FileMusic size={15} /> {destination === 'samply' ? 'Latest on Samply' : destination === '1ce' ? '1CE Library' : 'Other destinations'}</h3>
        {destination !== 'samply' ? <p>This destination is not connected.</p> : remoteError ? <p role="status">{remoteError} <button type="button" className="review-button" disabled={locked} onClick={() => setRefresh(value => value + 1)}>Retry</button></p> : !catalog
          ? <p>{project || !projects.length ? 'Loading Samply…' : 'Choose a Samply project to compare versions.'}</p> : <>
            <p title={remote?.path || ''}>{remote?.path || 'No matching version selected'}</p>
            <label>Samply beat
              <select value={remote?.group || ''} disabled={locked} onChange={event => {
                setRemoteGroup(event.target.value);
                writeReviewPreference('samplyLink.' + beatId + '.' + project, event.target.value);
              }}>
                <option value="">No linked beat</option>{availableTracks.map(track => <option key={track.group} value={track.group}>{track.path}</option>)}
              </select>
            </label>
            {remote && !browserPreview && <ReviewPlayer key={project + remote.id + remote.modified} label="Play latest Samply audio" item="Samply audio" load={() => invoke('play_samply_audio', { project, file: remote.id })} />}
            {!remote && <label>Send to folder<select value={folder} disabled={locked} onChange={event => setFolder(event.target.value)}>
              <option value="">Project root</option>{catalog.folders.map(item => <option key={item.id} value={item.id}>{item.path}</option>)}
            </select></label>}
          </>}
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
      <button type="button" className="review-button" disabled={locked || browserPreview || !editedName || !localReady || localUnchanged} onClick={() => void run('rename_local')}>{actions.rename_local}</button>
      {destination === 'samply' && <button type="button" className="review-button" disabled={locked || browserPreview || !editedName || !local || !samplyReady || !remote || remote.name === editedName} onClick={() => void run('rename_samply')}>{actions.rename_samply}</button>}
      {destination === 'samply' && <button type="button" className="review-button" disabled={locked || browserPreview || !editedName || !audio || !samplyReady || !!remote || !!inferred || !!linked} onClick={() => void run('upload_samply')}>{actions.upload_samply}</button>}
    </div>
    {notice && <p className={notice.error ? 'review-error' : 'review-notice'} role={notice.error ? 'alert' : 'status'}>{notice.text}</p>}
  </section>;
}

import { useEffect, useMemo, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { QueueFooterActions } from './QueueFooterActions';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { emit, listen } from '@tauri-apps/api/event';
import { confirm, open } from '@tauri-apps/plugin-dialog';
import { loadSmartRenamePreference, saveSmartRenamePreference, smartRenamePreview } from './smart-rename-preview';
import { QueueTitle } from './QueueTitle';
import { BeatReview } from './BeatReview';
import { readReviewPreference, writeReviewPreference, type Outcome } from './beat-review-model';
import { DeliveryPanel, DeliveryRecovery, type DeliveryReceipt } from './DeliveryPanel';
import { ProductionTimerHistory, type TimerSnapshot } from './ProductionTimer';
import { emptyUploadDraft, UploadPanel, type UploadDraft } from './UploadPanel';
import { BEAT_QUEUE_EVENT, QUEUE_ACTION, QUEUE_ACTION_STATE, analyzableBeat, exportableBeat, isAudioBeat, receiveBeatQueue, mergeQueuePaths, canRunQueueAction, publishBeatQueue, readBeatQueue, type BeatFolder, type BeatQueueUpdate } from './beat-queue-state';
import { reviewedKey, type KeyAnalysis, type AudioStatus, type AudioRenameResult } from './audio-queue';
import { beatStatus } from './beat-status';
import {
  ArrowDownToLine, CircleAlert,
  CircleHelp, CloudUpload, FileAudio2, FolderClosed,
  Clock3, Headphones, HardDrive, ListMusic, Settings2, Sparkles, Timer, X,
} from 'lucide-react';

type Section = 'organize' | 'timer' | 'review' | 'upload' | 'settings';
const sectionIds: Section[] = ['organize', 'timer', 'review', 'upload', 'settings'];
// Reopen the last section; the queue is the first-run default.
function readLastSection(): Section {
  try {
    const value = window.localStorage.getItem('onece.lastSection') as Section | null;
    return value && sectionIds.includes(value) ? value : 'organize';
  } catch { return 'organize'; }
}
type AudioFormat = 'wav' | 'mp3' | 'both';
type ScanState = BeatFolder['state'];
type AppStatus = { version: string; scanOnly: boolean; exportEngineReady: boolean };
type RenamePlan = { id: string; oldFolder: string; newFolder: string; oldFile: string; newFile: string };
type ExportConfig = { executable: string; mp3Folder: string; stemsFolder: string; projectsFolder: string; compatibilityMode: boolean };
type ExportJob = { folder: string; state: string; message: string; output: string | null; audioExported: boolean; uploadReady: boolean; keyAnalysis?: KeyAnalysis | null; keyProgress?: number | null; delivery?: DeliveryReceipt | null };
type ExportStatus = { jobs: ExportJob[]; running: boolean };
type ExplorerRequest = { action: 'export' | 'upload'; path: string };
type ExplorerSelection = { folder: string; project: string; audio: string | null };
const pathName = (path: string) => path.split(/[\\/]/).at(-1)?.toLowerCase();
const defaultTemplate = '{name} {bpm} {key} {producer}';

const browserPreview = typeof window !== 'undefined' && !('__TAURI_INTERNALS__' in window);

const sampleFolders: BeatFolder[] = [
  { folder: 'preview/bigtruck', folderName: 'bigtruck 140 e @tofdidthat', displayName: 'bigtruck', keyHint: 'E', bpm: 140, projectFile: 'bigtruck 140 e @tofdidthat.flp', projectCount: 1, state: 'ready', detail: 'Example project' },
  { folder: 'preview/sup', folderName: 'sup 140 f @tofdidthat', displayName: 'sup', keyHint: 'F', bpm: 140, projectFile: 'sup 140 f @tofdidthat.flp', projectCount: 1, state: 'ready', detail: 'Example project' },
  { folder: 'preview/spider', folderName: 'spider 140 f# @tofdidthat', displayName: 'spider', keyHint: 'F#', bpm: 140, projectFile: 'spider 140 f# @tofdidthat.flp', projectCount: 1, state: 'ready', detail: 'Example project' },
];

const sections = [
  { id: 'organize', label: 'Fila', Icon: ListMusic },
  { id: 'timer', label: 'Produzir', Icon: Timer },
  { id: 'review', label: 'Revisar', Icon: Headphones },
  { id: 'upload', label: 'Enviar', Icon: CloudUpload },
  { id: 'settings', label: 'Ajustes', Icon: Settings2 },
] as const;

function prettyState(state: ScanState) {
  return state === 'ready' ? 'Ready' : state === 'missing' ? 'No FLP' :
    state === 'multiple' ? 'Multiple FLPs' : 'Invalid folder';
}

function KeyResult({ result }: { result: KeyAnalysis }) {
  return <div className="queue-key-result">
    <span>{result.candidate ? `Key estimate: ${result.candidate.root} ${result.candidate.mode} · review` : 'Key inconclusive'}</span>
    <details><summary>Details</summary><span>{result.reason}. Experimental; confidence is not calibrated.</span>
      {result.alternatives.length > 0 && <span>Alternatives: {result.alternatives.map(c => `${c.root} ${c.mode}`).join(' / ')}</span>}
      <span>Audio: {result.audioPath}</span>
    </details>
  </div>;
}

function NavItem({ label, Icon, active, onClick }: {
  label: string;
  Icon: typeof ListMusic;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button type="button" className={`nav-item${active ? ' active' : ''}`} onClick={onClick} aria-current={active ? 'page' : undefined} title={label}>
      <Icon size={18} strokeWidth={1.85} aria-hidden="true" />
      <span>{label}</span>
      {active && <span className="nav-active-indicator" aria-hidden="true" />}
    </button>
  );
}

export default function App() {
  const [section, setSection] = useState<Section>(readLastSection);
  const [uploadDraft, setUploadDraft] = useState<UploadDraft>(emptyUploadDraft);
  const [uploadBusy, setUploadBusy] = useState(false);
  const [explorerSignal, setExplorerSignal] = useState(0);
  const [folders, setFolders] = useState<BeatFolder[]>(() => readBeatQueue());
  const [selectedPath, setSelectedPath] = useState(() => readReviewPreference('selectedPath', ''));
  const [reviewIds, setReviewIds] = useState(() => readReviewPreference<Record<string, string>>('identities', {}));
  const [manualNames, setManualNames] = useState<Record<string, string>>({});
  const renameName = (beat: BeatFolder) => manualNames[beat.folder] || (smartRename ? beat.namePreview : null);
  const [showExamples, setShowExamples] = useState(browserPreview);
  const [nameTemplate, setNameTemplate] = useState(() => {
    try { return window.localStorage.getItem('onece.filenameTemplate') || defaultTemplate; }
    catch { return defaultTemplate; }
  });
  const [templateDraft, setTemplateDraft] = useState(nameTemplate);
  // Draft format/stems preferences are visual only until the Rust renderer is ready.
  const [audioFormat, setAudioFormat] = useState<AudioFormat>(() => {
    try {
      const value = window.localStorage.getItem('onece.previewAudioFormat');
      return value === 'wav' || value === 'mp3' || value === 'both' ? value : 'both';
    } catch { return 'both'; }
  });
  const [includeStems, setIncludeStems] = useState(() => {
    try { return window.localStorage.getItem('onece.previewStems') === 'true'; }
    catch { return false; }
  });
  // Editing previews never writes files; Rename explicitly applies the queue names.
  const [smartRename, setSmartRename] = useState(() => {
    try { return loadSmartRenamePreference(window.localStorage); }
    catch { return false; }
  });
  const toggleSmartRename = () => {
    const next = !smartRename;
    setSmartRename(next);
    try { saveSmartRenamePreference(window.localStorage, next); }
    catch { /* Keep the current selection when local storage is unavailable. */ }
  };
  const [templateMessage, setTemplateMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<AppStatus | null>(null);
  const [draggingFolders, setDraggingFolders] = useState(false);
  const [renameMessage, setRenameMessage] = useState<string | null>(null);
  const [recoveries, setRecoveries] = useState<RenamePlan[]>([]);
  const [exportConfig, setExportConfig] = useState<ExportConfig>({ executable: '', mp3Folder: '', stemsFolder: '', projectsFolder: '', compatibilityMode: true });
  const [exportJobs, setExportJobs] = useState<ExportJob[]>([]);
  const [exportBusy, setExportBusy] = useState(false);
  const [audioStatus, setAudioStatus] = useState<AudioStatus>({ running: false, jobs: [] });
  const [audioBusy, setAudioBusy] = useState(false);
  const audioRef = useRef(false);
  const audioEpoch = useRef(0);
  const [timerSettings, setTimerSettings] = useState<TimerSnapshot | null>(null);
  const [timerHistoryVersion, setTimerHistoryVersion] = useState(0);
  const exportRef = useRef(false);
  const exportEpoch = useRef(0);
  const renameBatchRef = useRef(false);
  const renameFailures = useRef<string[]>([]);
  const receivedQueue = useRef<string | null>(null);
  const queuePanelRef = useRef<HTMLElement | null>(null);
  const scanningRef = useRef(false);
  function deliveryBusy(value: boolean) { scanningRef.current = value; setBusy(value); }

  useEffect(() => {
    if (browserPreview) return;
    let disposed = false;
    let stop: (() => void) | undefined;
    void listen('explorer-request', () => setExplorerSignal(value => value + 1)).then(unlisten => {
      if (disposed) { unlisten(); return; }
      stop = unlisten;
      setExplorerSignal(value => value + 1);
    }).catch(() => setError('The Explorer menu is unavailable.'));
    return () => { disposed = true; stop?.(); };
  }, []);

  const processedExplorerSignal = useRef(0);
  useEffect(() => {
    if (browserPreview || explorerSignal === processedExplorerSignal.current || busy || exportBusy || audioBusy || uploadBusy ||
        scanningRef.current || exportRef.current || audioRef.current || renameBatchRef.current) return;
    processedExplorerSignal.current = explorerSignal;
    scanningRef.current = true;
    setBusy(true);
    void (async () => {
      try {
        const requests = await invoke<ExplorerRequest[]>('take_explorer_requests');
        let queue = folders;
        for (const request of requests) {
          setSection(request.action === 'export' ? 'organize' : 'upload');
          try {
            const selection = await invoke<ExplorerSelection>('resolve_explorer_selection', { path: request.path });
            if (request.action === 'upload') {
              const receipt = exportJobs.find(job => job.folder.toLowerCase() === selection.folder.toLowerCase() && job.delivery?.uploadReady)?.delivery;
              const name = receipt?.finalName.toLowerCase();
              const audio = receipt?.destinations.find(path => pathName(path) === `${name}.mp3`)
                || receipt?.destinations.find(path => pathName(path) === `${name}.wav`) || selection.audio || '';
              const stems = receipt?.destinations.find(path => /\.zip$/i.test(path)) || '';
              setUploadDraft({ audio, stems, title: receipt?.finalName || selection.project.replace(/\.flp$/i, ''), project: selection.project });
            } else {
              const [beat] = await invoke<BeatFolder[]>('scan_beat_folders', { paths: [selection.folder], template: nameTemplate });
              if (!beat || beat.projectFile !== selection.project) throw new Error('The project selection changed. Open it from Explorer again.');
              const same = (item: BeatFolder) => item.folder.toLowerCase() === beat.folder.toLowerCase();
              if (queue.length >= 250 && !queue.some(same)) throw new Error('The Beat Queue is full. Remove a beat and try again.');
              queue = queue.some(same) ? queue.map(item => same(item) ? beat : item) : [...queue, beat];
              setFolders(queue);
              setSelectedPath(beat.folder);
            }
            setError(null);
          } catch (cause) {
            if (request.action === 'upload') setUploadDraft(emptyUploadDraft);
            setError(String(cause));
          }
        }
      } catch (cause) { setError(String(cause)); }
      finally { scanningRef.current = false; setBusy(false); }
    })();
  }, [explorerSignal, busy, exportBusy, audioBusy, uploadBusy, exportJobs, folders, nameTemplate]);

  useEffect(() => {
    if (browserPreview) return;
    let disposed = false, pending = false;
    const poll = async () => {
      if (pending || scanningRef.current) return;
      pending = true;
      const epoch = audioEpoch.current;
      try {
        const snapshot = await invoke<AudioStatus>('audio_analysis_status');
        if (disposed || epoch !== audioEpoch.current) return;
        setAudioStatus(snapshot); audioRef.current = snapshot.running; setAudioBusy(snapshot.running);
      } catch (cause) {
        if (!disposed && audioRef.current) setError(`Find Key status unavailable: ${String(cause)}`);
      } finally { pending = false; }
    };
    void poll(); const timer = window.setInterval(() => void poll(), 500);
    return () => { disposed = true; window.clearInterval(timer); };
  }, []);

  async function findAudioKeys() {
    if (browserPreview || scanningRef.current || renameBatchRef.current || exportRef.current || audioRef.current) return;
    const selected = folders.filter(analyzableBeat);
    if (!selected.length) return;
    audioEpoch.current++; scanningRef.current = true; setBusy(true); setError(null);
    try {
      await invoke('start_audio_analysis', { inputs: selected.map(beat => ({ path: beat.folder, title: manualNames[beat.folder] || beat.folderName })), template: nameTemplate });
      audioRef.current = true; setAudioBusy(true);
    } catch (cause) { setError(String(cause)); }
    finally { scanningRef.current = false; setBusy(false); }
  }

  async function cancelAudioAnalysis() {
    try { await invoke('cancel_audio_analysis'); }
    catch (cause) { setError(`Could not cancel Find Key: ${String(cause)}`); }
  }

  async function useAudioKey(beat: BeatFolder, analysis: KeyAnalysis) {
    if (audioRef.current || exportRef.current || renameBatchRef.current || scanningRef.current || beat.missingKey === false) return;
    const key = reviewedKey(analysis);
    if (!key) return;
    scanningRef.current = true; setBusy(true); setError(null);
    try {
      const preview = await invoke<{ proposed: string }>('preview_audio_name', { title: manualNames[beat.folder] || beat.folderName, detectedKey: key, template: nameTemplate });
      setManualNames(current => ({ ...current, [beat.folder]: preview.proposed }));
      setRenameMessage('Key estimate added to the preview. Review the name, then use Rename to apply it.');
    } catch (cause) { setError(String(cause)); }
    finally { scanningRef.current = false; setBusy(false); }
  }

  useEffect(() => {
    if (browserPreview) return;
    let disposed = false;
    let pending = false;
    const poll = async () => {
      if (pending || scanningRef.current) return;
      pending = true;
      const epoch = exportEpoch.current;
      try {
        const snapshot = await invoke<ExportStatus>('export_status');
        if (disposed || epoch !== exportEpoch.current) return;
        setExportJobs(snapshot.jobs);
        exportRef.current = snapshot.running; setExportBusy(snapshot.running);
      } catch { /* Older native binary may still be rebuilding. */ }
      finally { pending = false; }
    };
    void poll(); const timer = window.setInterval(() => void poll(), 1000);
    return () => { disposed = true; window.clearInterval(timer); };
  }, []);

  useEffect(() => {
    if (receivedQueue.current === JSON.stringify(folders)) { receivedQueue.current = null; return; }
    void publishBeatQueue(folders);
  }, [folders]);

  useEffect(() => {
    if (browserPreview) return;
    let disposed = false;
    let stop: (() => void) | undefined;
    void listen<BeatQueueUpdate>(BEAT_QUEUE_EVENT, ({ payload }) => {
      setFolders(current => {
        const next = receiveBeatQueue(current, payload);
        if (next !== current) receivedQueue.current = JSON.stringify(next);
        return next;
      });
    }).then(unlisten => { if (disposed) unlisten(); else stop = unlisten; });
    return () => { disposed = true; stop?.(); };
  }, []);

  useEffect(() => {
    if (browserPreview) return;
    void invoke<TimerSnapshot>('production_timer_snapshot').then(setTimerSettings).catch(cause => setError(String(cause)));
    let stop: undefined | (() => void);
    void listen('open-production-history', () => { setTimerHistoryVersion(value => value + 1); setSection('timer'); }).then(unlisten => { stop = unlisten; });
    return () => stop?.();
  }, []);

  async function startExport() {
    if (browserPreview || scanningRef.current || renameBatchRef.current || exportRef.current || audioRef.current) return;
    const selected = folders.filter(exportableBeat);
    if (!selected.length) return;
    exportEpoch.current++;
    scanningRef.current = true; setBusy(true); setError(null);
    try {
      await invoke('start_export', { inputs: selected.map(beat => ({ folder: beat.folder, expectedFile: beat.projectFile, title: manualNames[beat.folder] || beat.folderName })), format: audioFormat, stems: includeStems, template: nameTemplate });
      exportRef.current = true; setExportBusy(true);
    } catch (cause) { setError(String(cause)); }
    finally { scanningRef.current = false; setBusy(false); }
  }

  async function cancelExport() {
    try { await invoke('cancel_export'); }
    catch (cause) { setError(`Could not cancel: ${String(cause)}`); }
  }

  useEffect(() => {
    invoke<AppStatus>('get_app_status').then(setStatus).catch(() => {
      // Browser is only a design preview. Native commands require Tauri.
    });
  }, []);

  async function loadRecoveries() {
    if (browserPreview) return;
    try { setRecoveries(await invoke<RenamePlan[]>('pending_smart_renames')); }
    catch (cause) { setError(`Rename recovery needs attention: ${String(cause)}`); }
  }
  useEffect(() => { void loadRecoveries(); }, []);

  useEffect(() => {
    if (!browserPreview) void invoke<ExportConfig>('get_export_config').then(setExportConfig).catch(cause => setError(`Export configuration: ${String(cause)}`));
  }, []);

  async function chooseExportPath(kind: Exclude<keyof ExportConfig, 'compatibilityMode'>) {
    if (browserPreview || scanningRef.current || audioRef.current || exportRef.current) return;
    scanningRef.current = true; setBusy(true); setError(null);
    try {
      const picked = kind === 'executable'
        ? await open({ title: 'Select FL Studio FL64.exe', multiple: false, filters: [{ name: 'FL Studio', extensions: ['exe'] }] })
        : await open({ title: `Select ${kind === 'mp3Folder' ? 'MP3' : kind === 'stemsFolder' ? 'Stems + master WAV' : 'Projects'} destination`, directory: true, multiple: false });
      if (!picked || Array.isArray(picked)) return;
      setExportConfig(await invoke<ExportConfig>('save_export_config', { config: { ...exportConfig, [kind]: picked } }));
    } catch (cause) { setError(String(cause)); }
    finally { scanningRef.current = false; setBusy(false); }
  }

  async function renameProject(beat: BeatFolder, queue: BeatFolder[]): Promise<BeatFolder[] | null> {
    const proposed = renameName(beat);
    if (exportRef.current || audioRef.current || scanningRef.current || browserPreview || !proposed || (!isAudioBeat(beat) && !beat.projectFile)) return null;
    scanningRef.current = true;
    setBusy(true); setError(null); setRenameMessage(null);
    try {
      if (isAudioBeat(beat)) {
        const [result] = await invoke<AudioRenameResult[]>('rename_audio_files', { inputs: [{ path: beat.folder, newName: proposed }] });
        if (!result?.newPath || result.error) throw new Error(result?.error || 'Audio rename returned no destination');
        const audioFile = result.newPath.split(/[\\/]/).pop()!;
        const updated = queue.map(item => item.folder === beat.folder ? { ...item, folder: result.newPath!, folderName: proposed, audioFile } : item);
        // Publish the new identity before rescanning, even if a later scan fails.
        setFolders(updated);
        setManualNames(items => { const next = { ...items }; delete next[beat.folder]; return next; });
        try {
          const scanned = await invoke<BeatFolder[]>('scan_beat_folders', { paths: updated.map(item => item.folder), template: nameTemplate });
          setFolders(scanned); return scanned;
        } catch (cause) { setError(`Renamed successfully; rescan failed: ${String(cause)}`); return updated; }
      }
      const plan = await invoke<RenamePlan>('prepare_smart_rename', {
        folder: beat.folder, expectedFile: beat.projectFile, proposed, template: nameTemplate, manual: !!manualNames[beat.folder],
      });
      const newFolder = await invoke<string>('execute_smart_rename', { id: plan.id });
      preserveReviewIdentity(beat.folder, newFolder);
      // Retain the new path even if the follow-up scanner fails.
      setFolders(items => items.map(item => item.folder === beat.folder ? { ...item, folder: newFolder, folderName: proposed, projectFile: plan.newFile } : item));
      setManualNames(items => { const next = { ...items }; delete next[beat.folder]; next[newFolder] = proposed; return next; });
      const scanned = await invoke<BeatFolder[]>('scan_beat_folders', { paths: queue.map(item => item.folder === beat.folder ? newFolder : item.folder), template: nameTemplate });
      setFolders(scanned);
      return scanned;
    } catch (cause) { renameFailures.current.push(`${beat.folderName}: ${String(cause)}`); setError(String(cause)); return null; }
    finally { await loadRecoveries(); scanningRef.current = false; setBusy(renameBatchRef.current); }
  }

  const needsRename = (beat: BeatFolder) => beat.state === 'ready' && !!renameName(beat) &&
    (isAudioBeat(beat) ? beat.folderName !== renameName(beat) : !!beat.projectFile && (beat.folderName !== renameName(beat) || beat.projectFile !== `${renameName(beat)}.flp`));

  async function renameQueue() {
    if (exportRef.current || audioRef.current || scanningRef.current || renameBatchRef.current || browserPreview || recoveries.length > 0) return;
    renameBatchRef.current = true; renameFailures.current = []; setBusy(true);
    let queue = folders;
    const selected = folders.filter(needsRename).map(beat => beat.folder);
    try {
      for (const path of selected) {
        const beat = queue.find(item => item.folder === path);
        if (!beat || !needsRename(beat)) continue;
        const updated = await renameProject(beat, queue);
        if (!updated) { if (isAudioBeat(beat)) continue; break; }
        queue = updated;
      }
    } finally {
      renameBatchRef.current = false; setBusy(false);
      if (renameFailures.current.length) setError(renameFailures.current.join('\n'));
    }
  }

  const queueActionState = { queue: JSON.stringify(folders), busy, rename: !busy && !exportBusy && !audioBusy && !browserPreview && recoveries.length === 0 && folders.some(needsRename), export: !busy && !audioBusy && !browserPreview && !!status?.exportEngineReady && recoveries.length === 0 && folders.some(exportableBeat), exporting: exportBusy, findKey: !busy && !exportBusy && !audioBusy && !browserPreview && folders.some(analyzableBeat), analyzing: audioBusy, error };
  const queueActionRef = useRef({ queueActionState, renameQueue, startExport, cancelExport, findAudioKeys, cancelAudioAnalysis });
  queueActionRef.current = { queueActionState, renameQueue, startExport, cancelExport, findAudioKeys, cancelAudioAnalysis };
  useEffect(() => { if (!browserPreview) void emit(QUEUE_ACTION_STATE, queueActionState); });
  useEffect(() => {
    if (browserPreview) return;
    let disposed = false; let stop: (() => void) | undefined;
    void listen<{ action: string; queue: string }>(QUEUE_ACTION, ({ payload }) => {
      const current = queueActionRef.current;
      if (payload.action === 'state') void emit(QUEUE_ACTION_STATE, current.queueActionState);
      else if (payload.action === 'rename' && canRunQueueAction('rename', current.queueActionState, payload.queue)) void current.renameQueue();
      else if (payload.action === 'export' && canRunQueueAction('export', current.queueActionState, payload.queue)) void current.startExport();
      else if (payload.action === 'findKey' && canRunQueueAction('findKey', current.queueActionState, payload.queue)) void current.findAudioKeys();
      else if (payload.action === 'cancel' && canRunQueueAction('cancel', current.queueActionState, payload.queue)) void (current.queueActionState.analyzing ? current.cancelAudioAnalysis() : current.cancelExport());
    }).then(unlisten => { if (disposed) unlisten(); else stop = unlisten; });
    return () => { disposed = true; stop?.(); };
  }, []);

  async function recoverRename(plan: RenamePlan) {
    if (exportRef.current || audioRef.current || scanningRef.current) return;
    scanningRef.current = true; setBusy(true); setError(null);
    try {
      const yes = await confirm(`Restore the original names?\n\nFolder: ${plan.oldFolder}\nFLP: ${plan.oldFile}\n\nCurrent destination: ${plan.newFolder}\nFLP: ${plan.newFile}\n\nRecovery stops if files changed or either name would overwrite something.`, { title: 'Recover interrupted rename', kind: 'warning', okLabel: 'Restore original names', cancelLabel: 'Cancel' });
      if (!yes) return;
      const original = await invoke<string>('recover_smart_rename', { id: plan.id });
      setRenameMessage('Original folder and FLP names restored.');
      const paths = [...new Set([...folders.map(item => item.folder === plan.newFolder ? original : item.folder), original])];
      setFolders(await invoke<BeatFolder[]>('scan_beat_folders', { paths, template: nameTemplate }));
    } catch (cause) { setError(String(cause)); }
    finally { await loadRecoveries(); scanningRef.current = false; setBusy(false); }
  }

  const usingExamples = browserPreview && showExamples && folders.length === 0;
  const displayedFolders = usingExamples ? sampleFolders : folders;
  // Beat Review opens only after the producer picks a beat; nothing is selected by default.
  const activeBeat = displayedFolders.find(beat => beat.folder === selectedPath);
  const existingNames = useMemo(() => displayedFolders.map(beat => beat.folderName), [displayedFolders]);
  const activePath = activeBeat?.folder;
  const projectsToRender = useMemo(() => displayedFolders.filter(exportableBeat), [displayedFolders]);
  const statusFor = (beat: BeatFolder) => {
    const job = exportJobs.find(item => item.folder === beat.folder);
    const audio = audioStatus.jobs.find(item => item.path === beat.folder);
    return beatStatus(beat,
      job && { state: job.state, progress: job.keyProgress, audioExported: job.audioExported, delivery: job.delivery, keyAnalysis: job.keyAnalysis },
      audio && { state: audio.state, progress: audio.progress });
  };

  useEffect(() => {
    try { window.localStorage.setItem('onece.lastSection', section); }
    catch { /* keep the section in memory when storage is unavailable */ }
  }, [section]);

  useEffect(() => {
    if (!activePath) return;
    writeReviewPreference('selectedPath', activePath);
    setSelectedPath(activePath);
    if (reviewIds[activePath]) return;
    const next = { ...reviewIds, [activePath]: crypto.randomUUID() };
    setReviewIds(next);
    writeReviewPreference('identities', next);
  }, [activePath, reviewIds]);

  function preserveReviewIdentity(oldPath: string, newPath: string) {
    setSelectedPath(current => current === oldPath ? newPath : current);
    setReviewIds(current => {
      if (oldPath === newPath || !current[oldPath]) return current;
      const next = { ...current, [newPath]: current[oldPath] };
      delete next[oldPath];
      writeReviewPreference('identities', next);
      return next;
    });
  }

  async function reviewRenamed(oldBeat: BeatFolder, outcome: Outcome, title: string) {
    const newPath = outcome.newPath!;
    const withinOldFolder = (path: string) => path.slice(0, oldBeat.folder.length).toLowerCase() === oldBeat.folder.toLowerCase()
      && /^[\\/]/.test(path.slice(oldBeat.folder.length));
    const updated = folders.map(item => {
      if (item.folder === oldBeat.folder) {
        preserveReviewIdentity(item.folder, newPath);
        return { ...item, folder: newPath, folderName: title, namePreview: title,
          audioFile: item.kind === 'audio' ? newPath.split(/[\\/]/).at(-1) : item.audioFile,
          projectFile: outcome.newFile };
      }
      if (oldBeat.kind === 'audio' || !withinOldFolder(item.folder)) return item;
      const replaced = outcome.oldAudio?.toLowerCase() === item.folder.toLowerCase() && outcome.newAudio;
      const path = replaced || newPath + item.folder.slice(oldBeat.folder.length);
      preserveReviewIdentity(item.folder, path);
      return { ...item, folder: path, audioFile: path.split(/[\\/]/).at(-1), folderName: replaced ? title : item.folderName };
    });
    setFolders(updated);
    setManualNames(current => {
      const next = { ...current };
      for (const [index, beat] of folders.entries()) {
        if (beat.folder !== updated[index].folder) delete next[beat.folder];
      }
      delete next[oldBeat.folder];
      return next;
    });
    try { setFolders(await invoke<BeatFolder[]>('scan_beat_folders', { paths: updated.map(item => item.folder), template: nameTemplate })); }
    catch (cause) { setError(`Renamed successfully; rescan failed: ${String(cause)}`); }
  }
  // Counts only projects that will be rendered; audio files and stale folders are not part of this total.
  const exported = useMemo(() => projectsToRender.filter(item => exportJobs.some(job => job.folder === item.folder && job.uploadReady && !!job.delivery)).length, [projectsToRender, exportJobs]);

  useEffect(() => {
    try {
      window.localStorage.setItem('onece.previewAudioFormat', audioFormat);
      window.localStorage.setItem('onece.previewStems', String(includeStems));
    } catch { /* Storage may be unavailable in embedded previews. */ }
  }, [audioFormat, includeStems]);

  async function scanFolders(picked: string[]) {
    if (exportRef.current || audioRef.current || renameBatchRef.current || scanningRef.current || picked.length === 0) return;
    scanningRef.current = true;
    setError(null);
    setBusy(true);
    try {
      const paths = mergeQueuePaths(folders.map(item => item.folder), picked);
      if (paths.length > 250) {
        setError('The queue supports up to 250 items. Remove some beats before adding more.');
        return;
      }
      const scanned = await invoke<BeatFolder[]>('scan_beat_folders', { paths, template: nameTemplate });
      setFolders(scanned);
    } catch (cause) {
      setError(`Couldn't scan beats. ${String(cause)}`);
    } finally {
      scanningRef.current = false;
      setBusy(false);
    }
  }

  useEffect(() => {
    if (browserPreview || section !== 'organize') return;
    let disposed = false;
    let stop: (() => void) | undefined;
    const contains = (position: { x: number; y: number }) => {
      const rect = queuePanelRef.current?.getBoundingClientRect();
      if (!rect) return false;
      const scale = window.devicePixelRatio || 1;
      const x = position.x / scale, y = position.y / scale;
      return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
    };
    void getCurrentWebview().onDragDropEvent(({ payload }) => {
      if (payload.type === 'leave') { setDraggingFolders(false); return; }
      if (payload.type === 'drop') {
        setDraggingFolders(false);
        if (contains(payload.position)) void scanFolders(payload.paths);
      } else setDraggingFolders(contains(payload.position));
    }).then((unlisten) => { if (disposed) unlisten(); else stop = unlisten; })
      .catch(() => { if (!disposed) setError('Drag and drop is unavailable.'); });
    return () => { disposed = true; stop?.(); setDraggingFolders(false); };
  }, [section, folders, nameTemplate]);

  async function applyTemplate() {
    if (exportRef.current || audioRef.current || renameBatchRef.current || scanningRef.current) return;
    const draft = templateDraft.trim();
    const unsafe = '<>:"/\\|?*';
    const outsideFields = draft.replace(/\{(?:name|bpm|key|producer)\}/g, '');
    const foundFields = draft.match(/\{(?:name|bpm|key|producer)\}/g) || [];
    if (!draft.includes('{name}') || draft.length > 200 ||
      [...draft].some((char) => unsafe.includes(char) || char.charCodeAt(0) < 32) ||
      outsideFields.includes('{') || outsideFields.includes('}') ||
      new Set(foundFields).size !== foundFields.length) {
      setTemplateMessage('Use {name}, {bpm}, {key} and {producer}. Avoid invalid filename characters.');
      return;
    }
    try {
      if (!browserPreview) {
        await invoke('preview_beat_name', { title: 'test 140 e @producer', flpBpm: 140, detectedKey: null, template: draft });
      }
      window.localStorage.setItem('onece.filenameTemplate', draft);
      setNameTemplate(draft);
      setTemplateMessage(browserPreview ? 'Saved for visual preview. Native renaming is not enabled.' : 'Template saved; future folder scans will use it.');
      if (!browserPreview && folders.length > 0) {
        const scanned = await invoke<BeatFolder[]>('scan_beat_folders', { paths: folders.map((folder) => folder.folder), template: draft });
        setFolders(scanned);
      }
    } catch (cause) {
      setTemplateMessage(`Template rejected: ${String(cause)}`);
    }
  }

  const reviewNode = activeBeat && reviewIds[activeBeat.folder] ? <BeatReview key={activeBeat.folder}
    beat={activeBeat} beatId={reviewIds[activeBeat.folder]} existingNames={existingNames}
    initialName={manualNames[activeBeat.folder] || activeBeat.folderName}
    smartRename={smartRename} toggleSmartRename={toggleSmartRename} template={nameTemplate}
    browserPreview={browserPreview} busy={busy || exportBusy || audioBusy || uploadBusy} setBusy={deliveryBusy}
    delivery={exportJobs.find(job => job.folder === activeBeat.folder && job.delivery?.uploadReady)?.delivery}
    onUpload={draft => { setError(null); setUploadDraft(draft); setSection('upload'); }}
    onRenamed={(outcome, title) => reviewRenamed(activeBeat, outcome, title)} onRecovery={loadRecoveries} />
    : <section className="beat-review-panel" aria-labelledby="beat-review-heading">
      <h2 id="beat-review-heading">Nenhum beat escolhido</h2>
      <p>Escolha um beat na Fila e use o botão Revisar para abri-lo aqui.</p>
      <button type="button" className="secondary-button" onClick={() => setSection('organize')}>Ir para a Fila</button>
    </section>;

  return (
    <div className="application">
      <aside className="sidebar">
        <div className="brand" aria-label="1CE Desktop">
          <div className="brand-mark"><img src="/logo.png" alt="1CE logo" /></div>
          <span className="brand-name">Desktop</span>
        </div>

        <div className="sidebar-navigation">
          <div className="nav-label">SEÇÕES</div>
          <nav aria-label="Workspace navigation">
            {sections.map(({ id, label, Icon }) => (
              <NavItem key={id} label={label} Icon={Icon} active={section === id} onClick={() => { setError(null); setSection(id); }} />
            ))}
          </nav>
        </div>

        <div className="sidebar-bottom">
          <div className="sidebar-info">
            <span className="service-dot" aria-hidden="true" />
            <span className="sidebar-version">v0.2</span>
          </div>
        </div>
      </aside>

      <main className="main-area">
        {section === 'organize' ? (
          <div className="page-content organize-page">
            <header className="page-heading organize-heading">
              <div>
                <h1>Fila<span className="title-period">.</span></h1>
                <p className="page-description">Arraste projetos e áudios. Exporte, encontre a tonalidade e deixe tudo pronto no disco.</p>
              </div>
            </header>

            {error && (
              <div className="error-banner" role="alert">
                <CircleAlert size={17} /><span>{error}</span>
                <button type="button" aria-label="Dismiss message" onClick={() => setError(null)}><X size={17} /></button>
              </div>
            )}
            {renameMessage && <p className="rename-feedback" role="status">{renameMessage}</p>}
            {recoveries.map(plan => <div className="rename-recovery" role="alert" key={plan.id}>
              <strong>Interrupted rename</strong>
              <p>{plan.oldFolder} → {plan.newFolder}</p>
              <button type="button" disabled={busy || exportBusy || audioBusy} onClick={() => void recoverRename(plan)}>Recover rename</button>
            </div>)}

            <div className="workspace-layout fila-layout">
              <details className="export-settings-panel review-export-setup">
                <summary>Export setup</summary>
                <div className="setup-fields">
                  <div className="setup-field">
                    <div className="setup-field-heading">
                      <label id="format-label">Audio format</label>
                      <span className="setup-field-hint">Output preset</span>
                    </div>
                    <div className="format-switch" role="group" aria-labelledby="format-label">
                      {(['wav', 'mp3', 'both'] as const).map((option) => (
                        <button key={option} type="button" disabled={exportBusy} aria-pressed={audioFormat === option} className={audioFormat === option ? 'selected' : ''} onClick={() => setAudioFormat(option)}>
                          {option === 'both' ? 'WAV + MP3' : option.toUpperCase()}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="setup-field setup-stems-field">
                    <div>
                      <strong>Export stems</strong>
                      <p>Include separated tracks with your mix.</p>
                    </div>
                    <button className="stems-switch" type="button" role="switch" disabled={exportBusy} aria-label="Include stems in export preferences" aria-checked={includeStems} onClick={() => setIncludeStems((current) => !current)}><span /></button>
                  </div>
                  {<div className="setup-field setup-stems-field">
                    <div>
                      <strong>Smart Rename</strong>
                      <p>{smartRename ? 'Review names in the queue, then use Rename.' : 'Preview names for projects and MP3/WAV beats, then rename in place.'}</p>
                    </div>
                    <button className="stems-switch" type="button" role="switch" aria-label="Smart Rename preview" disabled={busy || exportBusy || audioBusy} aria-checked={smartRename} onClick={toggleSmartRename}><span /></button>
                  </div>}
                </div>
              </details>

              <aside ref={queuePanelRef} className={`beat-queue-panel${draggingFolders ? ' is-dragging' : ''}`} aria-labelledby="beat-queue-heading">
                <div className="queue-heading">
                  <div className="queue-heading-title">
                    <span className="panel-overline">YOUR BEATS</span>
                    <h2 id="beat-queue-heading">Beat queue <span className="count-pill">{displayedFolders.length}</span></h2>
                  </div>
                  <div className="queue-heading-status">
                    <div className="queue-ready-count" aria-label={`${exported} of ${projectsToRender.length} projects finalized in this batch`}><strong>{exported}</strong><span> / {projectsToRender.length} projetos finalizados</span></div>
                    {browserPreview && <button type="button" className="quiet-button" onClick={() => setShowExamples((current) => !current)}>{showExamples ? 'Hide examples' : 'Show examples'}</button>}
                  </div>
                </div>
                {usingExamples && <div className="queue-preview-notice"><span className="preview-mark" /> Preview data, not local files</div>}
                <div className="queue-list">
                  {displayedFolders.length === 0 ? (
                    <div className="queue-empty">
                      <div className="empty-art"><FolderClosed size={23} strokeWidth={1.4} /></div>
                      <strong>No beats added</strong>
                      <span>Drop MP3/WAV files or FL Studio project folders here.</span>
                    </div>
                  ) : displayedFolders.map((beat, index) => (
                    <div className={`queue-row${activePath === beat.folder ? ' is-selected' : ''}`} key={beat.folder}>
                      <button type="button" className="queue-file-symbol queue-review-select" aria-label={`Revisar ${beat.folderName}`}
                        aria-pressed={activePath === beat.folder} title="Revisar beat" disabled={busy}
                        onClick={() => { setError(null); setSelectedPath(beat.folder); setSection('review'); }}><FileAudio2 size={16} strokeWidth={1.6} /></button>
                      <div className="queue-item-content">
                        <div className="queue-item-top">
                          <QueueTitle value={exportJobs.find(job => job.folder === beat.folder)?.delivery?.finalName || manualNames[beat.folder] || (smartRename && (isAudioBeat(beat) ? beat.namePreview : smartRenamePreview(true, beat.projectFile, beat.namePreview))) || beat.displayName || beat.folderName}
                            disabled={busy || exportBusy || audioBusy || beat.state !== 'ready'} onSave={name => setManualNames(items => ({ ...items, [beat.folder]: name }))} />
                          <span className={`beat-status beat-status-${statusFor(beat).tone}`}>{statusFor(beat).label}</span>
                          {(audioStatus.jobs.some(job => job.path === beat.folder && ['analyzing', 'decoding'].includes(job.state)) || exportJobs.some(job => job.folder === beat.folder && ['preparing_source', 'rendering', 'validating', 'analyzing', 'preparing_delivery', 'delivering'].includes(job.state))) && <span className="export-spinner" role="status" aria-label="Processing" />}
                          {beat.state !== 'ready' && <span className={'queue-status-dot ' + beat.state} title={prettyState(beat.state)} />}
                        </div>
                        <span className="queue-meta" title={beat.audioFile || beat.projectFile || beat.detail}>
                          {isAudioBeat(beat) && <>{beat.audioFile?.split('.').pop()?.toUpperCase()}<span className="queue-meta-separator">·</span></>}
                          {beat.bpm != null ? String(beat.bpm) + ' BPM' : 'BPM pending'}
                          <span className="queue-meta-separator">·</span>
                          {beat.keyHint || (beat.missingKey === false ? 'Key in title' : 'Key to review')}
                        </span>
                        {beat.needsTempoReview && <span className="queue-review-note">Review tempo mismatch</span>}
                        {audioStatus.jobs.filter(job => job.path === beat.folder).map(job => <div key={job.path} className="queue-key-result" role="status">
                          {['queued', 'analyzing', 'decoding'].includes(job.state) ? <><span>{job.state === 'queued' ? 'Waiting for Find Key' : 'Finding key…'}</span><progress className="queue-key-progress" aria-label={`Find Key progress for ${beat.folderName}`} max={100} value={job.progress ?? 0} /></> : <span>{job.error || (job.state === 'cancelled' ? 'Find Key cancelled' : job.state === 'title_key' ? 'Key from title preserved; analysis skipped.' : '')}</span>}
                          {job.analysis && <><KeyResult result={job.analysis} />{beat.missingKey !== false && reviewedKey(job.analysis) && <button type="button" className="queue-find-key" disabled={busy || audioBusy || exportBusy} onClick={() => void useAudioKey(beat, job.analysis!)}>Use estimate in name preview</button>}{beat.missingKey === false && <span>Key from title preserved.</span>}</>}
                        </div>)}
                        {exportJobs.find(job => job.folder === beat.folder)?.keyAnalysis && <KeyResult result={exportJobs.find(job => job.folder === beat.folder)!.keyAnalysis!} />}
                        {exportJobs.filter(job => job.folder === beat.folder).map(job => <span className={`queue-export-state ${job.state}`} role="status" key={job.folder} title={job.output ? `${job.message}\n${job.output}` : job.message}>
                          {['queued','preparing_source','rendering','validating','key_queued','analyzing','preparing_delivery','delivering'].includes(job.state) && <span className="export-spinner" aria-hidden="true" />}{job.message}
                          {job.state === 'analyzing' && <progress className="queue-key-progress" aria-label="Find Key analysis progress" max={100} value={job.keyProgress ?? 0} />}
                        </span>)}
                        {exportJobs.filter(job => job.folder === beat.folder && job.audioExported && job.output && !['key_queued', 'analyzing'].includes(job.state)).map(job => <DeliveryPanel
                          key={JSON.stringify([job.output, manualNames[beat.folder] || beat.namePreview || beat.folderName, nameTemplate])}
                          attempt={job.output!} title={manualNames[beat.folder] || beat.namePreview || beat.folderName} template={nameTemplate}
                          candidate={job.keyAnalysis?.candidate} disabled={browserPreview || busy || exportBusy || audioBusy} onBusy={deliveryBusy} delivered={job.delivery} />)}
                      </div>
                      {usingExamples ? <span className="queue-index">{String(index + 1).padStart(2, '0')}</span> : (
                        <button type="button" disabled={busy || exportBusy || audioBusy} className="remove-button" aria-label={'Remove ' + beat.folderName} title="Remove from queue" onClick={() => { setFolders(items => items.filter(item => item.folder !== beat.folder)); setManualNames(items => { const next = { ...items }; delete next[beat.folder]; return next; }); }}><X size={15} /></button>
                      )}
                    </div>
                  ))}
                </div>
                <div className="queue-footer">
                  <QueueFooterActions actions={<>
                    <button type="button" disabled={!queueActionState.rename} onClick={() => void renameQueue()} title="Apply reviewed names to projects and audio files">
                      <Sparkles size={16} aria-hidden="true" /> Rename
                    </button>
                    <button type="button" disabled={!audioBusy && !queueActionState.findKey} onClick={() => void (audioBusy ? cancelAudioAnalysis() : findAudioKeys())} title="Analyze all MP3/WAV beats without exporting or renaming">
                      <FileAudio2 size={16} aria-hidden="true" /> {audioBusy ? 'Cancel Key' : 'Find Key'}
                    </button>
                  </>}>
                    <button className="primary-button" type="button" disabled={!exportBusy && !queueActionState.export} onClick={() => void (exportBusy ? cancelExport() : startExport())} title={exportBusy ? 'Cancel this export batch' : 'Export FL Studio projects in this queue'}>
                      <ArrowDownToLine size={16} aria-hidden="true" /> {exportBusy ? 'Cancel' : 'Export'}
                    </button>
                  </QueueFooterActions>
                  {(busy || exportBusy || audioBusy) && <p role="status">Processing&#8230;</p>}
                </div>
              </aside>
            </div>
          </div>
        ) : section === 'review' ? (
          <div className="page-content review-page">
            <header className="page-heading"><div><span className="overline">REVISAR</span><h1>Revisar</h1><p className="page-description">Escute, confira a tonalidade e o nome antes de enviar. Só abre o beat que você escolher.</p></div></header>
            {error && <div className="error-banner" role="alert">{error}</div>}
            <div className="beat-review-column">{reviewNode}</div>
          </div>
        ) : section === 'upload' ? null : section === 'timer' ? (
          <div className="page-content"><ProductionTimerHistory key={timerHistoryVersion} /></div>
        ) : (
          <div className="page-content">
            <header className="page-heading"><div><span className="overline">YOUR PREFERENCES</span><h1>Settings</h1><p className="page-description">A few essentials for your desktop workflow.</p></div></header>
            <section className="settings-surface" aria-label="Desktop settings">
              <div className="quick-export-preferences" aria-label="Naming template and export destinations">
                <div className="quick-template">
                  <label htmlFor="top-filename-template">Naming template</label>
                  <div className="template-editor"><input id="top-filename-template" aria-label="Export filename template" type="text" value={templateDraft} onChange={(e) => setTemplateDraft(e.target.value)} spellCheck={false} /><button type="button" disabled={busy || exportBusy || audioBusy} onClick={applyTemplate}>Save</button></div>
                  <span>Variables: {'{name}'}, {'{bpm}'}, {'{key}'}, {'{producer}'}</span>
                  {templateMessage && <span role="status" className="template-feedback">{templateMessage}</span>}
                </div>
                <div className="quick-destinations">
                  <strong>Destinations</strong>
                  {([
                    ['mp3Folder', 'MP3'],
                    ['projectsFolder', 'Projects'],
                  ] as const).map(([key, label]) => <div className="quick-destination" key={key}>
                    <span>{label}</span><span className="destination-path" title={exportConfig[key]}>{exportConfig[key] || 'Choose folder'}</span>
                    <button type="button" className="quiet-button" aria-label={`Choose ${label} destination`} disabled={browserPreview || busy || exportBusy} onClick={() => void chooseExportPath(key)}>Choose</button>
                  </div>)}
                </div>
              </div>
              <div className="setting-row"><div className="setting-icon"><HardDrive size={19} /></div><div className="setting-copy"><strong>FL Studio</strong><span title={exportConfig.executable}>{exportConfig.executable || 'Select your installed FL Studio executable.'}</span></div><button type="button" className="quiet-button" disabled={browserPreview || busy || exportBusy} onClick={() => void chooseExportPath('executable')}>Choose</button></div>
              <div className="setting-row"><button type="button" className="setting-icon setting-icon-button" aria-label="Open timer history" title="Open timer history" onClick={() => { setError(null); setSection('timer'); }}><Clock3 size={19} /></button><div className="setting-copy"><strong>Production Timer — Show in Windows tray</strong><span>Track Beat, Loop, and Mix sessions. Closing the compact window keeps the current session available.</span></div><button className="stems-switch" type="button" role="switch" aria-label="Show Production Timer in Windows tray" aria-checked={timerSettings?.enabled || false} disabled={browserPreview || !timerSettings} onClick={() => {
                void invoke<TimerSnapshot>('set_production_timer_enabled', { enabled: !timerSettings?.enabled }).then(setTimerSettings).catch(cause => setError(String(cause)));
              }}><span /></button></div>
              <div className="setting-row"><div className="setting-icon"><HardDrive size={19} /></div><div className="setting-copy"><strong>Render compatibility mode</strong><span>Recommended for FL Studio 24. Its window may appear. Off uses experimental isolated rendering.</span></div><button className="stems-switch" type="button" role="switch" aria-label="Render compatibility mode" aria-checked={exportConfig.compatibilityMode} disabled={browserPreview || busy || exportBusy} onClick={() => {
                void invoke<ExportConfig>('save_export_config', { config: { ...exportConfig, compatibilityMode: !exportConfig.compatibilityMode } }).then(setExportConfig).catch(cause => setError(String(cause)));
              }}><span /></button></div>
              <div className="setting-row"><div className="setting-icon"><FolderClosed size={19} /></div><div className="setting-copy"><strong>Delivery recovery</strong><span>Verify or resume an export from its private recovery records. Music destinations remain unchanged.</span><DeliveryRecovery disabled={browserPreview || busy || exportBusy} onBusy={deliveryBusy} defaultPath={exportConfig.stemsFolder} /></div></div>
              <div className="setting-row"><div className="setting-icon"><CircleHelp size={19} /></div><div className="setting-copy"><strong>About 1CE Desktop</strong><span>{status?.version || '0.2.0-alpha.3'} · Windows-first · Local by design</span></div><span className="setting-state">Alpha</span></div>
            </section>
            {error && <div className="error-banner" role="alert">{error}</div>}
          </div>
        )}
        <div hidden={section !== 'upload'}><UploadPanel draft={uploadDraft} onDraft={setUploadDraft} onBusy={setUploadBusy} disabled={browserPreview} />{error && <div className="error-banner" role="alert">{error}</div>}</div>
        <footer className="footer"><span>1CE Desktop <span className="footer-separator">·</span> Alpha</span><span>Made for producers</span></footer>
      </main>
    </div>
  );
}

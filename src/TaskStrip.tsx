import { useCallback, useEffect, useRef, useState, type PointerEvent } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { Check, ChevronUp, Plus } from 'lucide-react';
import { DAILY_TASKS, localDate, readTaskDay, saveTaskDay, type DailyTask, type TaskDay } from './daily-tasks';
import './task-strip.css';

type ExportJob = { folder: string; state: string; output: string | null; delivery?: { finalName?: string } | null };
type ExportStatus = { jobs: ExportJob[] };
type DragState = { pointerId: number; moved: boolean; startX: number; delta: number; chain: Promise<unknown> };
const SEEN_KEY = 'onece.tasks.seen-completions';
const readSeen = () => {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(SEEN_KEY) || '[]');
    return new Set(Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []);
  } catch { return new Set<string>(); }
};
const taskId = (job: ExportJob) => job.output || job.folder + '|' + (job.delivery?.finalName || '');
const taskName = (job: ExportJob) => job.delivery?.finalName || job.folder.split(/[\\/]/).filter(Boolean).at(-1) || 'Exported beat';
const native = '__TAURI_INTERNALS__' in window;

export function TaskStrip() {
  const [expanded, setExpanded] = useState(false);
  const [day, setDay] = useState(readTaskDay);
  const [draft, setDraft] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const panelRef = useRef<HTMLElement>(null);
  const expandedRef = useRef(false);
  const hoveredRef = useRef(false);
  const dragRef = useRef<DragState | null>(null);
  const dayRef = useRef(day);
  const noticeUntil = useRef(0);
  const heightRef = useRef(320);
  const resizeChain = useRef<Promise<unknown>>(Promise.resolve());
  const collapseTimer = useRef<number | undefined>(undefined);
  const noticeTimer = useRef<number | undefined>(undefined);
  const hoverTimer = useRef<number | undefined>(undefined);
  const seenRef = useRef<Set<string> | null>(null);
  if (seenRef.current === null) seenRef.current = readSeen();

  const resize = useCallback((next: boolean) => {
    expandedRef.current = next;
    setExpanded(next);
    if (!native) return;
    resizeChain.current = resizeChain.current.catch(() => {}).then(() =>
      invoke('task_overlay_set_expanded', { expanded: next, height: heightRef.current })
    ).catch(cause => setError(String(cause)));
  }, []);

  const collapseWhenClear = useCallback(() => {
    hoveredRef.current = false;
    if (hoverTimer.current) window.clearTimeout(hoverTimer.current);
    if (collapseTimer.current) window.clearTimeout(collapseTimer.current);
    collapseTimer.current = window.setTimeout(() => {
      if (!hoveredRef.current && !dragRef.current && Date.now() >= noticeUntil.current
        && document.activeElement?.tagName !== 'INPUT') resize(false);
    }, 250);
  }, [resize]);

  const showNotice = useCallback((title: string) => {
    setNotice(title);
    noticeUntil.current = Date.now() + 4500;
    resize(true);
    if (noticeTimer.current) window.clearTimeout(noticeTimer.current);
    noticeTimer.current = window.setTimeout(() => {
      setNotice('');
      if (!hoveredRef.current && !dragRef.current && document.activeElement?.tagName !== 'INPUT') resize(false);
    }, 4500);
  }, [resize]);

  const commitDay = (next: TaskDay) => {
    try {
      saveTaskDay(next);
      dayRef.current = next;
      setDay(next);
      setError('');
      return true;
    } catch { setError('Could not save tasks. Please try again.'); return false; }
  };
  const toggleTask = (task: DailyTask) => {
    const current = dayRef.current.date === localDate() ? dayRef.current : readTaskDay();
    const checked = current.completed.includes(task.id);
    if (commitDay({ ...current, completed: checked ? current.completed.filter(id => id !== task.id) : [...current.completed, task.id] }) && !checked) showNotice(task.title);
  };
  const addTask = () => {
    const title = draft.trim();
    const current = dayRef.current.date === localDate() ? dayRef.current : readTaskDay();
    if (!title || current.custom.length >= 50) return;
    if (commitDay({ ...current, custom: [...current.custom, { id: 'custom-' + crypto.randomUUID(), title, category: 'custom' }] })) setDraft('');
  };

  const startDrag = (event: PointerEvent<HTMLElement>) => {
    if (event.button !== 0 || dragRef.current) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    if (hoverTimer.current) window.clearTimeout(hoverTimer.current);
    const chain = native ? invoke('task_overlay_drag', { phase: 'start', deltaX: 0 }) : Promise.resolve();
    dragRef.current = { pointerId: event.pointerId, moved: false, startX: event.screenX, delta: 0, chain: chain.catch(cause => setError(String(cause))) };
  };
  const finishDrag = useCallback((pointerId: number, cancelled: boolean) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== pointerId) return;
    dragRef.current = null;
    const end = native ? drag.chain.then(() => invoke('task_overlay_drag', { phase: 'end', deltaX: drag.delta })) : Promise.resolve();
    void end.catch(cause => setError(String(cause))).finally(() => {
      if (!drag.moved && !cancelled) resize(true);
    });
  }, [resize]);
  const moveDrag = (event: PointerEvent<HTMLElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const delta = event.screenX - drag.startX;
    if (Math.abs(delta) < 3 && !drag.moved) return;
    drag.moved = true;
    drag.delta = delta;
    if (native) drag.chain = drag.chain.then(() => invoke('task_overlay_drag', { phase: 'move', deltaX: delta })).catch(cause => setError(String(cause)));
  };
  const endDrag = (event: PointerEvent<HTMLElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (event.type === 'pointerup' && drag.moved) drag.delta = event.screenX - drag.startX;
    finishDrag(event.pointerId, event.type !== 'pointerup');
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  };
  useEffect(() => {
    const onBlur = () => {
      const drag = dragRef.current;
      if (drag) finishDrag(drag.pointerId, true);
      hoveredRef.current = false;
      if (hoverTimer.current) window.clearTimeout(hoverTimer.current);
      if (collapseTimer.current) window.clearTimeout(collapseTimer.current);
      resize(false);
    };
    window.addEventListener('blur', onBlur);
    return () => window.removeEventListener('blur', onBlur);
  }, [finishDrag, resize]);

  useEffect(() => {
    let disposed = false;
    let pending = false;
    let seeded = false;
    const poll = async () => {
      if (disposed || pending) return;
      const today = localDate();
      if (dayRef.current.date !== today) {
        const next = readTaskDay(today); dayRef.current = next; setDay(next); setDraft('');
      }
      if (!native) return;
      pending = true;
      try {
        const { jobs } = await invoke<ExportStatus>('export_status');
        if (disposed) return;
        const completed = jobs.filter(job => job.state === 'delivered' && (job.output || job.delivery?.finalName));
        for (const job of completed) {
          const id = taskId(job);
          if (seenRef.current!.has(id)) continue;
          seenRef.current!.add(id);
          if (seeded) showNotice(taskName(job));
        }
        seeded = true;
        try { localStorage.setItem(SEEN_KEY, JSON.stringify([...seenRef.current!].slice(-100))); } catch { /* Notifications still work in this process. */ }
      } catch { /* The next poll retries the native export status. */ }
      finally { pending = false; }
    };
    void poll();
    const timer = window.setInterval(() => void poll(), 1000);
    let stop: (() => void) | undefined;
    if (native) void listen('task-overlay-collapsed', () => {
      hoveredRef.current = false;
      if (hoverTimer.current) window.clearTimeout(hoverTimer.current);
      if (collapseTimer.current) window.clearTimeout(collapseTimer.current);
      (document.activeElement as HTMLElement | null)?.blur();
      expandedRef.current = false; setExpanded(false);
    }).then(unlisten => { if (disposed) unlisten(); else stop = unlisten; });
    return () => {
      disposed = true; window.clearInterval(timer); stop?.();
      for (const timerId of [collapseTimer.current, noticeTimer.current, hoverTimer.current]) if (timerId) window.clearTimeout(timerId);
    };
  }, [showNotice]);

  useEffect(() => {
    if (!expanded || !panelRef.current) return;
    const updateHeight = () => {
      const height = Math.min(390, Math.ceil(panelRef.current?.scrollHeight || 320) + 2);
      if (height === heightRef.current) return;
      heightRef.current = height;
      resize(true);
    };
    const observer = new ResizeObserver(updateHeight);
    observer.observe(panelRef.current);
    updateHeight();
    return () => observer.disconnect();
  }, [expanded, resize]);

  const tasks = [...DAILY_TASKS, ...day.custom];
  const done = tasks.filter(task => day.completed.includes(task.id)).length;
  return <main className={'task-dock' + (expanded ? ' is-expanded' : '')}
    onPointerEnter={() => {
      hoveredRef.current = true;
      if (collapseTimer.current) window.clearTimeout(collapseTimer.current);
      hoverTimer.current = window.setTimeout(() => { if (!dragRef.current) resize(true); }, 100);
    }} onPointerLeave={() => { hoveredRef.current = false; if (hoverTimer.current) window.clearTimeout(hoverTimer.current); }}
    onKeyDown={event => { if (event.key === 'Escape') { (document.activeElement as HTMLElement)?.blur(); resize(false); } }}>
    <div className="task-dock-grab" role="button" tabIndex={0}
      aria-label="Drag Tasks left or right" title="Drag left or right"
      onPointerDown={startDrag} onPointerMove={moveDrag} onPointerUp={endDrag} onPointerCancel={endDrag} onLostPointerCapture={endDrag}
      onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); resize(!expandedRef.current); } }}>
      <span className="task-dock-handle-grip" />
    </div>
    {expanded && <section ref={panelRef} className="task-dock-panel" aria-label="Today's tasks">
      <header className="task-dock-heading" onPointerDown={event => { if (!(event.target as HTMLElement).closest('button, input')) startDrag(event); }} onPointerMove={moveDrag} onPointerUp={endDrag} onPointerCancel={endDrag} onLostPointerCapture={endDrag}>
        <div><strong>Today's tasks</strong><span>Daily rhythm · resets at midnight</span></div>
        <span className="task-dock-count" aria-label={done + ' of ' + tasks.length + ' tasks completed'}>{done}/{tasks.length}</span>
        <button className="task-dock-collapse" type="button" aria-label="Collapse Tasks" onClick={() => resize(false)}><ChevronUp size={13} /></button>
      </header>
      <div className="task-dock-progress" role="progressbar" aria-label="Daily task progress" aria-valuemin={0} aria-valuemax={tasks.length} aria-valuenow={done}><i style={{ width: (done / Math.max(1, tasks.length) * 100) + '%' }} /></div>
      <div className="task-dock-list">
        {tasks.map(task => <label className={'task-dock-row' + (day.completed.includes(task.id) ? ' is-done' : '')} key={task.id}>
          <input type="checkbox" checked={day.completed.includes(task.id)} onChange={() => toggleTask(task)} />
          <span className="task-dock-checkbox" aria-hidden="true">{day.completed.includes(task.id) && <Check size={10} />}</span>
          <span className="task-dock-task-title">{task.title}</span>
        </label>)}
      </div>
      <form className="task-dock-add" onSubmit={event => { event.preventDefault(); addTask(); }}>
        <input aria-label="Add a custom task for today" placeholder="Add a custom task for today" value={draft} maxLength={160}
          disabled={day.custom.length >= 50} onChange={event => setDraft(event.target.value)} onBlur={() => { if (!hoveredRef.current) collapseWhenClear(); }} />
        <button type="submit" aria-label="Add task" disabled={!draft.trim() || day.custom.length >= 50}><Plus size={14} /></button>
      </form>
      {notice && <div className="task-dock-completion" role="status"><Check size={12} /><span><small>Task completed</small><strong title={notice}>{notice}</strong></span></div>}
      {error && <p className="task-dock-error" role="alert">{error}</p>}
    </section>}
  </main>;
}

import { Ellipsis } from 'lucide-react';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';

export function QueueFooterActions({ actions, children }: { actions: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const control = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panelId = useId();

  useEffect(() => {
    if (!open) return;
    const dismissOutside = (event: PointerEvent | FocusEvent) => {
      if (event.target instanceof Node && !control.current?.contains(event.target)) setOpen(false);
    };
    const dismissOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      setOpen(false);
      trigger.current?.focus();
    };
    document.addEventListener('pointerdown', dismissOutside);
    document.addEventListener('focusin', dismissOutside);
    document.addEventListener('keydown', dismissOnEscape);
    return () => {
      document.removeEventListener('pointerdown', dismissOutside);
      document.removeEventListener('focusin', dismissOutside);
      document.removeEventListener('keydown', dismissOnEscape);
    };
  }, [open]);

  return <div className="queue-footer-actions">
    <div className="queue-action-control" ref={control}>
      <button ref={trigger} type="button" className="queue-action-trigger" aria-label="Actions" title="Actions"
        aria-expanded={open} aria-controls={open ? panelId : undefined} onClick={() => setOpen(current => !current)}>
        <Ellipsis size={16} aria-hidden="true" />
      </button>
      {open && <div id={panelId} className="queue-action-popup" role="group" aria-label="Queue actions" onClick={event => {
        if (!(event.target instanceof Element) || !event.target.closest('button:enabled')) return;
        setOpen(false);
        trigger.current?.focus();
      }}>
        {actions}
      </div>}
    </div>
    {children}
  </div>;
}

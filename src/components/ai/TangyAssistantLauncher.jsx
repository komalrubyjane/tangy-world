import { lazy, Suspense, useEffect, useRef, useState } from 'react';

// The chat panel (and its answer library) loads on first open, not with every
// page (audit M-08).
const TangyAssistant = lazy(() => import('./TangyAssistant').then((m) => ({ default: m.TangyAssistant })));

/**
 * Floating "Tangy Assistant" launcher — a small fixed button that opens a
 * compact chat panel without leaving the current page. Positioned clear of
 * MuseumQuickDock (fixed bottom-4 left-1/2, z-[140]).
 *
 * Not wired into App.jsx by design — mount this once, globally, wherever
 * the app root layout lives.
 */
export const TangyAssistantLauncher = () => {
  const [open, setOpen] = useState(false);
  const [tucked, setTucked] = useState(false);
  const panelRef = useRef(null);

  // Phones and tablets: the launcher floats over the reading column, so it
  // slides out while the reader scrolls down and returns on any scroll up,
  // near the top, or at the end of the page. Desktop keeps it in place.
  useEffect(() => {
    const narrow = window.matchMedia('(max-width: 1023px)');
    let lastY = window.scrollY;
    let frame = 0;
    const onScroll = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const y = window.scrollY;
        const atEnd = y + window.innerHeight >= document.documentElement.scrollHeight - 80;
        if (!narrow.matches || y < 160 || atEnd) setTucked(false);
        else if (y > lastY + 6) setTucked(true);
        else if (y < lastY - 6) setTucked(false);
        lastY = y;
      });
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => { window.removeEventListener('scroll', onScroll); if (frame) cancelAnimationFrame(frame); };
  }, []);

  // Keep the composer above the on-screen keyboard: where the browser
  // overlays the keyboard instead of resizing the page (iOS Safari), lift the
  // panel by the part of the layout viewport the keyboard covers.
  useEffect(() => {
    const vv = window.visualViewport;
    if (!open || !vv) return undefined;
    const sync = () => {
      const covered = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
      panelRef.current?.style.setProperty('--kb-inset', `${Math.round(covered)}px`);
    };
    sync();
    vv.addEventListener('resize', sync);
    vv.addEventListener('scroll', sync);
    return () => { vv.removeEventListener('resize', sync); vv.removeEventListener('scroll', sync); };
  }, [open]);

  // Escape closes the floating panel.
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-label={open ? 'Close Tangy Assistant' : 'Open Tangy Assistant'}
        data-tucked={tucked && !open ? 'true' : undefined}
        className="assistant-launcher fixed bottom-[calc(6rem+env(safe-area-inset-bottom))] lg:bottom-6 right-4 md:right-6 z-[130] flex items-center gap-1.5 min-h-[44px] border border-[#181614] bg-[#C89D35] text-[#181614] font-mono text-[10px] font-medium uppercase tracking-[0.16em] px-3 py-2.5 shadow-[3px_3px_0_#181614] hover:bg-[#EFE2C0]"
      >
        <span className="text-sm leading-none">{open ? '✕' : '◆'}</span>
        <span className="hidden sm:inline">{open ? 'CLOSE' : 'TANGY ASSISTANT'}</span>
      </button>

      {open && (
        <div ref={panelRef} className="assistant-panel" data-lenis-prevent>
          <Suspense fallback={<p className="p-6 font-mono text-[11px] uppercase tracking-[0.16em] text-[#E7D5A4]/70">Opening the assistant…</p>}>
            <TangyAssistant variant="floating" onClose={() => setOpen(false)} />
          </Suspense>
        </div>
      )}
    </>
  );
};

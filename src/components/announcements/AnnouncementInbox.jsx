import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { announcementService } from '../../services/announcementService';
import { isActive } from '../../hooks/useAnnouncementTrigger';
import { getCtaText } from './announcementCta';

// Header envelope for announcements. Replaces the pop-up that used to cover
// the page title: announcements wait here, a badge counts the unread ones,
// and the list opens only when the visitor asks for it.
const READ_KEY = 'tangy_read_announcements';
const MAX_SHOWN = 8;

function readIds() {
  try {
    const raw = localStorage.getItem(READ_KEY);
    const ids = raw ? JSON.parse(raw) : [];
    return Array.isArray(ids) ? ids : [];
  } catch {
    return [];
  }
}

function saveReadIds(ids) {
  try {
    // Only ids still in the feed are kept, so the list can't grow forever.
    localStorage.setItem(READ_KEY, JSON.stringify(ids));
  } catch {
    // Storage unavailable (private mode): the badge just reappears next visit.
  }
}

function formatDate(value) {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

const EnvelopeIcon = () => (
  <svg width="18" height="14" viewBox="0 0 18 14" fill="none" aria-hidden="true">
    <rect x="0.75" y="0.75" width="16.5" height="12.5" stroke="currentColor" strokeWidth="1.5" />
    <path d="M1 1.5 9 7.5l8-6" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
  </svg>
);

export function AnnouncementInbox() {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const reduceMotion = useReducedMotion();
  const panelId = useId();
  const [items, setItems] = useState([]);
  const [read, setRead] = useState(readIds);
  const [open, setOpen] = useState(false);
  const buttonRef = useRef(null);
  const panelRef = useRef(null);

  useEffect(() => {
    let cancelled = false;
    announcementService.getPublished().then((rows) => {
      if (cancelled) return;
      const now = Date.now();
      setItems(rows.filter((a) => isActive(a, now)).slice(0, MAX_SHOWN));
    }).catch(() => {});
    return () => { cancelled = true; };
  }, []);

  const unread = items.filter((a) => !read.includes(a.id)).length;

  const markAllRead = useCallback(() => {
    if (!items.length) return;
    const ids = items.map((a) => a.id);
    setRead(ids);
    saveReadIds(ids);
  }, [items]);

  const close = useCallback((restoreFocus) => {
    setOpen(false);
    if (restoreFocus) buttonRef.current?.focus();
  }, []);

  // Opening the list counts as reading it: the badge clears.
  const toggle = () => {
    setOpen((was) => {
      if (!was) markAllRead();
      return !was;
    });
  };

  // Close on route change, outside tap and Escape.
  useEffect(() => { setOpen(false); }, [pathname]);
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => {
      if (panelRef.current?.contains(e.target) || buttonRef.current?.contains(e.target)) return;
      close(false);
    };
    const onKey = (e) => { if (e.key === 'Escape') close(true); };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, close]);

  const go = (a) => {
    close(false);
    if (a.destination) navigate(a.destination);
  };

  const label = unread ? `Announcements, ${unread} new` : 'Announcements';

  return (
    // Not positioned on phones: the panel then anchors to the header itself (the
    // nearest positioned box), so it always opens just below it, however tall
    // the header is (the iOS app adds the status-bar inset to it).
    <div className="flex sm:relative">
      <button
        ref={buttonRef}
        type="button"
        onClick={toggle}
        aria-label={label}
        aria-expanded={open}
        aria-controls={panelId}
        data-announcement-inbox
        className="relative inline-flex items-center justify-center w-11 min-h-[36px] before:absolute before:inset-x-0 before:-inset-y-1 before:content-[''] text-[#EFE2C0] hover:text-[#C99A2E] transition-colors"
      >
        <EnvelopeIcon />
        {unread > 0 && (
          <span
            data-unread={unread}
            className="absolute top-0.5 right-0 min-w-[16px] h-4 px-1 rounded-full bg-[#C2272A] text-[#EFE2C0] border border-[#181614] font-mono text-[9px] font-bold leading-[14px] text-center tracking-normal"
          >
            {unread > 9 ? '9+' : unread}
          </span>
        )}
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            ref={panelRef}
            id={panelId}
            role="region"
            aria-label="Announcements"
            initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: -6, scale: 0.98 }}
            animate={reduceMotion ? { opacity: 1 } : { opacity: 1, y: 0, scale: 1 }}
            exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: -6, scale: 0.98 }}
            transition={{ duration: 0.18, ease: 'easeOut' }}
            style={{ transformOrigin: 'top right' }}
            // Phones: full width under the header, inside the page gutters.
            // From sm up: under the icon. Above the Index toggle (z-[10002]).
            className="absolute left-[var(--gutter)] right-[var(--gutter)] top-full mt-2 sm:left-auto sm:right-0 sm:mt-3 sm:w-80 z-[10003] bg-[#EFE2C0] paperTexture text-[#181614] border border-[#181614] shadow-[4px_4px_0_rgba(24,22,20,0.6)] normal-case tracking-normal"
          >
            <div className="flex items-baseline justify-between gap-3 px-3 pt-3 pb-2 border-b border-[#181614]/20">
              <span className="font-mono text-[10px] font-bold uppercase tracking-[0.2em] text-[#C2272A]">Notices</span>
              <button type="button" onClick={() => close(true)} className="font-mono text-[10px] font-bold uppercase tracking-widest min-h-[32px] px-1 hover:text-[#C2272A]">Close ✕</button>
            </div>
            {items.length === 0 ? (
              <p className="m-0 px-3 py-6 font-mono text-[11px] text-center text-[#181614]/70">No new notices right now.</p>
            ) : (
              <ul className="m-0 p-0 list-none max-h-[min(60vh,420px)] overflow-y-auto overscroll-contain" data-lenis-prevent>
                {items.map((a) => (
                  <li key={a.id} className="border-b border-[#181614]/12 last:border-b-0">
                    <div className="px-3 py-3">
                      <div className="flex items-center justify-between gap-2 font-mono text-[9.5px] font-bold uppercase tracking-[0.16em] text-[#181614]/60">
                        <span>{a.category || 'Notice'}</span>
                        <span>{formatDate(a.publishAt)}</span>
                      </div>
                      <p className="m-0 mt-1 font-condensed text-[15px] font-bold uppercase leading-tight">{a.title}</p>
                      {a.description && <p className="m-0 mt-1 font-mono text-[11px] leading-relaxed text-[#181614]/80">{a.description}</p>}
                      {a.destination && (
                        <button type="button" onClick={() => go(a)} className="mt-2 min-h-[36px] px-2.5 border border-[#181614] font-mono text-[10px] font-bold uppercase tracking-widest hover:bg-[#181614] hover:text-[#EFE2C0] transition-colors">
                          {getCtaText(a)} →
                        </button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

import { useCallback, useEffect, useRef, useState } from 'react';
import { hasIntroPlayed, markIntroPlayed } from '../../lib/introPlayed';
import { createGalaxyScene, INTRO_SECONDS } from './galaxyScene';

const LOGO_SRC = '/brand/tangy-logo-mark.png';
const FADE_MS = 600;

// Once per visit (per launch in the app), only when the visit starts on the
// home page, and never for people who asked for reduced motion.
function shouldPlay() {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return false;
  if ((window.history.state?.idx ?? 0) > 0) return false;
  return !hasIntroPlayed();
}

/**
 * Opening intro: a spiral galaxy forms out of a starfield, then its stars fly
 * into place as the Tangy Sessions logo. Tap, click or Escape skips it.
 * The page is mounted underneath, so it is ready when the intro fades.
 */
export function GalaxyIntro() {
  const [phase, setPhase] = useState(() => (shouldPlay() ? 'playing' : 'done'));
  const canvasRef = useRef(null);
  const leave = useCallback(() => setPhase((p) => (p === 'playing' ? 'leaving' : p)), []);

  useEffect(() => {
    if (phase !== 'playing') return undefined;
    const canvas = canvasRef.current;
    const logo = new Image();
    let scene = null;
    let frame = 0;
    let last = 0;
    let time = 0;
    let cancelled = false;

    const tick = (now) => {
      // The page is mounting behind the intro: after a slow frame, carry on
      // from where the animation was instead of jumping ahead.
      time += last ? Math.min((now - last) / 1000, 0.04) : 0;
      last = now;
      scene.draw(time);
      if (time >= INTRO_SECONDS) leave();
      else frame = requestAnimationFrame(tick);
    };
    const start = () => {
      if (cancelled) return;
      try {
        scene = createGalaxyScene(canvas, logo);
        frame = requestAnimationFrame(tick);
      } catch {
        leave(); // no canvas: go straight to the page
      }
    };
    const onResize = () => scene?.resize();
    const onKey = (e) => { if (e.key === 'Escape') leave(); };

    logo.onload = start;
    logo.onerror = leave;
    logo.src = LOGO_SRC;
    window.addEventListener('resize', onResize);
    window.addEventListener('keydown', onKey);
    // Whatever happens, the intro never keeps anyone from the page.
    const failsafe = setTimeout(leave, 10000);

    return () => {
      cancelled = true;
      logo.onload = null;
      logo.onerror = null;
      cancelAnimationFrame(frame);
      clearTimeout(failsafe);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('keydown', onKey);
    };
  }, [phase, leave]);

  useEffect(() => {
    if (phase !== 'leaving') return undefined;
    markIntroPlayed();
    const t = setTimeout(() => setPhase('done'), FADE_MS);
    return () => clearTimeout(t);
  }, [phase]);

  if (phase === 'done') return null;
  const leaving = phase === 'leaving';
  return (
    <div
      data-galaxy-intro={phase}
      aria-hidden="true"
      onClick={leave}
      className="select-none"
      // Layout is inline so the intro covers the page even before the CSS loads.
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 1000000,
        overflow: 'hidden',
        background: '#000',
        touchAction: 'none',
        opacity: leaving ? 0 : 1,
        transform: leaving ? 'scale(1.12)' : 'none',
        transition: `opacity ${FADE_MS}ms ease-in, transform ${FADE_MS}ms ease-in`,
      }}
    >
      <canvas ref={canvasRef} style={{ display: 'block', width: '100%', height: '100%' }} />
    </div>
  );
}

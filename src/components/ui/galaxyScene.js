// The drawing behind GalaxyIntro, on a plain 2D canvas (no 3D library).
//
//   0.0 – 1.5 s  stars fade in, the spiral galaxy opens and turns
//   1.5 – 3.1 s  the galaxy's stars fly into the shape of the logo
//   2.7 – 4.0 s  the crisp logo appears, with one sweep of light
export const INTRO_SECONDS = 4.3;

const GATHER_AT = 1.5;
const GATHER_SPREAD = 0.5;
const GATHER_TIME = 1.1;
const LOGO_AT = 2.7;
const SHINE_AT = 3.15;

const TAU = Math.PI * 2;
const TILT = 0.5;
const ROLL = -0.42;
const clamp = (v) => Math.min(1, Math.max(0, v));
const easeOut = (t) => 1 - (1 - clamp(t)) ** 3;
const easeInOut = (t) => { const c = clamp(t); return c < 0.5 ? 4 * c ** 3 : 1 - (-2 * c + 2) ** 3 / 2; };
const gauss = () => (Math.random() + Math.random() + Math.random()) / 1.5 - 1;
const rgba = ([r, g, b], a) => `rgba(${r},${g},${b},${a})`;

const CREAM = [255, 240, 214];
const GOLD = [255, 190, 104];
const TANGERINE = [255, 122, 56];
const ROSE = [226, 84, 112];
const VIOLET = [150, 124, 255];
const ICE = [186, 212, 255];

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

/** A soft round glow, drawn once and stamped many times. */
function glowSprite(color, size, core) {
  const c = makeCanvas(size, size);
  const g = c.getContext('2d');
  const half = size / 2;
  const grad = g.createRadialGradient(half, half, 0, half, half, half);
  if (core) {
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.18, rgba(color, 0.9));
    grad.addColorStop(0.45, rgba(color, 0.22));
  } else {
    grad.addColorStop(0, rgba(color, 0.5));
    grad.addColorStop(0.4, rgba(color, 0.17));
  }
  grad.addColorStop(1, rgba(color, 0));
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  return c;
}

/** Random points inside the logo's shape, from -0.5 to 0.5 on each axis. */
function logoPoints(logo, count) {
  const n = 256;
  const c = makeCanvas(n, n);
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(logo, 0, 0, n, n);
  const { data } = g.getImageData(0, 0, n, n);
  const inside = [];
  for (let i = 0; i < n * n; i++) if (data[i * 4 + 3] > 140) inside.push(i);
  if (!inside.length) throw new Error('empty logo');
  return Array.from({ length: count }, () => {
    const i = inside[Math.floor(Math.random() * inside.length)];
    return [((i % n) + Math.random()) / n - 0.5, (Math.floor(i / n) + Math.random()) / n - 0.5];
  });
}

export function createGalaxyScene(canvas, logo) {
  const ctx = canvas.getContext('2d');
  const colors = [CREAM, GOLD, TANGERINE, ROSE, VIOLET, ICE];
  const stars = colors.map((c) => glowSprite(c, 32, true));
  const clouds = colors.map((c) => glowSprite(c, 256, false));

  let W, H, dpr, logoSize, radius, glowLogo, shine, shineCtx, starScale;

  function resize() {
    W = window.innerWidth;
    H = window.innerHeight;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    logoSize = Math.min(W * 0.86, H * 0.62, 520);
    radius = W < H ? W * 0.74 : Math.min(W * 0.46, H * 0.72);
    starScale = Math.min(1.7, Math.max(1, radius / 330));

    // The logo with a warm halo, blurred once here rather than every frame.
    const px = logoSize * dpr;
    glowLogo = makeCanvas(px * 1.3, px * 1.3);
    const g = glowLogo.getContext('2d');
    g.shadowColor = rgba(TANGERINE, 0.75);
    g.shadowBlur = px * 0.07;
    g.drawImage(logo, px * 0.15, px * 0.15, px, px);
    shine = makeCanvas(px, px);
    shineCtx = shine.getContext('2d');
  }
  resize();

  const count = W < 768 ? 2800 : 4000;
  const targets = logoPoints(logo, count);
  const galaxy = targets.map(([tx, ty], i) => {
    const bulge = i % 5 === 0;
    const r = bulge ? Math.abs(gauss()) * 0.22 : 0.08 + 0.92 * Math.random() ** 0.8;
    const arm = (i % 2) * Math.PI + (i % 7 === 0 ? Math.PI / 2 : 0);
    const spread = bulge ? Math.random() * TAU : gauss() * (0.5 - 0.18 * r);
    const roll = Math.random();
    let color;
    if (r < 0.26) color = roll < 0.6 ? 0 : 1;
    else if (r < 0.6) color = roll < 0.4 ? 1 : roll < 0.75 ? 2 : 3;
    else color = roll < 0.35 ? 3 : roll < 0.7 ? 4 : 5;
    return {
      r, color, tx, ty,
      angle: arm + spread + Math.log(r + 0.12) * 2.5,
      lift: gauss() * 0.05 * (1 - r * 0.6),
      size: 1.6 + Math.random() ** 3 * 5,
      alpha: 0.45 + Math.random() * 0.55,
      delay: Math.random() * GATHER_SPREAD,
      swirl: 0.25 + Math.random() * 0.45,
      phase: Math.random() * TAU,
    };
  });

  const dust = Array.from({ length: 26 }, (_, i) => {
    const r = 0.1 + (i / 26) * 0.85;
    return { r, angle: (i % 2) * Math.PI + Math.log(r + 0.12) * 2.5 + gauss() * 0.2, color: r < 0.35 ? 1 : r < 0.6 ? 2 : r < 0.8 ? 3 : 4, size: 0.5 + Math.random() * 0.35 };
  });

  const field = Array.from({ length: W < 768 ? 1300 : 2400 }, () => ({
    x: Math.random() * 2 - 1, y: Math.random() * 2 - 1, z: Math.random(),
    size: 0.45 + Math.random() ** 5 * 1.7, phase: Math.random() * TAU,
    speed: 1.2 + Math.random() * 2.6, color: rgba(Math.random() < 0.25 ? GOLD : Math.random() < 0.4 ? ICE : CREAM, 1),
  }));

  const cosR = Math.cos(ROLL);
  const sinR = Math.sin(ROLL);

  function place(r, angle, lift, open, time, out) {
    // Inner stars turn faster, like a real galaxy.
    const a = angle + time * (0.34 + 0.5 / (0.5 + r * 2)) - (1 - open) * 2.4;
    const d = r * open * radius;
    const x = Math.cos(a) * d;
    const y = Math.sin(a) * d * TILT + lift * radius * open;
    out.x = x * cosR - y * sinR;
    out.y = x * sinR + y * cosR;
  }

  function drawField(time) {
    const reach = Math.max(W, H) * 0.62;
    const show = easeOut(time / 0.9);
    for (const s of field) {
      const z = (((s.z - time * 0.035) % 1) + 1) % 1;
      const k = 1 / (0.25 + z);
      const x = s.x * reach * k * 0.55;
      const y = s.y * reach * k * 0.55;
      if (Math.abs(x) > W / 2 || Math.abs(y) > H / 2) continue;
      const twinkle = 0.62 + 0.38 * Math.sin(time * s.speed + s.phase);
      ctx.globalAlpha = show * twinkle * Math.min(1, (1 - z) * 3, 0.3 + k * 0.3);
      ctx.fillStyle = s.color;
      const size = s.size * (0.6 + k * 0.35);
      ctx.beginPath();
      ctx.arc(x, y, size, 0, TAU);
      ctx.fill();
    }
  }

  function drawShootingStar(time, at, x0, y0) {
    const p = (time - at) / 0.7;
    if (p <= 0 || p >= 1) return;
    const len = Math.min(W, 700) * 0.3;
    const x = (x0 + p * 0.75) * W;
    const y = y0 * H + p * 0.3 * W;
    const grad = ctx.createLinearGradient(x, y, x - len, y - len * 0.4);
    grad.addColorStop(0, rgba(CREAM, 1));
    grad.addColorStop(1, rgba(CREAM, 0));
    ctx.globalAlpha = Math.sin(p * Math.PI);
    ctx.strokeStyle = grad;
    ctx.lineWidth = 1.6;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x - len, y - len * 0.4);
    ctx.stroke();
  }

  const stamp = (sprite, x, y, size, alpha) => {
    if (alpha <= 0.004) return;
    ctx.globalAlpha = Math.min(1, alpha);
    ctx.drawImage(sprite, x - size / 2, y - size / 2, size, size);
  };

  const pos = { x: 0, y: 0 };

  function draw(time) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#07050a';
    ctx.fillRect(0, 0, W, H);
    ctx.translate(W / 2, H / 2);
    ctx.globalCompositeOperation = 'lighter';

    const open = easeOut(time / 1.7);
    const gather = easeInOut((time - GATHER_AT) / (GATHER_TIME + GATHER_SPREAD));
    const logoIn = easeInOut((time - LOGO_AT) / 0.6);

    // Faint colour in deep space, which stays behind the logo.
    const space = Math.max(W, H);
    stamp(clouds[4], -W * 0.35, -H * 0.3, space * 0.9, 0.3 * open);
    stamp(clouds[3], W * 0.38, H * 0.32, space * 0.95, 0.34 * open);
    drawField(time);

    // Glowing dust along the arms, and the bright core.
    for (const d of dust) {
      place(d.r, d.angle, 0, open, time, pos);
      stamp(clouds[d.color], pos.x, pos.y, d.size * radius, 0.24 * open * (1 - gather));
    }
    const flare = Math.sin(clamp((time - LOGO_AT + 0.3) / 1.1) * Math.PI);
    stamp(clouds[1], 0, 0, radius * 0.95 * open, 0.75 * open * (1 - gather));
    stamp(clouds[0], 0, 0, radius * 0.42 * open, 1.4 * open * (1 - gather));
    stamp(clouds[2], 0, 0, logoSize * 1.9, 0.3 * gather + 0.2 * logoIn + 0.4 * flare);

    // The galaxy's stars, each flying to its own point of the logo.
    for (const s of galaxy) {
      place(s.r, s.angle, s.lift, open, time, pos);
      const p = easeInOut((time - GATHER_AT - s.delay) / GATHER_TIME);
      let { x, y } = pos;
      if (p > 0) {
        const tx = s.tx * logoSize;
        const ty = s.ty * logoSize;
        const bend = Math.sin(p * Math.PI) * s.swirl;
        const dx = tx - x;
        const dy = ty - y;
        x += dx * p - dy * bend;
        y += dy * p + dx * bend;
      }
      const twinkle = 0.75 + 0.25 * Math.sin(time * 5 + s.phase);
      const size = (s.size * (1 - p) + 4.6 * p) * starScale;
      stamp(stars[p > 0.75 ? 0 : s.color], x, y, size, (s.alpha + (1 - s.alpha) * p) * twinkle * open * (1 - logoIn ** 3));
    }

    drawShootingStar(time, 0.5, 0.02 - 0.5, 0.1 - 0.5);
    drawShootingStar(time, 3.2, 0.6 - 0.5, 0.03 - 0.5);

    if (logoIn > 0) {
      // Still adding light, so the logo brightens out of its stars.
      const size = logoSize * (1 + 0.035 * easeOut((time - LOGO_AT) / 1.6));
      ctx.globalAlpha = logoIn;
      ctx.drawImage(glowLogo, -size * 0.65, -size * 0.65, size * 1.3, size * 1.3);

      const sweep = (time - SHINE_AT) / 0.8;
      if (sweep > 0 && sweep < 1) {
        const px = shine.width;
        const at = (sweep * 1.8 - 0.4) * px;
        const band = shineCtx.createLinearGradient(at - px * 0.16, 0, at + px * 0.16, px * 0.12);
        band.addColorStop(0, rgba(TANGERINE, 0));
        band.addColorStop(0.5, rgba(GOLD, 1));
        band.addColorStop(1, rgba(TANGERINE, 0));
        shineCtx.globalCompositeOperation = 'copy';
        shineCtx.drawImage(logo, 0, 0, px, px);
        shineCtx.globalCompositeOperation = 'source-in';
        shineCtx.fillStyle = band;
        shineCtx.fillRect(0, 0, px, px);
        ctx.globalCompositeOperation = 'source-over';
        ctx.globalAlpha = 1;
        ctx.drawImage(shine, -size / 2, -size / 2, size, size);
      }
    }
  }

  return { draw, resize };
}

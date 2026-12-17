import React, { useEffect, useRef } from 'react';
import {
  buildDotfieldColorRamp,
  getDotfieldPalette,
  getHoverDotColor,
} from '../../utils/dotfieldTheme';

const CONFIG = Object.freeze({
  spacing: 22,
  dotSize: 2.45,
  amplitude: 13,
  speed: 1,
  light: 1.05,
  orbitPeriod: 14,
  orbitRadius: 0.45,
  shapePeriod: 6.5,
  pointerGlow: 0.34,
  pointerAlignment: 0.82,
  pointerRadius: 165,
  pointerStrength: 13,
  interactive: true,
  seed: 3917,
  maxFPS: 60,
  maxPixels: 6500000,
});

const TAU = Math.PI * 2;
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const mix = (a, b, t) => a + (b - a) * t;

function hash(x, y) {
  let n = Math.imul(x + 1009, 374761393) ^ Math.imul(y + 1013, 668265263) ^ CONFIG.seed;
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function createWaves() {
  let seed = CONFIG.seed >>> 0;
  const rand = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  return [0.34, 0.24, 0.18, 0.12, 0.08, 0.04].map((weight, i) => {
    const a = rand() * TAU;
    const k = TAU / (190 + rand() * 410);
    const b = a + Math.PI / 2 + (rand() - 0.5) * 1.5;
    return {
      kx: Math.cos(a) * k,
      ky: Math.sin(a) * k,
      ux: Math.cos(b),
      uy: Math.sin(b),
      phase: rand() * TAU,
      rate: (0.28 + rand() * 0.48) * (i % 2 ? -1 : 1),
      weight,
    };
  });
}

const FORMATIONS = [
  { phase: 0, spin: 1, weight: 1 },
  { phase: Math.PI, spin: -1, weight: 0.93 },
];

export default function LivingDotfield({ isDark = false }) {
  const canvasRef = useRef(null);
  const themeRef = useRef({
    palette: getDotfieldPalette(isDark),
    colors: buildDotfieldColorRamp(getDotfieldPalette(isDark), 128),
  });
  const redrawRef = useRef(null);

  useEffect(() => {
    const palette = getDotfieldPalette(isDark);
    themeRef.current = {
      palette,
      colors: buildDotfieldColorRamp(palette, 128),
    };
    redrawRef.current?.();
  }, [isDark]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return undefined;

    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    const waves = createWaves();

    let w = 0;
    let h = 0;
    let points = [];
    let time = 0;
    let frame = 0;
    let last = null;
    const pointer = { x: 0, y: 0, tx: 0, ty: 0, amount: 0, target: 0 };

    function rebuild() {
      points = [];
      const g = CONFIG.spacing;
      const pad = Math.ceil((CONFIG.amplitude + CONFIG.pointerStrength + 12) / g) + 1;
      for (let j = -pad; j <= Math.ceil(h / g) + pad; j += 1) {
        for (let i = -pad; i <= Math.ceil(w / g) + pad; i += 1) {
          const x = i * g + g * 0.27;
          const y = j * g + g * 0.33;
          const n = hash(i, j);
          const ph = waves.map((a) => x * a.kx + y * a.ky + a.phase);
          points.push({
            x,
            y,
            n,
            cos: ph.map(Math.cos),
            sin: ph.map(Math.sin),
            local: x * 0.006 - y * 0.004,
          });
        }
      }
    }

    function lightFields() {
      const scale = Math.min(w, h * 1.75);
      return FORMATIONS.map((p, i) => {
        const a = -Math.PI * 0.75 + (TAU * time) / CONFIG.orbitPeriod + p.phase;
        const ca = Math.cos(a);
        const sa = Math.sin(a);
        const r = CONFIG.orbitRadius;
        const x = w * (0.5 + r * ca * (1 + 0.3 * sa * sa));
        const y = h * (0.5 + r * sa * (1 + 0.3 * ca * ca));
        const m = (TAU * time) / CONFIG.shapePeriod + i * 1.8;
        const angle = p.spin * (a * 0.74 + 0.28 * Math.sin(m * 0.72)) + i * 0.65;
        const stretch = 0.5 + 0.5 * Math.sin(m);
        const bend = 0.5 * Math.sin(m * 0.73 + i * 0.9);
        const split = 0.5 + 0.5 * Math.sin(m * 0.84 + 1.3);
        const breathe = 0.89 + 0.11 * Math.cos(m * 1.16);
        return {
          x,
          y,
          co: Math.cos(angle),
          si: Math.sin(angle),
          rx: Math.max(40, scale * (0.17 + 0.085 * stretch) * breathe),
          ry: Math.max(30, (scale * (0.1 + 0.05 * (1 - stretch))) / breathe),
          bend,
          split,
          phase: m,
          amp: p.weight * (0.91 + 0.09 * Math.sin(m + 1)),
        };
      });
    }

    function illumination(a, b, p) {
      const curve = p.bend * (a * a - 0.55) + 0.22 * Math.sin(a * 1.5 + p.phase * 0.65);
      const v = b - curve;
      const core = Math.exp(-0.5 * (a * a + v * v));
      const lobe1 = Math.exp(-0.5 * ((a - 0.72) ** 2 * 1.35 + (v + 0.58) ** 2 * 1.5));
      const lobe2 = Math.exp(-0.5 * ((a + 0.82) ** 2 * 1.25 + (v - 0.56) ** 2 * 1.7));
      const shape = mix(core, 0.6 * lobe1 + 0.68 * lobe2, p.split * 0.8);
      const shimmer = 0.82 + 0.18 * Math.cos(a * 2.5 - v * 0.9 - p.phase * 2.2);
      return p.amp * shape * shimmer;
    }

    function draw(dt) {
      if (!w || !h) return;
      const { palette, colors } = themeRef.current;
      const ease = 1 - Math.exp(-dt * 5);
      pointer.x = mix(pointer.x, pointer.tx, ease);
      pointer.y = mix(pointer.y, pointer.ty, ease);
      pointer.amount = mix(pointer.amount, pointer.target, ease);
      const cursor = CONFIG.interactive && !reduced.matches ? pointer.amount : 0;
      const fields = lightFields();
      const phases = waves.map((a) => ({
        s: Math.sin(a.rate * time),
        c: Math.cos(a.rate * time),
      }));
      const localTime = time * 0.21;

      ctx.fillStyle = palette.background;
      ctx.fillRect(0, 0, w, h);

      for (let idx = 0; idx < points.length; idx += 1) {
        const q = points[idx];
        let dx = 0;
        let dy = 0;
        let z = 0;
        for (let i = 0; i < waves.length; i += 1) {
          const a = waves[i];
          const b = phases[i];
          const v = (q.sin[i] * b.c + q.cos[i] * b.s) * a.weight;
          dx += v * a.ux;
          dy += v * a.uy;
          z += v;
        }
        const local = 0.84 + 0.16 * Math.sin(q.local + localTime);
        let x = q.x + CONFIG.amplitude * dx * local;
        let y = q.y + CONFIG.amplitude * dy * local;
        if (x < -14 || x > w + 14 || y < -14 || y > h + 14) continue;

        let energy = 0;
        let fx = 0;
        let fy = 0;
        for (let f = 0; f < fields.length; f += 1) {
          const p = fields[f];
          const vx = x - p.x;
          const vy = y - p.y;
          const a = (vx * p.co + vy * p.si) / p.rx;
          if (Math.abs(a) > 4.6) continue;
          const b = (-vx * p.si + vy * p.co) / p.ry;
          if (Math.abs(b) > 6) continue;
          const e = illumination(a, b, p);
          energy += e;
          const lift = 2.2 * e * Math.tanh(b);
          fx -= p.si * lift;
          fy += p.co * lift;
        }
        x += fx;
        y += fy;

        let cursorLight = 0;
        let align = 0;
        let direction = 0;
        if (cursor > 0.001) {
          const vx = x - pointer.x;
          const vy = y - pointer.y;
          const d2 = vx * vx + vy * vy;
          const r2 = CONFIG.pointerRadius ** 2;
          if (d2 < r2) {
            const f = (1 - d2 / r2) ** 2 * cursor;
            const d = Math.sqrt(d2 + 144);
            const s = (CONFIG.pointerStrength * f) / d;
            x += (vx * 0.9 - vy * 0.28) * s;
            y += (vy * 0.9 + vx * 0.28) * s;
            align = f * CONFIG.pointerAlignment * Math.min(1, Math.sqrt(d2) / 18);
            direction = Math.atan2(vy, vx);
            cursorLight = f * CONFIG.pointerGlow;
          }
        }

        const e = clamp(
          Math.pow(energy, 1.13) * CONFIG.light + cursorLight + (q.n - 0.5) * 0.055 + z * 0.065,
          0,
          1
        );
        const hoverBoost = cursorLight / Math.max(CONFIG.pointerGlow, 0.0001);
        const size = CONFIG.dotSize * (0.9 + 0.2 * q.n) * (1 + e * 0.7 + z * 0.085 + hoverBoost * 0.22);
        let angle = z * 0.36 + (q.n - 0.5) * 0.075 + e * 0.08;
        const delta = Math.atan2(Math.sin(4 * (direction - angle)), Math.cos(4 * (direction - angle))) / 4;
        angle += align * delta;
        const axial = Math.cos(2 * (direction - angle));
        const sx = (size * (1 + align * 0.42 * Math.max(0, axial))) / 2;
        const sy = (size * (1 + align * 0.42 * Math.max(0, -axial))) / 2;
        const co = Math.cos(angle);
        const si = Math.sin(angle);
        const ax = co * sx;
        const ay = si * sx;
        const bx = -si * sy;
        const by = co * sy;

        ctx.fillStyle = hoverBoost > 0.001
          ? getHoverDotColor(palette, e, hoverBoost)
          : colors[Math.round(e * 127)];

        ctx.beginPath();
        ctx.moveTo(x - ax - bx, y - ay - by);
        ctx.lineTo(x + ax - bx, y + ay - by);
        ctx.lineTo(x + ax + bx, y + ay + by);
        ctx.lineTo(x - ax + bx, y - ay + by);
        ctx.closePath();
        ctx.fill();
      }
    }

    function resize() {
      const r = canvas.getBoundingClientRect();
      w = r.width;
      h = r.height;
      if (!w || !h) return;
      const d = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(CONFIG.maxPixels / (w * h)));
      canvas.width = Math.max(1, Math.round(w * d));
      canvas.height = Math.max(1, Math.round(h * d));
      ctx.setTransform(canvas.width / w, 0, 0, canvas.height / h, 0, 0);
      rebuild();
      draw(0);
    }

    function tick(now) {
      frame = 0;
      if (reduced.matches || document.hidden) {
        last = null;
        return;
      }
      if (last === null) last = now;
      const elapsed = now - last;
      if (elapsed >= 1000 / CONFIG.maxFPS - 0.75) {
        const dt = Math.min(0.05, elapsed / 1000);
        last = now;
        time += dt * CONFIG.speed;
        draw(dt);
      }
      frame = window.requestAnimationFrame(tick);
    }

    function sync() {
      if (frame) window.cancelAnimationFrame(frame);
      frame = 0;
      last = null;
      if (reduced.matches) {
        pointer.amount = 0;
        pointer.target = 0;
      }
      draw(0);
      if (!reduced.matches && !document.hidden) {
        frame = window.requestAnimationFrame(tick);
      }
    }

    redrawRef.current = () => draw(0);

    const handlePointerMove = (e) => {
      if (e.pointerType === 'touch' || reduced.matches) return;
      const r = canvas.getBoundingClientRect();
      const x = e.clientX - r.left;
      const y = e.clientY - r.top;
      if (x < 0 || y < 0 || x > w || y > h) {
        pointer.target = 0;
        return;
      }
      pointer.tx = x;
      pointer.ty = y;
      if (pointer.amount < 0.01) {
        pointer.x = x;
        pointer.y = y;
      }
      pointer.target = 1;
    };

    const handleLeave = () => {
      pointer.target = 0;
    };

    const handleVisibility = () => {
      if (document.hidden) handleLeave();
      sync();
    };

    if (CONFIG.interactive) {
      window.addEventListener('pointermove', handlePointerMove, { passive: true });
      document.documentElement.addEventListener('pointerleave', handleLeave);
      window.addEventListener('blur', handleLeave);
    }
    document.addEventListener('visibilitychange', handleVisibility);
    reduced.addEventListener('change', sync);

    const resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(canvas);
    resize();
    sync();

    return () => {
      redrawRef.current = null;
      if (frame) window.cancelAnimationFrame(frame);
      resizeObserver.disconnect();
      if (CONFIG.interactive) {
        window.removeEventListener('pointermove', handlePointerMove);
        document.documentElement.removeEventListener('pointerleave', handleLeave);
        window.removeEventListener('blur', handleLeave);
      }
      document.removeEventListener('visibilitychange', handleVisibility);
      reduced.removeEventListener('change', sync);
    };
  }, []);

  return <canvas ref={canvasRef} className="sd-dotfield" aria-hidden="true" />;
}

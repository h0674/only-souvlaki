/**
 * Low-power, 30fps fullscreen looping album-cover visual engine for Slowdive — Souvlaki.
 * Pre-bakes blurred backdrop, vignette, and ambient glow offscreen so GPU/CPU drain stays minimal.
 * Modes: "drift" (Tape Drift), "prism" (Prism Echo), "strip" (Film Strip).
 */
export function createVisualEngine(canvas, coverImg, getAudioMetrics, onTick) {
  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) {
    return {
      start() {},
      stop() {},
      resize() {},
      setMode() {},
      getMode() {
        return "drift";
      },
    };
  }

  const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const FRAME_INTERVAL = 1000 / 30; // Smooth 30fps cap for battery efficiency

  let mode = "drift";
  let running = false;
  let rafId = 0;
  let width = 0;
  let height = 0;
  let phase = 0;
  let lastDrawTs = 0;
  let lastSimTs = 0;
  let smoothBass = 0;
  let smoothMid = 0;
  let smoothEnergy = 0;

  // Offscreen cached canvases (built once / on resize — zero per-frame GPU blur or gradient fills)
  const blurCanvas = document.createElement("canvas");
  blurCanvas.width = 256;
  blurCanvas.height = 256;
  let blurBuilt = false;

  const vignetteCanvas = document.createElement("canvas");
  const glowCanvas = document.createElement("canvas");

  const motes = Array.from({ length: 36 }, (_, i) => ({
    x: ((i * 73) % 1000) / 1000,
    y: ((i * 197) % 1000) / 1000,
    r: 0.75 + ((i * 31) % 10) * 0.14,
    speed: 0.008 + ((i * 17) % 10) * 0.0022,
    drift: ((i % 7) - 3) * 0.003,
  }));

  function coverLoaded() {
    return coverImg && coverImg.complete && coverImg.naturalWidth > 0;
  }

  function ensureBlurredCover() {
    if (blurBuilt || !coverLoaded()) return;
    const bCtx = blurCanvas.getContext("2d", { alpha: false });
    if (!bCtx) return;
    bCtx.fillStyle = "#101113";
    bCtx.fillRect(0, 0, 256, 256);
    bCtx.save();
    bCtx.filter = "blur(14px) saturate(1.06) brightness(0.42)";
    bCtx.drawImage(coverImg, -16, -16, 288, 288);
    bCtx.restore();
    blurBuilt = true;
  }

  function rebuildStaticOverlays() {
    vignetteCanvas.width = width;
    vignetteCanvas.height = height;
    const vCtx = vignetteCanvas.getContext("2d");
    if (vCtx) {
      const outer = Math.hypot(width, height) * 0.56;
      const inner = Math.min(width, height) * 0.22;
      const grad = vCtx.createRadialGradient(width / 2, height / 2, inner, width / 2, height / 2, outer);
      grad.addColorStop(0, "rgba(16, 17, 19, 0)");
      grad.addColorStop(0.68, "rgba(16, 17, 19, 0.39)");
      grad.addColorStop(1, "rgba(12, 13, 15, 0.72)");
      vCtx.fillStyle = grad;
      vCtx.fillRect(0, 0, width, height);
    }

    glowCanvas.width = width;
    glowCanvas.height = height;
    const gCtx = glowCanvas.getContext("2d");
    if (gCtx) {
      const cx = width / 2;
      const cy = height / 2;
      const r = Math.min(width, height) * 0.65;
      const glowGrad = gCtx.createRadialGradient(cx, cy, 0, cx, cy, r);
      glowGrad.addColorStop(0, "rgba(216, 184, 120, 0.24)");
      glowGrad.addColorStop(0.55, "rgba(158, 75, 54, 0.14)");
      glowGrad.addColorStop(1, "rgba(16, 17, 19, 0)");
      gCtx.fillStyle = glowGrad;
      gCtx.fillRect(0, 0, width, height);
    }
  }

  function resize() {
    // Cap internal resolution at 1x CSS capped around 1440x900 for crispness with minimal GPU fill-rate
    const winW = Math.max(320, window.innerWidth);
    const winH = Math.max(240, window.innerHeight);
    const scale = Math.min(1, 1440 / winW, 900 / winH);
    width = Math.max(320, Math.round(winW * scale));
    height = Math.max(240, Math.round(winH * scale));
    canvas.width = width;
    canvas.height = height;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    rebuildStaticOverlays();
  }

  function drawImageFitted(img, cx, cy, size, alpha = 1, rotation = 0) {
    ctx.save();
    ctx.translate(cx, cy);
    if (rotation !== 0) ctx.rotate(rotation);
    ctx.globalAlpha = alpha;
    ctx.drawImage(img, -size / 2, -size / 2, size, size);
    ctx.restore();
  }

  function drawSoftBacking(cx, cy, size, rotation = 0) {
    ctx.save();
    ctx.translate(cx, cy + 12);
    if (rotation !== 0) ctx.rotate(rotation);
    ctx.fillStyle = "rgba(6, 7, 9, 0.42)";
    const s1 = size + 16;
    ctx.fillRect(-s1 / 2, -s1 / 2, s1, s1);
    ctx.fillStyle = "rgba(6, 7, 9, 0.22)";
    const s2 = size + 36;
    ctx.fillRect(-s2 / 2, -s2 / 2, s2, s2);
    ctx.restore();
  }

  function drawMotes(dt) {
    ctx.fillStyle = `rgba(241, 236, 226, ${(0.22 + smoothMid * 0.14).toFixed(2)})`;
    ctx.beginPath();
    for (const m of motes) {
      if (!prefersReducedMotion) {
        m.y -= m.speed * dt * (0.8 + smoothEnergy * 1.4);
        m.x += Math.sin(phase * 0.9 + m.y * 8) * m.drift * dt;
        if (m.y < -0.04) m.y = 1.04;
        if (m.x < -0.04) m.x = 1.04;
        if (m.x > 1.04) m.x = -0.04;
      }
      const px = m.x * width;
      const py = m.y * height;
      ctx.moveTo(px + m.r, py);
      ctx.arc(px, py, m.r, 0, Math.PI * 2);
    }
    ctx.fill();
  }

  function renderDrift(dt) {
    const cx = width / 2;
    const cy = height / 2;
    const baseCover = Math.max(width, height);

    ensureBlurredCover();
    if (blurBuilt) {
      const bgScale = 1.12 + Math.sin(phase * 0.42) * 0.06 + smoothBass * 0.045;
      const bgX = cx + Math.cos(phase * 0.31) * width * 0.045;
      const bgY = cy + Math.sin(phase * 0.27) * height * 0.04;
      drawImageFitted(blurCanvas, bgX, bgY, baseCover * bgScale, 0.95, Math.sin(phase * 0.18) * 0.03);
    }

    // Cached warm darkroom bloom modulated cleanly with alpha
    ctx.save();
    ctx.globalAlpha = 0.45 + smoothBass * 0.55;
    ctx.drawImage(glowCanvas, 0, 0);
    ctx.restore();

    if (!coverLoaded()) return;

    // 4 Roland Space Echo expanding ghost frames
    const heroSize = Math.min(width * 0.62, height * 0.58, 500);
    for (let i = 3; i >= 0; i--) {
      const echoCycle = (phase * 0.24 + i * 0.25) % 1;
      const echoScale = 1.0 + echoCycle * (0.58 + smoothBass * 0.26);
      const echoAlpha = Math.sin(echoCycle * Math.PI) * (0.16 + smoothEnergy * 0.14);
      const driftX = Math.sin(phase * 0.5 + i * 1.4) * 14 * echoCycle;
      const driftY = Math.cos(phase * 0.4 + i * 1.7) * 10 * echoCycle;
      const rot = Math.sin(phase * 0.25 + i) * 0.025 * echoCycle;
      drawImageFitted(coverImg, cx + driftX, cy + driftY, heroSize * echoScale, echoAlpha, rot);
    }

    // Subtle halation offset on bass transient
    if (smoothBass > 0.2) {
      const shift = smoothBass * 8;
      drawImageFitted(coverImg, cx - shift, cy, heroSize * (1 + smoothBass * 0.02), smoothBass * 0.14);
      drawImageFitted(coverImg, cx + shift, cy, heroSize * (1 + smoothBass * 0.02), smoothBass * 0.11);
    }

    const heroBreath = 1 + Math.sin(phase * 0.7) * 0.014 + smoothBass * 0.026;
    const frameW = heroSize * heroBreath;
    const hX = cx + Math.sin(phase * 0.38) * 5;
    const hY = cy + Math.cos(phase * 0.33) * 4;
    const hRot = Math.sin(phase * 0.22) * 0.008;

    drawSoftBacking(hX, hY, frameW, hRot);
    drawImageFitted(coverImg, hX, hY, frameW, 1, hRot);

    ctx.save();
    ctx.translate(hX, hY);
    ctx.rotate(hRot);
    ctx.strokeStyle = `rgba(241, 236, 226, ${(0.2 + smoothEnergy * 0.28).toFixed(2)})`;
    ctx.lineWidth = 1;
    ctx.strokeRect(-frameW / 2, -frameW / 2, frameW, frameW);
    ctx.restore();

    drawMotes(dt);
    ctx.drawImage(vignetteCanvas, 0, 0);
  }

  function renderPrism(dt, bins) {
    const cx = width / 2;
    const cy = height / 2;
    const minDim = Math.min(width, height);
    const maxDim = Math.max(width, height);

    ensureBlurredCover();
    if (blurBuilt) {
      drawImageFitted(blurCanvas, cx, cy, maxDim * 1.18, 0.85, phase * 0.04);
    }
    if (!coverLoaded()) return;

    const count = 6;
    const orbitRadius = minDim * (0.17 + smoothBass * 0.06);
    const petalSize = minDim * (0.34 + smoothMid * 0.05);
    const petalAlpha = 0.16 + smoothEnergy * 0.14;
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2 + phase * 0.22;
      const px = cx + Math.cos(angle) * orbitRadius;
      const py = cy + Math.sin(angle) * orbitRadius;
      drawImageFitted(coverImg, px, py, petalSize, petalAlpha, angle + Math.PI / 2);
    }

    // Batched circular spectrum ring
    const ringRadius = minDim * 0.275 + smoothBass * 10;
    const ringBars = 64;
    ctx.strokeStyle = `rgba(216, 184, 120, ${(0.34 + smoothEnergy * 0.44).toFixed(2)})`;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    for (let i = 0; i < ringBars; i++) {
      const a = (i / ringBars) * Math.PI * 2 - Math.PI / 2;
      const bVal = bins && bins.length ? bins[i % bins.length] / 255 : 0.18 + 0.14 * Math.sin(phase * 2.2 + i * 0.4);
      const len = 4 + bVal * (22 + smoothEnergy * 24);
      const cos = Math.cos(a);
      const sin = Math.sin(a);
      ctx.moveTo(cx + cos * ringRadius, cy + sin * ringRadius);
      ctx.lineTo(cx + cos * (ringRadius + len), cy + sin * (ringRadius + len));
    }
    ctx.stroke();

    const centerSize = Math.min(minDim * 0.44, 410) * (1 + smoothBass * 0.03);
    drawSoftBacking(cx, cy, centerSize, 0);
    drawImageFitted(coverImg, cx, cy, centerSize, 1, 0);

    ctx.strokeStyle = "rgba(241, 236, 226, 0.24)";
    ctx.lineWidth = 1;
    ctx.strokeRect(cx - centerSize / 2, cy - centerSize / 2, centerSize, centerSize);

    drawMotes(dt);
    ctx.drawImage(vignetteCanvas, 0, 0);
  }

  function renderStrip(dt) {
    const cx = width / 2;
    const cy = height / 2;

    ensureBlurredCover();
    if (blurBuilt) {
      drawImageFitted(blurCanvas, cx, cy, Math.max(width, height) * 1.15, 0.8, 0);
    }
    if (!coverLoaded()) return;

    const tile = Math.max(140, Math.min(height * 0.3, 240));
    const gap = 18;
    const step = tile + gap;
    const cols = Math.ceil(width / step) + 3;

    const rows = [
      { y: cy - tile * 0.78, dir: 1, speed: 46, alpha: 0.38 },
      { y: cy + tile * 0.78, dir: -1, speed: 38, alpha: 0.34 },
    ];

    ctx.strokeStyle = "rgba(241, 236, 226, 0.14)";
    ctx.lineWidth = 1;
    for (const row of rows) {
      const offset = ((phase * row.speed) % step) * row.dir;
      const weaveY = Math.sin(phase * 1.8) * (1.5 + smoothBass * 4);
      const tileAlpha = row.alpha + smoothEnergy * 0.14;
      for (let i = -1; i < cols; i++) {
        const x = i * step + offset;
        const y = row.y + weaveY;
        drawImageFitted(coverImg, x, y, tile, tileAlpha, 0);
        ctx.strokeRect(x - tile / 2, y - tile / 2, tile, tile);
      }
    }

    const hero = Math.min(width * 0.5, height * 0.52, 420) * (1 + smoothBass * 0.025);
    drawSoftBacking(cx, cy, hero, 0);
    drawImageFitted(coverImg, cx, cy, hero, 1, 0);

    ctx.strokeStyle = `rgba(216, 184, 120, ${(0.35 + smoothEnergy * 0.4).toFixed(2)})`;
    ctx.lineWidth = 1.2;
    ctx.strokeRect(cx - hero / 2, cy - hero / 2, hero, hero);

    drawMotes(dt);
    ctx.drawImage(vignetteCanvas, 0, 0);
  }

  function frame(ts) {
    if (!running) return;
    rafId = requestAnimationFrame(frame);

    if (document.hidden) return;
    if (lastDrawTs && ts - lastDrawTs < FRAME_INTERVAL) return;
    lastDrawTs = ts;

    if (!lastSimTs) lastSimTs = ts;
    const dt = Math.min(0.08, Math.max(0.001, (ts - lastSimTs) / 1000));
    lastSimTs = ts;

    const metrics = getAudioMetrics ? getAudioMetrics() : { bass: 0, mid: 0, energy: 0, playing: false, bins: null };
    smoothBass += (metrics.bass - smoothBass) * 0.22;
    smoothMid += (metrics.mid - smoothMid) * 0.2;
    smoothEnergy += (metrics.energy - smoothEnergy) * 0.2;

    const speedFactor = prefersReducedMotion ? 0.15 : metrics.playing ? 1 + smoothEnergy * 0.55 : 0.65;
    phase += dt * speedFactor;

    ctx.fillStyle = "#101113";
    ctx.fillRect(0, 0, width, height);

    if (mode === "prism") {
      renderPrism(dt, metrics.bins);
    } else if (mode === "strip") {
      renderStrip(dt);
    } else {
      renderDrift(dt);
    }

    if (onTick) onTick(metrics);
  }

  resize();

  return {
    start() {
      if (running) return;
      resize();
      running = true;
      lastDrawTs = 0;
      lastSimTs = 0;
      rafId = requestAnimationFrame(frame);
    },
    stop() {
      running = false;
      if (rafId) cancelAnimationFrame(rafId);
      rafId = 0;
    },
    resize,
    setMode(nextMode) {
      if (["drift", "prism", "strip"].includes(nextMode)) {
        mode = nextMode;
      }
    },
    getMode() {
      return mode;
    },
  };
}

/**
 * Fullscreen looping album-cover visual engine for Slowdive — Souvlaki.
 * Modes: "drift" (Tape Drift), "prism" (Prism Echo), "strip" (Film Strip).
 */
export function createVisualEngine(canvas, coverImg, getAudioMetrics) {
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
  let mode = "drift";
  let running = false;
  let rafId = 0;
  let width = 0;
  let height = 0;
  let phase = 0;
  let lastTs = 0;
  let smoothBass = 0;
  let smoothMid = 0;
  let smoothEnergy = 0;

  // Deterministic dust motes for 35mm darkroom texture
  const motes = Array.from({ length: 42 }, (_, i) => ({
    x: ((i * 73) % 1000) / 1000,
    y: ((i * 197) % 1000) / 1000,
    r: 0.7 + ((i * 31) % 10) * 0.14,
    speed: 0.008 + ((i * 17) % 10) * 0.0022,
    drift: ((i % 7) - 3) * 0.003,
    alpha: 0.14 + ((i * 23) % 10) * 0.025,
  }));

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    width = Math.max(320, window.innerWidth);
    height = Math.max(240, window.innerHeight);
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function coverLoaded() {
    return coverImg && coverImg.complete && coverImg.naturalWidth > 0;
  }

  function drawCoverFitted(cx, cy, size, alpha = 1, rotation = 0) {
    if (!coverLoaded()) return;
    ctx.save();
    ctx.translate(cx, cy);
    if (rotation !== 0) ctx.rotate(rotation);
    ctx.globalAlpha = alpha;
    ctx.drawImage(coverImg, -size / 2, -size / 2, size, size);
    ctx.restore();
  }

  function drawVignette(strength = 0.72) {
    const outer = Math.hypot(width, height) * 0.56;
    const inner = Math.min(width, height) * 0.22;
    const grad = ctx.createRadialGradient(width / 2, height / 2, inner, width / 2, height / 2, outer);
    grad.addColorStop(0, "rgba(16, 17, 19, 0)");
    grad.addColorStop(0.68, `rgba(16, 17, 19, ${(strength * 0.55).toFixed(3)})`);
    grad.addColorStop(1, `rgba(12, 13, 15, ${strength.toFixed(3)})`);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);
  }

  function drawMotes(dt) {
    ctx.save();
    for (const m of motes) {
      if (!prefersReducedMotion) {
        m.y -= m.speed * dt * (0.8 + smoothEnergy * 1.4);
        m.x += Math.sin(phase * 0.9 + m.y * 8) * m.drift * dt;
        if (m.y < -0.04) m.y = 1.04;
        if (m.x < -0.04) m.x = 1.04;
        if (m.x > 1.04) m.x = -0.04;
      }
      ctx.fillStyle = `rgba(241, 236, 226, ${(m.alpha + smoothMid * 0.14).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(m.x * width, m.y * height, m.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  function renderDrift(dt) {
    const cx = width / 2;
    const cy = height / 2;
    const baseCover = Math.max(width, height);

    // Seamless periodic Ken Burns macro background
    const bgScale = 1.08 + Math.sin(phase * 0.42) * 0.06 + smoothBass * 0.045;
    const bgX = cx + Math.cos(phase * 0.31) * width * 0.045;
    const bgY = cy + Math.sin(phase * 0.27) * height * 0.04;

    ctx.save();
    ctx.filter = "blur(26px) saturate(1.08) brightness(0.46)";
    drawCoverFitted(bgX, bgY, baseCover * bgScale, 0.95, Math.sin(phase * 0.18) * 0.03);
    ctx.restore();

    // Warm sunlit sepia-amber & auburn darkroom bloom
    const glowGrad = ctx.createRadialGradient(cx, cy, 0, cx, cy, Math.min(width, height) * 0.65);
    glowGrad.addColorStop(0, `rgba(216, 184, 120, ${(0.12 + smoothBass * 0.2).toFixed(3)})`);
    glowGrad.addColorStop(0.55, `rgba(158, 75, 54, ${(0.07 + smoothMid * 0.11).toFixed(3)})`);
    glowGrad.addColorStop(1, "rgba(11, 10, 9, 0)");
    ctx.fillStyle = glowGrad;
    ctx.fillRect(0, 0, width, height);

    // 4 Roland Space Echo expanding ghost frames
    const heroSize = Math.min(width * 0.62, height * 0.58, 520);
    for (let i = 3; i >= 0; i--) {
      const echoCycle = (phase * 0.24 + i * 0.25) % 1;
      const echoScale = 1.0 + echoCycle * (0.58 + smoothBass * 0.28);
      const echoAlpha = Math.sin(echoCycle * Math.PI) * (0.16 + smoothEnergy * 0.14);
      const driftX = Math.sin(phase * 0.5 + i * 1.4) * 14 * echoCycle;
      const driftY = Math.cos(phase * 0.4 + i * 1.7) * 10 * echoCycle;
      const rot = Math.sin(phase * 0.25 + i) * 0.025 * echoCycle;
      drawCoverFitted(cx + driftX, cy + driftY, heroSize * echoScale, echoAlpha, rot);
    }

    // Subtle chromatic / halation offset flash on bass transient
    if (smoothBass > 0.18) {
      ctx.save();
      ctx.globalCompositeOperation = "screen";
      const shift = smoothBass * 9;
      drawCoverFitted(cx - shift, cy, heroSize * (1 + smoothBass * 0.02), smoothBass * 0.16);
      drawCoverFitted(cx + shift, cy, heroSize * (1 + smoothBass * 0.02), smoothBass * 0.12);
      ctx.restore();
    }

    // Crisp hero cover frame with subtle continuous breathing drift
    const heroBreath = 1 + Math.sin(phase * 0.7) * 0.014 + smoothBass * 0.028;
    const frameW = heroSize * heroBreath;
    const hX = cx + Math.sin(phase * 0.38) * 5;
    const hY = cy + Math.cos(phase * 0.33) * 4;

    ctx.save();
    ctx.shadowColor = "rgba(0, 0, 0, 0.72)";
    ctx.shadowBlur = 44;
    ctx.shadowOffsetY = 18;
    drawCoverFitted(hX, hY, frameW, 1, Math.sin(phase * 0.22) * 0.008);
    ctx.restore();

    ctx.save();
    ctx.translate(hX, hY);
    ctx.rotate(Math.sin(phase * 0.22) * 0.008);
    ctx.strokeStyle = `rgba(241, 236, 226, ${(0.2 + smoothEnergy * 0.28).toFixed(3)})`;
    ctx.lineWidth = 1;
    ctx.strokeRect(-frameW / 2, -frameW / 2, frameW, frameW);
    ctx.restore();

    drawMotes(dt);
    drawVignette(0.68);
  }

  function renderPrism(dt, bins) {
    const cx = width / 2;
    const cy = height / 2;
    const minDim = Math.min(width, height);
    const maxDim = Math.max(width, height);

    ctx.save();
    ctx.filter = "blur(32px) brightness(0.32)";
    drawCoverFitted(cx, cy, maxDim * 1.15, 0.9, phase * 0.04);
    ctx.restore();

    // 6 rotating mirrored prism echo layers
    const count = 6;
    const orbitRadius = minDim * (0.17 + smoothBass * 0.06);
    const petalSize = minDim * (0.34 + smoothMid * 0.05);

    ctx.save();
    ctx.globalCompositeOperation = "screen";
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2 + phase * 0.22;
      const px = cx + Math.cos(angle) * orbitRadius;
      const py = cy + Math.sin(angle) * orbitRadius;
      const alpha = 0.16 + smoothEnergy * 0.15;
      drawCoverFitted(px, py, petalSize, alpha, angle + Math.PI / 2);
    }
    ctx.restore();

    // Crisp circular reactive spectrum ring
    const ringRadius = minDim * 0.275 + smoothBass * 10;
    const ringBars = 64;
    ctx.save();
    for (let i = 0; i < ringBars; i++) {
      const a = (i / ringBars) * Math.PI * 2 - Math.PI / 2;
      const bVal = bins && bins.length ? bins[i % bins.length] / 255 : 0.18 + 0.14 * Math.sin(phase * 2.2 + i * 0.4);
      const len = 4 + bVal * (22 + smoothEnergy * 26);
      const x0 = cx + Math.cos(a) * ringRadius;
      const y0 = cy + Math.sin(a) * ringRadius;
      const x1 = cx + Math.cos(a) * (ringRadius + len);
      const y1 = cy + Math.sin(a) * (ringRadius + len);
      ctx.strokeStyle = `rgba(216, 184, 120, ${(0.24 + bVal * 0.58).toFixed(3)})`;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();
    }
    ctx.restore();

    // Crisp center framed album sleeve
    const centerSize = Math.min(minDim * 0.44, 420) * (1 + smoothBass * 0.03);
    ctx.save();
    ctx.shadowColor = "rgba(0, 0, 0, 0.78)";
    ctx.shadowBlur = 40;
    ctx.shadowOffsetY = 16;
    drawCoverFitted(cx, cy, centerSize, 1, 0);
    ctx.restore();

    ctx.strokeStyle = "rgba(241, 236, 226, 0.24)";
    ctx.lineWidth = 1;
    ctx.strokeRect(cx - centerSize / 2, cy - centerSize / 2, centerSize, centerSize);

    drawMotes(dt);
    drawVignette(0.72);
  }

  function renderStrip(dt) {
    const cx = width / 2;
    const cy = height / 2;

    ctx.save();
    ctx.filter = "blur(28px) brightness(0.28)";
    drawCoverFitted(cx, cy, Math.max(width, height) * 1.12, 0.9, 0);
    ctx.restore();

    const tile = Math.max(150, Math.min(height * 0.3, 250));
    const gap = 18;
    const step = tile + gap;
    const cols = Math.ceil(width / step) + 3;

    // Two opposing contact-sheet film strips gliding seamlessly
    const rows = [
      { y: cy - tile * 0.78, dir: 1, speed: 46, alpha: 0.38 },
      { y: cy + tile * 0.78, dir: -1, speed: 38, alpha: 0.34 },
    ];

    for (const row of rows) {
      const offset = ((phase * row.speed) % step) * row.dir;
      const weaveY = Math.sin(phase * 1.8) * (1.5 + smoothBass * 4);
      for (let i = -1; i < cols; i++) {
        const x = i * step + offset;
        const y = row.y + weaveY;
        drawCoverFitted(x, y, tile, row.alpha + smoothEnergy * 0.14, 0);
        ctx.strokeStyle = "rgba(241, 236, 226, 0.14)";
        ctx.lineWidth = 1;
        ctx.strokeRect(x - tile / 2, y - tile / 2, tile, tile);
      }
    }

    // Center luminous hero contact frame
    const hero = Math.min(width * 0.5, height * 0.52, 430) * (1 + smoothBass * 0.025);
    ctx.save();
    ctx.shadowColor = "rgba(0, 0, 0, 0.85)";
    ctx.shadowBlur = 46;
    ctx.shadowOffsetY = 18;
    drawCoverFitted(cx, cy, hero, 1, 0);
    ctx.restore();

    ctx.strokeStyle = `rgba(216, 184, 120, ${(0.35 + smoothEnergy * 0.4).toFixed(3)})`;
    ctx.lineWidth = 1.2;
    ctx.strokeRect(cx - hero / 2, cy - hero / 2, hero, hero);

    drawMotes(dt);
    drawVignette(0.75);
  }

  function frame(ts) {
    if (!running) return;
    if (!lastTs) lastTs = ts;
    const dt = Math.min(0.05, Math.max(0.001, (ts - lastTs) / 1000));
    lastTs = ts;

    const metrics = getAudioMetrics ? getAudioMetrics() : { bass: 0, mid: 0, energy: 0, playing: false, bins: null };
    smoothBass += (metrics.bass - smoothBass) * 0.16;
    smoothMid += (metrics.mid - smoothMid) * 0.14;
    smoothEnergy += (metrics.energy - smoothEnergy) * 0.14;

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

    rafId = requestAnimationFrame(frame);
  }

  resize();

  return {
    start() {
      if (running) return;
      resize();
      running = true;
      lastTs = 0;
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

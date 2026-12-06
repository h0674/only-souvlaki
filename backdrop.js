/**
 * Low-power atmospheric normal-mode backdrop engine for Slowdive — Souvlaki.
 * - Pre-bakes ambient glow onto an offscreen canvas on resize.
 * - Caps canvas resolution at 1x CSS (max 1440x900) and throttles to 30fps (20fps paused).
 * - Batches raindrops into 3 alpha tiers (3 draw calls total instead of 92 gradients/frame).
 * - Draws the bottom snowdrift & ripples on a compact 80px bottom strip only when dirty.
 */
export function createBackdropEngine(hazeCanvas, driftCanvas, getAudioMetrics) {
  const ctx = hazeCanvas.getContext("2d", { alpha: false });
  const dCtx = driftCanvas ? driftCanvas.getContext("2d") : null;
  if (!ctx) {
    return {
      start() {},
      pause() {},
      resume() {},
      resize() {},
      setScene() {},
      toggleScene() {
        return "snow";
      },
      getScene() {
        return "snow";
      },
    };
  }

  const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const DRIFT_STRIP_H = 80;

  let width = 0;
  let height = 0;
  let stripWidth = 0;
  let rafId = 0;
  let paused = false;
  let lastDrawTs = 0;
  let lastSimTs = 0;
  let t = 0;
  let smoothedEnergy = 0;

  let targetScene = "snow"; // "snow" | "stars"
  let snowAlpha = 1;
  let starsAlpha = 0;
  let driftDirty = true;

  // Offscreen ambient matte-black background cache
  const ambientCanvas = document.createElement("canvas");

  // 72-bin snowdrift heightfield along the bottom edge
  const BINS = 72;
  const hillShape = Array.from({ length: BINS }, (_, i) => {
    const u = i / (BINS - 1);
    const edges = Math.pow(Math.abs(u - 0.5) * 2, 1.7) * 0.24;
    const wave = 0.62 + 0.14 * Math.sin(u * Math.PI * 3.2 + 0.4) + 0.08 * Math.cos(u * Math.PI * 6.5) + edges;
    return Math.min(1, Math.max(0.42, wave));
  });
  const meltBias = Array.from({ length: BINS }, (_, i) => {
    const u = i / (BINS - 1);
    return 0.85 + 0.3 * (0.5 + 0.5 * Math.sin(u * Math.PI * 5.7 + 1.1));
  });
  const driftHeights = new Float32Array(BINS);
  const startDrift = new Float32Array(BINS);

  // Snowflakes (3 depth layers, batched by warm vs ivory)
  const snowflakes = Array.from({ length: 92 }, (_, i) => {
    const layer = i % 3;
    return {
      x: Math.random(),
      y: Math.random(),
      layer,
      r: layer === 0 ? 0.9 + Math.random() * 0.7 : layer === 1 ? 1.5 + Math.random() * 1.1 : 2.3 + Math.random() * 1.3,
      speedY: layer === 0 ? 0.014 + Math.random() * 0.01 : layer === 1 ? 0.025 + Math.random() * 0.016 : 0.042 + Math.random() * 0.02,
      swayAmp: 0.008 + Math.random() * 0.014,
      swayFreq: 0.55 + Math.random() * 0.9,
      phase: Math.random() * Math.PI * 2,
      warm: i % 5 === 0,
    };
  });

  // Occasional small 6-pointed crystalline snowflakes
  const crystalFlakes = Array.from({ length: 11 }, (_, i) => ({
    x: Math.random(),
    y: Math.random(),
    r: 4.5 + Math.random() * 3.0,
    speedY: 0.018 + Math.random() * 0.014,
    swayAmp: 0.01 + Math.random() * 0.012,
    swayFreq: 0.45 + Math.random() * 0.4,
    phase: Math.random() * Math.PI * 2,
    rot: Math.random() * Math.PI * 2,
    rotSpeed: (Math.random() - 0.5) * 0.7,
    warm: i % 4 === 0,
  }));

  // Multi-magnitude starfield (~120 stars)
  const stars = Array.from({ length: 120 }, (_, i) => ({
    x: Math.random(),
    y: Math.random(),
    r: i % 11 === 0 ? 1.7 + Math.random() * 0.6 : i % 4 === 0 ? 1.1 + Math.random() * 0.45 : 0.55 + Math.random() * 0.5,
    twinkleSpeed: 0.9 + Math.random() * 2.0,
    phase: Math.random() * Math.PI * 2,
    tier: i % 3, // 0 = dim, 1 = mid, 2 = bright
    glint: i % 11 === 0,
    warm: i % 3 === 0,
  }));

  // Light atmospheric rain (~84 streaks) grouped into 3 alpha tiers (3 total draw calls!)
  const drizzleDrops = Array.from({ length: 84 }, (_, i) => ({
    x: Math.random(),
    y: Math.random(),
    len: 15 + Math.random() * 14,
    speedY: 0.42 + Math.random() * 0.2,
    driftX: 0.038 + Math.random() * 0.016,
    tier: i % 3, // 0 = faint, 1 = medium, 2 = bright
  }));
  const drizzleRipples = [];

  function getDriftHeightAtX(normX) {
    const clamped = Math.min(1, Math.max(0, normX));
    const exact = clamped * (BINS - 1);
    const i0 = Math.floor(exact);
    const i1 = Math.min(BINS - 1, i0 + 1);
    const frac = exact - i0;
    return driftHeights[i0] * (1 - frac) + driftHeights[i1] * frac;
  }

  function rebuildAmbientCache() {
    ambientCanvas.width = width;
    ambientCanvas.height = height;
    const aCtx = ambientCanvas.getContext("2d", { alpha: false });
    if (!aCtx) return;

    aCtx.fillStyle = "#101113";
    aCtx.fillRect(0, 0, width, height);

    const g1 = aCtx.createRadialGradient(width * 0.28, height * 0.34, 0, width * 0.28, height * 0.34, Math.max(width, height) * 0.54);
    g1.addColorStop(0, "rgba(226, 229, 236, 0.042)");
    g1.addColorStop(0.58, "rgba(160, 166, 178, 0.012)");
    g1.addColorStop(1, "rgba(16, 17, 19, 0)");
    aCtx.fillStyle = g1;
    aCtx.fillRect(0, 0, width, height);

    const g2 = aCtx.createRadialGradient(width * 0.75, height * 0.65, 0, width * 0.75, height * 0.65, Math.max(width, height) * 0.48);
    g2.addColorStop(0, "rgba(176, 180, 192, 0.032)");
    g2.addColorStop(1, "rgba(16, 17, 19, 0)");
    aCtx.fillStyle = g2;
    aCtx.fillRect(0, 0, width, height);
  }

  function resize() {
    const winW = Math.max(320, window.innerWidth);
    const winH = Math.max(240, window.innerHeight);
    const scale = Math.min(1, 1440 / winW, 900 / winH);
    width = Math.max(320, Math.round(winW * scale));
    height = Math.max(240, Math.round(winH * scale));
    hazeCanvas.width = width;
    hazeCanvas.height = height;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    rebuildAmbientCache();

    if (driftCanvas && dCtx) {
      stripWidth = Math.min(1440, winW);
      driftCanvas.width = stripWidth;
      driftCanvas.height = DRIFT_STRIP_H;
      dCtx.setTransform(1, 0, 0, 1, 0, 0);
      driftDirty = true;
    }
  }

  function drawCrystalFlake(px, py, r, rot, color) {
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(rot);
    ctx.strokeStyle = color;
    ctx.lineWidth = 0.75;
    ctx.lineCap = "round";
    ctx.beginPath();
    const branchAt = r * 0.62;
    const branchLen = r * 0.3;
    for (let k = 0; k < 6; k++) {
      const a = (k * Math.PI) / 3;
      const cos = Math.cos(a);
      const sin = Math.sin(a);
      ctx.moveTo(0, 0);
      ctx.lineTo(cos * r, sin * r);

      const bx = cos * branchAt;
      const by = sin * branchAt;
      const a1 = a + 0.58;
      const a2 = a - 0.58;
      ctx.moveTo(bx, by);
      ctx.lineTo(bx + Math.cos(a1) * branchLen, by + Math.sin(a1) * branchLen);
      ctx.moveTo(bx, by);
      ctx.lineTo(bx + Math.cos(a2) * branchLen, by + Math.sin(a2) * branchLen);
    }
    ctx.stroke();
    ctx.restore();
  }

  function renderSnow(dt, alphaScale, playing) {
    if (alphaScale <= 0.01) return;
    const speedBoost = prefersReducedMotion ? 0 : (playing ? 1.15 + smoothedEnergy * 0.8 : 0.88);
    const wind = Math.sin(t * 0.28) * 0.012;
    const winH = Math.max(240, window.innerHeight);

    // Batch snowflakes into ivory & warm-gold paths (2 fill calls total)
    const buckets = [
      { warm: false, alpha: (0.48 * alphaScale).toFixed(2), colorPrefix: "241, 236, 226" },
      { warm: true, alpha: (0.44 * alphaScale).toFixed(2), colorPrefix: "216, 184, 120" },
    ];

    for (const f of snowflakes) {
      if (!prefersReducedMotion) {
        f.y += f.speedY * dt * speedBoost;
        f.x += (wind + Math.sin(t * f.swayFreq + f.phase) * f.swayAmp) * dt * (0.7 + f.layer * 0.25);
        if (f.x < -0.02) f.x = 1.02;
        if (f.x > 1.02) f.x = -0.02;
      }
      const surfaceNorm = (winH - getDriftHeightAtX(f.x)) / winH;
      if (f.y + f.r / winH >= surfaceNorm) {
        f.y = -0.02 - Math.random() * 0.03;
        f.x = Math.random();
      }
    }

    for (const bucket of buckets) {
      ctx.fillStyle = `rgba(${bucket.colorPrefix}, ${bucket.alpha})`;
      ctx.beginPath();
      for (const f of snowflakes) {
        if (f.warm !== bucket.warm) continue;
        const px = f.x * width;
        const py = f.y * height;
        ctx.moveTo(px + f.r, py);
        ctx.arc(px, py, f.r, 0, Math.PI * 2);
      }
      ctx.fill();
    }

    const ivoryCrystal = `rgba(241, 236, 226, ${(0.32 * alphaScale).toFixed(2)})`;
    const warmCrystal = `rgba(216, 184, 120, ${(0.34 * alphaScale).toFixed(2)})`;
    for (const c of crystalFlakes) {
      if (!prefersReducedMotion) {
        c.y += c.speedY * dt * speedBoost;
        c.x += (wind + Math.sin(t * c.swayFreq + c.phase) * c.swayAmp) * dt;
        c.rot += c.rotSpeed * dt;
        if (c.x < -0.03) c.x = 1.03;
        if (c.x > 1.03) c.x = -0.03;
      }
      const surfaceNorm = (winH - getDriftHeightAtX(c.x)) / winH;
      if (c.y + c.r / winH >= surfaceNorm) {
        c.y = -0.03 - Math.random() * 0.04;
        c.x = Math.random();
      }
      drawCrystalFlake(c.x * width, c.y * height, c.r, c.rot, c.warm ? warmCrystal : ivoryCrystal);
    }
  }

  function renderStarsAndDrizzle(dt, alphaScale, playing) {
    if (alphaScale <= 0.01) return;
    const winH = Math.max(240, window.innerHeight);

    // Update & batch stars by 3 twinkling brightness buckets
    const starPaths = [[], [], []];
    const glintStars = [];

    for (const s of stars) {
      if (!prefersReducedMotion) {
        s.x -= 0.0014 * dt * (playing ? 1.25 : 0.8);
        if (s.x < -0.02) s.x = 1.02;
      }
      const twinkle = prefersReducedMotion
        ? 0.85
        : 0.55 + 0.45 * Math.sin(t * s.twinkleSpeed + s.phase);
      const bucket = twinkle > 0.78 ? 2 : twinkle > 0.52 ? 1 : 0;
      starPaths[bucket].push(s);
      if (s.glint && twinkle > 0.72) glintStars.push({ s, twinkle });
    }

    const tierAlphas = [0.28, 0.52, 0.78];
    for (let b = 0; b < 3; b++) {
      const a = Math.min(1, tierAlphas[b] * alphaScale * (1 + smoothedEnergy * 0.25));
      ctx.fillStyle = `rgba(238, 240, 245, ${a.toFixed(2)})`;
      ctx.beginPath();
      for (const s of starPaths[b]) {
        const px = s.x * width;
        const py = s.y * height;
        ctx.moveTo(px + s.r, py);
        ctx.arc(px, py, s.r, 0, Math.PI * 2);
      }
      ctx.fill();
    }

    if (glintStars.length > 0) {
      ctx.strokeStyle = `rgba(241, 236, 226, ${(0.34 * alphaScale).toFixed(2)})`;
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      for (const { s } of glintStars) {
        const px = s.x * width;
        const py = s.y * height;
        const arm = s.r * (3.2 + smoothedEnergy * 2.0);
        ctx.moveTo(px - arm, py);
        ctx.lineTo(px + arm, py);
        ctx.moveTo(px, py - arm);
        ctx.lineTo(px, py + arm);
      }
      ctx.stroke();
    }

    // Batched atmospheric rain across 3 alpha tiers (3 draw calls total — zero gradient allocs)
    if (!prefersReducedMotion) {
      const rainSpeed = playing ? 1.12 + smoothedEnergy * 0.35 : 0.9;
      const rainTiers = [[], [], []];
      for (const d of drizzleDrops) {
        d.y += d.speedY * dt * rainSpeed;
        d.x += d.driftX * dt * rainSpeed;
        if (d.x > 1.02) d.x = -0.02;

        const localH = getDriftHeightAtX(d.x);
        const surfaceNorm = (winH - localH) / winH;

        if (d.y >= surfaceNorm) {
          if (localH > 1.5 && drizzleRipples.length < 22 && Math.random() < 0.55) {
            drizzleRipples.push({
              x: d.x * stripWidth,
              y: DRIFT_STRIP_H - localH,
              life: 0,
              maxLife: 0.26,
            });
            driftDirty = true;
          }
          d.y = -0.04 - Math.random() * 0.08;
          d.x = Math.random();
          continue;
        }
        rainTiers[d.tier].push(d);
      }

      const dropAlphas = [0.2, 0.31, 0.42];
      const dropWidths = [0.85, 1.05, 1.25];
      ctx.lineCap = "round";
      for (let tier = 0; tier < 3; tier++) {
        const list = rainTiers[tier];
        if (list.length === 0) continue;
        ctx.strokeStyle = `rgba(228, 233, 240, ${(dropAlphas[tier] * alphaScale).toFixed(2)})`;
        ctx.lineWidth = dropWidths[tier];
        ctx.beginPath();
        for (const d of list) {
          const headX = d.x * width;
          const headY = d.y * height;
          ctx.moveTo(headX - d.driftX * 48, headY - d.len);
          ctx.lineTo(headX, headY);
        }
        ctx.stroke();
      }
    }
  }

  function updateDriftSimulation(dt, progress) {
    const winH = Math.max(240, window.innerHeight);
    const maxPileHeight = Math.min(46, Math.max(26, winH * 0.054));

    if (targetScene === "snow") {
      const smoothRate = Math.min(1, dt * 3.8);
      for (let i = 0; i < BINS; i++) {
        const target = progress * maxPileHeight * hillShape[i];
        const prev = driftHeights[i];
        const next = prev + (target - prev) * smoothRate;
        if (Math.abs(next - prev) > 0.04) {
          driftHeights[i] = next;
          driftDirty = true;
        }
      }
    } else {
      const smoothRate = Math.min(1, dt * 3.4);
      const remaining = Math.max(0, 1 - progress);
      for (let i = 0; i < BINS; i++) {
        const localRemaining = remaining <= 0.01
          ? 0
          : Math.max(0, Math.min(1, Math.pow(remaining, meltBias[i])));
        const target = startDrift[i] * localRemaining;
        const prev = driftHeights[i];
        let next = prev + (target - prev) * smoothRate;
        if (remaining <= 0.005 && next < 0.4) next = 0;
        if (Math.abs(next - prev) > 0.04 || (prev > 0 && next === 0)) {
          driftHeights[i] = next;
          driftDirty = true;
        }
      }
    }

    if (drizzleRipples.length > 0) {
      driftDirty = true;
      for (let i = drizzleRipples.length - 1; i >= 0; i--) {
        drizzleRipples[i].life += dt;
        if (drizzleRipples[i].life >= drizzleRipples[i].maxLife) {
          drizzleRipples.splice(i, 1);
        }
      }
    }
  }

  function renderDriftLayer() {
    if (!dCtx || !driftDirty) return;
    driftDirty = false;
    dCtx.clearRect(0, 0, stripWidth, DRIFT_STRIP_H);

    let maxH = 0;
    for (let i = 0; i < BINS; i++) {
      if (driftHeights[i] > maxH) maxH = driftHeights[i];
    }

    if (maxH > 0.35) {
      const step = stripWidth / (BINS - 1);
      const pts = [];
      for (let i = 0; i < BINS; i++) {
        pts.push({ x: i * step, y: DRIFT_STRIP_H - driftHeights[i] });
      }

      dCtx.save();
      dCtx.beginPath();
      dCtx.moveTo(0, DRIFT_STRIP_H);
      dCtx.lineTo(pts[0].x, pts[0].y);
      for (let i = 0; i < pts.length - 1; i++) {
        const mx = (pts[i].x + pts[i + 1].x) * 0.5;
        const my = (pts[i].y + pts[i + 1].y) * 0.5;
        dCtx.quadraticCurveTo(pts[i].x, pts[i].y, mx, my);
      }
      const last = pts[pts.length - 1];
      dCtx.lineTo(last.x, last.y);
      dCtx.lineTo(stripWidth, DRIFT_STRIP_H);
      dCtx.closePath();

      const grad = dCtx.createLinearGradient(0, DRIFT_STRIP_H - maxH - 4, 0, DRIFT_STRIP_H);
      grad.addColorStop(0, "rgba(241, 236, 226, 0.88)");
      grad.addColorStop(0.45, "rgba(214, 210, 202, 0.72)");
      grad.addColorStop(1, "rgba(154, 152, 148, 0.65)");
      dCtx.fillStyle = grad;
      dCtx.fill();

      dCtx.beginPath();
      dCtx.moveTo(pts[0].x, pts[0].y);
      for (let i = 0; i < pts.length - 1; i++) {
        const mx = (pts[i].x + pts[i + 1].x) * 0.5;
        const my = (pts[i].y + pts[i + 1].y) * 0.5;
        dCtx.quadraticCurveTo(pts[i].x, pts[i].y, mx, my);
      }
      dCtx.lineTo(last.x, last.y);
      dCtx.strokeStyle = "rgba(250, 247, 242, 0.62)";
      dCtx.lineWidth = 1.4;
      dCtx.stroke();
      dCtx.restore();
    }

    for (const rp of drizzleRipples) {
      const p = rp.life / rp.maxLife;
      const rad = 2 + p * 5.5;
      const a = (1 - p) * 0.38 * starsAlpha;
      if (a <= 0.01) continue;
      dCtx.strokeStyle = `rgba(235, 238, 244, ${a.toFixed(2)})`;
      dCtx.lineWidth = 1.0;
      dCtx.beginPath();
      dCtx.arc(rp.x, rp.y, rad, Math.PI, Math.PI * 2);
      dCtx.stroke();
    }
  }

  function frame(ts) {
    if (paused) return;
    rafId = requestAnimationFrame(frame);

    if (document.hidden) return;
    const metrics = getAudioMetrics ? getAudioMetrics() : { energy: 0, playing: false, progress: 0 };
    const interval = metrics.playing ? 1000 / 30 : 1000 / 20;
    if (lastDrawTs && ts - lastDrawTs < interval) return;
    lastDrawTs = ts;

    if (!lastSimTs) lastSimTs = ts;
    const dt = Math.min(0.08, Math.max(0.001, (ts - lastSimTs) / 1000));
    lastSimTs = ts;

    smoothedEnergy += (metrics.energy - smoothedEnergy) * 0.18;
    const playing = metrics.playing;
    const progress = Number.isFinite(metrics.progress) ? Math.min(1, Math.max(0, metrics.progress)) : 0;

    if (!prefersReducedMotion) {
      t += dt * (playing ? 1.15 : 0.75);
    }

    const targetSnow = targetScene === "snow" ? 1 : 0;
    const targetStars = targetScene === "stars" ? 1 : 0;
    const fadeRate = Math.min(1, dt * 1.6);
    snowAlpha += (targetSnow - snowAlpha) * fadeRate;
    starsAlpha += (targetStars - starsAlpha) * fadeRate;

    updateDriftSimulation(dt, progress);

    ctx.drawImage(ambientCanvas, 0, 0);
    renderSnow(dt, snowAlpha, playing);
    renderStarsAndDrizzle(dt, starsAlpha, playing);
    renderDriftLayer();
  }

  function switchToScene(nextScene) {
    if (nextScene === targetScene) return;
    targetScene = nextScene;
    if (nextScene === "stars") {
      for (let i = 0; i < BINS; i++) {
        startDrift[i] = driftHeights[i];
      }
      drizzleRipples.length = 0;
    } else {
      driftHeights.fill(0);
      startDrift.fill(0);
      drizzleRipples.length = 0;
      driftDirty = true;
    }
  }

  resize();

  return {
    start() {
      paused = false;
      lastDrawTs = 0;
      lastSimTs = 0;
      driftDirty = true;
      if (rafId) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(frame);
    },
    pause() {
      paused = true;
      if (rafId) cancelAnimationFrame(rafId);
      rafId = 0;
      if (dCtx) dCtx.clearRect(0, 0, stripWidth, DRIFT_STRIP_H);
    },
    resume() {
      if (!paused) return;
      paused = false;
      lastDrawTs = 0;
      lastSimTs = 0;
      driftDirty = true;
      resize();
      rafId = requestAnimationFrame(frame);
    },
    resize,
    setScene(scene) {
      if (scene === "snow" || scene === "stars") {
        switchToScene(scene);
      }
    },
    toggleScene() {
      switchToScene(targetScene === "snow" ? "stars" : "snow");
      return targetScene;
    },
    getScene() {
      return targetScene;
    },
  };
}

/**
 * Atmospheric normal-mode backdrop engine for Slowdive — Souvlaki.
 * Cycles between "snow" (Snowfall piling up at the bottom, stopping at the crest)
 * and "stars" (Stargazing with intact twinkling stars and a subtle light drizzle
 * that gently melts the snow pile away), paced to each track's playback progress.
 */
export function createBackdropEngine(hazeCanvas, driftCanvas, getAudioMetrics) {
  const ctx = hazeCanvas.getContext("2d");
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
  let width = 0;
  let height = 0;
  let rafId = 0;
  let paused = false;
  let lastTs = 0;
  let t = 0;
  let smoothedEnergy = 0;

  let targetScene = "snow"; // "snow" | "stars"
  let snowAlpha = 1;
  let starsAlpha = 0;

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

  // Snowflakes (3 depth layers)
  const snowflakes = Array.from({ length: 96 }, (_, i) => {
    const layer = i % 3;
    return {
      x: Math.random(),
      y: Math.random(),
      layer,
      r: layer === 0 ? 0.9 + Math.random() * 0.7 : layer === 1 ? 1.5 + Math.random() * 1.1 : 2.3 + Math.random() * 1.4,
      speedY: layer === 0 ? 0.014 + Math.random() * 0.01 : layer === 1 ? 0.025 + Math.random() * 0.016 : 0.042 + Math.random() * 0.02,
      swayAmp: 0.008 + Math.random() * 0.014,
      swayFreq: 0.55 + Math.random() * 0.9,
      phase: Math.random() * Math.PI * 2,
      alpha: layer === 0 ? 0.28 + Math.random() * 0.18 : layer === 1 ? 0.44 + Math.random() * 0.24 : 0.62 + Math.random() * 0.26,
      warm: i % 5 === 0,
    };
  });

  // Occasional small, subtle 6-pointed crystalline snowflakes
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
    alpha: 0.24 + Math.random() * 0.2,
    warm: i % 4 === 0,
  }));

  // Multi-magnitude starfield (~130 stars, kept completely intact)
  const stars = Array.from({ length: 130 }, (_, i) => ({
    x: Math.random(),
    y: Math.random(),
    r: i % 11 === 0 ? 1.7 + Math.random() * 0.7 : i % 4 === 0 ? 1.1 + Math.random() * 0.5 : 0.55 + Math.random() * 0.55,
    twinkleSpeed: 0.9 + Math.random() * 2.1,
    phase: Math.random() * Math.PI * 2,
    baseAlpha: i % 11 === 0 ? 0.75 : 0.28 + Math.random() * 0.42,
    glint: i % 11 === 0,
    warm: i % 3 === 0,
  }));

  // Light atmospheric rain (~92 fine diagonal streaks) + snow-crest ripples
  const drizzleDrops = Array.from({ length: 92 }, () => ({
    x: Math.random(),
    y: Math.random(),
    len: 15 + Math.random() * 14,
    speedY: 0.42 + Math.random() * 0.2,
    driftX: 0.038 + Math.random() * 0.016,
    alpha: 0.2 + Math.random() * 0.22,
    width: 0.85 + Math.random() * 0.45,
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

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    width = Math.max(320, window.innerWidth);
    height = Math.max(240, window.innerHeight);
    hazeCanvas.width = Math.floor(width * dpr);
    hazeCanvas.height = Math.floor(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    if (driftCanvas && dCtx) {
      driftCanvas.width = Math.floor(width * dpr);
      driftCanvas.height = Math.floor(height * dpr);
      dCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
  }

  function drawAmbientGlows() {
    const x1 = width * (0.28 + Math.sin(t * 0.45) * 0.05);
    const y1 = height * (0.34 + Math.cos(t * 0.36) * 0.04);
    const r1 = Math.max(width, height) * (0.52 + smoothedEnergy * 0.1);
    const g1 = ctx.createRadialGradient(x1, y1, 0, x1, y1, r1);
    g1.addColorStop(0, `rgba(226, 229, 236, ${(0.036 + smoothedEnergy * 0.035).toFixed(3)})`);
    g1.addColorStop(0.58, "rgba(160, 166, 178, 0.012)");
    g1.addColorStop(1, "rgba(16, 17, 19, 0)");
    ctx.fillStyle = g1;
    ctx.fillRect(0, 0, width, height);

    const x2 = width * (0.75 + Math.cos(t * 0.33) * 0.06);
    const y2 = height * (0.65 + Math.sin(t * 0.42) * 0.05);
    const r2 = Math.max(width, height) * (0.46 + smoothedEnergy * 0.09);
    const g2 = ctx.createRadialGradient(x2, y2, 0, x2, y2, r2);
    g2.addColorStop(0, `rgba(176, 180, 192, ${(0.028 + smoothedEnergy * 0.03).toFixed(3)})`);
    g2.addColorStop(1, "rgba(16, 17, 19, 0)");
    ctx.fillStyle = g2;
    ctx.fillRect(0, 0, width, height);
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
    const speedBoost = prefersReducedMotion ? 0 : (playing ? 1.15 + smoothedEnergy * 0.85 : 0.88);
    const wind = Math.sin(t * 0.28) * 0.012;

    for (const f of snowflakes) {
      if (!prefersReducedMotion) {
        f.y += f.speedY * dt * speedBoost;
        f.x += (wind + Math.sin(t * f.swayFreq + f.phase) * f.swayAmp) * dt * (0.7 + f.layer * 0.25);
        if (f.x < -0.02) f.x = 1.02;
        if (f.x > 1.02) f.x = -0.02;
      }

      const surfaceY = height - getDriftHeightAtX(f.x);
      let py = f.y * height;
      if (py + f.r * 0.4 >= surfaceY) {
        f.y = -0.02 - Math.random() * 0.03;
        f.x = Math.random();
        py = f.y * height;
      }

      const distAboveCrest = surfaceY - py;
      const settleFade = distAboveCrest < 8 ? Math.max(0, distAboveCrest / 8) : 1;
      const px = f.x * width;
      const a = f.alpha * alphaScale * settleFade;
      if (a <= 0.005) continue;

      ctx.fillStyle = f.warm
        ? `rgba(216, 184, 120, ${a.toFixed(3)})`
        : `rgba(241, 236, 226, ${a.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(px, py, f.r, 0, Math.PI * 2);
      ctx.fill();
    }

    for (const c of crystalFlakes) {
      if (!prefersReducedMotion) {
        c.y += c.speedY * dt * speedBoost;
        c.x += (wind + Math.sin(t * c.swayFreq + c.phase) * c.swayAmp) * dt;
        c.rot += c.rotSpeed * dt;
        if (c.x < -0.03) c.x = 1.03;
        if (c.x > 1.03) c.x = -0.03;
      }

      const surfaceY = height - getDriftHeightAtX(c.x);
      let py = c.y * height;
      if (py + c.r * 0.45 >= surfaceY) {
        c.y = -0.03 - Math.random() * 0.04;
        c.x = Math.random();
        py = c.y * height;
      }

      const distAboveCrest = surfaceY - py;
      const settleFade = distAboveCrest < 10 ? Math.max(0, distAboveCrest / 10) : 1;
      const a = c.alpha * alphaScale * settleFade;
      if (a <= 0.005) continue;

      const color = c.warm
        ? `rgba(216, 184, 120, ${a.toFixed(3)})`
        : `rgba(241, 236, 226, ${a.toFixed(3)})`;
      drawCrystalFlake(c.x * width, py, c.r, c.rot, color);
    }
  }

  function renderStarsAndDrizzle(dt, alphaScale, playing) {
    if (alphaScale <= 0.01) return;

    // Intact twinkling starfield
    for (const s of stars) {
      if (!prefersReducedMotion) {
        s.x -= 0.0014 * dt * (playing ? 1.25 : 0.8);
        if (s.x < -0.02) s.x = 1.02;
      }
      const twinkle = prefersReducedMotion
        ? 0.85
        : 0.55 + 0.45 * Math.sin(t * s.twinkleSpeed + s.phase);
      const a = s.baseAlpha * twinkle * alphaScale * (1 + smoothedEnergy * 0.35);
      const px = s.x * width;
      const py = s.y * height;

      ctx.fillStyle = s.warm
        ? `rgba(232, 206, 152, ${Math.min(1, a).toFixed(3)})`
        : `rgba(238, 240, 245, ${Math.min(1, a).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(px, py, s.r, 0, Math.PI * 2);
      ctx.fill();

      if (s.glint && twinkle > 0.72) {
        const arm = s.r * (3.2 + smoothedEnergy * 2.2);
        ctx.strokeStyle = `rgba(241, 236, 226, ${(a * 0.45).toFixed(3)})`;
        ctx.lineWidth = 0.8;
        ctx.beginPath();
        ctx.moveTo(px - arm, py);
        ctx.lineTo(px + arm, py);
        ctx.moveTo(px, py - arm);
        ctx.lineTo(px, py + arm);
        ctx.stroke();
      }
    }

    // Atmospheric rain catching light against the dark starry sky
    if (!prefersReducedMotion) {
      const rainSpeed = playing ? 1.12 + smoothedEnergy * 0.35 : 0.9;
      ctx.save();
      ctx.lineCap = "round";
      for (const d of drizzleDrops) {
        d.y += d.speedY * dt * rainSpeed;
        d.x += d.driftX * dt * rainSpeed;
        if (d.x > 1.02) d.x = -0.02;

        const localH = getDriftHeightAtX(d.x);
        const surfaceY = height - localH;
        const headY = d.y * height;

        if (headY >= surfaceY) {
          if (localH > 1.5 && drizzleRipples.length < 24 && Math.random() < 0.55) {
            drizzleRipples.push({
              x: d.x * width,
              y: surfaceY,
              life: 0,
              maxLife: 0.26,
            });
          }
          d.y = -0.04 - Math.random() * 0.08;
          d.x = Math.random();
          continue;
        }

        const headX = d.x * width;
        const tailX = headX - d.driftX * 48;
        const tailY = headY - d.len;
        const a = d.alpha * alphaScale;

        const grad = ctx.createLinearGradient(tailX, tailY, headX, headY);
        grad.addColorStop(0, "rgba(225, 230, 238, 0)");
        grad.addColorStop(1, `rgba(232, 236, 242, ${a.toFixed(3)})`);

        ctx.strokeStyle = grad;
        ctx.lineWidth = d.width;
        ctx.beginPath();
        ctx.moveTo(tailX, tailY);
        ctx.lineTo(headX, headY);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  function updateDriftSimulation(dt, progress) {
    const maxPileHeight = Math.min(46, Math.max(26, height * 0.054));

    if (targetScene === "snow") {
      // Pile snow organically paced to current song progress
      const smoothRate = Math.min(1, dt * 3.8);
      for (let i = 0; i < BINS; i++) {
        const target = progress * maxPileHeight * hillShape[i];
        driftHeights[i] += (target - driftHeights[i]) * smoothRate;
      }
    } else {
      // Stargazing + drizzle: gentle organic snow melt paced to current song progress
      const smoothRate = Math.min(1, dt * 3.4);
      const remaining = Math.max(0, 1 - progress);
      for (let i = 0; i < BINS; i++) {
        // Subtle organic variation during mid-melt, guaranteed to reach 0 cleanly by progress = 1
        const localRemaining = remaining <= 0.01
          ? 0
          : Math.max(0, Math.min(1, Math.pow(remaining, meltBias[i])));
        const target = startDrift[i] * localRemaining;
        driftHeights[i] += (target - driftHeights[i]) * smoothRate;
        if (remaining <= 0.005 && driftHeights[i] < 0.4) driftHeights[i] = 0;
      }
    }

    for (let i = drizzleRipples.length - 1; i >= 0; i--) {
      drizzleRipples[i].life += dt;
      if (drizzleRipples[i].life >= drizzleRipples[i].maxLife) {
        drizzleRipples.splice(i, 1);
      }
    }
  }

  function renderDriftLayer() {
    if (!dCtx) return;
    dCtx.clearRect(0, 0, width, height);

    let maxH = 0;
    for (let i = 0; i < BINS; i++) {
      if (driftHeights[i] > maxH) maxH = driftHeights[i];
    }

    if (maxH > 0.35) {
      const step = width / (BINS - 1);
      const pts = [];
      for (let i = 0; i < BINS; i++) {
        pts.push({ x: i * step, y: height - driftHeights[i] });
      }

      dCtx.save();
      dCtx.beginPath();
      dCtx.moveTo(0, height);
      dCtx.lineTo(pts[0].x, pts[0].y);
      for (let i = 0; i < pts.length - 1; i++) {
        const mx = (pts[i].x + pts[i + 1].x) * 0.5;
        const my = (pts[i].y + pts[i + 1].y) * 0.5;
        dCtx.quadraticCurveTo(pts[i].x, pts[i].y, mx, my);
      }
      const last = pts[pts.length - 1];
      dCtx.lineTo(last.x, last.y);
      dCtx.lineTo(width, height);
      dCtx.closePath();

      const grad = dCtx.createLinearGradient(0, height - maxH - 4, 0, height);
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

    // Subtle raindrop ripples where drops touch the snow crest
    for (const rp of drizzleRipples) {
      const p = rp.life / rp.maxLife;
      const rad = 2 + p * 5.5;
      const a = (1 - p) * 0.38 * starsAlpha;
      if (a <= 0.01) continue;
      dCtx.strokeStyle = `rgba(235, 238, 244, ${a.toFixed(3)})`;
      dCtx.lineWidth = 1.0;
      dCtx.beginPath();
      dCtx.arc(rp.x, rp.y, rad, Math.PI, Math.PI * 2);
      dCtx.stroke();
    }
  }

  function frame(ts) {
    if (paused) return;
    if (!lastTs) lastTs = ts;
    const dt = Math.min(0.05, Math.max(0.001, (ts - lastTs) / 1000));
    lastTs = ts;

    const metrics = getAudioMetrics ? getAudioMetrics() : { energy: 0, playing: false, progress: 0 };
    smoothedEnergy += (metrics.energy - smoothedEnergy) * 0.12;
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

    // Update drift heights first so falling snowflakes & drizzle stop cleanly at the current crest
    updateDriftSimulation(dt, progress);

    ctx.clearRect(0, 0, width, height);
    drawAmbientGlows();
    renderSnow(dt, snowAlpha, playing);
    renderStarsAndDrizzle(dt, starsAlpha, playing);

    renderDriftLayer();

    rafId = requestAnimationFrame(frame);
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
    }
  }

  resize();

  return {
    start() {
      paused = false;
      lastTs = 0;
      if (rafId) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(frame);
    },
    pause() {
      paused = true;
      if (rafId) cancelAnimationFrame(rafId);
      rafId = 0;
      if (dCtx) dCtx.clearRect(0, 0, width, height);
    },
    resume() {
      if (!paused) return;
      paused = false;
      lastTs = 0;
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

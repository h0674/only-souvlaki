/**
 * Atmospheric normal-mode backdrop engine for Slowdive — Souvlaki.
 * Cycles smoothly between "snow" (Snowfall) and "stars" (Stargazing) after each track.
 * Automatically pauses when Fullscreen cover-visuals mode is active.
 */
export function createBackdropEngine(canvas, getAudioMetrics) {
  const ctx = canvas.getContext("2d");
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

  // 3 depth layers of snowflakes (~96 total)
  const snowflakes = Array.from({ length: 96 }, (_, i) => {
    const layer = i % 3; // 0 = far, 1 = mid, 2 = near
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

  // Multi-magnitude starfield (~130 stars)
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

  const MAX_METEORS = 3;
  const shootingStars = [];
  let nextMeteorTimer = 0.9;

  function spawnShootingStar() {
    const startX = 0.06 + Math.random() * 0.72;
    const startY = 0.04 + Math.random() * 0.4;
    const angle = Math.PI * (0.13 + Math.random() * 0.15);
    const speed = 0.48 + Math.random() * 0.34;
    shootingStars.push({
      x: startX,
      y: startY,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed * (width / Math.max(1, height)),
      tailSpan: 0.11 + Math.random() * 0.08,
      brightness: 0.65 + Math.random() * 0.35,
      life: 0,
      maxLife: 0.65 + Math.random() * 0.4,
    });
  }

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    width = Math.max(320, window.innerWidth);
    height = Math.max(240, window.innerHeight);
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function drawAmbientGlows() {
    // Nostalgic matte 35mm film-black base with ultra-subtle silver-smoke depth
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
        if (f.y > 1.03) {
          f.y = -0.03;
          f.x = Math.random();
        }
        if (f.x < -0.03) f.x = 1.03;
        if (f.x > 1.03) f.x = -0.03;
      }

      const px = f.x * width;
      const py = f.y * height;
      const a = f.alpha * alphaScale;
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
        if (c.y > 1.04) {
          c.y = -0.04;
          c.x = Math.random();
        }
        if (c.x < -0.04) c.x = 1.04;
        if (c.x > 1.04) c.x = -0.04;
      }
      const a = c.alpha * alphaScale;
      const color = c.warm
        ? `rgba(216, 184, 120, ${a.toFixed(3)})`
        : `rgba(241, 236, 226, ${a.toFixed(3)})`;
      drawCrystalFlake(c.x * width, c.y * height, c.r, c.rot, color);
    }
  }

  function renderStars(dt, alphaScale, playing) {
    if (alphaScale <= 0.01) return;

    // Gentle drift & twinkling starfield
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

      // Delicate 4-point cross-glint on brightest stars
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

    // Tasteful pool of shooting stars (up to 3 concurrent)
    if (!prefersReducedMotion && alphaScale > 0.05) {
      nextMeteorTimer -= dt * (playing ? 1.25 : 0.95);
      if (nextMeteorTimer <= 0 && shootingStars.length < MAX_METEORS) {
        spawnShootingStar();
        nextMeteorTimer = 1.1 + Math.random() * 1.9;
      }

      for (let i = shootingStars.length - 1; i >= 0; i--) {
        const m = shootingStars[i];
        m.life += dt;
        m.x += m.vx * dt;
        m.y += m.vy * dt;

        const progress = m.life / m.maxLife;
        if (progress >= 1) {
          shootingStars.splice(i, 1);
          continue;
        }

        const headX = m.x * width;
        const headY = m.y * height;
        const tailX = headX - m.vx * width * m.tailSpan;
        const tailY = headY - m.vy * height * m.tailSpan;
        const fade = Math.sin(progress * Math.PI) * alphaScale * m.brightness;

        const grad = ctx.createLinearGradient(tailX, tailY, headX, headY);
        grad.addColorStop(0, "rgba(216, 184, 120, 0)");
        grad.addColorStop(0.7, `rgba(216, 184, 120, ${(0.55 * fade).toFixed(3)})`);
        grad.addColorStop(1, `rgba(250, 247, 242, ${(0.95 * fade).toFixed(3)})`);

        ctx.strokeStyle = grad;
        ctx.lineWidth = 1.2 + m.brightness * 0.55;
        ctx.beginPath();
        ctx.moveTo(tailX, tailY);
        ctx.lineTo(headX, headY);
        ctx.stroke();

        ctx.fillStyle = `rgba(250, 247, 242, ${fade.toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(headX, headY, 1.3 + m.brightness * 0.6, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  function frame(ts) {
    if (paused) return;
    if (!lastTs) lastTs = ts;
    const dt = Math.min(0.05, Math.max(0.001, (ts - lastTs) / 1000));
    lastTs = ts;

    const metrics = getAudioMetrics ? getAudioMetrics() : { energy: 0, playing: false };
    smoothedEnergy += (metrics.energy - smoothedEnergy) * 0.12;
    const playing = metrics.playing;
    if (!prefersReducedMotion) {
      t += dt * (playing ? 1.15 : 0.75);
    }

    // Smooth ~900ms crossfade between Snowfall & Stargazing
    const targetSnow = targetScene === "snow" ? 1 : 0;
    const targetStars = targetScene === "stars" ? 1 : 0;
    const fadeRate = Math.min(1, dt * 1.6);
    snowAlpha += (targetSnow - snowAlpha) * fadeRate;
    starsAlpha += (targetStars - starsAlpha) * fadeRate;

    ctx.clearRect(0, 0, width, height);
    drawAmbientGlows();
    renderSnow(dt, snowAlpha, playing);
    renderStars(dt, starsAlpha, playing);

    rafId = requestAnimationFrame(frame);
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
        targetScene = scene;
      }
    },
    toggleScene() {
      targetScene = targetScene === "snow" ? "stars" : "snow";
      return targetScene;
    },
    getScene() {
      return targetScene;
    },
  };
}

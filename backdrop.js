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

  let shootingStar = null;
  let nextMeteorTimer = 2.4;

  function spawnShootingStar() {
    const startX = 0.12 + Math.random() * 0.65;
    const startY = 0.05 + Math.random() * 0.34;
    const angle = Math.PI * (0.16 + Math.random() * 0.14);
    const speed = 0.55 + Math.random() * 0.25;
    shootingStar = {
      x: startX,
      y: startY,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed * (width / Math.max(1, height)),
      life: 0,
      maxLife: 0.72 + Math.random() * 0.28,
    };
  }

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    width = Math.max(320, window.innerWidth);
    height = Math.max(240, window.innerHeight);
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function drawAmbientGlows(playing) {
    const x1 = width * (0.26 + Math.sin(t * 0.45) * 0.06);
    const y1 = height * (0.34 + Math.cos(t * 0.36) * 0.05);
    const r1 = Math.max(width, height) * (0.48 + smoothedEnergy * 0.14);
    const g1 = ctx.createRadialGradient(x1, y1, 0, x1, y1, r1);
    g1.addColorStop(0, `rgba(216, 184, 120, ${(0.095 + smoothedEnergy * 0.13).toFixed(3)})`);
    g1.addColorStop(0.55, `rgba(216, 184, 120, ${(0.03 + smoothedEnergy * 0.04).toFixed(3)})`);
    g1.addColorStop(1, "rgba(11, 10, 9, 0)");
    ctx.fillStyle = g1;
    ctx.fillRect(0, 0, width, height);

    const x2 = width * (0.76 + Math.cos(t * 0.33) * 0.07);
    const y2 = height * (0.64 + Math.sin(t * 0.42) * 0.06);
    const r2 = Math.max(width, height) * (0.44 + smoothedEnergy * 0.12);
    const g2 = ctx.createRadialGradient(x2, y2, 0, x2, y2, r2);
    if (starsAlpha > snowAlpha) {
      g2.addColorStop(0, `rgba(92, 106, 148, ${(0.1 + smoothedEnergy * 0.11).toFixed(3)})`);
      g2.addColorStop(0.6, "rgba(158, 75, 54, 0.025)");
    } else {
      g2.addColorStop(0, `rgba(158, 75, 54, ${(0.09 + smoothedEnergy * 0.12).toFixed(3)})`);
      g2.addColorStop(0.6, "rgba(158, 75, 54, 0.02)");
    }
    g2.addColorStop(1, "rgba(11, 10, 9, 0)");
    ctx.fillStyle = g2;
    ctx.fillRect(0, 0, width, height);

    if (playing) {
      // Subtle atmospheric horizon tint
      const hg = ctx.createLinearGradient(0, height * 0.72, 0, height);
      hg.addColorStop(0, "rgba(11, 10, 9, 0)");
      hg.addColorStop(1, `rgba(216, 184, 120, ${(0.035 * snowAlpha + 0.02 * starsAlpha).toFixed(3)})`);
      ctx.fillStyle = hg;
      ctx.fillRect(0, height * 0.72, width, height * 0.28);
    }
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

    // Periodic shooting stars
    if (!prefersReducedMotion) {
      if (!shootingStar) {
        nextMeteorTimer -= dt * (playing ? 1.3 : 0.9);
        if (nextMeteorTimer <= 0) {
          spawnShootingStar();
          nextMeteorTimer = 3.2 + Math.random() * 4.5;
        }
      } else {
        shootingStar.life += dt;
        shootingStar.x += shootingStar.vx * dt;
        shootingStar.y += shootingStar.vy * dt;

        const progress = shootingStar.life / shootingStar.maxLife;
        if (progress >= 1) {
          shootingStar = null;
        } else {
          const headX = shootingStar.x * width;
          const headY = shootingStar.y * height;
          const tailX = headX - shootingStar.vx * width * 0.14;
          const tailY = headY - shootingStar.vy * height * 0.14;
          const fade = Math.sin(progress * Math.PI) * alphaScale;

          const grad = ctx.createLinearGradient(tailX, tailY, headX, headY);
          grad.addColorStop(0, "rgba(216, 184, 120, 0)");
          grad.addColorStop(0.7, `rgba(216, 184, 120, ${(0.55 * fade).toFixed(3)})`);
          grad.addColorStop(1, `rgba(250, 247, 242, ${(0.95 * fade).toFixed(3)})`);

          ctx.strokeStyle = grad;
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.moveTo(tailX, tailY);
          ctx.lineTo(headX, headY);
          ctx.stroke();

          ctx.fillStyle = `rgba(250, 247, 242, ${fade.toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(headX, headY, 1.8, 0, Math.PI * 2);
          ctx.fill();
        }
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
    drawAmbientGlows(playing);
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

/*!
 * StarChart13 — Neon Starfield (distant colored stars, no white)
 * A lightweight fixed canvas background: real per-star twinkle (not a static CSS pattern),
 * plus occasional 4-point glint flares for a genuine "glittering gold" feel.
 * High-DPI safe. No dependencies.
 */
(function () {
  "use strict";

  const canvas = document.createElement("canvas");
  canvas.id = "sc13SparkleCanvas";
  canvas.style.cssText = "position:fixed;inset:0;width:100vw;height:100vh;z-index:-2;pointer-events:none;background:repeating-linear-gradient(0deg,rgba(0,240,255,.07) 0 1px,transparent 1px 44px),repeating-linear-gradient(90deg,rgba(255,0,200,.06) 0 1px,transparent 1px 44px),radial-gradient(ellipse 75% 42% at 0% 12%,rgba(0,240,255,.30),transparent 70%),radial-gradient(ellipse 65% 45% at 100% 45%,rgba(255,0,200,.34),transparent 70%),radial-gradient(ellipse 80% 40% at 30% 100%,rgba(179,0,255,.40),transparent 70%),#000;";
  document.body.insertBefore(canvas, document.body.firstChild);
  const ctx = canvas.getContext("2d");

  /* Neon star colors only (no white): pink, electric blue, periwinkle, cyan, lime, coral, violet. */
  const GOLD_TONES = ["#00F0FF", "#FF00C8", "#B300FF", "#FCEE0A", "#78FAFF", "#FF5ADC"];

  let stars = [];
  let W = 0, H = 0, dpr = 1;

  function rand(a, b) { return a + Math.random() * (b - a); }

  function buildStars() {
    const count = Math.round((W * H) / 2600); // density scales with screen size
    stars = [];
    for (let i = 0; i < count; i++) {
      const isGlint = Math.random() < 0.06; // ~6% of stars occasionally flare
      stars.push({
        x: rand(0, W),
        y: rand(0, H),
        r: isGlint ? rand(1.1, 1.8) : rand(0.3, 1.0),
        baseAlpha: rand(0.35, 0.9),
        phase: rand(0, Math.PI * 2),
        speed: rand(0.4, 1.3),
        color: GOLD_TONES[(Math.random() * GOLD_TONES.length) | 0],
        isGlint: isGlint,
        glintPhase: rand(0, Math.PI * 2),
        glintSpeed: rand(0.15, 0.35)
      });
    }
  }

  function resize() {
    dpr = Math.min(2.5, window.devicePixelRatio || 1);
    W = window.innerWidth;
    H = window.innerHeight;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    canvas.style.width = W + "px";
    canvas.style.height = H + "px";
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    buildStars();
  }

  function drawGlint(s, x, y, alpha) {
    // 4-point sparkle cross for the "glitter" moments
    const len = s.r * 7 * alpha;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = s.color;
    ctx.lineWidth = 0.8;
    ctx.shadowColor = s.color;
    ctx.shadowBlur = 6;
    ctx.beginPath();
    ctx.moveTo(x - len, y); ctx.lineTo(x + len, y);
    ctx.moveTo(x, y - len); ctx.lineTo(x, y + len);
    ctx.stroke();
    ctx.restore();
  }

  let t0 = performance.now();
  function frame(now) {
    const dt = (now - t0) / 1000;
    t0 = now;
    ctx.clearRect(0, 0, W, H);
    for (const s of stars) {
      s.phase += dt * s.speed;
      const tw = (Math.sin(s.phase) + 1) / 2; // 0..1
      const alpha = s.baseAlpha * (0.45 + tw * 0.55);

      ctx.beginPath();
      ctx.fillStyle = s.color;
      ctx.globalAlpha = alpha;
      if (s.r > 0.75) { ctx.shadowColor = s.color; ctx.shadowBlur = 4; }
      ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.globalAlpha = 1;

      if (s.isGlint) {
        s.glintPhase += dt * s.glintSpeed;
        const g = Math.pow((Math.sin(s.glintPhase) + 1) / 2, 6); // sharp occasional peak
        if (g > 0.35) drawGlint(s, s.x, s.y, g);
      }
    }
    requestAnimationFrame(frame);
  }

  window.addEventListener("resize", resize);
  resize();
  requestAnimationFrame(frame);
})();

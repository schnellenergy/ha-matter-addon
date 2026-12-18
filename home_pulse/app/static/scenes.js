/**
 * Home Pulse — cinematic kiosk scenes
 *
 *   Speed station       → "Photo Finish": the 11Degrees car races everyday moments
 *                          (a blink, human reaction…) replayed in slow motion.
 *   Reliability station → "Scoreboard": a stadium LED board showing reliability,
 *                          total events and successful events.
 *
 * Everything is drawn with Canvas 2D at runtime (no video, Lottie or image files).
 * app.js drives it through window.HomePulseScenes, from the same WebSocket events
 * the backend already sends:
 *
 *   touch_start        → HomePulseScenes.touchStart()
 *   speed_result       → HomePulseScenes.speedResult(ms)   (returns extra ms before the result is shown)
 *   touch_timeout      → HomePulseScenes.touchTimeout()
 *   reliability_update → HomePulseScenes.reliability(metrics)
 */
(function () {
  "use strict";

  /* ------------------------------------------------------------------ */
  /* Tunables                                                            */
  /* ------------------------------------------------------------------ */
  const SOUND_ENABLED = true;      // set false to keep the kiosk silent
  const MIN_LIGHTS_MS = 900;       // start lights always get at least this long before the race
  const MAX_DPR = 1.5;             // caps canvas resolution so tablets stay smooth
  // Benchmarks shown to visitors. Each is the CONSERVATIVE end of a published range, so every
  // "faster than" claim stays true even against the quickest version of that moment.
  //   Blink            100–400 ms   (Harvard BioNumbers #100706; high-speed studies ~100–150 ms)
  //   Human reaction   ~200–250 ms  simple visual reaction time (BioNumbers #110798/#110799)
  //   Heartbeat        600–1,000 ms resting 60–100 bpm (Cleveland Clinic / MedlinePlus)
  //   One breath       3,300–5,000 ms resting 12–18 breaths/min (MedlinePlus / Cleveland Clinic)
  //   A yawn           ~6,000 ms    mean 5.9 s (Provine 1986)
  //   Instant feel     100 ms / flow of thought 1,000 ms (Miller 1968; Nielsen response-time limits)
  const BLINK_MIN_MS = 100;
  const BLINK_MAX_MS = 400;
  const REACTION_MS = 200;
  const HEART_MIN_MS = 600;
  const HEART_MAX_MS = 1000;

  /* ------------------------------------------------------------------ */
  /* Helpers                                                             */
  /* ------------------------------------------------------------------ */
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const R = (a, b) => a + Math.random() * (b - a);
  const easeOut = (t) => 1 - Math.pow(1 - t, 3);
  const approach = (cur, target, rate, dt) => lerp(cur, target, 1 - Math.exp(-rate * dt));
  const PI2 = Math.PI * 2;
  const RM = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const fmtInt = (n) => Math.round(n).toLocaleString("en-US");
  // Never "<1": under 10 ms show one decimal (the count-up passes 0.x on its way to the result)
  const fmtMs = (ms) => (ms < 10 ? String(Math.round(ms * 10) / 10) : fmtInt(ms));
  const UNB = 'Unbounded, "Plus Jakarta Sans", sans-serif';
  // 11Degrees logo (mark + gradient wordmark, cut from the brand artwork) for the canvas-drawn
  // scoreboard header; the speed page shows the same two files as <img>s
  const LOGO = new Image(), WORD = new Image();
  LOGO.src = "./static/logo-mark.png"; WORD.src = "./static/logo-word.png";
  const MONO = '"JetBrains Mono", ui-monospace, Menlo, Consolas, monospace';

  // Round DOWN so a result with any unconfirmed event never reads 100.0 %
  const relPct = (t, s) => (t > 0 ? Math.floor((Math.min(s, t) / t) * 1000) / 10 : 100);
  const pctText = (p) => (p % 1 === 0 ? String(p) : p.toFixed(1));

  // vs = the big highlighted comparison under the number. Everything is benchmarked against a blink
  // (100–400 ms), then a heartbeat (600–1,000 ms). Multipliers use the QUICKEST blink (100 ms) and round
  // down; "faster than" always compares with the quickest value of a range, so every line stays true.
  function speedCopy(ms) {
    const ratio = BLINK_MIN_MS / Math.max(ms, 0.1);
    const xTxt = ratio >= 3 ? fmtInt(Math.floor(ratio)) : String(Math.floor(ratio * 10) / 10);
    if (ms < BLINK_MIN_MS) return {
      tag: "Faster than a blink", h: "Done before you could even blink.",
      vs: ratio >= 2 ? `<b>${xTxt}×</b> faster than the quickest <b>blink</b>` : "Faster than even the quickest <b>blink</b>",
      s: `A blink lasts ${BLINK_MIN_MS}–${BLINK_MAX_MS} ms. Your home beat even the quickest one.` };
    if (ms < REACTION_MS) return {
      tag: "Blink speed", h: "In the blink of an eye.", vs: "Within a <b>blink</b>",
      s: `Quicker than human reaction (about ${REACTION_MS} ms). Your home beat your own reflexes.` };
    if (ms <= BLINK_MAX_MS) return {
      tag: "Blink speed", h: "In the blink of an eye.", vs: "Within a <b>blink</b>",
      s: `A blink lasts ${BLINK_MIN_MS}–${BLINK_MAX_MS} ms. Your press was confirmed inside one.` };
    // Slower than any blink: switch to the next body benchmark instead of "N blinks"
    if (ms < HEART_MIN_MS) return {
      tag: "Faster than a heartbeat", h: "Done before your heart could beat.", vs: "Faster than a <b>heartbeat</b>",
      s: `A resting heartbeat takes ${fmtInt(HEART_MIN_MS)}–${fmtInt(HEART_MAX_MS)} ms. Your home beat even the quickest one.` };
    if (ms <= HEART_MAX_MS) return {
      tag: "Heartbeat speed", h: "Done in a single heartbeat.", vs: "Within a <b>heartbeat</b>",
      s: `A resting heartbeat takes ${fmtInt(HEART_MIN_MS)}–${fmtInt(HEART_MAX_MS)} ms. Your press was confirmed inside one.` };
    return { tag: "Confirmed", h: "Command delivered.", vs: "<b>Confirmed</b> end to end", s: "Checked and confirmed by the device, end to end." };
  }




  function sprite(size, stops) {
    const c = document.createElement("canvas");
    c.width = c.height = size;
    const g = c.getContext("2d");
    const gr = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    stops.forEach(([o, col]) => gr.addColorStop(o, col));
    g.fillStyle = gr;
    g.fillRect(0, 0, size, size);
    return c;
  }
  const GLOW_B = sprite(128, [[0, "rgba(220,240,255,1)"], [0.22, "rgba(120,190,255,0.6)"], [1, "rgba(40,100,255,0)"]]);
  const GLOW_W = sprite(128, [[0, "rgba(255,248,226,1)"], [0.3, "rgba(255,215,106,0.5)"], [1, "rgba(255,200,80,0)"]]);
  const GLOW_R = sprite(64, [[0, "rgba(255,120,130,1)"], [0.35, "rgba(255,50,70,0.5)"], [1, "rgba(255,40,60,0)"]]);
  const GLOW_A = sprite(64, [[0, "rgba(255,200,110,1)"], [0.35, "rgba(255,170,60,0.5)"], [1, "rgba(255,150,40,0)"]]);
  function spr(c, img, x, y, r, a) {
    if (a <= 0.003 || r <= 0) return;
    c.globalAlpha = Math.min(1, a);
    c.drawImage(img, x - r, y - r, r * 2, r * 2);
    c.globalAlpha = 1;
  }
  function T(c, s, x, y, px, fam, w, col, al, ls) {
    c.font = `${w} ${Math.max(6, px)}px ${fam}`;
    c.fillStyle = col;
    c.textAlign = al || "left";
    c.textBaseline = "alphabetic";
    const hasLS = "letterSpacing" in c;
    if (hasLS) c.letterSpacing = ls || "0px";
    c.fillText(s, x, y);
    if (hasLS) c.letterSpacing = "0px";
  }
  function rr(c, x, y, w, h, r) {
    c.beginPath();
    c.moveTo(x + r, y); c.lineTo(x + w - r, y); c.quadraticCurveTo(x + w, y, x + w, y + r);
    c.lineTo(x + w, y + h - r); c.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    c.lineTo(x + r, y + h); c.quadraticCurveTo(x, y + h, x, y + h - r);
    c.lineTo(x, y + r); c.quadraticCurveTo(x, y, x + r, y);
    c.closePath();
  }

  /* ------------------------------------------------------------------ */
  /* Sound (unlocked by the first touch/click, e.g. the setup Done button) */
  /* ------------------------------------------------------------------ */
  const AU = {
    on: SOUND_ENABLED, c: null, noise: null, master: null,
    unlock() {
      if (!this.on) return;
      try {
        if (!this.c) {
          const C = window.AudioContext || window.webkitAudioContext;
          if (!C) return;
          this.c = new C();
          const n = this.c.sampleRate * 2, b = this.c.createBuffer(1, n, this.c.sampleRate), d = b.getChannelData(0);
          for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
          this.noise = b;
          this.master = this.c.createGain();
          this.master.gain.value = 0.7;
          this.master.connect(this.c.destination);
        }
        if (this.c.state === "suspended") this.c.resume();
      } catch (e) { this.c = null; }
    },
    ok() { return this.on && this.c && this.c.state === "running"; },
    noise_(dur, type, f0, f1, vol, q) {
      if (!this.ok()) return;
      const c = this.c, t = c.currentTime, s = c.createBufferSource();
      s.buffer = this.noise; s.loop = true;
      const f = c.createBiquadFilter(); f.type = type; f.Q.value = q || 0.7;
      f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(f1, t + dur);
      const g = c.createGain(); g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(vol, t + Math.min(0.12, dur * 0.25)); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      s.connect(f); f.connect(g); g.connect(this.master); s.start(t); s.stop(t + dur + 0.05);
    },
    tone(f0, f1, dur, vol, type, delay) {
      if (!this.ok()) return;
      const c = this.c, t = c.currentTime + (delay || 0), o = c.createOscillator(), g = c.createGain();
      o.type = type || "sine"; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + dur);
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.015); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g); g.connect(this.master); o.start(t); o.stop(t + dur + 0.05);
    },
    whoosh(d, v) { this.noise_(d, "bandpass", 260, 4200, v || 0.3, 1.1); },
    chime() { this.tone(1046, 1046, 0.3, 0.06); this.tone(1568, 1568, 0.45, 0.045, "sine", 0.09); },
    blip(f) { this.tone(f || 640, f || 640, 0.11, 0.05, "triangle"); },
  };
  ["pointerdown", "touchstart", "keydown", "click"].forEach((ev) =>
    window.addEventListener(ev, () => AU.unlock(), { capture: true, passive: true }));

  /* ------------------------------------------------------------------ */
  /* Shared engine state                                                 */
  /* ------------------------------------------------------------------ */
  let W = 1280, H = 800, DPR = 1;
  const G = { time: 0, fade: 0, flash: 0 };

  /* ================================================================== */
  /* PHOTO FINISH (speed)                                                */
  /* ================================================================== */
  // Race opponents: conservative (fastest-normal) values from the sourced ranges above
  const RIVALS = [[BLINK_MIN_MS, "Quickest blink"], [REACTION_MS, "Human reaction"], [600, "Heartbeat"], [3300, "One breath"], [6000, "A yawn"]];
  function pickRivals(ms) {
    // Two moments clearly slower than the measured time, so "Your home" always wins honestly
    let riv = RIVALS.filter((r) => r[0] > ms * 1.1).slice(0, 2);
    if (riv.length < 2) riv = RIVALS.filter((r) => r[0] > ms).slice(0, 2);
    if (riv.length < 2) riv = RIVALS.slice(-2);
    return riv;
  }
  // Same timing maths the race uses, so app.js can extend its return timer to match
  function raceRevealMs(ms) {
    const riv = pickRivals(ms), slow = 3800 / riv[1][0];
    return Math.max(ms * slow, 170) + 450;
  }
  // When the last of the three cars crosses the finish line, measured from the race start
  function raceAllFinishedMs(ms) {
    const riv = pickRivals(ms), slow = 3800 / riv[1][0];
    return Math.max(...[ms, riv[0][0], riv[1][0]].map((v) => Math.max(v * slow, 170)));
  }

  function carPath(c, x, y, L) {
    const X = (u) => x + u * L, Y = (v) => y + v * L, ar = L * 0.098, a = Math.asin(0.037 / 0.098), dx = Math.sqrt(0.098 * 0.098 - 0.037 * 0.037);
    c.beginPath();
    c.moveTo(X(0.03), Y(-0.045));
    c.quadraticCurveTo(X(0), Y(-0.05), X(0.002), Y(-0.1));
    c.lineTo(X(0.006), Y(-0.165));
    c.quadraticCurveTo(X(0.01), Y(-0.19), X(0.045), Y(-0.193));
    c.lineTo(X(0.19), Y(-0.2));
    c.bezierCurveTo(X(0.29), Y(-0.215), X(0.36), Y(-0.272), X(0.46), Y(-0.274));
    c.quadraticCurveTo(X(0.54), Y(-0.276), X(0.6), Y(-0.245));
    c.quadraticCurveTo(X(0.64), Y(-0.215), X(0.69), Y(-0.203));
    c.bezierCurveTo(X(0.8), Y(-0.19), X(0.9), Y(-0.17), X(0.975), Y(-0.135));
    c.quadraticCurveTo(X(1), Y(-0.12), X(1), Y(-0.09));
    c.lineTo(X(0.995), Y(-0.05)); c.lineTo(X(0.975), Y(-0.038));
    c.lineTo(X(0.8 + dx), Y(-0.038)); c.arc(X(0.8), Y(-0.075), ar, a, Math.PI - a, true);
    c.lineTo(X(0.205 + dx), Y(-0.038)); c.arc(X(0.205), Y(-0.075), ar, a, Math.PI - a, true);
    c.lineTo(X(0.03), Y(-0.045));
    c.closePath();
  }
  function glassPath(c, x, y, L) {
    const X = (u) => x + u * L, Y = (v) => y + v * L;
    c.beginPath();
    c.moveTo(X(0.27), Y(-0.203));
    c.bezierCurveTo(X(0.33), Y(-0.225), X(0.38), Y(-0.258), X(0.46), Y(-0.26));
    c.quadraticCurveTo(X(0.53), Y(-0.262), X(0.585), Y(-0.238));
    c.quadraticCurveTo(X(0.62), Y(-0.22), X(0.655), Y(-0.205));
    c.closePath();
  }
  function drawCar(c, x, y, L, opt) {
    const X = (u) => x + u * L, Y = (v) => y + v * L, ghost = opt.ghost, wr = L * 0.075, lw = Math.max(1, L * 0.005);
    c.fillStyle = ghost ? "rgba(0,0,0,.15)" : "rgba(0,0,0,.5)";
    c.beginPath(); c.ellipse(X(0.5), Y(0.004), L * 0.53, L * 0.028, 0, 0, PI2); c.fill();
    if (opt.lights && !ghost) {
      c.save(); c.globalCompositeOperation = "lighter";
      const hx = X(0.985), hy = Y(-0.124), bg = c.createLinearGradient(hx, 0, hx + L * 1.2, 0);
      bg.addColorStop(0, "rgba(220,235,255,.32)"); bg.addColorStop(1, "rgba(220,235,255,0)");
      c.fillStyle = bg; c.beginPath(); c.moveTo(hx, hy - L * 0.012); c.lineTo(hx + L * 1.2, hy - L * 0.1); c.lineTo(hx + L * 1.2, hy + L * 0.14); c.lineTo(hx, hy + L * 0.015); c.closePath(); c.fill();
      c.restore();
    }
    if (!ghost) { c.fillStyle = "#02040a"; for (const u of [0.205, 0.8]) { c.beginPath(); c.arc(X(u), Y(-0.075), L * 0.097, Math.PI, 0); c.fill(); } }
    carPath(c, x, y, L);
    if (ghost) {
      c.fillStyle = "rgba(110,170,255,.08)"; c.fill(); c.strokeStyle = "rgba(160,210,255,.75)"; c.lineWidth = lw; c.stroke();
      glassPath(c, x, y, L); c.strokeStyle = "rgba(160,210,255,.5)"; c.stroke();
    } else {
      const bg = c.createLinearGradient(0, Y(-0.28), 0, Y(-0.03));
      bg.addColorStop(0, "#7cc4ff"); bg.addColorStop(0.22, "#3a8fe0"); bg.addColorStop(0.55, "#1d56b8"); bg.addColorStop(1, "#0a2459");
      c.fillStyle = bg; c.fill();
      c.save(); carPath(c, x, y, L); c.clip();
      const hl = c.createLinearGradient(0, Y(-0.215), 0, Y(-0.15)); hl.addColorStop(0, "rgba(255,255,255,.38)"); hl.addColorStop(1, "rgba(255,255,255,0)");
      c.fillStyle = hl; c.fillRect(X(0), Y(-0.215), L, L * 0.065);
      const sl = c.createLinearGradient(0, Y(-0.075), 0, Y(-0.035)); sl.addColorStop(0, "rgba(4,10,28,0)"); sl.addColorStop(1, "rgba(4,10,28,.75)");
      c.fillStyle = sl; c.fillRect(X(0), Y(-0.075), L, L * 0.04);
      c.fillStyle = "rgba(255,255,255,.95)"; c.beginPath(); c.moveTo(X(0.05), Y(-0.142)); c.bezierCurveTo(X(0.35), Y(-0.15), X(0.7), Y(-0.15), X(0.99), Y(-0.112));
      c.lineTo(X(0.99), Y(-0.1)); c.bezierCurveTo(X(0.7), Y(-0.136), X(0.35), Y(-0.136), X(0.05), Y(-0.13)); c.closePath(); c.fill();
      c.strokeStyle = "rgba(4,14,40,.55)"; c.lineWidth = Math.max(1, L * 0.003); c.beginPath();
      c.moveTo(X(0.355), Y(-0.198)); c.quadraticCurveTo(X(0.345), Y(-0.12), X(0.36), Y(-0.045)); c.moveTo(X(0.635), Y(-0.2)); c.lineTo(X(0.64), Y(-0.05)); c.stroke();
      c.textAlign = "center"; c.textBaseline = "middle";
      c.fillStyle = "#ffffff"; c.font = `700 ${Math.max(6, L * 0.037)}px ${UNB}`; c.fillText("11DEGREES", X(0.5), Y(-0.083));
      c.restore();
      c.strokeStyle = "rgba(255,255,255,.35)"; c.lineWidth = Math.max(1, L * 0.0025); c.beginPath(); c.moveTo(X(0.2), Y(-0.2)); c.bezierCurveTo(X(0.29), Y(-0.213), X(0.36), Y(-0.27), X(0.46), Y(-0.272)); c.stroke();
      glassPath(c, x, y, L);
      const gg = c.createLinearGradient(X(0.3), Y(-0.26), X(0.6), Y(-0.2)); gg.addColorStop(0, "#0b1838"); gg.addColorStop(0.45, "#3f6aa8"); gg.addColorStop(0.55, "#1a2f5e"); gg.addColorStop(1, "#050b1c");
      c.fillStyle = gg; c.fill();
      c.fillStyle = "#1d56b8"; c.beginPath(); c.ellipse(X(0.66), Y(-0.213), L * 0.018, L * 0.008, -0.1, 0, PI2); c.fill();
      c.fillStyle = "#0b2a6b"; c.fillRect(X(0.065), Y(-0.226), L * 0.012, L * 0.03); c.fillRect(X(0.01), Y(-0.238), L * 0.115, L * 0.014);
      c.fillStyle = "#050a18"; c.fillRect(X(0.87), Y(-0.044), L * 0.125, L * 0.007); c.fillRect(X(0.02), Y(-0.05), L * 0.08, L * 0.008);
      c.fillStyle = "#eaf4ff"; c.beginPath(); c.moveTo(X(0.925), Y(-0.143)); c.lineTo(X(0.986), Y(-0.127)); c.lineTo(X(0.984), Y(-0.117)); c.lineTo(X(0.925), Y(-0.132)); c.closePath(); c.fill();
      c.fillStyle = "#ff3d52"; c.fillRect(X(0.003), Y(-0.168), L * 0.028, L * 0.012);
      c.save(); c.globalCompositeOperation = "lighter"; spr(c, GLOW_B, X(0.975), Y(-0.126), L * 0.05, 0.9); spr(c, GLOW_R, X(0.012), Y(-0.162), L * 0.05, 0.9); c.restore();
    }
    for (const u of [0.205, 0.8]) {
      const cx = X(u), cy = Y(-0.075);
      if (ghost) {
        c.strokeStyle = "rgba(160,210,255,.7)"; c.lineWidth = lw;
        c.beginPath(); c.arc(cx, cy, wr, 0, PI2); c.stroke(); c.beginPath(); c.arc(cx, cy, wr * 0.62, 0, PI2); c.stroke();
        continue;
      }
      const tg = c.createRadialGradient(cx, cy, wr * 0.6, cx, cy, wr); tg.addColorStop(0, "#1d2230"); tg.addColorStop(0.8, "#0a0c12"); tg.addColorStop(1, "#000");
      c.fillStyle = tg; c.beginPath(); c.arc(cx, cy, wr, 0, PI2); c.fill();
      const rg = c.createRadialGradient(cx - wr * 0.2, cy - wr * 0.2, 0, cx, cy, wr * 0.7); rg.addColorStop(0, "#eef2f9"); rg.addColorStop(1, "#6d7892");
      c.fillStyle = rg; c.beginPath(); c.arc(cx, cy, wr * 0.68, 0, PI2); c.fill();
      c.fillStyle = "#ffd76a"; c.beginPath(); c.arc(cx, cy, wr * 0.6, -2.3, -1.35); c.arc(cx, cy, wr * 0.4, -1.35, -2.3, true); c.closePath(); c.fill();
      c.strokeStyle = "#283048"; c.lineWidth = Math.max(1, wr * 0.07); c.beginPath();
      for (let k = 0; k < 10; k++) { const an = opt.wheel + (k * Math.PI) / 5; c.moveTo(cx + Math.cos(an) * wr * 0.16, cy + Math.sin(an) * wr * 0.16); c.lineTo(cx + Math.cos(an) * wr * 0.66, cy + Math.sin(an) * wr * 0.66); }
      c.stroke();
      c.fillStyle = "#174a9e"; c.beginPath(); c.arc(cx, cy, wr * 0.16, 0, PI2); c.fill();
      c.fillStyle = "#fff"; c.beginPath(); c.arc(cx, cy, wr * 0.05, 0, PI2); c.fill();
    }
  }
  function makeCity(seed, col, winCol, hMin, hMax, density) {
    const c = document.createElement("canvas"), w = Math.max(2, Math.round(W * 1.6)), h = Math.max(2, Math.round(H));
    c.width = w; c.height = h;
    const g = c.getContext("2d");
    let x = 0, rnd = seed;
    const rand = () => { rnd = (rnd * 9301 + 49297) % 233280; return rnd / 233280; };
    while (x < w) {
      const bw = W * (0.03 + rand() * 0.06), bh = H * (hMin + rand() * (hMax - hMin)), by = H * 0.5 - bh;
      g.fillStyle = col; g.fillRect(x, by, bw, bh);
      for (let yy = by + H * 0.012; yy < H * 0.5 - H * 0.01; yy += H * 0.022)
        for (let xx = x + W * 0.006; xx < x + bw - W * 0.008; xx += W * 0.011)
          if (rand() < density) { g.fillStyle = rand() < 0.75 ? winCol : "rgba(140,200,255,.55)"; g.fillRect(xx, yy, W * 0.004, H * 0.008); }
      x += bw + W * 0.004;
    }
    return c;
  }

  // Black gantry: one straight round pole standing on the road edge (no plinth), a plate centred on
  // top of it carrying the label, and (for START) a lamp box hanging under the plate.
  // px = pole centre. Returns the lamp centres [{x, y}] (empty when withLamps is false).
  function drawGantry(c, px, label, withLamps) {
    const u = H / 600, pw = W * 0.009, armW = W * 0.11, armH = H * 0.035;
    const pl = px - pw / 2, top = H * 0.25, base = H * 0.51, bl = px - armW / 2;
    // pole: cylinder shading with a soft highlight and a cool rim light, straight down to the road
    const g = c.createLinearGradient(pl, 0, pl + pw, 0);
    g.addColorStop(0, "#000"); g.addColorStop(0.28, "#2e3139"); g.addColorStop(0.42, "#5a5f6b"); g.addColorStop(0.6, "#15171c");
    g.addColorStop(0.9, "#050506"); g.addColorStop(1, "#22324f");
    c.fillStyle = g; c.fillRect(pl, top + armH * 0.5, pw, base - top - armH * 0.5);
    // lamp box hanging under the beam, centred on the part of the beam right of the pole
    const lamps = [];
    if (withLamps) {
      const step = W * 0.018, mid = px, ly = top + armH + H * 0.028;
      const hx = mid - step * 2 - W * 0.012, hw = step * 4 + W * 0.024, hh = H * 0.042, hy = ly - hh / 2;
      c.fillStyle = "#08090c";                                  // two short struts to the beam
      for (const fx of [0.18, 0.82]) c.fillRect(hx + hw * fx - u, top + armH - u, 2.5 * u, hy - top - armH + 2 * u);
      const hg = c.createLinearGradient(0, hy, 0, hy + hh);
      hg.addColorStop(0, "#2a2d34"); hg.addColorStop(0.5, "#0b0c10"); hg.addColorStop(1, "#000");
      c.fillStyle = hg; rr(c, hx, hy, hw, hh, hh * 0.25); c.fill();
      c.strokeStyle = "rgba(255,255,255,.14)"; c.lineWidth = Math.max(1, u); c.stroke();
      for (let k = 0; k < 5; k++) lamps.push({ x: mid + (k - 2) * step, y: ly });
    }
    // beam: rounded box with a lit top edge, centred on the top of the pole
    c.save();
    c.shadowColor = "rgba(0,0,0,.55)"; c.shadowBlur = 8 * u; c.shadowOffsetY = 2 * u;
    const bg = c.createLinearGradient(0, top, 0, top + armH);
    bg.addColorStop(0, "#3a3e47"); bg.addColorStop(0.35, "#15171c"); bg.addColorStop(1, "#000");
    c.fillStyle = bg; rr(c, bl, top, armW, armH, armH * 0.22); c.fill();
    c.restore();
    c.strokeStyle = "rgba(255,255,255,.18)"; c.lineWidth = Math.max(1, u); rr(c, bl, top, armW, armH, armH * 0.22); c.stroke();
    c.fillStyle = "rgba(255,255,255,.16)"; c.fillRect(bl + armH * 0.3, top + Math.max(1, u), armW - armH * 0.6, Math.max(1, u));
    // Label centred on the plate, both ways
    c.fillStyle = "#fff"; c.font = `700 ${H * 0.022}px ${MONO}`; c.textBaseline = "middle"; c.textAlign = "center";
    c.fillText(label, px, top + armH / 2 + u * 0.5);
    c.textAlign = "left";
    return lamps;
  }
  const Race = {
    name: "PHOTO FINISH",
    enter() { this.build(); this.reset(); },
    resize() { this.build(); },
    build() {
      this.far = makeCity(7, "#0a1431", "rgba(255,210,130,.5)", 0.08, 0.2, 0.18);
      this.near = makeCity(31, "#0d1a40", "rgba(255,220,150,.75)", 0.05, 0.14, 0.25);
    },
    lanes() { return [{ y: H * 0.585, sc: 0.6 }, { y: H * 0.71, sc: 0.78 }, { y: H * 0.885, sc: 1 }]; },
    x0() { return W * 0.2; },
    // Painted-line geometry (shared by draw() and grid()): the lanes' perspective scale at screen y,
    // and the line's centre at y for a line whose screen x is sx (it leans toward the horizon)
    lineSc(y) { return 0.6 + ((y - H * 0.585) / (H * 0.3)) * 0.4; },
    lineCx(sx, y) { return sx + (sx - W * 0.5) * (this.lineSc(y) - 1) * 0.15; },
    // Cars wait just behind the start line, not on it: each one the same gap behind the line's near
    // edge *in its own lane*, so the leaning line doesn't leave the far-lane cars further back.
    // The gap is the near lane's original one (front at x0 - 0.035W, line edge at x0 - 0.012W).
    grid(lane) {
      const y = this.lanes()[lane].y, x0 = this.x0();
      return this.lineCx(x0, y) - W * 0.012 * this.lineSc(y) - W * 0.023;
    },
    dist() { return W * 3.2; },
    setup(ms) {
      const riv = pickRivals(ms);
      this.slow = 3800 / riv[1][0];
      this.racers = [{ label: riv[1][1], ms: riv[1][0], lane: 0 }, { label: riv[0][1], ms: riv[0][0], lane: 1 }, { label: "Your home", ms, lane: 2, you: true }]
        .map((r) => Object.assign(r, { T: Math.max(r.ms * this.slow, 170) / 1000, front: this.grid(r.lane), wheel: 0, v: 0, done: false }));
    },
    reset() { this.phase = "grid"; this.t = 0; this.lamps = 0; this.cam = 0; this.ms = 0; this.setup(42); },
    restart() { G.fade = 1; this.reset(); },
    attract() { if (this.phase !== "grid") this.restart(); },
    press() { if (this.phase !== "grid" && this.phase !== "false") this.restart(); this.phase = "lamps"; this.t = 0; this.lamps = 0; },
    result(ms) {
      if (this.phase !== "lamps") this.press();
      this.ms = ms; this.setup(ms); this.phase = "race"; this.t = 0; this.lamps = 0;
      AU.tone(80, 420, 0.9, 0.12, "sawtooth"); AU.whoosh(1.2, 0.25);
      return this.racers[2].T * 1000 + 450;
    },
    timeout() { this.phase = "false"; this.t = 0; },
    tele() {
      const finished = this.phase === "race" && this.racers.every((r) => r.done);
      const st = finished ? ["FINISHED", "go"]
        : { grid: ["ON THE GRID", ""], lamps: ["LIGHTS", ""], race: ["RACING", "go"], false: ["READY", "warn"] }[this.phase] || ["FINISHED", "go"];
      return [["SLOW MOTION", "×" + Math.round(this.slow)], ["YOUR TIME", this.phase === "race" ? fmtMs(this.ms) + " ms" : "– ms"], ["RIVAL", this.racers[1].label.toUpperCase()], ["STATUS", st[0], st[1]]];
    },
    update(dt) {
      this.t += dt;
      const x0 = this.x0(), D = this.dist(), lanes = this.lanes();
      if (this.phase === "lamps") { const n = Math.min(5, Math.floor(this.t / 0.17) + 1); if (n > this.lamps) { this.lamps = n; AU.blip(520); } }
      for (const r of this.racers) {
        const L = W * 0.17 * lanes[r.lane].sc, g0 = this.grid(r.lane), run = x0 + D - g0;
        let f;
        if (this.phase === "race") {
          const p = this.t / r.T;
          if (p < 1) f = g0 + run * Math.pow(p, 1.6);
          else {
            // Brake so the car comes to rest just past the finish line (rear clears it by ~12%)
            const stop = L * 1.12, vEnd = (run * 1.6) / r.T, tau = stop / vEnd, tt = this.t - r.T;
            f = x0 + D + stop * (1 - Math.exp(-tt / tau));
            if (!r.done) { r.done = true; if (r.you) { G.flash = 0.75; AU.chime(); } }
          }
        } else f = g0;
        r.v = (f - r.front) / Math.max(dt, 1e-3); r.front = f; r.wheel += (r.v * dt) / (L * 0.085);
      }
      const you = this.racers[2];
      if (this.phase === "race") {
        const target = you.done ? x0 + D - W * 0.5 : Math.max(0, you.front - W * 0.74);
        this.cam = you.done ? approach(this.cam, target, 3, dt) : target;
      } else this.cam = 0;
    },
    draw(c) {
      const u = H / 600, cam = this.cam, lanes = this.lanes(), x0 = this.x0(), D = this.dist(), fin = x0 + D;
      const sky = c.createLinearGradient(0, 0, 0, H * 0.5); sky.addColorStop(0, "#040918"); sky.addColorStop(1, "#16295a");
      c.fillStyle = sky; c.fillRect(0, 0, W, H * 0.5);
      const mx = W * 0.6, my = H * 0.17;   // kept clear of the telemetry panel and the top bar
      spr(c, GLOW_W, mx, my, H * 0.09, 0.25);
      c.fillStyle = "#f4f1e6"; c.beginPath(); c.arc(mx, my, H * 0.028, 0, PI2); c.fill();
      for (const [img, f] of [[this.far, 0.12], [this.near, 0.3]]) {
        const iw = img.width, off = (((-cam * f) % iw) + iw) % iw;
        c.drawImage(img, off - iw, 0); c.drawImage(img, off, 0); if (off + iw < W) c.drawImage(img, off + iw, 0);
      }
      c.fillStyle = "#121c3b"; c.fillRect(0, H * 0.47, W, H * 0.04);
      const sp = W * 0.03, off = (((-cam) % sp) + sp) % sp;
      c.save(); c.globalCompositeOperation = "lighter"; for (let x = off; x < W; x += sp) spr(c, GLOW_B, x, H * 0.49, H * 0.012, 0.6); c.restore();
      const tg = c.createLinearGradient(0, H * 0.51, 0, H); tg.addColorStop(0, "#0c1224"); tg.addColorStop(1, "#161d33");
      c.fillStyle = tg; c.fillRect(0, H * 0.51, W, H * 0.49);
      c.fillStyle = "rgba(220,230,255,.28)";
      for (const ly of [H * 0.645, H * 0.79]) {
        const dl = W * 0.06, dg = W * 0.05, o = (((-cam) % (dl + dg)) + (dl + dg)) % (dl + dg);
        for (let x = o - dl - dg; x < W; x += dl + dg) c.fillRect(x, ly, dl, Math.max(1, 2 * u));
      }
      const youV = Math.abs(this.racers[2].v);
      if (youV > W * 0.5) {
        c.save(); c.globalAlpha = clamp(youV / (W * 6), 0, 0.5); c.fillStyle = "#bfe2ff";
        for (let i = 0; i < 26; i++) c.fillRect(R(0, W), H * R(0.52, 0.98), R(W * 0.06, W * 0.25), Math.max(1, u));
        c.restore();
      }
      for (const [wx, lab] of [[x0, "START"], [fin, "FINISH"]]) {
        const sx = wx - cam;
        if (sx < -W * 0.1 || sx > W * 1.1) continue;
        // Chequered line painted on the asphalt, in the lanes' perspective: same scale law as the
        // lanes (sc 0.6 at y .585H, 1 at .885H), so it is narrow at the far edge, widens toward the
        // viewer, leans gently toward the horizon (exact at the near lane, where "Your home" runs),
        // and is semi-transparent so the road shows through instead of reading as tape on the glass.
        const cw = W * 0.012, y0 = H * 0.51, y1 = H, rows = 16;
        const sc = (y) => this.lineSc(y), cx = (y) => this.lineCx(sx, y);
        const yAt = (t) => y0 + (y1 - y0) * Math.pow(t, 1.35);        // rows grow toward the viewer
        for (let i = 0; i < rows; i++) {
          const ya = yAt(i / rows), yb = yAt((i + 1) / rows), fade = 0.55 + 0.45 * (i / rows);
          for (let j = 0; j < 2; j++) {
            const ea = cx(ya) + (j - 1) * cw * sc(ya), eb = cx(yb) + (j - 1) * cw * sc(yb);
            c.fillStyle = (i + j) % 2 ? `rgba(226,232,246,${0.8 * fade})` : `rgba(4,7,16,${0.6 * fade})`;
            c.beginPath(); c.moveTo(ea, ya); c.lineTo(ea + cw * sc(ya), ya); c.lineTo(eb + cw * sc(yb), yb); c.lineTo(eb, yb); c.closePath(); c.fill();
          }
        }
        const lamps = drawGantry(c, cx(y0), lab, lab === "START");
        lamps.forEach(({ x: lx, y: ly }, k) => {
          const on = this.phase === "lamps" ? k < this.lamps : this.phase === "grid" ? Math.floor(G.time * 2.5) % 7 === k : this.phase === "false" ? Math.floor(G.time * 4) % 2 === 0 : false;
          c.fillStyle = "#0b0f1a"; c.beginPath(); c.arc(lx, ly, H * 0.012, 0, PI2); c.fill();
          if (on) { c.save(); c.globalCompositeOperation = "lighter"; spr(c, this.phase === "false" ? GLOW_A : GLOW_R, lx, ly, H * 0.03, 1); c.restore(); }
        });
      }
      c.font = `700 ${H * 0.02}px ${MONO}`; c.textAlign = "left";
      for (const r of this.racers) {
        const ln = lanes[r.lane], L = W * 0.17 * ln.sc, rear = r.front - L - cam;
        if (!r.you && Math.abs(r.v) > W * 2) for (let k = 3; k > 0; k--) { c.globalAlpha = 0.08 * k; drawCar(c, rear - r.v * 0.012 * k, ln.y, L, { ghost: true, wheel: r.wheel }); c.globalAlpha = 1; }
        if (r.you && Math.abs(r.v) > W * 1.2) for (let k = 3; k > 0; k--) { c.globalAlpha = (0.12 * (4 - k)) / 3; drawCar(c, rear - r.v * 0.01 * k, ln.y, L, { wheel: r.wheel }); c.globalAlpha = 1; }
        drawCar(c, rear, ln.y, L, { ghost: !r.you, wheel: r.wheel, lights: true });
        c.font = `700 ${H * 0.02}px ${MONO}`; c.textAlign = "left";
        if (rear + L < 0 || rear > W) continue;            // car off screen: no floating label
        const fs = H * 0.024, pad = W * 0.02;
        c.font = `700 ${fs}px ${MONO}`; c.textAlign = "left"; c.textBaseline = "middle";
        // Tag sits just above the roof (~0.276 L) with the same small gap on every lane
        const tagTxt = r.you ? "YOUR HOME" : `${r.label.toUpperCase()} · ${fmtInt(r.ms)} ms`, ty = ln.y - L * 0.276 - H * 0.007 - fs * 0.95;
        const timeTxt = r.you && r.done ? fmtMs(r.ms) + " ms" : "";   // rivals already show their ms in the name tag
        const tw = c.measureText(tagTxt).width + fs * 1.4, timeW = timeTxt ? c.measureText(timeTxt).width + fs * 0.6 : 0;
        // Keep the whole label (and its time) inside the screen
        const tx = Math.max(pad, Math.min(rear + L * 0.3, W - pad - tw - timeW));
        c.fillStyle = r.you ? "#2d7fc9" : "rgba(10,20,45,.8)"; c.fillRect(tx, ty - fs * 0.95, tw, fs * 1.9);
        // Hairline, dull white outline around the name tag: one physical pixel, snapped to the
        // pixel grid so anti-aliasing doesn't smear it across two pixels and make it look thick
        const snap = (v) => (Math.round(v * DPR) + 0.5) / DPR;
        const ox = snap(tx), oy = snap(ty - fs * 0.95), ow = snap(tx + tw) - ox, oh = snap(ty + fs * 0.95) - oy;
        c.strokeStyle = "rgba(255,255,255,.35)"; c.lineWidth = 1 / DPR;
        c.strokeRect(ox, oy, ow, oh);
        c.fillStyle = "#fff"; c.fillText(tagTxt, tx + fs * 0.7, ty);
        if (timeTxt) { c.fillStyle = r.you ? "#ffd76a" : "#c7d3f2"; c.fillText(timeTxt, tx + tw + fs * 0.6, ty); }
      }
    },
  };

  /* ================================================================== */
  /* SCOREBOARD (reliability)                                            */
  /* ================================================================== */
  const DOT5 = {
    "0": ["01110", "10001", "10011", "10101", "11001", "10001", "01110"], "1": ["00100", "01100", "00100", "00100", "00100", "00100", "01110"],
    "2": ["01110", "10001", "00001", "00010", "00100", "01000", "11111"], "3": ["11110", "00001", "00001", "01110", "00001", "00001", "11110"],
    "4": ["00010", "00110", "01010", "10010", "11111", "00010", "00010"], "5": ["11111", "10000", "11110", "00001", "00001", "10001", "01110"],
    "6": ["00110", "01000", "10000", "11110", "10001", "10001", "01110"], "7": ["11111", "00001", "00010", "00100", "01000", "01000", "01000"],
    "8": ["01110", "10001", "10001", "01110", "10001", "10001", "01110"], "9": ["01110", "10001", "10001", "01111", "00001", "00010", "01100"],
    "%": ["11001", "11010", "00010", "00100", "01000", "01011", "10011"], ".": ["00", "00", "00", "00", "00", "11", "11"],
    ",": ["00", "00", "00", "00", "11", "01", "10"], " ": ["000", "000", "000", "000", "000", "000", "000"],
    "A": ["01110", "10001", "10001", "11111", "10001", "10001", "10001"], "B": ["11110", "10001", "10001", "11110", "10001", "10001", "11110"],
    "C": ["01110", "10001", "10000", "10000", "10000", "10001", "01110"], "D": ["11100", "10010", "10001", "10001", "10001", "10010", "11100"],
    "E": ["11111", "10000", "10000", "11110", "10000", "10000", "11111"], "F": ["11111", "10000", "10000", "11110", "10000", "10000", "10000"],
    "G": ["01110", "10001", "10000", "10111", "10001", "10001", "01111"], "H": ["10001", "10001", "10001", "11111", "10001", "10001", "10001"],
    "I": ["01110", "00100", "00100", "00100", "00100", "00100", "01110"], "J": ["00111", "00010", "00010", "00010", "00010", "10010", "01100"],
    "K": ["10001", "10010", "10100", "11000", "10100", "10010", "10001"], "L": ["10000", "10000", "10000", "10000", "10000", "10000", "11111"],
    "M": ["10001", "11011", "10101", "10101", "10001", "10001", "10001"], "N": ["10001", "10001", "11001", "10101", "10011", "10001", "10001"],
    "O": ["01110", "10001", "10001", "10001", "10001", "10001", "01110"], "P": ["11110", "10001", "10001", "11110", "10000", "10000", "10000"],
    "Q": ["01110", "10001", "10001", "10001", "10101", "10010", "01101"], "R": ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
    "S": ["01111", "10000", "10000", "01110", "00001", "00001", "11110"], "T": ["11111", "00100", "00100", "00100", "00100", "00100", "00100"],
    "U": ["10001", "10001", "10001", "10001", "10001", "10001", "01110"], "V": ["10001", "10001", "10001", "10001", "10001", "01010", "00100"],
    "W": ["10001", "10001", "10001", "10101", "10101", "10101", "01010"], "X": ["10001", "10001", "01010", "00100", "01010", "10001", "10001"],
    "Y": ["10001", "10001", "10001", "01010", "00100", "00100", "00100"], "Z": ["11111", "00001", "00010", "00100", "01000", "10000", "11111"],
  };

  // Sentences the matrix strip forms after each successful event (never mentions failures)
  // Absolute claims ("every command", "rock solid") only appear while reliability is exactly 100 %
  const BOARD_LINES_100 = ["EVERY COMMAND DELIVERED", "ROCK SOLID, COMMAND AFTER COMMAND", "RELIABLE, EVERY SINGLE TIME"];
  const BOARD_LINES_99 = ["HIGHLY RELIABLE, PRESS AFTER PRESS", "EVERY PRESS COUNTED LIVE", "CONFIRMED BY THE DOCK, LIVE"];
  const BOARD_LINES_LOW = ["EVERY PRESS COUNTED LIVE", "CONFIRMED BY THE DOCK, LIVE"];
  function boardLines(total, success) {
    if (!(total > 0)) return BOARD_LINES_LOW;
    const p = relPct(total, success);
    return p >= 100 ? BOARD_LINES_100 : p >= 99 ? BOARD_LINES_99 : BOARD_LINES_LOW;
  }
  const BOARD_PROMPT = "PRESS ANY SPOT ON THE DOCK";   // shown after a quiet spell so visitors know what to do
  const BOARD_IDLE_S = 30;
  const MX_WAVE_S = 0.85;                                   // time for the wave to sweep the strip left → right
  function dotText(c, s, x, y, p, col, align, reveal) {
    const gl = [...s].map((ch) => DOT5[ch] || DOT5[" "]);
    let w = -p;
    for (const g of gl) w += (g[0].length + 1) * p;
    let cx = align === "center" ? x - w / 2 : align === "right" ? x - w : x;
    const r0 = p * 0.36, lit = new Path2D(), off = new Path2D(), rows = reveal === undefined ? 7 : Math.floor(clamp(reveal, 0, 1) * 7.99);
    for (const g of gl) {
      for (let r = 0; r < 7; r++) {
        const row = g[r];
        for (let k = 0; k < row.length; k++) {
          const dx = cx + k * p + p / 2, dy = y + r * p + p / 2, P = row[k] === "1" && r < rows ? lit : off;
          P.moveTo(dx + r0, dy); P.arc(dx, dy, r0, 0, PI2);
        }
      }
      cx += (g[0].length + 1) * p;
    }
    c.fillStyle = "rgba(255,255,255,.05)"; c.fill(off);
    c.save(); c.shadowColor = col; c.shadowBlur = p * 1.4; c.fillStyle = col; c.fill(lit); c.restore();
    return w;
  }

  const Board = {
    name: "SCOREBOARD",
    enter() {
      this.time = 0; this.rev = { a: 1, b: 1, c: 0 }; this.prev = {}; this.pop = 0; this.flashes = []; this.floats = []; this.pend = [];
      this.has = false; this.tT = 0; this.tS = 0; this.dT = 0; this.dS = 0; this.fT = 0; this.fS = 0;
      this.mx = null; this.mxIdx = 0; this.say(BOARD_LINES_99[1]);
      this.crowd = Array.from({ length: 150 }, () => ({ x: Math.random(), y: R(0.86, 1.02), r: R(0.004, 0.012), c: Math.random() < 0.7 ? "255,210,140" : "140,190,255", a: R(0.15, 0.45), ph: R(0, 6.3) }));
    },
    resize() {},
    attract() {}, press() {}, result() { return 0; }, timeout() {},
    tele() { return []; },
    // Totals come straight from the backend's reliability_update; deltas drive the animation.
    setCounts(total, success, animate) {
      total = Math.max(0, Number(total) || 0);
      success = Math.max(0, Math.min(Number(success) || 0, total));
      this.fT = total; this.fS = success; this.lastChange = this.time;
      const dT = total - this.tT, dS = success - this.tS;
      if (!this.has || !animate || dT < 0 || dS < 0) {
        // First reading, or a counter reset (dock reboot): show the numbers without a "+1"
        this.pend.length = 0;
        this.tT = total; this.tS = success;
        if (!this.has) { this.dT = total; this.dS = success; }
        this.has = true;
        const lines = boardLines(total, success);
        if (!this.mx || (lines.indexOf(this.mx.text) < 0 && this.mx.text !== BOARD_PROMPT)) this.say(lines[0]);
        return;
      }
      if (dT > 0) {
        this.tT = total; this.pop = 1;
        this.floats.push({ s: `+${fmtInt(dT)} EVENT${dT > 1 ? "S" : ""}`, k: "a", t: 0, col: "#e8eefc" });
        for (let i = 0; i < 4; i++) this.flashes.push({ x: R(0.04, 0.96), y: R(0.88, 0.99), t: -R(0, 0.25) });
        AU.blip(700);
      }
      if (dS > 0) {
        const fire = () => {
          this.tS = success; this.floats.push({ s: `+${fmtInt(dS)} SUCCESS`, k: "b", t: 0, col: "#5ee0a0" }); AU.chime();
          const lines = boardLines(this.fT, this.fS);
          let next = lines[this.mxIdx++ % lines.length];
          if (this.mx && next === this.mx.text) next = lines[this.mxIdx++ % lines.length];
          this.say(next);
        };
        // When an event and its success arrive together, show them as two beats
        if (dT > 0) this.pend.push({ at: this.time + 0.45, fn: fire }); else fire();
      }
    },
    // Start a matrix transition: old sentence streams off to the right, new one streams in from the left
    say(text) {
      const old = this.mx && this.mx.lay ? { lay: this.mx.lay, t0: this.time } : null;
      this.mx = { text, t0: this.time, lay: null, key: "", old };
    },
    mxLayout(text, sx, sy, sw, sh) {
      const gl = [...text].map((ch) => DOT5[ch] || DOT5[" "]);
      let cols = -1;
      for (const g of gl) cols += g[0].length + 1;
      const p = Math.min((sh * 0.8) / 7, (sw * 0.95) / Math.max(1, cols));
      const x0 = sx + (sw - cols * p) / 2, y0 = sy + (sh - 7 * p) / 2, dots = [];
      let cx = x0;
      for (const g of gl) {
        for (let r = 0; r < 7; r++) for (let k = 0; k < g[r].length; k++) {
          if (g[r][k] !== "1") continue;
          const x = cx + k * p + p / 2, y = y0 + r * p + p / 2;
          dots.push({ x, y, w: ((x - sx) / sw) * MX_WAVE_S, delay: ((x - sx) / sw) * MX_WAVE_S + R(0, 0.18), dur: R(0.32, 0.55), from: sx - R(0.04, 0.3) * sw });
        }
        cx += (g[0].length + 1) * p;
      }
      // dim LED grid behind the text, aligned to the same pitch
      const grid = new Path2D(), r0 = p * 0.3, gx0 = x0 - Math.floor((x0 - sx) / p) * p;
      for (let x = gx0 + p / 2; x < sx + sw; x += p) for (let r = 0; r < 7; r++) { const y = y0 + r * p + p / 2; grid.moveTo(x + r0, y); grid.arc(x, y, r0, 0, PI2); }
      return { p, dots, grid };
    },
    drawMatrix(c, sx, sy, sw, sh) {
      const mx = this.mx;
      if (!mx) return;
      const key = `${mx.text}|${Math.round(sw)}|${Math.round(sh)}|${Math.round(sx)}|${Math.round(sy)}`;
      if (mx.key !== key) { mx.lay = this.mxLayout(mx.text, sx, sy, sw, sh); mx.key = key; }
      const lay = mx.lay, p = lay.p, r0 = p * 0.36, t = this.time - mx.t0;
      c.fillStyle = "rgba(255,255,255,.045)"; c.fill(lay.grid);
      const lit = new Path2D(), heads = new Path2D();
      // outgoing sentence: each dot is released as the wave passes and accelerates off to the right
      const old = mx.old;
      if (old) {
        const ot = this.time - old.t0;
        let alive = false;
        c.fillStyle = "rgba(255,215,106,1)";
        for (const d of old.lay.dots) {
          const age = ot - d.w * 0.8;
          if (age < 0) { lit.moveTo(d.x + r0, d.y); lit.arc(d.x, d.y, r0, 0, PI2); alive = true; continue; }
          if (age > 0.4) continue;
          alive = true;
          const x = d.x + age * age * sw * 3;
          c.globalAlpha = 1 - age / 0.4;
          c.fillRect(x - p * 2.5 * (age / 0.4 + 0.3), d.y - r0 * 0.6, p * 2.5 * (age / 0.4 + 0.3), r0 * 1.2);
        }
        c.globalAlpha = 1;
        if (!alive) mx.old = null;
      }
      // incoming sentence: dots stream in along their row and lock into place, left to right
      c.fillStyle = "rgba(255,215,106,.4)";
      const landed = [];
      for (const d of lay.dots) {
        const a = t - d.delay;
        if (a < 0) continue;
        if (a < d.dur) {
          const k = easeOut(a / d.dur), x = lerp(d.from, d.x, k), trail = (d.x - d.from) * 0.22 * (1 - k) + p;
          c.fillRect(x - trail, d.y - r0 * 0.55, trail, r0 * 1.1);
          heads.moveTo(x + r0, d.y); heads.arc(x, d.y, r0, 0, PI2);
        } else {
          lit.moveTo(d.x + r0, d.y); lit.arc(d.x, d.y, r0, 0, PI2);
          if (a < d.dur + 0.3) landed.push([d, 1 - (a - d.dur) / 0.3]);
        }
      }
      c.save(); c.shadowColor = "#ffd76a"; c.shadowBlur = p * 1.4; c.fillStyle = "#ffd76a"; c.fill(lit); c.restore();
      c.fillStyle = "#fff6dc"; c.fill(heads);
      if (landed.length) {
        c.save(); c.globalCompositeOperation = "lighter";
        for (const [d, k] of landed) spr(c, GLOW_W, d.x, d.y, p * 1.6, k * 0.7);
        c.restore();
      }
    },
    update(dt) {
      this.time += dt;
      if (this.mx && this.mx.text !== BOARD_PROMPT && this.time - this.mx.t0 > BOARD_IDLE_S) this.say(BOARD_PROMPT);
      // Once the counts have settled (success normally lands within ~1 s of its event), make sure the
      // sentence on the strip is still true for the current reliability, e.g. drop "EVERY COMMAND DELIVERED" below 100 %
      if (this.has && this.mx && this.mx.text !== BOARD_PROMPT && this.time - (this.lastChange || 0) > 3.5) {
        const lines = boardLines(this.fT, this.fS);
        if (lines.indexOf(this.mx.text) < 0) this.say(lines[0]);
      }
      this.dT = approach(this.dT, this.tT, 12, dt); this.dS = approach(this.dS, this.tS, 12, dt);
      if (Math.abs(this.dT - this.tT) < 0.45) this.dT = this.tT;
      if (Math.abs(this.dS - this.tS) < 0.45) this.dS = this.tS;
      for (let i = this.pend.length - 1; i >= 0; i--) { const p = this.pend[i]; if (this.time >= p.at) { this.pend.splice(i, 1); p.fn(); } }
      this.floats = this.floats.filter((f) => (f.t += dt) < 1.2);
      this.pop = Math.max(0, this.pop - dt * 1.4);
      for (const k of ["a", "b", "c"]) this.rev[k] = Math.min(1, this.rev[k] + dt * (k === "c" ? 1.6 : 3.2));
      this.flashes = this.flashes.filter((f) => (f.t += dt) < 0.35);
    },
    draw(c) {
      // Board fills the screen with a slim margin; text scales with the board
      const bx = W * 0.02, by = H * 0.03, bw = W * 0.96, bh = H * 0.94, sc = bh / (H * 0.66);
      const fitPitch = (txt, want, maxW) => { let cols = -1; for (const ch of txt) cols += ((DOT5[ch] || DOT5[" "])[0].length + 1); return Math.min(want, maxW / Math.max(1, cols)); };
      const g = c.createLinearGradient(0, 0, 0, H); g.addColorStop(0, "#01030a"); g.addColorStop(0.6, "#081332"); g.addColorStop(1, "#0d1c45");
      c.fillStyle = g; c.fillRect(0, 0, W, H);
      c.save(); c.globalCompositeOperation = "lighter";
      for (const [sx, ex] of [[W * 0.02, W * 0.36], [W * 0.98, W * 0.64]]) {
        const gr = c.createLinearGradient(sx, 0, ex, H * 0.6);
        gr.addColorStop(0, `rgba(150,200,255,${0.14 + this.pop * 0.14})`); gr.addColorStop(1, "rgba(150,200,255,0)");
        c.fillStyle = gr; c.beginPath(); c.moveTo(sx - W * 0.01, -5); c.lineTo(sx + W * 0.01, -5); c.lineTo(ex + W * 0.13, H * 0.95); c.lineTo(ex - W * 0.13, H * 0.95); c.closePath(); c.fill();
      }
      for (const p of this.crowd) { c.fillStyle = `rgba(${p.c},${p.a * (0.7 + 0.3 * Math.sin(this.time * 1.3 + p.ph))})`; c.beginPath(); c.arc(p.x * W, p.y * H, p.r * H * 2, 0, PI2); c.fill(); }
      for (const f of this.flashes) if (f.t > 0) spr(c, GLOW_W, f.x * W, f.y * H, H * 0.06, 1 - f.t / 0.35);
      c.restore();
      c.save(); c.shadowColor = `rgba(90,170,255,${0.3 + this.pop * 0.55})`; c.shadowBlur = H * 0.03 * (1 + this.pop); rr(c, bx, by, bw, bh, H * 0.018); c.fillStyle = "#04060c"; c.fill(); c.restore();
      const fg = c.createLinearGradient(bx, by, bx + bw, by + bh); fg.addColorStop(0, "#3a4766"); fg.addColorStop(0.5, "#9aa8c6"); fg.addColorStop(1, "#2a3450");
      c.strokeStyle = fg; c.lineWidth = H * 0.005; rr(c, bx, by, bw, bh, H * 0.018); c.stroke();
      {
        // Header matches the speed page's top bar (.hp-brand / .hp-live): same fonts, sizes and spacing
        const u = Math.min(W / 100, (H * 1.65) / 100), hy = by + bh * 0.085, hasLS = "letterSpacing" in c;
        const lfs = u * 1.05, r0 = u * 0.425;
        c.textBaseline = "middle";
        // Logo mark, then the "11Degrees" wordmark beside it (same sizes/gap as .hp-logo/.hp-word)
        const ls = u * 3.6, lx = bx + bw * 0.035, wh = u * 1.9;
        if (LOGO.complete && LOGO.naturalWidth) c.drawImage(LOGO, lx, hy - ls / 2, ls * LOGO.naturalWidth / LOGO.naturalHeight, ls);
        if (WORD.complete && WORD.naturalWidth) c.drawImage(WORD, lx + ls + u * 1.1, hy - wh / 2, wh * WORD.naturalWidth / WORD.naturalHeight, wh);
        c.font = `500 ${lfs}px ${MONO}`; c.fillStyle = "#c7d3f2"; c.textAlign = "right";
        if (hasLS) c.letterSpacing = `${lfs * 0.14}px`;
        const rx = bx + bw * 0.965, lw = c.measureText("LIVE").width;
        c.fillText("LIVE", rx, hy);
        if (hasLS) c.letterSpacing = "0px";
        const dx = rx - lw - u * 0.8 - r0, k = Math.min(1, ((this.time % 2) / 2) / 0.7);
        c.fillStyle = `rgba(62,224,143,${0.6 * (1 - k)})`; c.beginPath(); c.arc(dx, hy, r0 + k * u * 1.1, 0, PI2); c.fill();
        c.fillStyle = "#3ee08f"; c.beginPath(); c.arc(dx, hy, r0, 0, PI2); c.fill();
        c.textBaseline = "alphabetic";
      }
      c.fillStyle = "rgba(140,170,230,.18)";
      c.fillRect(bx + bw * 0.03, by + bh * 0.15, bw * 0.94, 1); c.fillRect(bx + bw * 0.03, by + bh * 0.6, bw * 0.94, 1); c.fillRect(bx + bw * 0.5, by + bh * 0.64, 1, bh * 0.19);
      const pct = pctText(relPct(this.fT, this.fS)) + "%";
      if (pct !== this.prev.c) { if (this.prev.c !== undefined) this.rev.c = 0; this.prev.c = pct; }
      T(c, "RELIABILITY", bx + bw / 2, by + bh * 0.235, H * 0.02 * sc, MONO, 700, "#d9b65a", "center", "5px");
      dotText(c, pct, bx + bw / 2, by + bh * 0.28, fitPitch(pct, bh * 0.034, bw * 0.9), "#ffd76a", "center", this.rev.c);
      const sa = fmtInt(Math.round(this.dT)), sb = fmtInt(Math.round(this.dS));
      if (sa !== this.prev.a) { if (this.prev.a !== undefined) this.rev.a = Math.min(this.rev.a, 0.45); this.prev.a = sa; }
      if (sb !== this.prev.b) { if (this.prev.b !== undefined) this.rev.b = Math.min(this.rev.b, 0.45); this.prev.b = sb; }
      const lx = bx + bw * 0.27, rx = bx + bw * 0.73;
      T(c, "TOTAL EVENTS", lx, by + bh * 0.675, H * 0.02 * sc, MONO, 700, "#8fa6d6", "center", "3px");
      dotText(c, sa, lx, by + bh * 0.705, fitPitch(sa, bh * 0.019, bw * 0.42), "#e8eefc", "center", this.rev.a);
      T(c, "SUCCESSFUL EVENTS", rx, by + bh * 0.675, H * 0.02 * sc, MONO, 700, "#7fe6b5", "center", "3px");
      dotText(c, sb, rx, by + bh * 0.705, fitPitch(sb, bh * 0.019, bw * 0.42), "#5ee0a0", "center", this.rev.b);
      c.save(); rr(c, bx + bw * 0.03, by + bh * 0.865, bw * 0.94, bh * 0.085, H * 0.008); c.clip();
      c.fillStyle = "rgba(255,215,106,.06)"; c.fillRect(bx, by + bh * 0.86, bw, bh * 0.1);
      this.drawMatrix(c, bx + bw * 0.03, by + bh * 0.865, bw * 0.94, bh * 0.085);
      c.restore();
      for (const f of this.floats) {
        const k = f.t / 1.2, px = f.k === "a" ? lx : rx;
        c.globalAlpha = Math.max(0, 1 - k);
        T(c, f.s, px, by + bh * 0.64 - k * H * 0.06 * sc, H * 0.024 * sc, MONO, 700, f.col, "center", "2px");
      }
      c.globalAlpha = 1;
    },
  };

  /* ================================================================== */
  /* Controller + HUD                                                    */
  /* ================================================================== */
  let stage = null, cv = null, ctx = null, hud = {};
  let scene = Race, mode = "speed", state = "attract", active = false;
  let timers = [], lampsAt = 0, numAnim = 0, teleAt = 0, teleLast = "", last = 0, built = false;

  function later(fn, ms) { timers.push(setTimeout(fn, ms)); }
  function clearTimers() { timers.forEach(clearTimeout); timers = []; }
  function setState(s) { state = s; if (stage) stage.dataset.state = s; }

  function buildDom(el) {
    stage = el;
    stage.innerHTML = `
      <canvas class="hp-cv" aria-hidden="true"></canvas>
      <div class="hp-hud">
        <div class="hp-top"><span class="hp-brand"><img class="hp-logo" src="./static/logo-mark.png" alt=""><img class="hp-word" src="./static/logo-word.png" alt="11Degrees"></span><span class="hp-live"><i></i><span class="hp-dock">LIVE</span></span></div>
        <div class="hp-tele"></div>
        <div class="hp-block hp-cta">
          <div class="hp-cta-title">Can your home beat a <em>blink</em>?</div>
          <div class="hp-cta-line"><span class="hp-arr"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14M6 13l6 6 6-6"/></svg></span>Press any spot on the dock</div>
        </div>
        <div class="hp-block hp-msg"><div class="hp-msg-title"></div><div class="hp-msg-line"><div class="hp-msg-sub"></div><div class="hp-bar"><i></i></div></div></div>
        <div class="hp-block hp-res">
          <div class="hp-tag"></div>
          <div class="hp-num"><span class="hp-num-v">0</span><small>ms</small></div>
          <div class="hp-head"></div>
          <div class="hp-vs"></div>
        </div>
      </div>`;
    cv = stage.querySelector(".hp-cv");
    ctx = cv.getContext("2d");
    const q = (s) => stage.querySelector(s);
    hud = { dock: q(".hp-dock"), tele: q(".hp-tele"), msgT: q(".hp-msg-title"), msgS: q(".hp-msg-sub"), tag: q(".hp-tag"), num: q(".hp-num-v"), head: q(".hp-head"), vs: q(".hp-vs") };
    if (window.ResizeObserver) new ResizeObserver(resize).observe(stage);
    window.addEventListener("resize", resize);
  }

  function resize() {
    if (!stage) return;
    const r = stage.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return;
    const dpr = Math.min(MAX_DPR, window.devicePixelRatio || 1);
    if (Math.abs(r.width - W) < 1 && Math.abs(r.height - H) < 1 && dpr === DPR && built) return;
    DPR = dpr; W = r.width; H = r.height;
    cv.width = Math.round(W * DPR); cv.height = Math.round(H * DPR);
    if (built && scene.resize) scene.resize();
  }

  function countUp(to, fmt, dur) {
    cancelAnimationFrame(numAnim);
    if (RM) { hud.num.textContent = fmt(to, true); return; }
    const t0 = performance.now();
    const step = (now) => {
      const p = Math.min(1, Math.max(0, (now - t0) / dur));   // rAF time can precede t0: never count below 0
      hud.num.textContent = fmt(to * easeOut(p), p >= 1);
      if (p < 1) numAnim = requestAnimationFrame(step);
    };
    numAnim = requestAnimationFrame(step);
  }

  function frame(now) {
    requestAnimationFrame(frame);
    const dt = Math.min(0.05, (now - (last || now)) / 1000);
    last = now;
    if (!active || document.hidden || !built) return;
    G.time += dt;
    scene.update(dt);
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.globalAlpha = 1; ctx.globalCompositeOperation = "source-over";
    scene.draw(ctx);
    if (G.flash > 0) { ctx.fillStyle = `rgba(235,245,255,${G.flash})`; ctx.fillRect(0, 0, W, H); G.flash = Math.max(0, G.flash - dt * 2.2); }
    if (G.fade > 0) { ctx.fillStyle = `rgba(0,0,0,${G.fade})`; ctx.fillRect(0, 0, W, H); G.fade = Math.max(0, G.fade - dt * 2.4); }
    if (now - teleAt > 100) {
      teleAt = now;
      const html = scene.tele().map(([k, v, cls]) => `<div><span>${k}</span><b class="${cls || ""}">${v}</b></div>`).join("");
      if (html !== teleLast) { hud.tele.innerHTML = html; teleLast = html; }
    }
  }

  /* ---------------------------- public API --------------------------- */
  const api = {
    init(el) {
      if (!el || built) return;
      buildDom(el);
      resize();
      Race.enter(); Board.enter();
      built = true;
      api.setStation("speed", "");
      requestAnimationFrame(frame);
    },

    // mode: "speed" | "reliability" (same values app.js sends to the backend)
    setStation(newMode, dockName) {
      if (!built) return;
      clearTimers();
      mode = newMode === "reliability" ? "reliability" : "speed";
      scene = mode === "reliability" ? Board : Race;
      scene.enter();
      Board.dockName = dockName || "";
      stage.classList.toggle("hp-own", mode === "reliability");
      hud.dock.textContent = "LIVE";
      teleLast = ""; hud.tele.innerHTML = "";
      G.fade = 1;
      setState(mode === "reliability" ? "rel" : "attract");
    },

    setActive(on) { active = !!on; if (active) resize(); },

    attract() {
      if (!built) return;
      clearTimers();
      if (mode === "speed") { setState("attract"); Race.attract(); }
    },

    touchStart() {
      if (!built || mode !== "speed") return;
      clearTimers();
      setState("measuring");
      hud.msgT.textContent = "Measuring Your Press";
      hud.msgS.textContent = "Your Home is being timed.";
      lampsAt = performance.now();
      Race.press();
    },

    // Returns how many ms after now the last of the three cars crosses the finish line
    // (app.js holds the result for a fixed time after that before returning to attract).
    speedResult(ms) {
      if (!built || mode !== "speed") return 0;
      ms = Math.max(0, Number(ms) || 0);
      if (state !== "measuring") api.touchStart();     // result without touch_start (e.g. /api/simulate)
      clearTimers();
      const wait = Math.max(0, MIN_LIGHTS_MS - (performance.now() - lampsAt));
      const reveal = raceRevealMs(ms);
      later(() => {
        setState("pending");
        const delay = Race.result(ms), c = speedCopy(ms);
        hud.tag.textContent = c.tag; hud.vs.innerHTML = c.vs; hud.head.textContent = c.h; hud.num.textContent = "0";
        later(() => { setState("result"); countUp(ms, (v, end) => (end ? fmtMs(ms) : fmtMs(v)), ms < 10 ? 500 : 900); }, delay);
      }, wait);
      return wait + Math.max(reveal, raceAllFinishedMs(ms));
    },

    // Silent re-arm: no failure wording and no "press again" prompt, straight back to the grid
    touchTimeout() {
      if (!built || mode !== "speed") return;
      api.attract();
    },

    // metrics: the backend's reliability payload {total_events, success_events, ...}
    reliability(metrics, opts) {
      if (!built || mode !== "reliability" || !metrics) return;
      const animate = !(opts && opts.initial);
      Board.setCounts(metrics.total_events, metrics.success_events, animate);
    },

    setSound(on) { AU.on = !!on; if (on) AU.unlock(); },

    isReady() { return built; },
  };

  window.HomePulseScenes = api;
})();

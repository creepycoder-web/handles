// The camera run: live picture, skeleton and ball box drawn over it, the HUD, the voice. Port of RunScreen.kt.
import { BONES } from '../core/body.js';
import { DrillRunEngine, Phase } from '../core/engine.js';
import { STEP_LABEL, isGame, isTwoBall } from '../core/model.js';
import { remaining } from '../core/game.js';
import { tr, tName } from '../core/i18n.js';
import { h, moveStrip, setStripCurrent } from './dom.js';
import { loadModels, openCamera, closeCamera, Pipeline } from './vision.js';
import { Voice } from './voice.js';
import { store } from './store.js';

const COL = { kraft: '#C9A37A', clean: '#3DDC97', fault: '#FFB020', live: '#E8362B', unseen: '#8A8F98', paper: '#F3EFE6' };

export function runScreen(root, drill, { onDone, onExit }) {
  Voice.unlock();
  const game = isGame(drill);
  const voice = new Voice(store.voice);
  let facing = store.camera || 'environment';
  let stream = null, engine = null, pipe = null, alive = true, vfcId = 0, rafId = 0, wake = null, t0 = 0, doneAt = -1, saved = false;

  // ---- DOM
  const video = h('video', { playsinline: true, muted: true, autoplay: true });
  const overlay = h('canvas.overlay');
  const view = h('div.view', video, overlay);
  const tlName = h('small');
  const tlMove = h('b');
  const strip = drill.pattern.length > 1 && !game ? moveStrip(drill.pattern, { unit: 12, bar: 20, current: 0 }) : null;
  const tl = h('div.tl.scrim', tlName, tlMove, strip);
  const finishBtn = h('button', { on: { click: () => finish() } }, tr('EXIT'));
  const voiceBtn = h('button', { 'aria-pressed': String(voice.enabled), on: { click: () => toggleVoice() } }, voice.enabled ? tr('VOICE ON') : tr('VOICE OFF'));
  const flipBtn = h('button', { on: { click: () => flip() } }, tr('FLIP'));
  const tr_ = h('div.tr', finishBtn, voiceBtn, flipBtn);
  const countLabel = h('small');
  const countNum = h('b');
  const countOf = h('span');
  const count = h('div.count.scrim', { hidden: true }, countLabel, h('div', countNum, countOf));
  const centre = h('div.centre.scrim', { hidden: true });
  const countdown = h('div.countdown', { hidden: true, 'aria-live': 'assertive' });
  const dots = h('div.dots');
  const counts = h('div.counts');
  const alert = h('div.alert', { hidden: true });
  const lock = h('div.lock', h('i'), h('span'), h('small'));
  const bl = h('div.bl.scrim', dots, counts, alert, lock);
  const hud = h('div.hud', tl, tr_, count, centre, countdown, bl);
  const loadMsg = h('div.caps', { style: 'font-size:26px;font-weight:700' }, tr('Loading the camera…'));
  const loadSub = h('p.small', tr('The first time takes a moment: about 30 MB of models.'));
  const load = h('div.load', h('div', loadMsg, loadSub, h('div.bar', h('i'))));
  const screen = h('div.run', view, hud, load);
  root.append(screen);
  hud.hidden = true;

  const showError = (title, body) => {
    load.replaceChildren(h('div', h('div.caps', { style: 'font-size:28px;font-weight:800' }, title), h('p.lead', body),
      h('button.btn.secondary', { style: 'margin-top:18px', on: { click: () => onExit() } }, tr('Back'))));
    load.hidden = false;
  };

  function toggleVoice() {
    voice.enabled = !voice.enabled;
    if (!voice.enabled) voice.stop();
    store.voice = voice.enabled;
    voiceBtn.textContent = voice.enabled ? tr('VOICE ON') : tr('VOICE OFF');
    voiceBtn.setAttribute('aria-pressed', String(voice.enabled));
  }

  async function startCamera() {
    closeCamera(stream);
    stream = await openCamera(video, facing);
    video.style.transform = facing === 'user' ? 'scaleX(-1)' : '';
  }
  async function flip() {
    facing = facing === 'user' ? 'environment' : 'user';
    store.camera = facing;
    try {
      await startCamera();
    } catch (e) {
      console.warn(e);
    }
  }

  function makeEngine() {
    engine = new DrillRunEngine(drill, {
      calibration: store.calibration,
      bodyOnly: false,
      emitCue: (c) => voice.say(c),
      onCalibrated: (c) => { store.calibration = c; },
    });
  }

  // ---- start
  (async () => {
    try {
      const [m] = await Promise.all([
        loadModels((s) => { loadSub.textContent = s === 'ball' ? tr('Loading the ball finder…') : s === 'pose' ? tr('Loading the body tracker…') : loadSub.textContent; }),
        startCamera(),
      ]);
      if (!alive) return;
      pipe = new Pipeline(m);
      makeEngine();
      load.hidden = true;
      hud.hidden = false;
      t0 = performance.now();
      try { wake = await navigator.wakeLock?.request('screen'); } catch (e) { /* not allowed: the screen may dim */ }
      loop();
    } catch (e) {
      console.error(e);
      if (!alive) return;
      const name = e && (e.code || e.name);
      if (name === 'insecure') showError(tr('Needs a secure link'), tr('The camera only works on an https:// address. Open the link you were sent, not a copy of the files.'));
      else if (name === 'NotAllowedError' || name === 'SecurityError') showError(tr('Camera blocked'), tr('Allow the camera for this site: tap aA in the address bar, then Website Settings, then Camera: Allow. Then come back and start again.'));
      else if (name === 'NotFoundError' || name === 'OverconstrainedError' || name === 'nocamera') showError(tr('No camera found'), tr('This device has no camera the browser can use.'));
      else showError(tr('Something went wrong'), tr('Could not start the camera models. Close other apps, reload the page and try again.'));
    }
  })();

  function loop() {
    const step = () => {
      if (!alive) return;
      tick();
      if (video.requestVideoFrameCallback) vfcId = video.requestVideoFrameCallback(step);
      else rafId = requestAnimationFrame(step);
    };
    if (video.requestVideoFrameCallback) vfcId = video.requestVideoFrameCallback(step);
    else rafId = requestAnimationFrame(step);
  }

  let lastVideoTime = -1;
  function tick() {
    if (!video.videoWidth || video.readyState < 2) return;
    if (video.currentTime === lastVideoTime && !video.requestVideoFrameCallback) return;
    lastVideoTime = video.currentTime;
    const t = Math.round(performance.now() - t0);
    let f;
    try {
      f = pipe.process(video, t);
    } catch (e) {
      console.error(e);
      return;
    }
    const st = engine.onFrame(f);
    draw(st);
    hudUpdate(st);
    if (st.phase === Phase.DONE) {
      if (doneAt < 0) doneAt = t;
      else if (t - doneAt > 1500) save();
    }
  }

  function save() {
    if (saved) return;
    saved = true;
    const s = engine.summary();
    // A set with nothing in it (no reps seen, no targets) isn't history worth keeping.
    if (s.clean + s.fault + s.unseen > 0) store.addAttempt(drill.id, s);
    stop();
    onDone(s);
  }

  function finish() {
    if (!engine) return onExit();
    const t = Math.round(performance.now() - t0);
    if (engine.phase === Phase.RUNNING || engine.phase === Phase.DONE) {
      if (engine.stop(t)) return save();
    }
    stop();
    onExit();
  }

  function stop() {
    alive = false;
    voice.stop();
    if (vfcId && video.cancelVideoFrameCallback) video.cancelVideoFrameCallback(vfcId);
    cancelAnimationFrame(rafId);
    closeCamera(stream);
    stream = null;
    if (wake) wake.release().catch(() => {});
    wake = null;
  }

  // ---- drawing
  const g = overlay.getContext('2d');
  function draw(st) {
    const f = st.frame;
    const r = overlay.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = Math.round(r.width * dpr), H = Math.round(r.height * dpr);
    if (overlay.width !== W || overlay.height !== H) {
      overlay.width = W;
      overlay.height = H;
    }
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, r.width, r.height);
    if (!f) return;
    const aspect = f.aspect;
    const dispH = Math.min(r.height, r.width / aspect), dispW = dispH * aspect;
    const left = (r.width - dispW) / 2, top = (r.height - dispH) / 2;
    const mirrored = facing === 'user';
    const map = (x, y) => [mirrored ? left + dispW - x * dispH : left + x * dispH, top + y * dispH];
    const b = f.body;
    if (b && b.valid) {
      g.strokeStyle = 'rgba(255,255,255,0.75)';
      g.lineWidth = 3;
      g.lineCap = 'round';
      for (const [i, j] of BONES) {
        const p = b.get(i), q = b.get(j);
        if (!p || !q || p.v < 0.3 || q.v < 0.3) continue;
        const [ax, ay] = map(p.x, p.y), [bx, by] = map(q.x, q.y);
        g.beginPath();
        g.moveTo(ax, ay);
        g.lineTo(bx, by);
        g.stroke();
      }
      const ky = top + b.kneeY * dispH;
      g.save();
      g.strokeStyle = 'rgba(201,163,122,0.8)';
      g.lineWidth = 2;
      g.setLineDash([14, 10]);
      g.beginPath();
      g.moveTo(left, ky);
      g.lineTo(left + dispW, ky);
      g.stroke();
      g.restore();
    }
    const gm = st.game;
    if (gm) {
      if (gm.target) {
        const [ax, ay] = map(gm.target.rect.left, gm.target.rect.top), [bx, by] = map(gm.target.rect.right, gm.target.rect.bottom);
        targetBox(Math.min(ax, bx), Math.min(ay, by), Math.abs(bx - ax), Math.abs(by - ay), gm.target, f.t);
      }
      for (const p of gm.popups) {
        const age = Math.max(0, f.t - p.t);
        const fade = Math.min(1, Math.max(0, 1 - age / 900));
        const [x, y] = map(p.x, p.y);
        g.save();
        g.globalAlpha = fade;
        g.fillStyle = p.good ? COL.clean : COL.fault;
        g.font = '800 30px "Barlow Condensed", sans-serif';
        g.textAlign = 'center';
        g.fillText(p.text, x, y - 8 - age * 0.12);
        g.restore();
      }
    }
    for (const bx of st.boxes) {
      const [x, y] = map(bx.x, bx.y);
      ballBox(x, y, bx.r * dispH, bx.locked);
    }
  }

  function ballBox(cx, cy, rPx, locked) {
    const half = Math.max(16, rPx * 1.4);
    const color = locked ? COL.clean : COL.kraft;
    const l = cx - half, t = cy - half, s = 2 * half;
    g.save();
    g.globalAlpha = 0.1;
    g.fillStyle = color;
    g.fillRect(l, t, s, s);
    g.globalAlpha = locked ? 0.85 : 0.45;
    g.strokeStyle = color;
    g.lineWidth = 1.5;
    g.strokeRect(l, t, s, s);
    g.globalAlpha = 1;
    g.lineWidth = 4;
    g.lineCap = 'round';
    const arm = half * 0.5;
    for (const [x, y, dx, dy] of [[l, t, 1, 1], [l + s, t, -1, 1], [l, t + s, 1, -1], [l + s, t + s, -1, -1]]) {
      g.beginPath();
      g.moveTo(x + dx * arm, y);
      g.lineTo(x, y);
      g.lineTo(x, y + dy * arm);
      g.stroke();
    }
    const label = locked ? tr('BALL') : tr('BALL …');
    g.font = '800 11px "Barlow Condensed", sans-serif';
    const w = g.measureText(label).width + 10;
    g.fillStyle = color;
    g.fillRect(l, t - 18, w, 15);
    g.fillStyle = '#000';
    g.fillText(label, l + 5, t - 6);
    g.restore();
  }

  function targetBox(x, y, w, hgt, tg, t) {
    const color = tg.kind === 'BALL' ? COL.live : tg.ready ? COL.clean : COL.unseen;
    g.save();
    g.globalAlpha = tg.ready ? 0.18 + 0.1 * Math.sin(t / 120) : 0.12;
    g.fillStyle = color;
    g.fillRect(x, y, w, hgt);
    g.globalAlpha = 1;
    g.strokeStyle = color;
    g.lineWidth = 2;
    g.strokeRect(x, y, w, hgt);
    g.lineWidth = 6;
    g.lineCap = 'round';
    const arm = Math.min(w, hgt) * 0.3;
    for (const [cx, cy, dx, dy] of [[x, y, 1, 1], [x + w, y, -1, 1], [x, y + hgt, 1, -1], [x + w, y + hgt, -1, -1]]) {
      g.beginPath();
      g.moveTo(cx + dx * arm, cy);
      g.lineTo(cx, cy);
      g.lineTo(cx, cy + dy * arm);
      g.stroke();
    }
    const word = tg.kind === 'BALL' ? tr('BALL HERE') : tg.ready ? tr('TAP') : tr('WAIT');
    g.fillStyle = '#fff';
    g.font = '800 16px "Barlow Condensed", sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(word, x + w / 2, y + hgt / 2);
    g.fillStyle = 'rgba(0,0,0,0.4)';
    g.fillRect(x, y + hgt + 5, w, 5);
    g.fillStyle = color;
    g.fillRect(x, y + hgt + 5, w * remaining(tg, t), 5);
    g.restore();
  }

  // ---- HUD
  let lastKey = '';
  function hudUpdate(st) {
    const running = st.phase === Phase.RUNNING || st.phase === Phase.DONE;
    const showNext = running && !st.game && drill.pattern.length > 0;
    const i = Math.min(Math.max(st.nextStep, 0), drill.pattern.length - 1);
    const left = Math.max(0, drill.target.value * 1000 - st.elapsedMs) / 1000;
    const fmt = (sec) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
    const key = [st.phase, st.message, st.countdown, st.nextStep, st.clean, st.fault, st.unseen, st.lastFault && st.lastFault.name, Math.floor(left),
      st.game && [st.game.score, st.game.hits, st.game.misses, st.game.combo, st.game.dribbles, st.game.alert].join(','), Math.round(st.lockRate * 20), Math.round(st.fps), st.bodyOnly].join('|');
    if (key === lastKey) return;
    lastKey = key;

    tlName.textContent = tName(drill) + (showNext && drill.pattern.length > 1 ? `  ·  ${tr('NEXT')}` : '');
    tlMove.textContent = showNext ? tr(STEP_LABEL[drill.pattern[i]]) : '';
    tlMove.hidden = !showNext;
    if (strip) {
      strip.hidden = !showNext;
      setStripCurrent(strip, i);
    }
    finishBtn.textContent = st.phase === Phase.RUNNING ? tr('FINISH') : tr('EXIT');
    flipBtn.hidden = running;

    count.hidden = !(st.game || running);
    if (st.game) {
      countLabel.textContent = tr('SCORE');
      countNum.textContent = String(st.game.score);
      countOf.textContent = ` ${fmt(left)}`;
    } else if (drill.target.type === 'REPS') {
      countLabel.textContent = tr('REPS');
      countNum.textContent = String(st.clean + st.fault);
      countOf.textContent = `/${drill.target.value}`;
    } else {
      countLabel.textContent = tr('TIME');
      countNum.textContent = fmt(left);
      countOf.textContent = '';
    }

    let c = null, sub = null;
    if (st.phase === Phase.FRAMING || st.phase === Phase.CALIB_TALL || st.phase === Phase.CALIB_STANCE) {
      c = st.message;
      if (st.phase === Phase.FRAMING && (st.issue === 'FEET' || st.issue === 'TOO_CLOSE' || st.issue === 'NO_BODY')) sub = tr('Prop the phone up at waist height, 2.5 to 3.5 m away.');
      if (st.phase === Phase.FRAMING && (st.issue === 'NO_BALL' || st.issue === 'NO_TWO_BALLS')) sub = tr("If it can't find the ball in a few seconds, it counts from your hands instead.");
    } else if (st.phase === Phase.DONE) c = tr('{0}. Saving…', st.message);
    centre.hidden = c == null;
    if (c != null) centre.replaceChildren(c, sub ? h('span.small', sub) : '');
    countdown.hidden = st.phase !== Phase.COUNTDOWN;
    countdown.textContent = String(st.countdown);

    if (st.game) {
      dots.replaceChildren();
      counts.replaceChildren(...[h('span.c', `${tr('HITS')} ${st.game.hits}`), h('span.f', `${tr('MISS')} ${st.game.misses}`),
        st.game.combo >= 2 ? h('span', { style: `color:${COL.kraft}` }, tr('COMBO ×{0}', st.game.combo)) : null,
        h('span', { style: 'color:#B39878;font-size:16px' }, tr('{0} DRIBBLES', st.game.dribbles))].filter(Boolean));
      alert.hidden = !st.game.alert;
      alert.textContent = st.game.alert || '';
    } else if (running) {
      dots.replaceChildren(...st.reps.slice(-20).map((v) => h(`i.${v}`, { title: v })));
      counts.replaceChildren(...[h('span.c', `${tr('CLEAN')} ${st.clean}`), h('span.f', `${tr('FAULT')} ${st.fault}`), h('span.u', `${tr('UNSEEN')} ${st.unseen}`),
        st.lastFault ? h('span.lf', tr(st.lastFault.label)) : null].filter(Boolean));
      alert.hidden = true;
    } else {
      dots.replaceChildren();
      counts.replaceChildren();
      alert.hidden = true;
    }
    const twoBall = isTwoBall(drill);
    const bodyOnly = st.bodyOnly && !twoBall;
    const good = st.lockRate >= 0.6;
    lock.classList.toggle('ok', good);
    lock.children[0].hidden = bodyOnly;
    lock.children[1].textContent = bodyOnly ? '' : `${good ? tr('BALL LOCKED') : tr('FINDING BALL')}  ${Math.round(st.lockRate * 100)}%`;
    lock.children[2].textContent = [tr('{0} fps', Math.round(st.fps)), bodyOnly ? tr('body-only check') : null].filter(Boolean).join(' · ');
  }

  const onVis = () => {
    if (document.hidden && engine && engine.phase === Phase.RUNNING) finish();
  };
  document.addEventListener('visibilitychange', onVis);

  return () => {
    document.removeEventListener('visibilitychange', onVis);
    stop();
  };
}

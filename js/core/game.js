// Port of domain/game/TargetGame.kt: HomeCourt-style target games (HAND, HESI, SWITCH, ZONES).
import { Hand, L_SH, R_SH } from './body.js';
import { DribbleSegmenter } from './segmenter.js';
import { tr, english } from './i18n.js';

export const DRIBBLE_WINDOW_MS = 1500, POPUP_MS = 900, HALF = 0.3;
/** Where hand targets appear: [outward from the shoulder, down from the shoulder] in torso lengths. */
const HAND_SLOTS = [[0.9, 0], [0.8, -0.6], [1.0, 0.6], [0.35, -1.0], [0.6, 0.95]];

export const inside = (r, x, y, pad) => x >= r.left - pad && x <= r.right + pad && y >= r.top - pad && y <= r.bottom + pad;
const heightOf = (y, b) => {
  const span = b.floorY - b.kneeY;
  return span > 0.01 ? (b.floorY - y) / span : 0;
};
function clampRect(r, aspect) {
  const w = r.right - r.left, h = r.bottom - r.top;
  const l = Math.min(Math.max(r.left, 0), Math.max(0, aspect - w));
  const t = Math.min(Math.max(r.top, 0), Math.max(0, 1 - h));
  return { left: l, top: t, right: l + w, bottom: t + h };
}
function rng(seed) {
  let a = seed >>> 0 || 1;
  return (n) => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * n);
  };
}

/** Time left on a target, 1 → 0. */
export const remaining = (tg, t) => (!tg.ready ? 1 : Math.min(1, Math.max(0, 1 - (t - tg.readyT) / tg.lifetimeMs)));

export class TargetGame {
  constructor(spec, maxHeight, seed, cue) {
    this.spec = { dribbleHand: Hand.RIGHT, layout: 'CROSS', lifetimeMs: 3000, wide: false, ...spec };
    this.maxHeight = maxHeight;
    this.cue = cue;
    this.rnd = rng(seed);
    this.seg = new DribbleSegmenter();
    this.dribbles = 0;
    this.lastDribbleT = -1;
    this.lastHr = 0;
    this.target = null;
    this.nextId = 0;
    this.lastResolveT = -1;
    this.dribblesAtResolve = 0;
    this.score = 0;
    this.hits = 0;
    this.misses = 0;
    this.combo = 0;
    this.reactions = [];
    this.popups = [];
    this.alert = null;
    this.alertUntil = 0;
    this.lastSlot = -1;
    this.switchHand = this.spec.dribbleHand;
    this.lastZoneSide = 0;
    this.view = { score: 0, hits: 0, misses: 0, combo: 0, dribbles: 0, target: null, popups: [], alert: null };
  }

  onFrame(f, boxes) {
    const t = f.t;
    if (this.lastResolveT < 0) this.lastResolveT = t;
    const body = f.body && f.body.valid ? f.body : null;
    const ball = boxes[0];
    if (ball && body) {
      this.seg.fitTo(body.torso);
      const ev = this.seg.add({ t, x: ball.x, y: ball.y, r: ball.r });
      if (ev && ev.type === 'apex') this.lastHr = heightOf(ev.y, body);
      else if (ev && ev.type === 'bounce') {
        if (this.lastHr > this.maxHeight + 0.15) {
          this.flash(tr('Too high'), t);
          this.say('Lower', 'g_high');
        } else {
          this.dribbles++;
          this.lastDribbleT = t;
        }
      }
    } else if (!ball) this.seg.reset();
    if (body) this.step(t, body, boxes, f.aspect);
    while (this.popups.length && t - this.popups[0].t > POPUP_MS) this.popups.shift();
    if (this.alert && t > this.alertUntil) this.alert = null;
    this.view = { score: this.score, hits: this.hits, misses: this.misses, combo: this.combo, dribbles: this.dribbles, target: this.target, popups: [...this.popups], alert: this.alert };
  }

  result() {
    const n = this.reactions.length;
    return { score: this.score, hits: this.hits, misses: this.misses, dribbles: this.dribbles, avgReactionMs: n ? Math.trunc(this.reactions.reduce((a, b) => a + b, 0) / n) : null };
  }

  dribbling(t) { return this.lastDribbleT >= 0 && t - this.lastDribbleT <= DRIBBLE_WINDOW_MS; }

  step(t, body, boxes, aspect) {
    const tg = this.target;
    if (!tg) {
      const wait = t - this.lastResolveT;
      const spawnNow = this.spec.type === 'ZONES' ? wait >= 150 : wait >= 350 && (this.dribbles - this.dribblesAtResolve >= 2 || wait >= 1500);
      if (spawnNow) this.target = this.spawn(t, body, boxes, aspect);
      return;
    }
    let cur = tg;
    if (!cur.ready && (this.dribbles - cur.dribblesAtBirth >= 2 || t - cur.bornT >= 1200)) {
      cur = { ...cur, ready: true, readyT: t };
      this.target = cur;
      this.say('Go', 'g_go');
    }
    const T = body.torso;
    let hit;
    if (cur.kind === 'HAND') {
      const w = cur.hand ? body.wrist(cur.hand) : null;
      hit = !!w && w.v >= 0.4 && inside(cur.rect, w.x, w.y, 0.1 * T);
    } else hit = boxes.some((b) => inside(cur.rect, b.x, b.y, b.r));
    if (hit) {
      if (!cur.ready) return this.miss(t, cur, 'Too early');
      if (cur.kind === 'HAND' && !this.dribbling(t)) {
        this.flash(tr('Keep dribbling'), t);
        this.say('Keep dribbling', 'g_keep');
        return;
      }
      const reaction = t - cur.readyT;
      const speed = Math.min(50, Math.max(0, Math.round(50 * (1 - reaction / cur.lifetimeMs))));
      const pts = 50 + speed + 10 * Math.min(this.combo, 5);
      this.score += pts;
      this.hits++;
      this.combo++;
      this.reactions.push(reaction);
      this.popups.push({ x: (cur.rect.left + cur.rect.right) / 2, y: cur.rect.top, text: `+${pts}`, good: true, t });
      if (this.combo >= 3) this.say('Combo {0}', 'g_hit', this.combo);
      else this.say('Nice', 'g_hit');
      this.resolve(t);
      return;
    }
    if (cur.ready && t - cur.readyT > cur.lifetimeMs) return this.miss(t, cur, 'Miss');
    if (cur.kind === 'HAND' && this.lastDribbleT >= 0 && !this.dribbling(t)) {
      this.flash(tr('Keep dribbling'), t);
      this.say('Keep dribbling', 'g_keep');
    }
  }

  miss(t, tg, text) {
    this.misses++;
    this.combo = 0;
    this.popups.push({ x: (tg.rect.left + tg.rect.right) / 2, y: tg.rect.top, text: tr(text), good: false, t });
    this.say(text, 'g_miss');
    this.resolve(t);
  }
  resolve(t) {
    this.target = null;
    this.lastResolveT = t;
    this.dribblesAtResolve = this.dribbles;
  }
  say(en, key, ...args) { this.cue({ text: tr(en, ...args), key, urgent: false, en: english(en, ...args) }); }
  flash(text, t) {
    this.alert = text;
    this.alertUntil = t + 1200;
  }

  spawn(t, body, boxes, aspect) {
    const T = body.torso;
    const id = this.nextId++;
    const spec = this.spec;
    if (spec.type === 'ZONES') {
      const ballSide = boxes[0] ? Math.sign(boxes[0].x - body.midX) : 0;
      let side;
      if (spec.layout === 'CROSS') side = ballSide !== 0 ? -ballSide : this.lastZoneSide === 1 ? -1 : 1;
      else {
        const opts = [-1, 0, 1].filter((s) => s !== ballSide && s !== this.lastZoneSide);
        side = opts[this.rnd(opts.length)];
      }
      this.lastZoneSide = side;
      const out = spec.wide ? 0.9 : 0.5;
      const cx = side === -1 ? body.ankleMinX - out * T : side === 1 ? body.ankleMaxX + out * T : body.midX;
      const rect = clampRect({ left: cx - 0.4 * T, top: body.kneeY - 0.1 * T, right: cx + 0.4 * T, bottom: body.floorY + 0.15 * T }, aspect);
      return { id, rect, kind: 'BALL', hand: null, ready: true, bornT: t, readyT: t, lifetimeMs: spec.lifetimeMs, dribblesAtBirth: this.dribbles };
    }
    let hand;
    if (spec.type === 'SWITCH') {
      this.switchHand = this.switchHand === Hand.LEFT ? Hand.RIGHT : Hand.LEFT;
      hand = this.switchHand;
    } else hand = spec.dribbleHand === Hand.LEFT ? Hand.RIGHT : Hand.LEFT;
    const sh = body.get(hand === Hand.LEFT ? L_SH : R_SH) || body.shoulderMid;
    const out = Math.sign(sh.x - body.midX) || 1;
    const wrist = body.wrist(hand);
    let rect = null;
    for (let attempt = 0; attempt < HAND_SLOTS.length; attempt++) {
      let slot = this.rnd(HAND_SLOTS.length);
      if (slot === this.lastSlot) slot = (slot + 1) % HAND_SLOTS.length;
      const [dx, dy] = HAND_SLOTS[slot];
      const cx = sh.x + out * dx * T, cy = sh.y + dy * T;
      rect = clampRect({ left: cx - HALF * T, top: cy - HALF * T, right: cx + HALF * T, bottom: cy + HALF * T }, aspect);
      this.lastSlot = slot;
      if (!wrist || !inside(rect, wrist.x, wrist.y, 0.15 * T)) break;
    }
    return { id, rect, kind: 'HAND', hand, ready: spec.type !== 'HESI', bornT: t, readyT: t, lifetimeMs: spec.lifetimeMs, dribblesAtBirth: this.dribbles };
  }
}

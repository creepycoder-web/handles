// Port of domain/vision/Classifiers.kt and BodyDetectors.kt: camera frames into move tokens.
import { Hand, HANDS, handIndex } from './body.js';
import { BallTracker } from './tracker.js';
import { DribbleSegmenter } from './segmenter.js';
import { Move, Fault, token } from './model.js';

export const Tuning = Object.freeze({
  LOST_MS: 650, BEHIND_GAP_MS: 150, BEHIND_LOST_MS: 1300, BETWEEN_WRIST_DROP: 0.15, HAND_RADIUS: 0.7, INSIDE_ZONE: 0.35,
  NARROW_SPAN: 0.6, UNDER_BODY_BAND: 0.12, HANG_DWELL_MS: 300, HANG_MIN_HEIGHT: 1.3, HESI_MIN_MS: 450, HESI_RATIO: 1.7,
  SELL_LEAN: 0.15, SPIN_TIGHT: 1.3, WRIST_ABOVE_BALL: 0.35, PUSH_DIP: 0.12, PUSH_MAX_FALL_MS: 400, PUSH_GAP_MS: 150,
});

/** Which special moves a drill needs, and how low the ball must stay. */
export function configForDrill(drill) {
  const map = { HESI: Move.HESI, HANG: Move.HANG, SPIN: Move.SPIN, RETREAT: Move.RETREAT };
  return { enabled: new Set(drill.pattern.map((s) => map[s]).filter(Boolean)), maxHeight: drill.maxHeight != null ? drill.maxHeight : 1 };
}

const sign = Math.sign;

function heightRatio(y, b) {
  const span = b.floorY - b.kneeY;
  return span > 0.01 ? (b.floorY - y) / span : 0;
}

function medianLong(xs, def) {
  if (xs.length < 2) return def;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

/** Spots a spin: back to the camera (face hidden or shoulders swapped) and round again within maxMs. */
export class SpinDetector {
  constructor(maxMs = 1800) {
    this.maxMs = maxMs;
    this.spinning = false;
    this.start = 0;
    this.baseOrder = 0;
    this.awayFrames = 0;
    this.backFrames = 0;
    this.waitForFace = false;
  }
  update(t, b) {
    const away = !b.faceVisible || (this.baseOrder !== 0 && b.shoulderOrder !== 0 && b.shoulderOrder !== this.baseOrder);
    if (this.waitForFace) {
      if (!away) this.waitForFace = false;
      return false;
    }
    if (!this.spinning) {
      if (away) {
        this.awayFrames++;
        if (this.awayFrames >= 2) {
          this.spinning = true;
          this.start = t;
          this.backFrames = 0;
        }
      } else {
        this.awayFrames = 0;
        if (b.shoulderOrder !== 0) this.baseOrder = b.shoulderOrder;
      }
      return false;
    }
    if (!away) {
      this.backFrames++;
      if (this.backFrames >= 2) {
        this.spinning = false;
        this.awayFrames = 0;
        const d = t - this.start;
        return d >= 150 && d <= this.maxMs;
      }
    } else {
      this.backFrames = 0;
    }
    if (t - this.start > this.maxMs * 2) {
      this.spinning = false;
      this.awayFrames = 0;
      this.waitForFace = true;
    }
    return false;
  }
}

/** Spots a snatch-back: the body shrinks in frame quickly (a hop away from the camera). */
export class RetreatDetector {
  constructor(drop = 0.1, windowMs = 700) {
    this.drop = drop;
    this.windowMs = windowMs;
    this.hist = [];
    this.cooldownUntil = 0;
  }
  update(t, torso) {
    this.hist.push([t, torso]);
    while (this.hist.length && t - this.hist[0][0] > this.windowMs) this.hist.shift();
    if (t < this.cooldownUntil) return false;
    const peak = Math.max(...this.hist.map((h) => h[1]));
    if (torso < peak * (1 - this.drop)) {
      this.cooldownUntil = t + 1000;
      this.hist = [];
      return true;
    }
    return false;
  }
}

/** Body and ball stats over one dribble. */
class SegmentStats {
  constructor() {
    this.gapWristVis = [1, 1];
    this.gaps = [];
    this.path = [];
    this.wristLowest = [0, 0];
    this.reset();
  }
  reset() {
    this.frames = 0;
    this.eyesDown = 0;
    this.tall = 0;
    this.maxHip = 0;
    this.leanMax = -9;
    this.leanMin = 9;
    this.gapStart = -1;
    this.gapLastSeen = null;
    this.gapWristVis = [1, 1];
    this.gaps = [];
    this.bounce = null;
    this.lowest = null;
    this.path = [];
    this.wristLowest = [0, 0];
  }
  openGap(t, lastSeen) {
    if (this.gapStart >= 0) return;
    this.gapStart = t;
    this.gapLastSeen = lastSeen;
    this.gapWristVis = [1, 1];
  }
  duringGap(b) {
    for (const h of HANDS) {
      const w = b.wrist(h);
      this.gapWristVis[handIndex(h)] = Math.min(this.gapWristVis[handIndex(h)], w ? w.v : 0);
    }
  }
  resetAt(t) {
    const keep = this.gaps.filter((g) => gapBegan(g) >= t);
    const lo = this.lowest && this.lowest.t > t ? this.lowest : null;
    const since = this.path.filter((s) => s.t >= t);
    this.reset();
    this.gaps.push(...keep);
    this.lowest = lo;
    this.path.push(...since);
  }
  longestGapBefore(t) {
    let best = null;
    for (const g of this.gaps) if (g.endT <= t && (!best || gapMs(g) > gapMs(best))) best = g;
    return best;
  }
  addBody(b, cal) {
    this.frames++;
    if (cal.eyesDown(b)) this.eyesDown++;
    if (cal.standingTall(b)) this.tall++;
    this.maxHip = Math.max(this.maxHip, b.hipHeight);
    this.leanMax = Math.max(this.leanMax, b.lean);
    this.leanMin = Math.min(this.leanMin, b.lean);
    for (const h of HANDS) {
      const w = b.wrist(h);
      if (w && w.v >= 0.3) this.wristLowest[handIndex(h)] = Math.max(this.wristLowest[handIndex(h)], w.y);
    }
  }
  closeGap(t) {
    if (this.gapStart < 0) return;
    this.gaps.push({ lastSeen: this.gapLastSeen, startT: this.gapStart, endT: t, wristMinVis: [...this.gapWristVis] });
    this.gapStart = -1;
    this.gapLastSeen = null;
  }
  addBall(s) {
    this.path.push(s);
    if (!this.lowest || s.y > this.lowest.y) this.lowest = s;
  }
  get eyesFault() { return this.frames > 0 && this.eyesDown * 2 > this.frames; }
  get tallFault() { return this.frames > 0 && this.tall * 2 > this.frames; }
}
const gapBegan = (g) => (g.lastSeen ? g.lastSeen.t : g.startT);
const gapMs = (g) => g.endT - gapBegan(g);
const wristHidden = (g, h) => g.wristMinVis[handIndex(h)] < 0.5;

/** One ball, seen by the camera. Each dribble runs from one top (hand on the ball) to the next. */
export class SingleBallClassifier {
  constructor(cfg, cal) {
    this.cfg = cfg;
    this.cal = cal;
    this.tracker = new BallTracker(1);
    this.seg = new DribbleSegmenter();
    this.spin = new SpinDetector();
    this.retreat = new RetreatDetector();
    this.periods = [];
    this.acc = new SegmentStats();
    this.prev = null;
    this.lastSeenT = -1;
    this.lastSample = null;
    this.prevSample = null;
    this.spinWide = false;
    this.frameMs = 33;
    this.lastFrameT = -1;
    this.wrapGap = false;
    this.wasSpinning = false;
    this.balls = [];
  }
  get consecutiveMs() { return Math.max(40, 1.6 * this.frameMs); }

  onFrame(f) {
    const body = f.body && f.body.valid ? f.body : null;
    if (!body) return [];
    const t = f.t;
    if (this.lastFrameT >= 0 && t - this.lastFrameT >= 1 && t - this.lastFrameT <= 500) this.frameMs = 0.8 * this.frameMs + 0.2 * (t - this.lastFrameT);
    this.lastFrameT = t;
    const out = [];
    const tracked = this.tracker.update(t, f.balls, body);
    const sample = tracked.length ? tracked[0][1] : null;
    this.balls = sample ? [sample] : [];

    const spinDone = this.spin.update(t, body);
    if (this.cfg.enabled.has(Move.SPIN) && (this.spin.spinning || spinDone)) {
      if (!this.wasSpinning) {
        const r = this.flushTop(body, false);
        if (r) out.push(...r);
      }
      this.wasSpinning = true;
      const hip = body.hipMid;
      if (sample && hip && !body.faceVisible && Math.hypot(sample.x - hip.x, sample.y - hip.y) > Tuning.SPIN_TIGHT * body.torso) this.spinWide = true;
      if (spinDone) {
        out.push(token(Move.SPIN, t, null, this.spinWide ? [Fault.WIDE_SPIN] : []));
        this.spinWide = false;
      }
      this.resetChain();
      this.lastSeenT = t;
      return out;
    }
    this.wasSpinning = false;
    if (this.retreat.update(t, body.torso) && this.cfg.enabled.has(Move.RETREAT)) {
      const r = this.flushTop(body, true);
      if (r) out.push(...r);
      out.push(token(Move.RETREAT, t));
    }

    this.acc.addBody(body, this.cal);
    if (!sample) {
      this.acc.openGap(t, this.lastSample);
      this.acc.duringGap(body);
      const ls = this.lastSample;
      this.wrapGap = !!ls && this.nearHipsWide(ls, body) && this.headingAcross(this.baseline(ls), ls, body);
      const lostMs = this.wrapGap ? Tuning.BEHIND_LOST_MS : Tuning.LOST_MS;
      if (this.lastSeenT >= 0 && t - this.lastSeenT > lostMs && this.prev) {
        out.push(token(Move.UNKNOWN, t));
        this.resetChain();
      }
      return out;
    }
    const last = this.lastSample;
    const backFromWrap = this.wrapGap && !!last && !!this.prev;
    this.wrapGap = false;
    this.acc.closeGap(t);
    this.prevSample = this.lastSample;
    this.lastSample = sample;
    this.lastSeenT = t;
    this.acc.addBall(sample);
    if (backFromWrap && last) {
      const T = body.torso;
      const crossed = sign(sample.x - body.midX) !== sign(last.x - body.midX) && Math.abs(sample.x - last.x) > 0.5 * T;
      const p = this.prev;
      if (crossed && p && sample.y <= p.y + 0.3 * T && this.nearestHand(sample.x, sample.y, body) != null) {
        const top = this.seg.pendingTop();
        if (top && top.t > p.t) out.push(...this.onApex(top, body));
        out.push(...this.onApex({ type: 'apex', t, x: sample.x, y: sample.y, dwellMs: 0 }, body, true));
        this.seg.restartAtTop(sample);
        return out;
      }
    }
    this.seg.fitTo(body.torso);
    const ev = this.seg.add(sample);
    if (ev && ev.type === 'bounce') this.acc.bounce = ev;
    else if (ev && ev.type === 'apex') out.push(...this.onApex(ev, body));
    return out;
  }

  flushTop(body, restart) {
    const p = this.prev;
    if (!p) return null;
    const top = this.seg.pendingTop();
    if (!top || !(top.t > p.t)) return null;
    const out = this.onApex(top, body);
    if (restart && this.lastSample) this.seg.restartAtTop(this.lastSample);
    return out;
  }

  resetChain() {
    this.prev = null;
    this.seg.reset();
    this.acc.reset();
    this.lastSample = null;
    this.prevSample = null;
  }

  onApex(a, body, forced = false) {
    const cur = { t: a.t, x: a.x, y: a.y, hr: heightRatio(a.y, body), hand: this.nearestHand(a.x, a.y, body), dwellMs: a.dwellMs, forced };
    const p = this.prev;
    if (!forced && p && p.forced && a.t - p.t < 500 && Math.abs(a.x - p.x) < 0.5 * body.torso) {
      this.prev = { ...cur, t: p.t };
      return [];
    }
    this.prev = cur;
    const result = p ? this.classify(p, cur, body) : [];
    this.acc.resetAt(a.t);
    return result;
  }

  nearestHand(x, y, b) {
    let best = null, bestD = Infinity;
    for (const h of HANDS) {
      const w = b.wrist(h);
      if (!w || w.v < 0.3) continue;
      const d = Math.hypot(w.x - x, w.y - y);
      if (d < bestD) {
        bestD = d;
        best = h;
      }
    }
    return bestD <= Tuning.HAND_RADIUS * b.torso ? best : null;
  }

  nearHips(s, b) {
    const T = b.torso;
    return Math.abs(s.x - b.midX) < 0.9 * T && s.y > b.hipY - 0.1 * T && s.y < b.kneeY + 0.3 * T;
  }
  nearHipsWide(s, b) {
    const T = b.torso;
    return Math.abs(s.x - b.midX) < 1.1 * T && s.y > b.hipY - 0.3 * T && s.y < b.floorY - 0.15 * T;
  }
  baseline(s) { return this.acc.path.find((p) => p.t < s.t && s.t - p.t <= 220) || this.prevSample; }
  headingAcross(a, b, body) {
    if (!a) return false;
    const dx = b.x - a.x, dy = b.y - a.y;
    const inward = dx * (body.midX - a.x) > 0;
    return inward && Math.abs(dx) >= 1.5 * Math.max(dy, 0) && Math.abs(dx) >= 0.5 * Math.abs(dy);
  }

  roundTheBack(p, cur, body) {
    const mid = body.midX;
    const side = sign(p.x - mid);
    if (side === 0) return false;
    const pts = this.acc.path.filter((s) => s.t >= p.t && s.t <= cur.t);
    const highLine = (Math.min(p.y, cur.y) + body.floorY) / 2;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i];
      if (sign(a.x - mid) !== side || sign(b.x - mid) === side) continue;
      if (b.t - a.t <= this.consecutiveMs) {
        const f = (mid - a.x) / (b.x - a.x);
        return a.y + (b.y - a.y) * f < highLine;
      }
      return this.nearHipsWide(a, body) && this.headingAcross(this.baseline(a), a, body);
    }
    return false;
  }

  missedBottom(p, cur, body) {
    const pts = this.acc.path.filter((s) => s.t >= p.t && s.t <= cur.t);
    if (pts.length < 3) return null;
    let j = -1, deepest = -1;
    for (let i = 2; i < pts.length; i++) {
      if (pts[i].t - pts[i - 1].t <= this.consecutiveMs) continue;
      const depth = pts[i - 1].y + pts[i].y;
      if (depth > deepest) {
        deepest = depth;
        j = i;
      }
    }
    if (j < 2) return null;
    const T = body.torso;
    const top = Math.min(p.y, cur.y);
    const low = top + 0.25 * (body.floorY - top);
    const d = pts[j - 1], u = pts[j];
    let a = pts[0];
    for (let k = j - 2; k >= 0; k--) if (d.y - pts[k].y >= 0.28 * T) { a = pts[k]; break; }
    let e = pts[pts.length - 1];
    for (let k = j + 1; k < pts.length; k++) if (u.y - pts[k].y >= 0.28 * T) { e = pts[k]; break; }
    if (d.y < low || u.y < low || d.y - a.y < 0.11 * T) return null;
    const r = (d.r + u.r) / 2;
    const bt = Math.trunc((d.t + u.t) / 2);
    if (u.y - e.y > 0.11 * T) {
      const den = (d.x - a.x) * (e.y - u.y) - (d.y - a.y) * (e.x - u.x);
      if (Math.abs(den) > 1e-5) {
        const s = ((u.x - a.x) * (e.y - u.y) - (u.y - a.y) * (e.x - u.x)) / den;
        const x = a.x + s * (d.x - a.x);
        const y = a.y + s * (d.y - a.y);
        if (y >= Math.max(d.y, u.y) - 0.01 && y <= body.floorY + 0.5 * T) return { type: 'bounce', t: bt, x, y, r };
      }
    }
    const yb = Math.max(Math.max(d.y, u.y), body.floorY - r);
    const x = a.x + ((d.x - a.x) * (yb - a.y)) / (d.y - a.y);
    return { type: 'bounce', t: bt, x, y: yb, r };
  }

  underBody(bn, b) {
    const T = b.torso;
    return Math.abs(bn.y + bn.r - b.floorY) < Tuning.UNDER_BODY_BAND * T && bn.x >= b.ankleMinX - 0.1 * T && bn.x <= b.ankleMaxX + 0.1 * T;
  }

  classify(p, cur, body) {
    const T = body.torso;
    if (p.hand == null || cur.hand == null) return [token(Move.UNKNOWN, cur.t)];
    const period = cur.t - p.t;
    const bounce = this.missedBottom(p, cur, body) || this.acc.bounce;
    const gap = this.acc.longestGapBefore(cur.t);
    const gMs = gap ? gapMs(gap) : 0;
    const floorSeen = !!bounce && bounce.y + bounce.r >= body.floorY - 2 * Tuning.UNDER_BODY_BAND * T;
    let move;
    if (p.hand !== cur.hand) {
      const ls = gap ? gap.lastSeen : null;
      const wentBehind = (gap && gMs >= Tuning.BEHIND_GAP_MS && ls && this.nearHips(ls, body) && (wristHidden(gap, p.hand) || ls.y <= body.kneeY - 0.1 * T)) ||
        this.roundTheBack(p, cur, body);
      if (wentBehind) move = Move.BEHIND;
      else if (floorSeen && this.underBody(bounce, body)) move = Move.BETWEEN;
      else if (!floorSeen && this.acc.wristLowest[handIndex(p.hand)] > body.kneeY + Tuning.BETWEEN_WRIST_DROP * T) move = Move.BETWEEN;
      else move = Move.CROSS;
    } else {
      const bx = bounce ? bounce.x : this.acc.lowest ? this.acc.lowest.x : p.x;
      move = Math.abs(bx - body.midX) < Tuning.INSIDE_ZONE * T ? Move.INSIDE : Move.POUND;
    }

    const bodyFaults = this.acc.eyesFault ? [Fault.EYES_DOWN] : [];
    const hang = this.cfg.enabled.has(Move.HANG) && p.dwellMs >= Tuning.HANG_DWELL_MS && p.hr >= Tuning.HANG_MIN_HEIGHT;
    const beatMs = hang ? period - p.dwellMs : period;
    const hesi = this.cfg.enabled.has(Move.HESI) && beatMs >= Tuning.HESI_MIN_MS && beatMs >= Tuning.HESI_RATIO * medianLong(this.periods, 400);

    const moveFaults = new Set(bodyFaults);
    if (!hang && p.hr > this.cfg.maxHeight) moveFaults.add(Fault.TOO_HIGH);
    if (!hang && !hesi && this.acc.tallFault) moveFaults.add(Fault.STANDING_TALL);
    if (move === Move.CROSS && Math.abs(cur.x - p.x) < Tuning.NARROW_SPAN * T) moveFaults.add(Fault.NARROW);

    const inwardX = (bounce ? bounce.x : this.acc.lowest ? this.acc.lowest.x : p.x) - p.x;
    const lean = inwardX >= 0 ? this.acc.leanMax : -this.acc.leanMin;
    const sameHand = move === Move.POUND || move === Move.INSIDE;
    const sold = () => this.acc.maxHip >= this.cal.riseLevel();
    const out = [];
    if (hang && hesi && sameHand) {
      out.push(token(Move.HANG, p.t, p.hand, bodyFaults));
      out.push(token(Move.HESI, cur.t, p.hand, sold() ? bodyFaults : [...bodyFaults, Fault.NO_SELL]));
    } else if (hang) {
      out.push(token(Move.HANG, sameHand ? cur.t : p.t, p.hand, bodyFaults));
      if (!sameHand) out.push(token(move, cur.t, p.hand, moveFaults, period, lean));
    } else if (hesi) {
      out.push(token(Move.HESI, sameHand ? cur.t : p.t, p.hand, sold() ? bodyFaults : [...bodyFaults, Fault.NO_SELL]));
      if (!sameHand) out.push(token(move, cur.t, p.hand, moveFaults, period, lean));
    } else {
      out.push(token(move, cur.t, p.hand, moveFaults, period, lean));
      this.periods.push(period);
      while (this.periods.length > 5) this.periods.shift();
    }
    return out;
  }
}

/** Two balls at once: each ball's top paired with the other's to tell "together" from "alternate". */
export class TwoBallClassifier {
  constructor(cfg, cal) {
    this.cfg = cfg;
    this.cal = cal;
    this.tracker = new BallTracker(2);
    this.segs = new Map();
    this.lastBounce = new Map();
    this.lastInterval = new Map();
    this.lastHr = new Map();
    this.pending = null;
    this.frames = 0;
    this.eyes = 0;
    this.frameMs = 33;
    this.hist = new Map();
    this.lastFrameT = -1;
    this.balls = [];
  }
  onFrame(f) {
    const body = f.body && f.body.valid ? f.body : null;
    if (!body) return [];
    const t = f.t;
    if (this.lastFrameT >= 0 && t - this.lastFrameT >= 1 && t - this.lastFrameT <= 500) this.frameMs = 0.8 * this.frameMs + 0.2 * (t - this.lastFrameT);
    this.lastFrameT = t;
    const out = [];
    this.frames++;
    if (this.cal.eyesDown(body)) this.eyes++;
    const tracked = this.tracker.update(t, f.balls, body);
    this.balls = tracked.map((x) => x[1]).filter(Boolean);
    const live = new Set(tracked.map((x) => x[0]));
    const lost = [...this.lastBounce.keys()].filter((id) => !live.has(id));
    if (lost.length) {
      for (const id of lost) {
        this.lastBounce.delete(id);
        this.lastInterval.delete(id);
        this.lastHr.delete(id);
        this.segs.delete(id);
      }
      this.pending = null;
      out.push(token(Move.UNKNOWN, t));
    }
    for (const [id, s] of tracked) {
      if (!s) continue;
      if (!this.hist.has(id)) this.hist.set(id, []);
      const h = this.hist.get(id);
      h.push(s);
      while (h.length && s.t - h[0].t > 1000) h.shift();
      if (!this.segs.has(id)) this.segs.set(id, new DribbleSegmenter());
      const sg = this.segs.get(id);
      sg.fitTo(body.torso);
      const ev = sg.add(s);
      if (ev && ev.type === 'apex') {
        this.lastHr.set(id, heightRatio(ev.y, body));
        out.push(...this.onBounce(id, this.topTime(h, ev, body.torso)));
      }
    }
    const p = this.pending;
    if (p && t - p.t > this.window() + 3 * this.frameMs) {
      this.pending = null;
      out.push(...this.resolve(p));
    }
    return out;
  }
  topTime(h, a, torso) {
    const level = a.y + Math.max(0.067 * torso, 0.006);
    let up = null, down = null;
    for (let i = 1; i < h.length; i++) {
      const p = h[i - 1], q = h[i];
      if (q.t <= a.t && p.y > level && q.y <= level) up = p.t + ((q.t - p.t) * (p.y - level)) / (p.y - q.y);
      if (p.t >= a.t && down == null && p.y <= level && q.y > level) down = p.t + ((q.t - p.t) * (level - p.y)) / (q.y - p.y);
    }
    return up != null && down != null ? Math.trunc((up + down) / 2) : a.t;
  }
  beat() {
    const vals = [...this.lastInterval.values()];
    return vals.length === 1 ? vals[0] : medianLong(vals, 400);
  }
  window() { return Math.trunc(Math.min(Math.max(Math.max(60, 0.18 * this.beat()), 1.6 * this.frameMs), 0.35 * this.beat())); }
  onBounce(id, t) {
    const out = [];
    if (this.lastBounce.has(id)) this.lastInterval.set(id, t - this.lastBounce.get(id));
    this.lastBounce.set(id, t);
    const p = this.pending;
    if (p && p.id !== id && t - p.t <= this.window()) {
      this.pending = null;
      out.push(this.make(Move.TWO_TOGETHER, t, false));
      return out;
    }
    if (p) out.push(...this.resolve(p));
    let other = null;
    for (const [k, v] of this.lastBounce) if (k !== id) { other = v; break; }
    this.pending = { id, t, otherLast: other };
    return out;
  }
  resolve(p) {
    if (p.otherLast == null) return [];
    const own = this.lastInterval.get(p.id);
    if (own == null) return [];
    const phase = (p.t - p.otherLast) / own;
    if (phase >= 0.3 && phase <= 0.7) return [this.make(Move.TWO_ALT, p.t, false)];
    if (phase < 0.3) return [this.make(Move.TWO_TOGETHER, p.t, true)];
    return [this.make(Move.TWO_ALT, p.t, true)];
  }
  make(move, t, outOfSync) {
    const faults = new Set();
    if ([...this.lastHr.values()].some((v) => v > this.cfg.maxHeight)) faults.add(Fault.TOO_HIGH);
    if (this.frames > 0 && this.eyes * 2 > this.frames) faults.add(Fault.EYES_DOWN);
    if (outOfSync) faults.add(Fault.OUT_OF_SYNC);
    this.frames = 0;
    this.eyes = 0;
    return token(move, t, null, faults, this.beat());
  }
}

/** Finds pushes in one wrist's height: a quick drop then back up. */
class WristDips {
  constructor() { this.recent = []; this.falling = false; this.fallT = -1; this.topY = 0; this.bottomY = 0; this.bottomT = -1; }
  reset() { this.recent = []; this.falling = false; }
  add(t, y, min) {
    if (y == null) return null;
    this.recent.push([t, y]);
    while (t - this.recent[0][0] > Tuning.PUSH_MAX_FALL_MS) this.recent.shift();
    if (!this.falling) {
      const top = Math.min(...this.recent.map((r) => r[1]));
      if (y - top >= min) {
        this.falling = true;
        this.fallT = t;
        this.topY = top;
        this.bottomY = y;
        this.bottomT = t;
      }
      return null;
    }
    if (y >= this.bottomY) {
      this.bottomY = y;
      this.bottomT = t;
      if (t - this.fallT > Tuning.PUSH_MAX_FALL_MS) this.falling = false;
      return null;
    }
    if (this.bottomY - y >= min) {
      this.falling = false;
      this.recent = [[t, y]];
      return { t: this.bottomT, depth: this.bottomY - this.topY };
    }
    if (t - this.bottomT > Tuning.PUSH_MAX_FALL_MS) this.falling = false;
    return null;
  }
}

/** Fallback without the ball: a wrist that dips and comes back up is one dribble by that hand. */
export class BodyOnlyClassifier {
  constructor(cfg, cal) {
    this.cfg = cfg;
    this.cal = cal;
    this.wrists = [];
    this.dips = { LEFT: new WristDips(), RIGHT: new WristDips() };
    this.periods = [];
    this.spin = new SpinDetector();
    this.retreat = new RetreatDetector();
    this.acc = new SegmentStats();
    this.prevHand = null;
    this.prevPush = -1;
    this.balls = [];
  }
  onFrame(f) {
    const body = f.body && f.body.valid ? f.body : null;
    if (!body) return [];
    const t = f.t;
    const out = [];
    const spinDone = this.spin.update(t, body);
    if (this.spin.spinning || spinDone) {
      if (spinDone && this.cfg.enabled.has(Move.SPIN)) out.push(token(Move.SPIN, t, null, [], null, 0, true));
      this.dips.LEFT.reset();
      this.dips.RIGHT.reset();
      this.prevHand = null;
      this.prevPush = -1;
      this.acc.reset();
      return out;
    }
    if (this.retreat.update(t, body.torso) && this.cfg.enabled.has(Move.RETREAT)) out.push(token(Move.RETREAT, t, null, [], null, 0, true));
    this.acc.addBody(body, this.cal);
    const lwp = body.wrist(Hand.LEFT), rwp = body.wrist(Hand.RIGHT);
    const lw = lwp && lwp.v >= 0.3 ? lwp.y : null;
    const rw = rwp && rwp.v >= 0.3 ? rwp.y : null;
    this.wrists.push({ t, l: lw, r: rw });
    while (this.wrists.length && t - this.wrists[0].t > 1500) this.wrists.shift();
    const min = Tuning.PUSH_DIP * body.torso;
    const pushes = [];
    for (const h of HANDS) {
      const d = this.dips[h].add(t, h === Hand.LEFT ? lw : rw, min);
      if (d) pushes.push([h, d]);
    }
    if (!pushes.length) return out;
    let [hand, dip] = pushes[0];
    for (const [h, d] of pushes) if (d.depth > dip.depth) { hand = h; dip = d; }
    if (this.prevPush >= 0 && dip.t - this.prevPush < Tuning.PUSH_GAP_MS) return out;
    out.push(...this.resolvePush(dip.t, hand, body));
    return out;
  }
  resolvePush(t, hand, body) {
    const since = this.wrists.filter((w) => w.t >= this.prevPush && w.t <= t);
    const ys = since.map((w) => (hand === Hand.LEFT ? w.l : w.r)).filter((y) => y != null);
    const hr = ys.length ? heightRatio(Math.min(...ys), body) : 0;
    const p = this.prevHand, pT = this.prevPush;
    this.prevHand = hand;
    this.prevPush = t;
    const eyes = this.acc.eyesFault, tall = this.acc.tallFault, rose = this.acc.maxHip >= this.cal.riseLevel();
    this.acc.reset();
    if (p == null || pT < 0) return [];
    const period = t - pT;
    if (period > 2000) return [];
    const move = p === hand ? Move.POUND : Move.SWITCH;
    const bodyFaults = eyes ? [Fault.EYES_DOWN] : [];
    const faults = new Set(bodyFaults);
    if (hr > this.cfg.maxHeight + Tuning.WRIST_ABOVE_BALL) faults.add(Fault.TOO_HIGH);
    const slowBeat = (this.cfg.enabled.has(Move.HESI) || this.cfg.enabled.has(Move.HANG)) && period >= Tuning.HESI_MIN_MS && period >= Tuning.HESI_RATIO * medianLong(this.periods, 400);
    if (!slowBeat && tall) faults.add(Fault.STANDING_TALL);
    const out = [];
    if (slowBeat) {
      out.push(token(Move.HESI, t, p, rose ? bodyFaults : [...bodyFaults, Fault.NO_SELL], null, 0, true));
      if (move === Move.SWITCH) out.push(token(Move.SWITCH, t, p, faults, period, 0, true));
    } else {
      out.push(token(move, t, p, faults, period, 0, true));
      this.periods.push(period);
      while (this.periods.length > 5) this.periods.shift();
    }
    return out;
  }
}

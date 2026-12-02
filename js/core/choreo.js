// Port of domain/demo/Choreo.kt: each move of a pattern as a looping animation of one player.
// Demo space: x 0..1 across, y 0..1 down; a mirror (the player's right hand is on the right).
import { Hand } from './body.js';

export const P = (x, y) => ({ x, y });
const lerp = (a, b, f) => P(a.x + (b.x - a.x) * f, a.y + (b.y - a.y) * f);
const clamp01 = (v) => Math.min(1, Math.max(0, v));

export const DemoSpace = {
  BALL_R: 0.045, FLOOR: 0.905, get GROUND() { return this.FLOOR - this.BALL_R; }, TOP: 0.6, HAND_LOW: 0.635, HEAD_R: 0.052,
  HEAD: P(0.5, 0.155), NECK: P(0.5, 0.225),
  side: (h) => (h === Hand.RIGHT ? 1 : -1),
  shoulder: (h) => P(0.5 + DemoSpace.side(h) * 0.11, 0.27),
  hip: (h) => P(0.5 + DemoSpace.side(h) * 0.065, 0.52),
  foot: (h) => P(0.5 + DemoSpace.side(h) * 0.19, 0.895),
  guard: (h) => P(0.5 + DemoSpace.side(h) * 0.175, 0.43),
  out: (h, wide = 0.25) => P(0.5 + DemoSpace.side(h) * wide, DemoSpace.TOP),
  floorAt: (x) => P(x, DemoSpace.GROUND),
  onTop: (ball) => P(ball.x, Math.min(ball.y - DemoSpace.BALL_R - 0.004, DemoSpace.HAND_LOW)),
};

const RAMP_MS = 110;
const ease = (e, x) => (e === 'IN' ? x * x : e === 'OUT' ? 1 - (1 - x) * (1 - x) : e === 'SMOOTH' ? x * x * (3 - 2 * x) : x);
function pointAt(ks, f) {
  if (f <= ks[0].t) return ks[0].p;
  for (let i = 1; i < ks.length; i++) {
    const a = ks[i - 1], b = ks[i];
    if (f <= b.t) return lerp(a.p, b.p, ease(b.ease, b.t > a.t ? (f - a.t) / (b.t - a.t) : 1));
  }
  return ks[ks.length - 1].p;
}
const bump = (f, from, peak) => (f <= from ? 0 : f <= peak ? ease('SMOOTH', (f - from) / (peak - from)) : 1 - ease('SMOOTH', clamp01((f - peak) / (1 - peak))));
const hump = (f, a, b, c, d) => (f <= a || f >= d ? 0 : f < b ? ease('SMOOTH', (f - a) / (b - a)) : f <= c ? 1 : 1 - ease('SMOOTH', (f - c) / (d - c)));
const other = (h) => (h === Hand.RIGHT ? Hand.LEFT : Hand.RIGHT);
export function endHand(s, h) {
  if (s === 'CROSS' || s === 'BETWEEN' || s === 'BEHIND' || s === 'SPIN') return other(h);
  if (s === 'POUND_L') return Hand.LEFT;
  if (s === 'POUND_R') return Hand.RIGHT;
  return h;
}
const needs = (s) => (s === 'POUND_L' ? Hand.LEFT : s === 'POUND_R' ? Hand.RIGHT : null);
const key = (t, p, e = 'LINEAR', behind = false, between = false) => ({ t, p, ease: e, behind, between });

function makeBeat(o) {
  const b = { lean: () => 0, rise: () => 0, turn: () => 0, scale: () => 1, tap: null, keys2: null, ...o };
  b.path = Array.from({ length: 25 }, (_, i) => pointAt(b.keys, i / 24));
  b.ballAt = (ks, f) => {
    let i = ks.length - 1;
    for (let j = 1; j < ks.length; j++) if (ks[j].t >= f) { i = j; break; }
    return { at: pointAt(ks, f), behind: ks[i].behind, between: ks[i].between };
  };
  b.hold = (h, f) => {
    if (h === b.first && h === b.second) return 1;
    const ramp = RAMP_MS / b.dur;
    if (h === b.first) return f <= b.firstEnd ? 1 : 1 - clamp01((f - b.firstEnd) / ramp);
    if (h === b.second) return f < b.secondStart ? 0 : clamp01((f - b.secondStart) / ramp);
    return 0;
  };
  return b;
}

function beat(step, s, h, start, game, tap) {
  const o = other(h);
  const sd = DemoSpace.side(h);
  const reach = game && game.type === 'ZONES' && game.wide ? 0.33 : 0.25;
  const out = DemoSpace.out(h, reach);
  const low = DemoSpace.floorAt(out.x);
  const B = (dur, first, firstEnd, second, secondStart, keys, extra = {}) => makeBeat({ step, start, dur, first, firstEnd, second, secondStart, keys, ...extra });
  const pound = (dur, hand, tp) => B(dur, hand, 1, hand, 0, [key(0, DemoSpace.out(hand)), key(0.5, DemoSpace.floorAt(DemoSpace.out(hand).x), 'IN'), key(1, DemoSpace.out(hand), 'OUT')], { tap: tp });
  const offSquare = P(0.5 - sd * 0.31, 0.3);
  const gt = game ? game.type : null;
  switch (s) {
    case 'POUND': case 'POUND_L': case 'POUND_R':
      return pound(440, h, tap && gt === 'HAND' ? { at: offSquare, showFrom: 0.05, hitAt: 0.55, hand: o } : null);
    case 'CROSS': {
      const end = DemoSpace.out(o, reach);
      const tp = !tap ? null : gt === 'ZONES' ? { at: end, showFrom: 0.1, hitAt: 0.98, hand: null } : gt === 'SWITCH' ? { at: P(0.5 + sd * 0.31, 0.3), showFrom: 0.45, hitAt: 0.85, hand: h } : null;
      return B(600, h, 0.42, o, 0.56, [key(0, out), key(0.5, DemoSpace.floorAt(0.5 + sd * 0.015), 'IN'), key(1, end, 'OUT')], { tap: tp });
    }
    case 'BETWEEN':
      return B(640, h, 0.42, o, 0.6, [key(0, out), key(0.5, DemoSpace.floorAt(0.5), 'IN'), key(1, DemoSpace.out(o), 'OUT', false, true)]);
    case 'BEHIND':
      return B(760, h, 0.5, o, 0.68, [
        key(0, out), key(0.32, P(0.5 + sd * 0.09, 0.58), 'SMOOTH', true), key(0.62, DemoSpace.floorAt(0.5 - sd * 0.2), 'IN', true), key(1, DemoSpace.out(o), 'OUT'),
      ]);
    case 'INOUT':
      return B(640, h, 1, h, 0, [key(0, out), key(0.3, P(0.5 + sd * 0.1, 0.62), 'SMOOTH'), key(0.62, DemoSpace.floorAt(0.5 + sd * 0.18), 'IN'), key(1, out, 'OUT')],
        { lean: (f) => -sd * 0.035 * hump(f, 0, 0.3, 0.4, 0.75) });
    case 'V': {
      const near = P(0.5 + sd * 0.07, DemoSpace.TOP), mid = DemoSpace.floorAt(0.5 + sd * 0.18);
      return B(760, h, 1, h, 0, [key(0, out), key(0.25, mid, 'IN'), key(0.5, near, 'OUT'), key(0.75, mid, 'IN'), key(1, out, 'OUT')]);
    }
    case 'HESI': {
      const high = P(out.x, DemoSpace.TOP - 0.04);
      return B(920, h, 1, h, 0, [key(0, out), key(0.2, low, 'IN'), key(0.42, high, 'OUT'), key(0.72, high), key(0.86, low, 'IN'), key(1, out, 'OUT')], {
        rise: (f) => 0.03 * hump(f, 0.3, 0.45, 0.68, 0.82),
        tap: tap && gt === 'HESI' ? { at: offSquare, showFrom: 0.42, hitAt: 0.66, hand: o } : null,
      });
    }
    case 'HANG': {
      const hang = P(out.x + sd * 0.05, DemoSpace.TOP - 0.07);
      return B(960, h, 1, h, 0, [key(0, out), key(0.2, low, 'IN'), key(0.4, hang, 'OUT'), key(0.74, hang), key(0.87, low, 'IN'), key(1, out, 'OUT')]);
    }
    case 'SPIN':
      return B(880, h, 0.5, o, 0.56, [
        key(0, out), key(0.18, P(0.5 + sd * 0.13, 0.56), 'SMOOTH'), key(0.6, P(0.5 - sd * 0.13, 0.56), 'SMOOTH', true),
        key(0.8, DemoSpace.floorAt(0.5 - sd * 0.25), 'IN'), key(1, DemoSpace.out(o), 'OUT'),
      ], { turn: (f) => ease('SMOOTH', clamp01((f - 0.1) / 0.8)) });
    case 'RETREAT':
      return B(780, h, 1, h, 0, [key(0, out), key(0.25, low, 'IN'), key(0.5, out, 'OUT'), key(0.75, low, 'IN'), key(1, out, 'OUT')],
        { scale: (f) => 1 - 0.16 * hump(f, 0, 0.45, 0.6, 1) });
    case 'TWO_TOGETHER': case 'TWO_ALT': {
      const r = DemoSpace.out(Hand.RIGHT), l = DemoSpace.out(Hand.LEFT);
      const rk = [key(0, r), key(0.5, DemoSpace.floorAt(r.x), 'IN'), key(1, r, 'OUT')];
      const lLow = DemoSpace.floorAt(l.x);
      const lk = s === 'TWO_TOGETHER' ? [key(0, l), key(0.5, lLow, 'IN'), key(1, l, 'OUT')] : [key(0, lLow), key(0.5, l, 'OUT'), key(1, lLow, 'IN')];
      return makeBeat({ step, start, dur: 460, first: Hand.RIGHT, firstEnd: 1, second: Hand.LEFT, secondStart: 0, keys: rk, keys2: lk });
    }
    default:
      return pound(440, h, null);
  }
}

export class Choreo {
  constructor(beats, periodMs, twoBall) {
    this.beats = beats;
    this.periodMs = periodMs;
    this.twoBall = twoBall;
  }
  get stillMs() { return Math.trunc(this.beats[0].dur * 0.3); }

  static of(pattern, game = null) {
    const twoBall = pattern.some((s) => s === 'TWO_TOGETHER' || s === 'TWO_ALT');
    const startHand = pattern.map(needs).find(Boolean) || (game && (game.type === 'HAND' || game.type === 'HESI') ? game.dribbleHand || Hand.RIGHT : Hand.RIGHT);
    const beats = [];
    let t = 0, hand = startHand;
    const add = (step, s, tap) => {
      const b = beat(step, s, hand, t, game, tap);
      beats.push(b);
      t += b.dur;
      hand = endHand(s, hand);
    };
    const loop = () => pattern.forEach((s, i) => {
      const need = needs(s);
      if (need && need !== hand && !twoBall) add(i, 'CROSS', false);
      add(i, s, true);
    });
    loop();
    if (game && game.type === 'HAND') add(0, pattern[0], false);
    if (hand !== startHand && !twoBall) {
      if (pattern.some((s) => needs(s))) add(0, 'CROSS', false);
      else loop();
    }
    return new Choreo(beats, t, twoBall);
  }

  at(tMs) {
    const t = ((Math.floor(tMs) % this.periodMs) + this.periodMs) % this.periodMs;
    let b = this.beats[0];
    for (const x of this.beats) if (x.start <= t) b = x;
    const f = clamp01((t - b.start) / b.dur);
    const ball1 = b.ballAt(b.keys, f);
    const ball2 = b.keys2 ? b.ballAt(b.keys2, f) : null;
    const wR = this.twoBall ? 1 : b.hold(Hand.RIGHT, f);
    const wL = this.twoBall ? 1 : b.hold(Hand.LEFT, f);
    const ballL = ball2 || ball1;
    const c = Math.cos(2 * Math.PI * b.turn(f));
    const guard = (h) => {
      const g = DemoSpace.guard(h);
      return P(0.5 + (g.x - 0.5 + b.lean(f)) * c, g.y - b.rise(f));
    };
    let right = lerp(guard(Hand.RIGHT), DemoSpace.onTop(ball1.at), wR);
    let left = lerp(guard(Hand.LEFT), DemoSpace.onTop(ballL.at), wL);
    let target = null, hit = false;
    const tap = b.tap;
    if (tap && f >= tap.showFrom) {
      target = tap.at;
      hit = f >= tap.hitAt;
      const reach = bump(f, tap.showFrom, tap.hitAt);
      if (tap.hand === Hand.RIGHT) right = lerp(right, tap.at, reach);
      else if (tap.hand === Hand.LEFT) left = lerp(left, tap.at, reach);
    }
    return {
      step: b.step, balls: ball2 ? [ball1, ball2] : [ball1], rightHand: right, leftHand: left, rightOnBall: wR > 0.5, leftOnBall: wL > 0.5,
      lean: b.lean(f), rise: b.rise(f), turn: b.turn(f), scale: b.scale(f), target, targetHit: hit, path: b.path,
    };
  }
}

/** The turn as the body's width factor: 1 facing the phone, −1 facing away. */
export const facing = (pose) => Math.cos(2 * Math.PI * pose.turn);

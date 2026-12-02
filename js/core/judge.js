// Port of domain/judge/PatternJudge.kt and Scoring.kt, domain/run/FramingCheck.kt, domain/vision/DetectionCrop.kt.
import { Hand, KEY_POINTS, L_ANK, R_ANK, L_WR, R_WR, NOSE } from './body.js';
import { Move, Fault, FAULTS, Verdict } from './model.js';
import { Tuning } from './classifier.js';

const rep = (verdict, t, faults = [], bodyOnly = false) => ({ verdict, t, faults: new Set(faults), bodyOnly });

/** Matches move tokens against a drill's pattern. One full pass of the pattern is one rep. */
export class PatternJudge {
  constructor(pattern, minTempo, maxRepMs) {
    if (!pattern.length) throw new Error('empty pattern');
    this.pattern = pattern;
    this.minTempo = minTempo == null ? null : minTempo;
    this.maxRepMs = maxRepMs;
    this.idx = 0;
    this.start = 0;
    this.lastT = -Infinity;
    this.bodyOnly = false;
    this.faults = new Set();
    this.ignoredStreak = 0;
  }
  get position() { return this.idx; }
  clearIgnored() { this.ignoredStreak = 0; }

  onToken(tok) {
    if (tok.move === Move.UNKNOWN) {
      const out = this.idx > 0 || this.pattern.length === 1 ? [rep(Verdict.UNSEEN, tok.t)] : [];
      this.reset();
      return out;
    }
    const step = this.pattern[this.idx];
    const extra = this.match(step, tok);
    if (extra) {
      if (this.idx === 0) this.start = tok.t;
      this.lastT = Math.max(this.lastT, tok.t);
      tok.faults.forEach((f) => this.faults.add(f));
      extra.forEach((f) => this.faults.add(f));
      this.bodyOnly = this.bodyOnly || tok.bodyOnly;
      if (this.idx > 0 && tok.t - this.start > this.maxRepMs) this.faults.add(Fault.TOO_SLOW);
      this.ignoredStreak = 0;
      this.idx++;
      if (this.idx === this.pattern.length) {
        const r = rep(this.faults.size === 0 ? Verdict.CLEAN : Verdict.FAULT, tok.t, this.faults, this.bodyOnly);
        this.reset();
        return [r];
      }
      return [];
    }
    if (this.idx === 0) {
      if ((step === 'POUND_L' || step === 'POUND_R') && tok.move === Move.POUND) {
        return [rep(Verdict.FAULT, tok.t, [...tok.faults, Fault.WRONG_HAND], tok.bodyOnly)];
      }
      if (tok.move !== Move.POUND) this.ignoredStreak++;
      return [];
    }
    if (tok.move === Move.POUND) {
      if (tok.t < this.lastT) return [];
      this.faults.add(Fault.EXTRA_DRIBBLE);
      return [];
    }
    const r = rep(Verdict.FAULT, tok.t, [...this.faults, Fault.WRONG_MOVE], this.bodyOnly || tok.bodyOnly);
    this.reset();
    const again = this.match(this.pattern[0], tok) ? this.onToken(tok) : [];
    return [r, ...again];
  }

  reset() {
    this.idx = 0;
    this.faults = new Set();
    this.bodyOnly = false;
  }

  match(step, tok) {
    const m = tok.move;
    let ok;
    switch (step) {
      case 'POUND': ok = m === Move.POUND; break;
      case 'POUND_L': ok = m === Move.POUND && tok.hand === Hand.LEFT; break;
      case 'POUND_R': ok = m === Move.POUND && tok.hand === Hand.RIGHT; break;
      case 'V': case 'INOUT': ok = m === Move.INSIDE || (tok.bodyOnly && m === Move.POUND); break;
      case 'CROSS': ok = m === Move.CROSS || m === Move.SWITCH; break;
      case 'BETWEEN': ok = m === Move.BETWEEN || m === Move.SWITCH; break;
      case 'BEHIND': ok = m === Move.BEHIND || m === Move.SWITCH; break;
      case 'HESI': ok = m === Move.HESI; break;
      case 'HANG': ok = m === Move.HANG || (tok.bodyOnly && m === Move.HESI); break;
      case 'SPIN': ok = m === Move.SPIN; break;
      case 'RETREAT': ok = m === Move.RETREAT; break;
      case 'TWO_TOGETHER': case 'TWO_ALT': ok = m === Move.TWO_TOGETHER || m === Move.TWO_ALT; break;
      default: ok = false;
    }
    if (!ok) return null;
    const extra = new Set();
    if (step === 'INOUT' && !tok.bodyOnly && tok.lean < Tuning.SELL_LEAN) extra.add(Fault.NO_SELL);
    if (step === 'TWO_TOGETHER' && m === Move.TWO_ALT) extra.add(Fault.OUT_OF_SYNC);
    if (step === 'TWO_ALT' && m === Move.TWO_TOGETHER) extra.add(Fault.OUT_OF_SYNC);
    const iv = tok.intervalMs;
    if (this.minTempo != null && iv != null && iv > 1000 / this.minTempo) extra.add(Fault.TOO_SLOW);
    return extra;
  }
}

export const PASS_CLEAN = 0.8, MAX_UNSEEN = 0.3, GAME_PASS_HITS = 12;

export function summarize(drill, reps, durationMs, intervals, bodyOnly) {
  const clean = reps.filter((r) => r.verdict === Verdict.CLEAN).length;
  const fault = reps.filter((r) => r.verdict === Verdict.FAULT).length;
  const unseen = reps.filter((r) => r.verdict === Verdict.UNSEEN).length;
  const total = reps.length;
  const tempo = intervals.length >= 3 ? 1000 / [...intervals].sort((a, b) => a - b)[Math.floor(intervals.length / 2)] : null;
  const minJudged = drill.target.type === 'REPS' ? drill.target.value : 5;
  const judgeable = total > 0 && unseen <= MAX_UNSEEN * total && clean + fault >= 3;
  const cleanPct = clean + fault === 0 ? 0 : clean / (clean + fault);
  const tempoOk = drill.minTempo == null || (tempo != null && tempo >= drill.minTempo);
  const qualifies = judgeable && clean + fault >= minJudged && cleanPct >= PASS_CLEAN && tempoOk;
  return { clean, fault, unseen, topFault: topFault(reps), tempo, judgeable, qualifies, bodyOnly, durationMs, score: 0, judged: clean + fault, cleanPct };
}

export function summarizeGame(r, durationMs) {
  const tempo = durationMs > 0 && r.dribbles > 0 ? (r.dribbles * 1000) / durationMs : null;
  const judgeable = r.dribbles >= 5 || r.hits + r.misses >= 3;
  const qualifies = judgeable && r.hits >= GAME_PASS_HITS && r.hits >= PASS_CLEAN * (r.hits + r.misses);
  const judged = r.hits + r.misses;
  return { clean: r.hits, fault: r.misses, unseen: 0, topFault: null, tempo, judgeable, qualifies, bodyOnly: false, durationMs, score: r.score, judged, cleanPct: judged ? r.hits / judged : 0 };
}

/** Most frequent fault; ties go to the higher-priority one. */
export function topFault(reps) {
  const counts = new Array(FAULTS.length).fill(0);
  reps.filter((r) => r.verdict === Verdict.FAULT).forEach((r) => r.faults.forEach((f) => counts[f.ordinal]++));
  let best = 0;
  for (let i = 1; i < counts.length; i++) if (counts[i] * 100 - i > counts[best] * 100 - best) best = i;
  return counts[best] === 0 ? null : FAULTS[best];
}

export const FramingIssue = Object.freeze({
  DARK: 'Too dark. Find more light',
  NO_BODY: 'Step into the frame',
  FEET: 'Step back so I can see your feet',
  TOO_CLOSE: 'Step back so I can see all of you',
  NO_BALL: 'Show me the ball. Hold it still at your waist',
  NO_TWO_BALLS: 'Show me both balls',
});

/** Is the player set up so every rep can be judged? Returns a FramingIssue key or null. */
export function framingCheck(f, ballsNeeded, ballsSeenRecently) {
  const MARGIN = 0.02;
  if (f.luminance < 35) return 'DARK';
  const b = f.body && f.body.valid ? f.body : null;
  if (!b) return 'NO_BODY';
  for (const i of KEY_POINTS) {
    const p = b.get(i);
    const isAnkle = i === L_ANK || i === R_ANK;
    if (!p || p.v < 0.5) return isAnkle ? 'FEET' : 'TOO_CLOSE';
    if (p.x < MARGIN || p.x > f.aspect - MARGIN || p.y < MARGIN || p.y > 1 - MARGIN) return isAnkle ? 'FEET' : 'TOO_CLOSE';
  }
  if (ballsSeenRecently < ballsNeeded) return ballsNeeded >= 2 ? 'NO_TWO_BALLS' : 'NO_BALL';
  return null;
}

/** Where to point the ball detector: a square around the player (height units), or the whole frame. */
export function detectionCrop(aspect, body) {
  if (body && body.valid) {
    const T = body.torso;
    const xs = [...KEY_POINTS, L_WR, R_WR].map((i) => body.get(i)).filter(Boolean).map((p) => p.x);
    if (xs.length) {
      const left = Math.min(...xs) - T, right = Math.max(...xs) + T;
      const nose = body.get(NOSE);
      const top = (nose ? nose.y : body.hipY - 1.5 * T) - 0.5 * T;
      const bottom = body.floorY + 0.4 * T;
      return square((left + right) / 2, (top + bottom) / 2, Math.max(right - left, bottom - top) / 2, aspect);
    }
  }
  return { left: 0, top: 0, right: aspect, bottom: 1 };
}

function square(cx, cy, half, aspect) {
  const h = Math.min(half, Math.min(aspect, 1) / 2);
  let l = cx - h, r = cx + h, tp = cy - h, b = cy + h;
  if (l < 0) { r -= l; l = 0; }
  if (r > aspect) { l -= r - aspect; r = aspect; }
  if (tp < 0) { b -= tp; tp = 0; }
  if (b > 1) { tp -= b - 1; b = 1; }
  return { left: Math.max(0, l), top: Math.max(0, tp), right: Math.min(aspect, r), bottom: Math.min(1, b) };
}

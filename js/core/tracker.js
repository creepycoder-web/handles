// Port of domain/vision/BallTracker.kt and BallBoxes.kt.
import { KEY_POINTS, NOSE } from './body.js';

export const DROP_MS = 700, REACQUIRE_MS = 100, GATE_MIN = 0.08, GATE_PER_S = 2.5, START_SCORE = 0.25;
export const CONFIRM_SIGHTINGS = 4, UNCONFIRMED_DROP_MS = 300, CONFIRM_SCORE_SUM = 0.45, CANDIDATE_GAP_MS = 150;

/** Is this detection somewhere a ball being dribbled by this player could be? */
export function plausible(d, b) {
  const T = b.torso;
  const xs = KEY_POINTS.map((i) => b.get(i)).filter(Boolean).map((p) => p.x);
  if (!xs.length) return true;
  const nose = b.get(NOSE);
  // A round face is the detector's favourite mistake.
  if (nose && nose.v >= 0.5 && Math.hypot(d.x - nose.x, d.y - nose.y) < 0.55 * T) return false;
  const top = (nose ? nose.y : b.shoulderMid.y - 0.5 * T) - 0.4 * T;
  const bottom = b.floorY + 0.3 * T;
  return d.r >= 0.06 * T && d.r <= 0.7 * T && d.x >= Math.min(...xs) - 0.9 * T && d.x <= Math.max(...xs) + 0.9 * T && d.y >= top && d.y <= bottom;
}

/** Keeps up to [maxTracks] balls tracked from frame to frame (see BallTracker.kt for the reasoning). */
export class BallTracker {
  constructor(maxTracks) {
    this.maxTracks = maxTracks;
    this.tracks = [];
    this.candidates = [];
    this.nextId = 0;
  }

  /** Returns [[id, sample|null], ...] for each live track in id order. */
  update(t, dets, body) {
    this.tracks = this.tracks.filter((tr) => !(t - tr.lastSeen > (tr.confirmed ? DROP_MS : UNCONFIRMED_DROP_MS)));
    const cands = dets.filter((d) => !body || !body.valid || plausible(d, body));
    const usedDet = new Array(cands.length).fill(false);
    const seen = new Map();
    const pairs = [];
    for (const tr of this.tracks) {
      const dt = Math.max(1, t - tr.lastSeen) / 1000;
      const px = tr.x + tr.vx * dt;
      const py = tr.y + tr.vy * dt;
      const gate = Math.max(GATE_MIN, 2.5 * tr.r) + GATE_PER_S * (tr.confirmed ? dt : Math.min(dt, 0.1));
      cands.forEach((d, i) => {
        const dist = Math.hypot(d.x - px, d.y - py);
        if (dist <= gate) pairs.push([tr, i, dist]);
      });
    }
    pairs.sort((a, b) => a[2] - b[2]);
    const usedTrack = new Set();
    for (const [tr, i] of pairs) {
      if (usedTrack.has(tr.id) || usedDet[i]) continue;
      usedTrack.add(tr.id);
      usedDet[i] = true;
      this.seat(tr, cands[i], t, true);
      if (cands[i].score >= START_SCORE) tr.confirmed = true;
      seen.set(tr.id, { t, x: tr.x, y: tr.y, r: tr.r });
    }
    const leftovers = cands.map((_, i) => i).filter((i) => !usedDet[i] && cands[i].score >= START_SCORE).sort((a, b) => cands[b].score - cands[a].score);
    for (const i of leftovers) {
      const d = cands[i];
      const stale = this.tracks.find((tr) => !usedTrack.has(tr.id) && t - tr.lastSeen > REACQUIRE_MS) ||
        this.tracks.find((tr) => !usedTrack.has(tr.id) && !tr.confirmed);
      if (stale) {
        stale.vx = 0;
        stale.vy = 0;
        this.seat(stale, d, t, false);
        stale.confirmed = true;
        usedTrack.add(stale.id);
        seen.set(stale.id, { t, x: stale.x, y: stale.y, r: stale.r });
      } else if (this.tracks.length < this.maxTracks) {
        const tr = { id: this.nextId++, x: d.x, y: d.y, r: d.r, lastSeen: t, vx: 0, vy: 0, confirmed: true };
        this.tracks.push(tr);
        usedTrack.add(tr.id);
        seen.set(tr.id, { t, x: tr.x, y: tr.y, r: tr.r });
      }
    }
    this.restartFromFaint(t, cands, usedDet, usedTrack, seen);
    return [...this.tracks].sort((a, b) => a.id - b.id).map((tr) => [tr.id, seen.get(tr.id) || null]);
  }

  restartFromFaint(t, cands, usedDet, usedTrack, seen) {
    this.candidates = this.candidates.filter((c) => !(t - c.lastSeen > CANDIDATE_GAP_MS));
    const faint = cands.map((_, i) => i).filter((i) => !usedDet[i] && cands[i].score < START_SCORE).sort((a, b) => cands[b].score - cands[a].score);
    for (const i of faint) {
      const d = cands[i];
      let c = null, best = Infinity;
      for (const k of this.candidates) {
        if (!(k.lastSeen < t)) continue;
        const dist = Math.hypot(d.x - k.x, d.y - k.y);
        if (dist <= Math.max(GATE_MIN, 2.5 * k.r) + (GATE_PER_S * (t - k.lastSeen)) / 1000 && dist < best) {
          best = dist;
          c = k;
        }
      }
      if (!c) {
        this.candidates.push({ x: d.x, y: d.y, r: d.r, lastSeen: t, x0: d.x, y0: d.y, n: 1, sum: d.score, vx: 0, vy: 0 });
        continue;
      }
      const dt = (t - c.lastSeen) / 1000;
      if (c.n >= 2 && Math.hypot(d.x - (c.x + c.vx * dt), d.y - (c.y + c.vy * dt)) > 3 * c.r) {
        c.x0 = d.x;
        c.y0 = d.y;
        c.n = 0;
        c.sum = 0;
      }
      c.vx = (d.x - c.x) / dt;
      c.vy = (d.y - c.y) / dt;
      c.x = d.x;
      c.y = d.y;
      c.r = d.r;
      c.lastSeen = t;
      c.n++;
      c.sum += d.score;
      const moved = Math.hypot(c.x - c.x0, c.y - c.y0) >= c.r;
      if (c.n < CONFIRM_SIGHTINGS || c.sum < CONFIRM_SCORE_SUM || !moved) continue;
      let tr = this.tracks.find((k) => !usedTrack.has(k.id) && t - k.lastSeen > REACQUIRE_MS);
      if (tr) this.seat(tr, d, t, false);
      else if (this.tracks.length < this.maxTracks) {
        tr = { id: this.nextId++, x: d.x, y: d.y, r: d.r, lastSeen: t, vx: 0, vy: 0, confirmed: true };
        this.tracks.push(tr);
      } else continue;
      tr.confirmed = false;
      usedTrack.add(tr.id);
      seen.set(tr.id, { t, x: tr.x, y: tr.y, r: tr.r });
      this.candidates.splice(this.candidates.indexOf(c), 1);
    }
  }

  estimates(t) {
    return [...this.tracks].sort((a, b) => a.id - b.id).map((tr) => {
      const dt = (t - tr.lastSeen) / 1000;
      return { id: tr.id, x: tr.x + tr.vx * dt, y: tr.y + tr.vy * dt, r: tr.r, seen: tr.lastSeen === t, ageMs: t - tr.lastSeen };
    });
  }

  seat(tr, d, t, smooth) {
    const dt = (t - tr.lastSeen) / 1000;
    if (smooth && dt > 0) {
      tr.vx = 0.5 * tr.vx + (0.5 * (d.x - tr.x)) / dt;
      tr.vy = 0.5 * tr.vy + (0.5 * (d.y - tr.y)) / dt;
    }
    tr.x = d.x;
    tr.y = d.y;
    tr.r = d.r;
    tr.lastSeen = t;
  }
}

/** The on-screen ball box: snaps onto every sighting, coasts briefly through a blurry frame. */
export class BallBoxes {
  static COAST_MS = 300;
  constructor(maxBalls) {
    this.tracker = new BallTracker(maxBalls);
    this.shown = new Map();
    this.recent = [];
    this.boxes = [];
    this.lockRate = 0;
  }
  update(f) {
    const t = f.t;
    this.tracker.update(t, f.balls, f.body && f.body.valid ? f.body : null);
    const est = this.tracker.estimates(t).filter((e) => e.ageMs <= BallBoxes.COAST_MS);
    const next = est.map((e) => {
      const prev = this.shown.get(e.id);
      const a = e.seen ? 1 : 0.5;
      if (!prev) return { id: e.id, x: e.x, y: e.y, r: e.r, locked: e.seen };
      return { id: e.id, x: prev.x + (e.x - prev.x) * a, y: prev.y + (e.y - prev.y) * a, r: prev.r + (e.r - prev.r) * 0.5, locked: e.seen };
    });
    this.shown = new Map(next.map((b) => [b.id, b]));
    this.boxes = next;
    this.recent.push([t, next.some((b) => b.locked)]);
    while (this.recent.length && t - this.recent[0][0] > 2000) this.recent.shift();
    this.lockRate = this.recent.filter((r) => r[1]).length / this.recent.length;
  }
}

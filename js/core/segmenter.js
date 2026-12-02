// Port of domain/vision/DribbleSegmenter.kt: a ball's height over time into tops (apex) and bounces.

const NONE = 0, DOWN = 1, UP = 2;

export class DribbleSegmenter {
  constructor(hysteresis = 0.022, dwellBand = 0.03) {
    this.hysteresis = hysteresis;
    this.dwellBand = dwellBand;
    this.reset();
  }

  /** Sizes the turn margin to the player in the picture (never finer than camera jitter allows). */
  fitTo(torso) {
    if (torso <= 0) return;
    this.hysteresis = Math.min(0.022, Math.max(0.011, 0.122 * torso));
    this.dwellBand = this.hysteresis * 1.36;
  }

  reset() {
    this.dir = NONE;
    this.ext = null;
    this.minS = null;
    this.maxS = null;
    this.recent = [];
  }

  /** Returns {type:'apex', t,x,y,dwellMs} | {type:'bounce', t,x,y,r} | null. */
  add(s) {
    this.recent.push(s);
    while (this.recent.length && s.t - this.recent[0].t > 1500) this.recent.shift();
    const h = this.hysteresis;
    if (this.dir === NONE) {
      if (!this.minS || s.y < this.minS.y) this.minS = s;
      if (!this.maxS || s.y > this.maxS.y) this.maxS = s;
      const mn = this.minS, mx = this.maxS;
      if (s.y - mn.y > h) {
        this.dir = DOWN;
        this.ext = s;
        return this.apexAt(mn);
      }
      if (mx.y - s.y > h) {
        this.dir = UP;
        this.ext = s;
        return { type: 'bounce', t: mx.t, x: mx.x, y: mx.y, r: mx.r };
      }
    } else if (this.dir === DOWN) {
      const e = this.ext;
      if (s.y >= e.y) this.ext = s;
      else if (e.y - s.y > h) {
        this.dir = UP;
        this.ext = s;
        return { type: 'bounce', t: e.t, x: e.x, y: e.y, r: e.r };
      }
    } else {
      const e = this.ext;
      if (s.y <= e.y) this.ext = s;
      else if (s.y - e.y > h) {
        this.dir = DOWN;
        this.ext = s;
        return this.apexAt(e);
      }
    }
    return null;
  }

  pendingTop() { return this.dir === UP && this.ext ? this.apexAt(this.ext) : null; }

  restartAtTop(s) {
    this.reset();
    this.recent.push(s);
    this.dir = UP;
    this.ext = s;
  }

  apexAt(a) {
    const idx = this.recent.findIndex((r) => r.t === a.t);
    let first = a.t, last = a.t;
    if (idx >= 0) {
      let i = idx;
      while (i - 1 >= 0 && this.recent[i - 1].y <= a.y + this.dwellBand) i--;
      first = this.recent[i].t;
      let j = idx;
      while (j + 1 < this.recent.length && this.recent[j + 1].y <= a.y + this.dwellBand) j++;
      last = this.recent[j].t;
    }
    return { type: 'apex', t: a.t, x: a.x, y: a.y, dwellMs: last - first };
  }
}

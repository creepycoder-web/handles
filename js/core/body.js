// Port of domain/vision/Body.kt, Frame.kt and Calibration.kt. Same names, same maths.
// Height units: y runs 0 (top) to 1 (bottom) of the frame; x uses the same unit (0..aspect).

export const Hand = Object.freeze({ LEFT: 'LEFT', RIGHT: 'RIGHT' });
export const HANDS = [Hand.LEFT, Hand.RIGHT];
export const handIndex = (h) => (h === Hand.LEFT ? 0 : 1);

export const NOSE = 0, L_EAR = 7, R_EAR = 8, L_SH = 11, R_SH = 12, L_ELB = 13, R_ELB = 14, L_WR = 15, R_WR = 16;
export const L_HIP = 23, R_HIP = 24, L_KNEE = 25, R_KNEE = 26, L_ANK = 27, R_ANK = 28, L_HEEL = 29, R_HEEL = 30, L_FOOT = 31, R_FOOT = 32;
export const COUNT = 33;
export const FOOT_POINTS = [L_ANK, R_ANK, L_HEEL, R_HEEL, L_FOOT, R_FOOT];
/** Must all be visible and inside the frame before a drill starts. */
export const KEY_POINTS = [NOSE, L_SH, R_SH, L_HIP, R_HIP, L_KNEE, R_KNEE, L_ANK, R_ANK];
export const BONES = [
  [L_SH, R_SH], [L_SH, L_ELB], [L_ELB, L_WR], [R_SH, R_ELB], [R_ELB, R_WR],
  [L_SH, L_HIP], [R_SH, R_HIP], [L_HIP, R_HIP],
  [L_HIP, L_KNEE], [L_KNEE, L_ANK], [R_HIP, R_KNEE], [R_KNEE, R_ANK],
];

/** A landmark {x, y, v}. */
export const pt = (x, y, v = 1) => ({ x, y, v });

function mid(pts, a, b) {
  const p = pts[a], q = pts[b];
  if (!p || !q) return null;
  return pt((p.x + q.x) / 2, (p.y + q.y) / 2, Math.min(p.v, q.v));
}

/** One person's pose; [pts] has 33 entries, each {x,y,v} or null. */
export class Body {
  constructor(pts) {
    if (pts.length !== COUNT) throw new Error(`expected ${COUNT} landmarks`);
    this.pts = pts;
    this.hipMid = mid(pts, L_HIP, R_HIP);
    this.shoulderMid = mid(pts, L_SH, R_SH);
    this.torso = this.hipMid && this.shoulderMid ? Math.hypot(this.hipMid.x - this.shoulderMid.x, this.hipMid.y - this.shoulderMid.y) : 0;
    this.valid = this.torso > 0.02;
    this.midX = this.hipMid ? this.hipMid.x : 0;
    this.hipY = this.hipMid ? this.hipMid.y : 0;
    const knee = mid(pts, L_KNEE, R_KNEE);
    this.kneeY = knee ? knee.y : this.hipY + this.torso;
    const feet = FOOT_POINTS.map((i) => pts[i]).filter(Boolean).map((p) => p.y);
    this.floorY = feet.length ? Math.max(...feet) : this.kneeY + this.torso;
    this.hipHeight = this.valid ? (this.floorY - this.hipY) / this.torso : 0;
    const n = pts[NOSE], e = mid(pts, L_EAR, R_EAR);
    this.headPitch = !n || !e || !this.valid || n.v < 0.5 ? null : (n.y - e.y) / this.torso;
    this.lean = this.valid ? (this.shoulderMid.x - this.hipMid.x) / this.torso : 0;
    const l = pts[L_SH], r = pts[R_SH];
    this.shoulderOrder = !l || !r ? 0 : l.x > r.x ? 1 : -1;
    this.faceVisible = this.vis(NOSE) >= 0.5 && (this.vis(L_EAR) >= 0.3 || this.vis(R_EAR) >= 0.3);
    const ank = [pts[L_ANK], pts[R_ANK]].filter(Boolean).map((p) => p.x);
    this.ankleMinX = ank.length ? Math.min(...ank) : this.midX;
    this.ankleMaxX = ank.length ? Math.max(...ank) : this.midX;
  }
  get(i) { return this.pts[i]; }
  vis(i) { return this.pts[i] ? this.pts[i].v : 0; }
  wrist(hand) { return this.pts[hand === Hand.LEFT ? L_WR : R_WR]; }
}

/** A raw ball detection {x, y, r, score}; a tracked ball sample {t, x, y, r}. A frame {t, body, balls, aspect, luminance}. */
export const frame = (t, body, balls, aspect = 4 / 3, luminance = 128) => ({ t, body, balls, aspect, luminance });

export function median(xs) {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 === 1 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
}

/** Your own body, measured once (hip heights in torso lengths, head pitch while looking at the phone). */
export class Calibration {
  static MIN_RANGE = 0.15;
  static EYES_DOWN_MARGIN = 0.1;
  constructor(tallHip, stanceHip, headBase) {
    this.tallHip = tallHip;
    this.stanceHip = stanceHip;
    this.headBase = headBase;
  }
  get range() { return Math.max(this.tallHip - this.stanceHip, Calibration.MIN_RANGE); }
  standingTall(b) { return b.hipHeight > this.stanceHip + 0.5 * this.range; }
  riseLevel() { return this.stanceHip + 0.3 * this.range; }
  eyesDown(b) { return b.headPitch == null ? false : b.headPitch > this.headBase + Calibration.EYES_DOWN_MARGIN; }
  static from(tall, stance) {
    const t = tall.filter((b) => b.valid).map((b) => b.hipHeight);
    const s = stance.filter((b) => b.valid).map((b) => b.hipHeight);
    const h = stance.map((b) => b.headPitch).filter((x) => x != null);
    if (t.length < 5 || s.length < 5 || h.length < 5) return null;
    return new Calibration(median(t), median(s), median(h));
  }
  toJSON() { return { tallHip: this.tallHip, stanceHip: this.stanceHip, headBase: this.headBase }; }
  static fromJSON(o) { return o ? new Calibration(o.tallHip, o.stanceHip, o.headBase) : null; }
}

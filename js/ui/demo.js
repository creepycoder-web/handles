// Port of ui/screens/DrillDemo.kt drawing: the drill's moves acted out by one player on a canvas, like a mirror.
import { Hand } from '../core/body.js';
import { DemoSpace, P, facing } from '../core/choreo.js';

const C = { ground2: '#221E19', rule: '#3B342B', kraft: '#C9A37A', kraftText: '#B39878', paper: '#F3EFE6', green: '#3DDC97', ball: '#E0702B', seam: '#3B1D0C' };
const THIGH = 0.195, SHIN = 0.215, UPPER_ARM = 0.155, FOREARM = 0.15;

function joint(a, c, l1, l2, outward) {
  const dx = c.x - a.x, dy = c.y - a.y;
  const len = Math.hypot(dx, dy);
  const d = Math.min(Math.max(len, Math.abs(l1 - l2) + 1e-3), l1 + l2 - 1e-3);
  const ux = dx / Math.max(1e-6, len), uy = dy / Math.max(1e-6, len);
  const along = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
  const perp = Math.sqrt(Math.max(0, l1 * l1 - along * along));
  let nx = -uy, ny = ux;
  if (nx * outward < 0) { nx = -nx; ny = -ny; }
  return { x: a.x + ux * along + nx * perp, y: a.y + uy * along + ny * perp };
}

function line(g, a, b, w, color) {
  g.strokeStyle = color;
  g.lineWidth = w;
  g.lineCap = 'round';
  g.beginPath();
  g.moveTo(a.x, a.y);
  g.lineTo(b.x, b.y);
  g.stroke();
}

function drawBall(g, at, r, dim) {
  g.save();
  g.globalAlpha = dim ? 0.55 : 1;
  g.fillStyle = C.ball;
  g.beginPath();
  g.arc(at.x, at.y, r, 0, Math.PI * 2);
  g.fill();
  g.clip();
  g.translate(at.x, at.y);
  g.rotate(((at.x + at.y) / (r * 2)) * 57 * (Math.PI / 180));
  g.strokeStyle = C.seam;
  g.lineWidth = r * 0.12;
  g.globalAlpha *= 0.9;
  g.beginPath();
  g.moveTo(-r, 0); g.lineTo(r, 0);
  g.moveTo(0, -r); g.lineTo(0, r);
  g.stroke();
  g.beginPath(); g.arc(-r * 1.25, 0, r * 0.95, 0, Math.PI * 2); g.stroke();
  g.beginPath(); g.arc(r * 1.25, 0, r * 0.95, 0, Math.PI * 2); g.stroke();
  g.restore();
  g.save();
  g.globalAlpha = (dim ? 0.55 : 1) * 0.6;
  g.strokeStyle = C.seam;
  g.lineWidth = r * 0.08;
  g.beginPath();
  g.arc(at.x, at.y, r, 0, Math.PI * 2);
  g.stroke();
  g.restore();
}

/** Draws one pose on a canvas (CSS pixels w × h; the context already scaled for the device pixel ratio). */
export function drawDemo(g, w, h, p) {
  const u = h, cx = w / 2, s = p.scale, c = facing(p);
  g.fillStyle = C.ground2;
  g.fillRect(0, 0, w, h);
  const scr = (q) => {
    const x = 0.5 + (q.x - 0.5) * s;
    const y = DemoSpace.FLOOR + (q.y - DemoSpace.FLOOR) * s - (1 - s) * 0.2;
    return { x: cx + (x - 0.5) * u, y: y * u };
  };
  const body = (q, upper) => {
    const x = q.x + (upper ? p.lean : 0);
    return scr(P(0.5 + (x - 0.5) * c, q.y - p.rise));
  };
  const limb = 0.034 * u * s;
  const figure = c >= 0 ? C.paper : C.kraft;

  const floorY = DemoSpace.FLOOR * u;
  line(g, { x: 0, y: floorY }, { x: w, y: floorY }, 0.006 * u, C.rule);
  const foot = (hd) => ({ x: body(DemoSpace.foot(hd), false).x, y: scr(DemoSpace.foot(hd)).y });
  g.fillStyle = 'rgba(0,0,0,0.28)';
  for (const hd of [Hand.LEFT, Hand.RIGHT]) {
    const f = foot(hd);
    g.beginPath();
    g.ellipse(f.x, f.y + 0.004 * u + 0.011 * u * s, 0.05 * u * s, 0.011 * u * s, 0, 0, Math.PI * 2);
    g.fill();
  }
  for (const b of p.balls) {
    const lift = Math.min(1.3, Math.max(0, (DemoSpace.GROUND - b.at.y) / (DemoSpace.GROUND - DemoSpace.TOP)));
    const bw = DemoSpace.BALL_R * 2 * u * s * (1 - 0.35 * lift);
    const gp = scr(P(b.at.x, DemoSpace.FLOOR));
    g.fillStyle = `rgba(0,0,0,${0.32 - 0.14 * Math.min(1, lift)})`;
    g.beginPath();
    g.ellipse(gp.x, gp.y - 0.008 * u + 0.01 * u * s, bw / 2, 0.01 * u * s, 0, 0, Math.PI * 2);
    g.fill();
  }

  if (p.path.length > 1) {
    g.save();
    g.strokeStyle = C.kraftText;
    g.globalAlpha = 0.5;
    g.lineWidth = 0.006 * u;
    g.lineCap = 'round';
    g.setLineDash([0.014 * u, 0.014 * u]);
    g.beginPath();
    p.path.forEach((q, i) => {
      const o = scr(q);
      if (i === 0) g.moveTo(o.x, o.y);
      else g.lineTo(o.x, o.y);
    });
    g.stroke();
    g.restore();
  }

  if (p.target) {
    const o = scr(p.target);
    const half = 0.05 * u * s;
    if (p.targetHit) {
      g.fillStyle = 'rgba(61,220,151,0.55)';
      g.fillRect(o.x - half, o.y - half, half * 2, half * 2);
    }
    g.strokeStyle = p.targetHit ? C.green : C.kraft;
    g.lineWidth = 0.008 * u;
    g.strokeRect(o.x - half, o.y - half, half * 2, half * 2);
  }

  const shoulderR = body(DemoSpace.shoulder(Hand.RIGHT), true), shoulderL = body(DemoSpace.shoulder(Hand.LEFT), true);
  const hipR = body(DemoSpace.hip(Hand.RIGHT), false), hipL = body(DemoSpace.hip(Hand.LEFT), false);
  const handR = scr(p.rightHand), handL = scr(p.leftHand);
  const behindBall = p.balls.find((b) => b.behind);
  const rightBack = !!behindBall && p.rightOnBall, leftBack = !!behindBall && p.leftOnBall;
  const arm = (shoulder, hand, outward) => {
    const elbow = joint(shoulder, hand, UPPER_ARM * u * s, FOREARM * u * s, outward);
    line(g, shoulder, elbow, limb, figure);
    line(g, elbow, hand, limb, figure);
    g.fillStyle = figure;
    g.beginPath();
    g.arc(hand.x, hand.y, 0.02 * u * s, 0, Math.PI * 2);
    g.fill();
  };

  p.balls.filter((b) => b.behind).forEach((b) => drawBall(g, scr(b.at), DemoSpace.BALL_R * u * s, true));
  if (rightBack) arm(shoulderR, handR, c);
  if (leftBack) arm(shoulderL, handL, -c);

  const neck = body(DemoSpace.NECK, true);
  line(g, neck, { x: (shoulderL.x + shoulderR.x) / 2, y: (shoulderL.y + shoulderR.y) / 2 }, limb, figure);
  g.fillStyle = figure;
  g.strokeStyle = figure;
  g.lineWidth = limb * 0.9;
  g.lineJoin = 'round';
  g.beginPath();
  g.moveTo(shoulderL.x, shoulderL.y);
  g.lineTo(shoulderR.x, shoulderR.y);
  g.lineTo(hipR.x, hipR.y);
  g.lineTo(hipL.x, hipL.y);
  g.closePath();
  g.fill();
  g.stroke();

  p.balls.filter((b) => b.between).forEach((b) => drawBall(g, scr(b.at), DemoSpace.BALL_R * u * s, true));

  for (const [hd, hip] of [[Hand.LEFT, hipL], [Hand.RIGHT, hipR]]) {
    const ankle = foot(hd);
    const knee = joint(hip, ankle, THIGH * u * s, SHIN * u * s, DemoSpace.side(hd) * c);
    line(g, hip, knee, limb * 1.1, figure);
    line(g, knee, ankle, limb, figure);
    line(g, ankle, { x: ankle.x + DemoSpace.side(hd) * c * 0.03 * u * s, y: ankle.y }, limb * 0.8, figure);
  }

  p.balls.filter((b) => !b.behind && !b.between).forEach((b) => drawBall(g, scr(b.at), DemoSpace.BALL_R * u * s, false));
  if (!rightBack) arm(shoulderR, handR, c);
  if (!leftBack) arm(shoulderL, handL, -c);

  const head = body(DemoSpace.HEAD, true);
  const r = DemoSpace.HEAD_R * u * s;
  g.fillStyle = figure;
  g.beginPath();
  g.arc(head.x, head.y, r, 0, Math.PI * 2);
  g.fill();
  if (c > 0.35) {
    g.fillStyle = C.ground2;
    for (const e of [-1, 1]) {
      const ew = 0.14 * r * Math.max(0.4, c), eh = 0.22 * r;
      g.beginPath();
      g.ellipse(head.x + e * 0.38 * r * c - 0.07 * r + ew / 2, head.y - 0.12 * r + eh / 2, ew / 2, eh / 2, 0, 0, Math.PI * 2);
      g.fill();
    }
  }
}

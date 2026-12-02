// Port of domain/run/DrillRunEngine.kt and Cues.kt: one drill from setup to the final count.
import { Calibration } from './body.js';
import { BallBoxes, START_SCORE, plausible } from './tracker.js';
import { SingleBallClassifier, TwoBallClassifier, BodyOnlyClassifier, configForDrill } from './classifier.js';
import { PatternJudge, summarize, summarizeGame, framingCheck, FramingIssue } from './judge.js';
import { Move, Verdict, STEP_LABEL, isTwoBall, isGame, repWindowMs, maxHeight } from './model.js';
import { TargetGame } from './game.js';
import { tr, english, tName, tPatternLabel } from './i18n.js';

export const Phase = Object.freeze({ FRAMING: 'FRAMING', CALIB_TALL: 'CALIB_TALL', CALIB_STANCE: 'CALIB_STANCE', COUNTDOWN: 'COUNTDOWN', RUNNING: 'RUNNING', DONE: 'DONE' });

export const SETUP_MSG = 'Prop the phone up so I can see all of you and the ball';
export const FRAMING_OK_MS = 1000, BALL_RECENT_MS = 1500, BALL_FALLBACK_MS = 8000;
export const FALLBACK_MSG = "Can't find the ball, so I'll count from your hands";
export const CALIB_PREP_MS = 1500, CALIB_HOLD_MS = 2000, MAX_REPS_MS = 180000;
export const DEFAULT_CAL = new Calibration(1.95, 1.75, 0.05);
const TEMPO_MOVES = new Set([Move.POUND, Move.INSIDE, Move.CROSS, Move.BETWEEN, Move.BEHIND, Move.SWITCH, Move.TWO_TOGETHER, Move.TWO_ALT]);

/** Keeps the voice from nagging: the same message at most every sameKeyMs, anything at most every anyMs. */
export class CueThrottle {
  constructor(sameKeyMs = 2500, anyMs = 900) {
    this.sameKeyMs = sameKeyMs;
    this.anyMs = anyMs;
    this.lastByKey = new Map();
    this.lastAny = -1e15;
  }
  allow(key, now, urgent) {
    if (!urgent) {
      if (now - this.lastAny < this.anyMs) return false;
      const last = this.lastByKey.get(key);
      if (last != null && now - last < this.sameKeyMs) return false;
    }
    this.lastAny = now;
    this.lastByKey.set(key, now);
    return true;
  }
}

export class DrillRunEngine {
  /** opts: {calibration, bodyOnly, emitCue(cue), onCalibrated(cal), trace(obj)} */
  constructor(drill, opts = {}) {
    this.drill = drill;
    this.twoBall = isTwoBall(drill);
    this.isGame = isGame(drill);
    this.bodyOnly = !!opts.bodyOnly && !this.twoBall && !this.isGame;
    this.cal = opts.calibration || null;
    this.emitCue = opts.emitCue || (() => {});
    this.onCalibrated = opts.onCalibrated || (() => {});
    this.trace = opts.trace || null;
    this.canFallBack = !this.twoBall && !this.isGame;
    this.noBallSince = -1;
    this.game = null;
    this.phase = Phase.FRAMING;
    this.phaseStart = -1;
    this.okSince = -1;
    this.lastOneBall = -1;
    this.lastTwoBalls = -1;
    this.tallBodies = [];
    this.stanceBodies = [];
    this.classifier = null;
    this.judge = new PatternJudge(drill.pattern, drill.minTempo, repWindowMs(drill));
    this.runStart = -1;
    this.endT = -1;
    this.reps = [];
    this.intervals = [];
    this.lastBodyT = -1;
    this.lastSaid = -1;
    this.message = tr(SETUP_MSG);
    this.lastFault = null;
    this.frameTimes = [];
    this.ballBoxes = new BallBoxes(this.twoBall ? 2 : 1);
    this.started = false;
    this.state = { phase: Phase.FRAMING, message: this.message, countdown: 0, elapsedMs: 0, reps: [], clean: 0, fault: 0, unseen: 0, lastFault: null, frame: null, boxes: [], lockRate: 0, fps: 0, game: null, nextStep: 0, bodyOnly: this.bodyOnly };
  }

  get ballsNeeded() { return this.isGame ? 1 : this.bodyOnly ? 0 : this.twoBall ? 2 : 1; }
  get isDone() { return this.phase === Phase.DONE; }

  onFrame(f) {
    const t = f.t;
    if (!this.started) {
      this.started = true;
      this.enter(Phase.FRAMING, t);
    }
    this.frameTimes.push(t);
    while (this.frameTimes.length > 30) this.frameTimes.shift();
    if (this.trace) this.trace(traceFrame(f));
    this.ballBoxes.update(f);
    switch (this.phase) {
      case Phase.FRAMING: this.framing(f); break;
      case Phase.CALIB_TALL: case Phase.CALIB_STANCE: this.calibrating(f); break;
      case Phase.COUNTDOWN: this.countdown(t); break;
      case Phase.RUNNING: this.running(f); break;
      default: break;
    }
    this.publish(f);
    return this.state;
  }

  /** Ends the drill. Returns true if there's a result worth saving. */
  stop(t) {
    if (this.phase === Phase.RUNNING) {
      this.enter(Phase.DONE, t);
      this.state = { ...this.state, phase: Phase.DONE, message: this.message };
    }
    const g = this.game ? this.game.view : null;
    const anything = this.reps.length > 0 || (g && g.hits + g.misses > 0);
    return this.phase === Phase.DONE && !!anything;
  }

  summary() {
    const dur = this.runStart >= 0 && this.endT >= this.runStart ? this.endT - this.runStart : 0;
    if (this.game) return summarizeGame(this.game.result(), dur);
    return summarize(this.drill, this.reps, dur, this.intervals, this.bodyOnly);
  }

  enter(p, t) {
    this.phase = p;
    this.phaseStart = t;
    switch (p) {
      case Phase.FRAMING:
        this.okSince = -1;
        this.say(SETUP_MSG, 'setup', true);
        break;
      case Phase.CALIB_TALL:
        this.tallBodies = [];
        this.message = tr('Calibration: stand tall and look at the phone');
        this.say('Calibration. Stand tall and look at the phone', 'calib1', true);
        break;
      case Phase.CALIB_STANCE:
        this.stanceBodies = [];
        this.message = tr('Now get low in your stance, eyes on the phone');
        this.say('Now get low in your stance and look at the phone', 'calib2', true);
        break;
      case Phase.COUNTDOWN:
        this.lastSaid = -1;
        this.message = tName(this.drill);
        break;
      case Phase.RUNNING: {
        this.runStart = t;
        const c = this.cal || DEFAULT_CAL;
        const cfg = configForDrill(this.drill);
        if (this.drill.game) {
          this.game = new TargetGame(this.drill.game, maxHeight(this.drill), t, (cue) => this.emitCue(cue));
        } else {
          this.classifier = this.twoBall ? new TwoBallClassifier(cfg, c) : this.bodyOnly ? new BodyOnlyClassifier(cfg, c) : new SingleBallClassifier(cfg, c);
        }
        this.message = tPatternLabel(this.drill);
        this.say('Go', 'go', true);
        break;
      }
      case Phase.DONE: {
        this.endT = t;
        const judged = this.reps.filter((r) => r.verdict !== Verdict.UNSEEN).length;
        const clean = this.reps.filter((r) => r.verdict === Verdict.CLEAN).length;
        const g = this.game ? this.game.view : null;
        if (g) {
          this.message = tr('Done. Score {0}, {1} targets', g.score, g.hits);
          this.say('Done. Score {0}, {1} targets', 'done', true, g.score, g.hits);
        } else {
          this.message = tr('Done. {0} of {1} clean', clean, judged);
          this.say('Done. {0} of {1} clean', 'done', true, clean, judged);
        }
        break;
      }
      default: break;
    }
  }

  framing(f) {
    const t = f.t;
    const b = f.body;
    if (b && b.valid) {
      const near = f.balls.filter((d) => d.score >= START_SCORE && plausible(d, b)).length;
      if (near >= 1) this.lastOneBall = t;
      if (near >= 2) this.lastTwoBalls = t;
    }
    const recent = this.lastTwoBalls >= 0 && t - this.lastTwoBalls <= BALL_RECENT_MS ? 2 : this.lastOneBall >= 0 && t - this.lastOneBall <= BALL_RECENT_MS ? 1 : 0;
    let issue = framingCheck(f, this.ballsNeeded, recent);
    const ballMissing = issue === 'NO_BALL' || issue === 'NO_TWO_BALLS';
    if (!ballMissing) this.noBallSince = -1;
    else if (this.noBallSince < 0) this.noBallSince = t;
    else if (this.canFallBack && t - this.noBallSince >= BALL_FALLBACK_MS) {
      this.bodyOnly = true;
      this.noBallSince = -1;
      this.say(FALLBACK_MSG, 'fallback', true);
      issue = framingCheck(f, this.ballsNeeded, recent);
    }
    this.issue = issue;
    if (issue == null) {
      if (this.okSince < 0) this.okSince = t;
      this.message = tr('Hold it there…');
      if (t - this.okSince >= FRAMING_OK_MS) this.enter(this.cal == null ? Phase.CALIB_TALL : Phase.COUNTDOWN, t);
    } else {
      this.okSince = -1;
      this.message = tr(FramingIssue[issue]);
      this.say(FramingIssue[issue], `frame_${issue}`);
    }
  }

  calibrating(f) {
    const t = f.t;
    const el = t - this.phaseStart;
    const list = this.phase === Phase.CALIB_TALL ? this.tallBodies : this.stanceBodies;
    const b = f.body;
    if (el >= CALIB_PREP_MS && el <= CALIB_PREP_MS + CALIB_HOLD_MS && b && b.valid) list.push(b);
    if (el <= CALIB_PREP_MS + CALIB_HOLD_MS) return;
    if (list.length < 5) return this.enter(this.phase, t);
    if (this.phase === Phase.CALIB_TALL) return this.enter(Phase.CALIB_STANCE, t);
    const c = Calibration.from(this.tallBodies, this.stanceBodies);
    if (!c) return this.enter(Phase.CALIB_TALL, t);
    this.cal = c;
    this.onCalibrated(c);
    this.say('Calibrated', 'calibrated', true);
    this.enter(Phase.COUNTDOWN, t);
  }

  countdown(t) {
    const el = t - this.phaseStart;
    const n = 3 - Math.floor(el / 1000);
    if (n >= 1 && n <= 3 && n !== this.lastSaid) {
      this.lastSaid = n;
      this.say('{0}', `count${n}`, true, n);
    }
    if (el >= 3000) this.enter(Phase.RUNNING, t);
  }

  running(f) {
    const t = f.t;
    if (this.game) {
      this.game.onFrame(f, this.ballBoxes.boxes);
      if (t - this.runStart >= this.drill.target.value * 1000) this.enter(Phase.DONE, t);
      return;
    }
    const c = this.classifier;
    if (!c) return;
    for (const tok of c.onFrame(f)) {
      if (this.trace) this.trace(traceToken(tok));
      if (tok.intervalMs != null && TEMPO_MOVES.has(tok.move)) this.intervals.push(tok.intervalMs);
      for (const r of this.judge.onToken(tok)) this.onRep(r);
    }
    if (this.judge.ignoredStreak >= 3) {
      const first = STEP_LABEL[this.drill.pattern[0]];
      this.emitCue({ text: tr('Start with the {0}', tr(first).toLowerCase()), key: 'start_hint', urgent: false, en: english('Start with the {0}', first.toLowerCase()) });
      this.judge.clearIgnored();
    }
    if (f.body && f.body.valid) this.lastBodyT = t;
    else if (this.lastBodyT >= 0 && t - this.lastBodyT > 2000) this.say('Step back into the frame', 'nobody');
    const el = t - this.runStart;
    const judged = this.reps.filter((r) => r.verdict !== Verdict.UNSEEN).length;
    const tg = this.drill.target;
    const finished = tg.type === 'REPS' ? judged >= tg.value || this.reps.length >= tg.value * 2 || el >= MAX_REPS_MS : el >= tg.value * 1000;
    if (finished) this.enter(Phase.DONE, t);
  }

  onRep(r) {
    this.reps.push(r);
    if (this.trace) this.trace({ type: 'rep', t: r.t, verdict: r.verdict, faults: [...r.faults].map((x) => x.name) });
    if (r.verdict === Verdict.CLEAN) {
      this.lastFault = null;
      const clean = this.reps.filter((x) => x.verdict === Verdict.CLEAN).length;
      if (this.drill.pattern.length > 1) this.say('Clean', 'clean');
      else if (clean % 5 === 0) this.say('{0}', 'tally', false, clean);
    } else if (r.verdict === Verdict.FAULT) {
      let top = null;
      for (const x of r.faults) if (!top || x.ordinal < top.ordinal) top = x;
      this.lastFault = top;
      if (top) this.say(top.cue, `f_${top.name}`);
    } else this.say("Didn't see that one", 'unseen');
  }

  say(text, key, urgent = false, ...args) {
    this.emitCue({ text: tr(text, ...args), key, urgent, en: english(text, ...args) });
  }

  publish(f) {
    const t = f.t;
    const ft = this.frameTimes;
    const fps = ft.length >= 2 ? ((ft.length - 1) * 1000) / Math.max(1, ft[ft.length - 1] - ft[0]) : 0;
    const countdown = this.phase === Phase.COUNTDOWN ? Math.min(3, Math.max(1, 3 - Math.floor((t - this.phaseStart) / 1000))) : 0;
    const elapsed = this.phase === Phase.RUNNING ? t - this.runStart : this.phase === Phase.DONE ? this.endT - this.runStart : 0;
    this.state = {
      phase: this.phase,
      message: this.message,
      issue: this.phase === Phase.FRAMING ? this.issue : null,
      countdown,
      elapsedMs: elapsed,
      reps: this.reps.map((r) => r.verdict),
      clean: this.reps.filter((r) => r.verdict === Verdict.CLEAN).length,
      fault: this.reps.filter((r) => r.verdict === Verdict.FAULT).length,
      unseen: this.reps.filter((r) => r.verdict === Verdict.UNSEEN).length,
      lastFault: this.lastFault,
      frame: f,
      boxes: this.ballBoxes.boxes,
      lockRate: this.ballBoxes.lockRate,
      fps,
      game: this.game ? this.game.view : null,
      nextStep: this.judge.position,
      bodyOnly: this.bodyOnly,
    };
  }
}

/** Same trace lines as the Android app (TraceFormat), so a web set can be replayed in TraceReplayTest. */
export function traceFrame(fr) {
  const r = (v) => Math.round(v * 1e4) / 1e4;
  return {
    type: 'frame', t: fr.t, aspect: r(fr.aspect), lum: r(fr.luminance),
    pose: fr.body ? fr.body.pts.map((p) => (p ? [r(p.x), r(p.y), r(p.v)] : null)) : null,
    balls: fr.balls.map((d) => [r(d.x), r(d.y), r(d.r), r(d.score)]),
  };
}
export const traceToken = (tok) => ({ type: 'token', t: tok.t, move: tok.move, hand: tok.hand, faults: [...tok.faults].map((f) => f.name), interval: tok.intervalMs, lean: Math.round(tok.lean * 1e4) / 1e4, bodyOnly: tok.bodyOnly });

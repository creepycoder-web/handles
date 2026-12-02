// What the web app keeps on this phone (localStorage): settings, calibration and every saved set.
// Port of the parts of domain/progress/Progression.kt the web version shows.
import { Calibration } from '../core/body.js';

const KEY = 'handles.v1';
const SESSIONS_TO_PASS = 3;

function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return JSON.parse(raw);
  } catch (e) { /* private mode or blocked storage: start fresh */ }
  return {};
}
const state = Object.assign({ lang: null, voice: true, camera: 'environment', calibration: null, attempts: [] }, load());

function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch (e) { /* storage full or blocked: keep going in memory */ }
}

export const store = {
  get lang() { return state.lang; },
  set lang(v) { state.lang = v; save(); },
  get voice() { return state.voice; },
  set voice(v) { state.voice = v; save(); },
  get camera() { return state.camera; },
  set camera(v) { state.camera = v; save(); },
  get calibration() { return Calibration.fromJSON(state.calibration); },
  set calibration(c) { state.calibration = c ? c.toJSON() : null; save(); },
  get attempts() { return state.attempts; },

  addAttempt(drillId, s) {
    const now = new Date();
    const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const a = {
      drillId, startedAt: now.getTime(), day, clean: s.clean, fault: s.fault, unseen: s.unseen,
      topFault: s.topFault ? s.topFault.name : null, tempo: s.tempo, judgeable: s.judgeable, qualifies: s.qualifies,
      bodyOnly: s.bodyOnly, durationMs: s.durationMs, score: s.score || 0,
    };
    state.attempts.push(a);
    if (state.attempts.length > 2000) state.attempts.splice(0, state.attempts.length - 2000);
    save();
    return a;
  },

  attemptsFor(id) { return state.attempts.filter((a) => a.drillId === id); },
  passCount(id) { return Math.min(SESSIONS_TO_PASS, new Set(this.attemptsFor(id).filter((a) => a.qualifies).map((a) => a.day)).size); },
  passed(id) { return this.passCount(id) >= SESSIONS_TO_PASS; },
  bestCleanPct(id) {
    const j = this.attemptsFor(id).filter((a) => a.judgeable);
    return j.length ? Math.max(...j.map((a) => (a.clean + a.fault ? a.clean / (a.clean + a.fault) : 0))) : null;
  },
  bestScore(id) {
    const s = Math.max(0, ...this.attemptsFor(id).map((a) => a.score || 0));
    return s > 0 ? s : null;
  },
  doneToday(id) {
    const now = new Date();
    const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    return this.attemptsFor(id).some((a) => a.day === day);
  },
  streak() {
    const days = new Set(state.attempts.map((a) => a.day));
    const fmt = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const d = new Date();
    if (!days.has(fmt(d))) d.setDate(d.getDate() - 1);
    let n = 0;
    while (days.has(fmt(d))) {
      n++;
      d.setDate(d.getDate() - 1);
    }
    return n;
  },
};
export { SESSIONS_TO_PASS };

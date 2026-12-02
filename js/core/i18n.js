// Port of domain/i18n/I18n.kt. English is the key; tr(en) gives Thai when Thai is on.
import { STEP_LABEL } from './model.js';

export const I18n = { lang: 'en', thai: {}, thaiDrills: {} };

export const fill = (s, args) => args.reduce((out, a, i) => out.split(`{${i}}`).join(String(a)), s);
export function tr(en, ...args) {
  const s = I18n.lang === 'th' ? I18n.thai[en] || en : en;
  return args.length ? fill(s, args) : s;
}
export const english = (en, ...args) => (args.length ? fill(en, args) : en);

const thaiOf = (d) => (I18n.lang === 'th' ? I18n.thaiDrills[d.id] : null);
export const tName = (d) => (thaiOf(d) || d).name;
export const tSummary = (d) => (thaiOf(d) || d).summary;
export const tSteps = (d) => (thaiOf(d) || d).steps;
export const tCues = (d) => (thaiOf(d) || d).cues;
export const tPatternLabel = (d) => d.pattern.map((s) => tr(STEP_LABEL[s])).join(' → ');
export const targetLabel = (tg) => (tg.type === 'REPS' ? tr('{0} reps', tg.value) : tr('{0} seconds', tg.value));

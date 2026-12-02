// Port of domain/model/Model.kt (the enums the judging uses).

export const Move = Object.freeze({
  POUND: 'POUND', INSIDE: 'INSIDE', CROSS: 'CROSS', BETWEEN: 'BETWEEN', BEHIND: 'BEHIND', HESI: 'HESI', HANG: 'HANG',
  SPIN: 'SPIN', RETREAT: 'RETREAT', TWO_TOGETHER: 'TWO_TOGETHER', TWO_ALT: 'TWO_ALT', SWITCH: 'SWITCH', UNKNOWN: 'UNKNOWN',
});

/** Pattern steps as written in drills.json, with their English labels. */
export const STEP_LABEL = Object.freeze({
  POUND: 'Pound', POUND_L: 'Left pound', POUND_R: 'Right pound', V: 'V-dribble', INOUT: 'In-and-out', CROSS: 'Crossover',
  BETWEEN: 'Between', BEHIND: 'Behind', HESI: 'Hesi', HANG: 'Hang', SPIN: 'Spin', RETREAT: 'Snatch-back',
  TWO_TOGETHER: 'Together', TWO_ALT: 'Alternate',
});

/** Two-letter codes under each bar of the move barcode. */
export const STEP_CODE = Object.freeze({
  POUND: 'PD', POUND_L: 'LP', POUND_R: 'RP', V: 'V', INOUT: 'IO', CROSS: 'CR', BETWEEN: 'BT', BEHIND: 'BH', HESI: 'HS',
  HANG: 'HG', SPIN: 'SP', RETREAT: 'SB', TWO_TOGETHER: '2T', TWO_ALT: '2A',
});

/** Bar weight per move in the barcode. */
export const STEP_BAR = Object.freeze({
  POUND: 0.3, POUND_L: 0.3, POUND_R: 0.3, HESI: 0.4, V: 0.5, INOUT: 0.5, HANG: 0.6, BETWEEN: 0.7, RETREAT: 0.75,
  CROSS: 0.85, BEHIND: 1.0, TWO_TOGETHER: 1.0, TWO_ALT: 1.0, SPIN: 1.15,
});

/** Faults in priority order: [name, spoken cue, label, tip]. */
export const FAULTS = [
  ['TOO_HIGH', 'Lower', 'Too high', 'Keep the ball under your knee. Pound it down hard so it gets back to your hand faster.'],
  ['EYES_DOWN', 'Eyes up', 'Eyes down', "Look at the phone like it's your defender. Feel the ball, don't watch it."],
  ['STANDING_TALL', 'Sit down', 'Standing tall', 'Bend your knees and sit in your stance. Low body, low ball.'],
  ['NARROW', 'Wider', 'Too narrow', 'Push the cross wide, outside your body, so the defender has to move.'],
  ['NO_SELL', 'Sell it', 'No sell', 'Sell the fake: dip the shoulder on an in-and-out, rise up on a hesi.'],
  ['TOO_SLOW', 'Faster', 'Too slow', 'Speed up. Quicker hands, same low height.'],
  ['WRONG_MOVE', 'Wrong move', 'Wrong move', 'Do the moves in the order shown.'],
  ['WRONG_HAND', 'Other hand', 'Wrong hand', 'Use the hand the drill asks for.'],
  ['EXTRA_DRIBBLE', 'No extra dribble', 'Extra dribble', 'Chain the moves without a pound dribble in between.'],
  ['WIDE_SPIN', 'Keep it tight', 'Loose spin', 'Pull the ball in tight to your hip as you spin.'],
  ['OUT_OF_SYNC', 'Stay on the beat', 'Out of rhythm', 'Keep both balls on the beat: together means together.'],
].map(([name, cue, label, tip], ordinal) => Object.freeze({ name, cue, label, tip, ordinal }));
export const Fault = Object.freeze(Object.fromEntries(FAULTS.map((f) => [f.name, f])));

export const Verdict = Object.freeze({ CLEAN: 'CLEAN', FAULT: 'FAULT', UNSEEN: 'UNSEEN' });

/** A move token: {move, t, hand, faults:Set<Fault>, intervalMs, lean, bodyOnly}. */
export function token(move, t, hand = null, faults = new Set(), intervalMs = null, lean = 0, bodyOnly = false) {
  return { move, t, hand, faults: new Set(faults), intervalMs, lean, bodyOnly };
}

export const isTwoBall = (d) => d.pattern.some((s) => s === 'TWO_TOGETHER' || s === 'TWO_ALT');
export const isGame = (d) => !!d.game;
export const repWindowMs = (d) => (d.maxRepMs != null ? d.maxRepMs : 1500 * d.pattern.length);
export const maxHeight = (d) => (d.maxHeight != null ? d.maxHeight : 1.0);

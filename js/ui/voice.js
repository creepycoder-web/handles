// Spoken cues through the browser's own voice (iPhone: Siri voices). Thai when a Thai voice is installed,
// otherwise the same words in English, like the Android app.
import { CueThrottle } from '../core/engine.js';
import { I18n } from '../core/i18n.js';

const synth = typeof window !== 'undefined' ? window.speechSynthesis : null;
let voices = [];
function refresh() {
  voices = synth ? synth.getVoices() : [];
}
if (synth) {
  refresh();
  synth.addEventListener && synth.addEventListener('voiceschanged', refresh);
}
const pick = (lang) => voices.find((v) => v.lang && v.lang.toLowerCase().startsWith(lang) && v.localService) || voices.find((v) => v.lang && v.lang.toLowerCase().startsWith(lang));

export class Voice {
  constructor(enabled) {
    this.enabled = enabled && !!synth;
    this.throttle = new CueThrottle();
  }
  /** iOS only speaks after a tap: call this from the tap that starts the drill. */
  static unlock() {
    if (!synth) return;
    refresh();
    const u = new SpeechSynthesisUtterance(' ');
    u.volume = 0;
    synth.speak(u);
  }
  say(cue, now = performance.now()) {
    if (!this.enabled || !this.throttle.allow(cue.key, now, cue.urgent)) return;
    const thai = I18n.lang === 'th' ? pick('th') : null;
    const text = thai || I18n.lang !== 'th' ? cue.text : cue.en;
    const u = new SpeechSynthesisUtterance(text);
    const v = thai || pick('en');
    if (v) u.voice = v;
    u.lang = thai ? 'th-TH' : 'en-US';
    u.rate = 1.05;
    // An urgent cue (countdown, go, done) cuts off whatever is still being said.
    if (cue.urgent) synth.cancel();
    synth.speak(u);
  }
  stop() { if (synth) synth.cancel(); }
}

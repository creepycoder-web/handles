// Handles web: drills list → drill (animated example) → camera run → result. Hash routes, no build step.
import { I18n, tr, tName, tSummary, tSteps, tCues, tPatternLabel } from './core/i18n.js';
import { STEP_LABEL, isGame, repWindowMs } from './core/model.js';
import { Choreo } from './core/choreo.js';
import { drawDemo } from './ui/demo.js';
import { h, star, moveStrip, setStripCurrent } from './ui/dom.js';
import { store, SESSIONS_TO_PASS } from './ui/store.js';
import { runScreen } from './ui/run.js';
import { FAULTS } from './core/model.js';

const LEVELS = [
  ['BEGINNER', 'Beginner', 'The Blacktop', '#C9A37A'],
  ['PRO', 'Pro', 'The Gym', '#F3EFE6'],
  ['MASTER', 'Master', 'The Arena', '#E0BE5C'],
  ['GRANDMASTER', 'Grandmaster', 'The Rooftop', '#B9A4F2'],
  ['KYRIE', 'Kyrie', "Kyrie's Court", '#7FDCCB'],
];
const SLOW = 0.5;

const app = document.getElementById('app');
let drills = [];
let cleanup = null;
let lastResult = null;

async function boot() {
  const lang = store.lang || ((navigator.language || '').toLowerCase().startsWith('th') ? 'th' : 'en');
  const [d] = await Promise.all([fetch('data/drills.json').then((r) => r.json()), setLang(lang, false)]);
  drills = Array.isArray(d) ? d : d.drills;
  window.addEventListener('hashchange', route);
  route();
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
}

async function setLang(lang, rerender = true) {
  if (lang === 'th' && !Object.keys(I18n.thai).length) {
    const files = ['ui', 'web', '1_beginner', '2_pro', '3_master', '4_grandmaster', '5_kyrie'];
    const parts = await Promise.all(files.map((f) => fetch(`data/th/${f}.json`).then((r) => (r.ok ? r.json() : {})).catch(() => ({}))));
    I18n.thai = { ...parts[0], ...parts[1] };
    I18n.thaiDrills = Object.assign({}, ...parts.slice(2));
  }
  I18n.lang = lang;
  store.lang = lang;
  document.documentElement.lang = lang;
  document.documentElement.classList.toggle('th', lang === 'th');
  if (rerender) route();
}

function route() {
  if (cleanup) {
    try { cleanup(); } catch (e) { console.error(e); }
    cleanup = null;
  }
  const [, screen, id] = (location.hash || '#/').split('/');
  const drill = id && drills.find((d) => d.id === decodeURIComponent(id));
  app.replaceChildren();
  window.scrollTo(0, 0);
  if (screen === 'drill' && drill) cleanup = drillScreen(drill);
  else if (screen === 'run' && drill) cleanup = runScreen(app, drill, { onDone: (summary) => { lastResult = { drill, summary }; go(`#/result/${drill.id}`, true); }, onExit: () => go(`#/drill/${drill.id}`, true) });
  else if (screen === 'result' && drill && lastResult && lastResult.drill === drill) cleanup = resultScreen(drill, lastResult.summary);
  else if (screen === 'result' && drill) go(`#/drill/${drill.id}`, true);
  else cleanup = homeScreen(screen === 'level' ? id : null);
}
const go = (hash, replace = false) => (replace ? location.replace(hash) : (location.hash = hash));

// ------------------------------------------------------------------ home

function langToggle() {
  return h('div.seg', { role: 'radiogroup', 'aria-label': 'Language' },
    ...[['en', 'EN'], ['th', 'ไทย']].map(([code, label]) => h('button', { role: 'radio', 'aria-checked': String(I18n.lang === code), on: { click: () => setLang(code) } }, label)));
}

function specCells(d) {
  const cells = [];
  if (isGame(d)) {
    cells.push([tr('Game'), tr('{0} s', d.target.value)]);
    const b = store.bestScore(d.id);
    cells.push([tr('Best'), b ? b.toLocaleString() : '—']);
  } else if (d.benchmark) {
    cells.push([tr('Test'), tr('{0} s', d.target.value)]);
    const last = store.attemptsFor(d.id).slice(-1)[0];
    cells.push([tr('Last'), last ? String(last.clean) : '—']);
  } else {
    cells.push([tr('Target'), d.target.type === 'REPS' ? tr('{0} reps', d.target.value) : tr('{0} s', d.target.value)]);
    if (d.pattern.length > 1) cells.push([tr('Moves'), String(d.pattern.length)]);
    const pc = store.passCount(d.id);
    if (!store.passed(d.id)) {
      if (pc > 0) cells.push([tr('Passes'), `${pc}/${SESSIONS_TO_PASS}`]);
      else if (d.minTempo != null) cells.push([tr('Tempo'), tr('{0}/s', d.minTempo.toFixed(1))]);
    }
  }
  if (store.doneToday(d.id)) cells.splice(2, 9, [tr('Today'), tr('Done')]);
  return cells.slice(0, 3);
}

function drillLabel(d) {
  const passed = !isGame(d) && !d.benchmark && store.passed(d.id);
  const el = h(`button.label${passed ? '.passed' : ''}`, { on: { click: () => go(`#/drill/${d.id}`) } },
    h('div.main',
      h('div.name', h('span', tName(d)), d.gate ? star() : null),
      h('div.specs', ...specCells(d).map(([k, v]) => h('div.spec', h('small', k), h('b', v))))),
    h('div.end', moveStrip(d.pattern.slice(0, 6), { unit: d.pattern.length > 4 ? 8 : 11, bar: 30 })),
    passed ? h('span.stamp', tr('Passed')) : null);
  return el;
}

function homeScreen(tabId) {
  const tabs = [...LEVELS.map(([id, label]) => [id, tr(label)]), ['GAMES', tr('Games')], ['TESTS', tr('Tests')]];
  let tab = tabId && tabs.some((t) => t[0] === tabId) ? tabId : sessionStorage.getItem('handles.tab') || 'BEGINNER';
  const list = h('div.labels');
  const band = h('div');
  const tabBar = h('div.tabs', { role: 'tablist' });
  const show = () => {
    try { sessionStorage.setItem('handles.tab', tab); } catch (e) { /* ignore */ }
    [...tabBar.children].forEach((b) => b.setAttribute('aria-selected', String(b.dataset.id === tab)));
    const lv = LEVELS.find((l) => l[0] === tab);
    let pool;
    if (tab === 'GAMES') pool = drills.filter(isGame);
    else if (tab === 'TESTS') pool = drills.filter((d) => d.benchmark);
    else pool = drills.filter((d) => d.level === tab && !d.benchmark && !isGame(d));
    const gates = pool.filter((d) => d.gate);
    band.replaceChildren(lv
      ? h('div.band', { style: `background:${lv[3]}` },
        h('div', h('small', tr(lv[2])), h('b', tr(lv[1]))),
        h('small', tr('{0} of {1} gate drills passed', gates.filter((d) => store.passed(d.id)).length, gates.length)))
      : h('p.world', tab === 'GAMES' ? tr('Target games: keep dribbling and hit the squares that pop up.') : tr('A timed test to see how far you have come. Take one every two weeks.')));
    list.replaceChildren(...pool.map(drillLabel));
  };
  for (const [id, label] of tabs) {
    tabBar.append(h('button.tab', { role: 'tab', 'data-id': id, on: { click: () => { tab = id; show(); } } }, label));
  }
  const streak = store.streak();
  app.append(h('main.page',
    h('header.top', h('h1.wordmark', 'Handles', h('span', '.')), langToggle()),
    h('p.lead', streak > 1 ? tr('{0} days in a row. Keep it going.', streak) : tr('Pick a drill, watch the example, then let the camera count your reps.')),
    tabBar, band, list,
    h('p.small', { style: 'margin-top:28px' }, tr('Your sets are saved on this phone only.'))));
  show();
  const sel = tabBar.querySelector('[aria-selected="true"]');
  if (sel) sel.scrollIntoView({ block: 'nearest', inline: 'center' });
  return null;
}

// ------------------------------------------------------------------ drill

function demo(d) {
  const choreo = Choreo.of(d.pattern, d.game || null);
  let slow = true, paused = false, clock = choreo.stillMs, last = performance.now(), raf = 0, shownStep = -1;
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduce) paused = true;
  const canvas = h('canvas', { role: 'img', 'aria-label': tr('Animated example of {0}', tPatternLabel(d)) });
  const moveName = h('div.move');
  const pausedTag = h('div.paused', { hidden: !paused }, tr('PAUSED'));
  const stage = h('div.stage', { role: 'button', tabindex: '0', 'aria-label': tr('Pause') }, canvas, moveName, pausedTag, h('div.side.l', tr('YOUR LEFT')), h('div.side.r', tr('YOUR RIGHT')));
  const strip = d.pattern.length > 1 ? moveStrip(d.pattern, { unit: 10, bar: 22, current: 0 }) : h('div.strip');
  const speed = h('div.seg', { role: 'radiogroup', 'aria-label': tr('Speed') });
  const setSlow = (v) => {
    slow = v;
    [...speed.children].forEach((b, i) => b.setAttribute('aria-checked', String((i === 0) === slow)));
  };
  speed.append(h('button', { role: 'radio', on: { click: () => setSlow(true) } }, tr('SLOW')), h('button', { role: 'radio', on: { click: () => setSlow(false) } }, tr('REAL SPEED')));
  setSlow(true);
  const toggle = () => {
    paused = !paused;
    pausedTag.hidden = !paused;
    stage.setAttribute('aria-label', paused ? tr('Play') : tr('Pause'));
    last = performance.now();
  };
  stage.addEventListener('click', toggle);
  stage.addEventListener('keydown', (e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); toggle(); } });
  const g = canvas.getContext('2d');
  const frameFn = (now) => {
    const dt = now - last;
    last = now;
    if (!paused) clock = (clock + dt * (slow ? SLOW : 1)) % choreo.periodMs;
    const r = canvas.getBoundingClientRect();
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    const W = Math.round(r.width * dpr), H = Math.round(r.height * dpr);
    if (W && H) {
      if (canvas.width !== W || canvas.height !== H) {
        canvas.width = W;
        canvas.height = H;
      }
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      const pose = choreo.at(clock);
      drawDemo(g, r.width, r.height, pose);
      if (pose.step !== shownStep) {
        shownStep = pose.step;
        moveName.textContent = tr(STEP_LABEL[d.pattern[pose.step]]);
        if (d.pattern.length > 1) setStripCurrent(strip, pose.step);
      }
    }
    raf = requestAnimationFrame(frameFn);
  };
  raf = requestAnimationFrame(frameFn);
  const el = h('section', stage, h('div.demo-row', strip, speed),
    h('p.small', tr('Watch, then copy. It moves like a mirror: your right hand is on the right. Tap to pause.')));
  return { el, stop: () => cancelAnimationFrame(raf) };
}

function drillScreen(d) {
  const dm = demo(d);
  const attempts = store.attemptsFor(d.id);
  const facts = [];
  facts.push([tr('Target'), d.target.type === 'REPS' ? tr('{0} reps', d.target.value) : tr('{0} s', d.target.value)]);
  if (d.minTempo != null) facts.push([tr('Tempo'), tr('{0}/s', d.minTempo.toFixed(1))]);
  if (!isGame(d) && d.pattern.length > 1) facts.push([tr('Rep time'), tr('{0} s', (repWindowMs(d) / 1000).toFixed(1))]);
  if (isGame(d)) {
    const b = store.bestScore(d.id);
    facts.push([tr('Best'), b ? b.toLocaleString() : '—']);
  } else if (!d.benchmark) {
    facts.push([tr('Passes'), `${store.passCount(d.id)}/${SESSIONS_TO_PASS}`]);
    const best = store.bestCleanPct(d.id);
    if (best != null) facts.push([tr('Best'), `${Math.round(best * 100)}%`]);
  } else if (attempts.length) facts.push([tr('Last'), String(attempts[attempts.length - 1].clean)]);
  const yt = 'https://www.youtube.com/results?search_query=' + encodeURIComponent(`${d.name} basketball dribble drill`);
  app.append(h('main.page',
    h('header.top', h('a.back', { href: '#/', on: { click: (e) => { e.preventDefault(); history.length > 1 ? history.back() : go('#/', true); } } }, '← ', tr('Drills')), langToggle()),
    h('h1.h1', { style: 'margin-top:12px' }, tName(d), d.gate ? ' ' : null, d.gate ? star() : null),
    h('p.lead', tSummary(d)),
    dm.el,
    h('div.facts', ...facts.map(([k, v]) => h('div', h('small', k), h('b', v)))),
    h('h2.h2', tr('How to do it')),
    h('ol.steps', ...tSteps(d).map((s) => h('li', s))),
    tCues(d).length ? h('h2.h2', tr('Coaching cues')) : null,
    h('ul.cues', ...tCues(d).map((s) => h('li', s))),
    h('div.setup', h('b', tr('Set up: ')), tr('Prop the phone up at waist height, 2.5 to 3.5 m away, so it sees you from head to feet and the floor around you. Good light helps the camera find the ball.')),
    h('div.cta',
      h('button.btn', { on: { click: () => go(`#/run/${d.id}`) } }, tr('Start')),
      h('a.btn.secondary', { href: yt, target: '_blank', rel: 'noopener', style: 'display:flex;align-items:center;justify-content:center;text-decoration:none' }, tr('Watch real examples')))));
  return () => dm.stop();
}

// ------------------------------------------------------------------ result

function resultScreen(d, s) {
  const game = isGame(d);
  const judged = s.clean + s.fault;
  const pct = judged ? Math.round((s.clean / judged) * 100) : 0;
  const kids = [];
  if (game) {
    kids.push(h('div.score', h('b', s.score.toLocaleString()), h('span', tr('points'))));
    kids.push(h('div.facts', h('div', h('small', tr('Hits')), h('b', String(s.clean))), h('div', h('small', tr('Misses')), h('b', String(s.fault))),
      s.tempo != null ? h('div', h('small', tr('Tempo')), h('b', tr('{0}/s', s.tempo.toFixed(1)))) : null));
  } else {
    kids.push(h('div.score', h('b', String(s.clean)), h('span', tr('of {0} clean', judged))));
    kids.push(h('div.facts',
      h('div', h('small', tr('Clean')), h('b', `${pct}%`)),
      h('div', h('small', tr('Fault')), h('b', String(s.fault))),
      h('div', h('small', tr('Unseen')), h('b', String(s.unseen))),
      s.tempo != null ? h('div', h('small', tr('Tempo')), h('b', tr('{0}/s', s.tempo.toFixed(1)))) : null));
  }
  if (!s.judgeable) {
    kids.push(h('div.verdict.no', h('span.stamp', tr('Not judged'))));
    kids.push(h('p.lead', tr('The camera missed too much of that set to grade it. Step back so it sees your feet, and find better light.')));
  } else if (!d.benchmark) {
    kids.push(h('div', h('div.verdict', { class: `verdict ${s.qualifies ? 'ok' : 'no'}` }, h('span.stamp', s.qualifies ? tr('Counts') : tr('Not yet')))));
    kids.push(h('p.lead', s.qualifies
      ? tr('Pass {0} of {1}. Pass on {1} different days to clear the drill.', store.passCount(d.id), SESSIONS_TO_PASS)
      : game ? tr('Hit at least {0} targets with 80% or better to count.', 12) : tr('Get 80% of your reps clean at the drill’s tempo to count.')));
  }
  const top = s.topFault ? FAULTS.find((f) => f.name === s.topFault.name) : null;
  if (top) kids.push(h('div.tip', h('b', tr(top.label)), tr(top.tip)));
  if (s.bodyOnly) kids.push(h('p.small', tr("The camera couldn't find the ball, so this set was counted from your hands.")));
  app.append(h('main.page',
    h('header.top', h('a.back', { href: `#/drill/${d.id}`, on: { click: (e) => { e.preventDefault(); go(`#/drill/${d.id}`, true); } } }, '← ', tName(d))),
    h('h1.h1', { style: 'margin-top:12px' }, tr('Set done')),
    ...kids,
    h('div.cta',
      h('button.btn', { on: { click: () => go(`#/run/${d.id}`, true) } }, tr('Go again')),
      h('button.btn.secondary', { on: { click: () => go('#/', true) } }, tr('All drills')))));
  return null;
}

boot().catch((e) => {
  console.error(e);
  app.replaceChildren(h('main.page', h('h1.h1', 'Handles'), h('p.lead', 'Could not load the drills. Check the connection and reload.')));
});

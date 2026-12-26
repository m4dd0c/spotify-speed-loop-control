// Runs in the page's own JS world at document_start: Spotify plays through a media
// element that is never attached to the DOM, so it has to be caught at play() time.
(() => {
  'use strict';

  const MIN_SPEED = 0.25;
  const MAX_SPEED = 3;
  const PRESETS = [0.5, 0.75, 1, 1.5, 2];
  const RAMP_STEPS = [0.05, 0.1, 0.25]; // speed added per loop in progressive mode
  const RAMP_TARGETS = [1, 1.25, 1.5, 2, 3];
  const STEP = 0.05;
  const MIN_LOOP = 0.5; // seconds
  const PITCH_KEY = 'spc-preserve-pitch';

  const state = {
    speed: 1, // 1 means "leave Spotify's own rate alone" (podcasts have their own control)
    preservePitch: localStorage.getItem(PITCH_KEY) !== 'false',
    a: null, // { time: media element seconds, label: position text, at: fraction of the track }
    b: null,
    track: '',
    startAtA: false, // loop was set before any audio had played
    progressive: false,
    step: 0.05,
    target: 1,
  };

  // ---------------------------------------------------------------- media

  const proto = HTMLMediaElement.prototype;
  const rateProp = Object.getOwnPropertyDescriptor(proto, 'playbackRate');
  const nativePlay = proto.play;
  const media = new Set();
  const spotifyRate = new WeakMap(); // the rate Spotify last asked for
  let active = null;
  const started = new WeakSet(); // elements that have actually produced playback
  const isLive = () => active !== null && started.has(active);

  // Excludes the muted, looping "Canvas" videos in the Now Playing view.
  const isTrack = (el) => !el.muted && !el.loop;

  function applyRate(el) {
    if (!isTrack(el)) return;
    const rate = state.speed !== 1 ? state.speed : spotifyRate.get(el) ?? 1;
    if (rateProp.get.call(el) !== rate) rateProp.set.call(el, rate);
    if (el.preservesPitch !== state.preservePitch) el.preservesPitch = state.preservePitch;
  }

  Object.defineProperty(proto, 'playbackRate', {
    ...rateProp,
    set(value) {
      spotifyRate.set(this, value);
      rateProp.set.call(this, state.speed !== 1 && isTrack(this) ? state.speed : value);
    },
  });

  function onMediaEvent(event) {
    const el = event.currentTarget;
    if (event.type === 'playing' && isTrack(el)) {
      active = el;
      started.add(el);
    }
    applyRate(el); // loading a new source resets the rate
  }

  proto.play = function (...args) {
    if (!media.has(this)) {
      media.add(this);
      for (const type of ['playing', 'loadedmetadata', 'ratechange']) {
        this.addEventListener(type, onMediaEvent);
      }
    }
    if (isTrack(this)) active = this;
    applyRate(this);
    return nativePlay.apply(this, args);
  };

  // ---------------------------------------------------------------- state changes

  function setSpeed(value) {
    const snapped = Math.round(value / STEP) * STEP;
    state.speed = Number(Math.min(MAX_SPEED, Math.max(MIN_SPEED, snapped)).toFixed(2));
    media.forEach(applyRate);
    render();
  }

  function setPreservePitch(on) {
    state.preservePitch = on;
    localStorage.setItem(PITCH_KEY, String(on));
    media.forEach(applyRate);
    render();
  }

  const $ = (testId) => document.querySelector(`[data-testid="${testId}"]`);

  function seconds(text) {
    const parts = (text || '').replace('-', '').split(':').map(Number);
    return parts.some(Number.isNaN) ? NaN : parts.reduce((total, n) => total * 60 + n, 0);
  }

  function formatTime(total) {
    const s = Math.max(0, Math.floor(total));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }

  // Before the first play there is no audio to ask, only the position Spotify shows.
  function mark() {
    const text = $('playback-position')?.textContent.trim();
    const time = isLive() ? active.currentTime : text ? seconds(text) : NaN;
    if (!Number.isFinite(time)) return null;
    return { time, label: text || formatTime(time), at: fraction(time) };
  }

  // Where the point sits on the progress bar. The position text is whole seconds, so
  // the media clock is preferred whenever the two agree.
  function fraction(time) {
    const position = seconds($('playback-position')?.textContent);
    const text = $('playback-duration')?.textContent.trim() || '';
    const total = text.startsWith('-') ? position + seconds(text) : seconds(text);
    const exact = Math.abs(time - position) < 1.5 ? time : position;
    const at = exact / total;
    return Number.isFinite(at) ? Math.min(1, Math.max(0, at)) : null;
  }

  // Latest usable B: reaching the very end would skip to the next song.
  function latestB(point) {
    const text = $('playback-duration')?.textContent.trim() || '';
    const position = seconds($('playback-position')?.textContent);
    const remaining = text.startsWith('-') ? seconds(text) : seconds(text) - position;
    return Number.isFinite(remaining) ? point.time + remaining - 1 : Infinity;
  }

  function setA() {
    const point = mark();
    if (!point) return;
    state.a = point;
    if (state.b && state.b.time - state.a.time < MIN_LOOP) {
      state.b = null;
    }
    render();
  }

  function setB() {
    const point = state.a && mark();
    if (!point) return;
    const latest = latestB(point);
    if (latest < point.time) {
      point.time = latest;
      point.at = fraction(latest);
    }
    if (point.time - state.a.time < MIN_LOOP) return;
    state.b = point;
    if (isLive()) seek(state.a.time);
    else state.startAtA = true;
    render();
  }

  function clearLoop() {
    state.a = state.b = null;
    state.startAtA = false;
    render();
  }

  function seek(time) {
    if (active) active.currentTime = time;
  }

  // Progressive mode: each repeat is a step faster, up to the target.
  function speedUp() {
    if (!state.progressive || state.speed >= state.target) return;
    setSpeed(Math.min(state.target, state.speed + state.step));
  }

  // A new song starts at normal speed with no loop.
  function checkTrack() {
    const widget = $('now-playing-widget');
    const key = widget?.getAttribute('aria-label') || widget?.textContent || '';
    if (!key || key === state.track) return;
    const changed = state.track !== '';
    state.track = key;
    if (changed) {
      clearLoop();
      setSpeed(1);
    }
  }

  // ---------------------------------------------------------------- UI

  const svg = (body) =>
    `<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
  const letter = (char) =>
    `<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="currentColor"><text x="8" y="12.5" text-anchor="middle" font-size="13" font-weight="700">${char}</text></svg>`;

  const ICONS = {
    settings: svg('<path d="M2 11.5a6 6 0 1 1 12 0"/><path d="M8 11.5 11 7.5"/><circle cx="8" cy="11.5" r="1"/>'),
    clear: svg('<path d="m4 4 8 8m0-8-8 8"/>'),
  };

  function button(id, icon, onClick) {
    const el = document.createElement('button');
    el.type = 'button';
    el.id = id;
    el.className = 'spc-button';
    el.innerHTML = icon;
    el.addEventListener('click', onClick);
    return el;
  }

  function group(...children) {
    const el = document.createElement('div');
    el.className = 'spc-group';
    el.append(...children);
    return el;
  }

  const chips = (name, values, text) =>
    `<div class="spc-presets" role="group" aria-label="${name}">${values
      .map((v) => `<button type="button" class="spc-chip" data-${name}="${v}">${text(v)}</button>`)
      .join('')}</div>`;

  const ui = {};

  function build() {
    ui.clear = button('spc-clear', ICONS.clear, clearLoop);
    ui.a = button('spc-a', letter('A'), setA);
    ui.b = button('spc-b', letter('B'), setB);
    ui.settings = button('spc-settings', ICONS.settings, () => toggleMenu());
    const spacer = document.createElement('span'); // balances × so play stays centred
    spacer.className = 'spc-spacer';
    ui.left = group(spacer, ui.a);
    ui.right = group(ui.b, ui.clear);

    ui.menu = document.createElement('div');
    ui.menu.id = 'spc-menu';
    ui.menu.hidden = true;
    ui.menu.setAttribute('role', 'dialog');
    ui.menu.setAttribute('aria-label', 'Playback settings');
    ui.menu.innerHTML = `
      <div class="spc-row"><span>Playback speed</span><output id="spc-speed-value"></output></div>
      <div class="spc-row">
        <button type="button" class="spc-step" data-step="-1" aria-label="Decrease speed">−</button>
        <input id="spc-speed" type="range" min="${MIN_SPEED}" max="${MAX_SPEED}" step="${STEP}" aria-label="Playback speed">
        <button type="button" class="spc-step" data-step="1" aria-label="Increase speed">+</button>
      </div>
      ${chips('speed', PRESETS, (v) => `${v}×`)}
      <label class="spc-row"><span>Preserve pitch</span><input id="spc-pitch" class="spc-switch" type="checkbox" role="switch"></label>
      <div class="spc-row spc-section">
        <span class="spc-title"><label for="spc-progressive">Progressive Mode</label>
          <button type="button" id="spc-info" aria-label="About Progressive Mode" aria-describedby="spc-tip" aria-expanded="false">i</button></span>
        <input id="spc-progressive" class="spc-switch" type="checkbox" role="switch">
        <div id="spc-tip" role="tooltip">For practising with an A-B loop: every time the section repeats, it plays a little faster, until it reaches your target speed. Start slow and build up to full speed. It only works while an A-B loop is active: set A and B first, then switch it on. Clearing the loop turns it off.</div>
      </div>
      <div id="spc-hint" class="spc-caption">Set A and B to use this.</div>
      <div id="spc-ramp">
        <div class="spc-caption">Faster each loop by</div>
        ${chips('step', RAMP_STEPS, (v) => `+${v}×`)}
        <div class="spc-caption">Until</div>
        ${chips('target', RAMP_TARGETS, (v) => `${v}×`)}
        <div id="spc-status" class="spc-caption" aria-live="polite"></div>
      </div>`;

    ui.value = ui.menu.querySelector('#spc-speed-value');
    ui.slider = ui.menu.querySelector('#spc-speed');
    ui.pitch = ui.menu.querySelector('#spc-pitch');
    ui.chips = ui.menu.querySelectorAll('.spc-chip');
    ui.progressive = ui.menu.querySelector('#spc-progressive');
    ui.info = ui.menu.querySelector('#spc-info');
    ui.ramp = ui.menu.querySelector('#spc-ramp');
    ui.status = ui.menu.querySelector('#spc-status');
    ui.hint = ui.menu.querySelector('#spc-hint');
    ui.slider.addEventListener('input', () => setSpeed(Number(ui.slider.value)));
    ui.pitch.addEventListener('change', () => setPreservePitch(ui.pitch.checked));
    for (const chip of ui.chips) {
      chip.addEventListener('click', () => {
        const [[name, value]] = Object.entries(chip.dataset);
        if (name === 'speed') return setSpeed(Number(value));
        state[name] = Number(value);
        render();
      });
    }
    ui.progressive.addEventListener('change', () => {
      state.progressive = ui.progressive.checked;
      render();
    });
    // Hover and focus show the tip through CSS; a click pins it for touch screens.
    ui.info.addEventListener('click', () => {
      const open = ui.info.getAttribute('aria-expanded') !== 'true';
      ui.info.setAttribute('aria-expanded', String(open));
    });
    for (const step of ui.menu.querySelectorAll('.spc-step')) {
      step.addEventListener('click', () => setSpeed(state.speed + Number(step.dataset.step) * STEP));
    }

    document.addEventListener('pointerdown', (event) => {
      if (!ui.menu.contains(event.target) && !ui.settings.contains(event.target)) toggleMenu(false);
    }, true);
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') toggleMenu(false);
    });
    window.addEventListener('resize', () => toggleMenu(false));
    buildTimeline();
    render();
  }

  // A and B flags plus the looped section, drawn over Spotify's progress bar.
  function buildTimeline() {
    const part = (className) => {
      const el = document.createElement('div');
      el.className = className;
      return el;
    };
    ui.range = part('spc-range');
    ui.flagA = part('spc-flag spc-flag-a');
    ui.flagB = part('spc-flag spc-flag-b');
    ui.timeline = part('spc-timeline');
    ui.timeline.setAttribute('aria-hidden', 'true');
    ui.timeline.append(ui.range, ui.flagA, ui.flagB);
  }

  function renderTimeline() {
    const { a, b } = state;
    const place = (el, point, name) => {
      el.hidden = point?.at == null;
      if (el.hidden) return;
      el.style.left = `${point.at * 100}%`;
      el.textContent = `${name} ${point.label}`;
    };
    place(ui.flagA, a, 'A');
    place(ui.flagB, b, 'B');
    ui.range.hidden = ui.flagA.hidden || ui.flagB.hidden;
    if (!ui.range.hidden) {
      ui.range.style.left = `${a.at * 100}%`;
      ui.range.style.width = `${Math.max(0, b.at - a.at) * 100}%`;
    }
    ui.timeline.classList.toggle('spc-looping', !!b);
  }

  function toggleMenu(open = ui.menu.hidden) {
    ui.menu.hidden = !open;
    if (!open) ui.info.setAttribute('aria-expanded', 'false');
    if (open) {
      const rect = ui.settings.getBoundingClientRect();
      ui.menu.style.bottom = `${window.innerHeight - rect.top + 12}px`;
      ui.menu.style.right = `${Math.max(8, window.innerWidth - rect.right - 100)}px`;
    }
    render();
  }

  // Spotify re-renders its player bar freely, so this re-attaches whatever got dropped.
  function mount() {
    const back = $('control-button-skip-back');
    const forward = $('control-button-skip-forward');
    const anchor = $('lyrics-button') || $('control-button-queue');
    if (back && !ui.left.isConnected) back.parentElement.prepend(ui.left);
    if (forward && !ui.right.isConnected) forward.parentElement.append(ui.right);
    if (anchor && !ui.settings.isConnected) anchor.after(ui.settings);
    if (!ui.menu.isConnected) document.body.append(ui.menu);
    // The volume slider is also a "progress-bar", so look inside the playback one.
    const playback = $('playback-progressbar');
    const bar = playback?.querySelector('[data-testid="progress-bar"]') || playback;
    if (bar && ui.timeline.parentElement !== bar) {
      if (getComputedStyle(bar).position === 'static') bar.style.position = 'relative';
      bar.append(ui.timeline);
    }
  }

  function describe(el, label, { on = false, disabled = false } = {}) {
    el.title = label;
    el.setAttribute('aria-label', label);
    el.classList.toggle('spc-on', on);
    el.disabled = disabled;
  }

  function render() {
    if (!ui.menu) return;
    const { a, b, speed } = state;
    if (!b) state.progressive = false; // it only exists on top of an A-B loop
    describe(ui.a, a ? `Loop start: ${a.label} (click to move)` : 'Set loop start (A)', { on: !!a });
    describe(ui.b, b ? `Loop end: ${b.label} (click to move)` : 'Set loop end (B)', { on: !!b, disabled: !a });
    describe(ui.clear, 'Clear A and B', { disabled: !a });
    describe(ui.settings, 'Playback settings', { on: speed !== 1 || !ui.menu.hidden });
    ui.settings.setAttribute('aria-expanded', String(!ui.menu.hidden));
    ui.value.textContent = `${speed.toFixed(2)}×`;
    ui.slider.value = String(speed);
    ui.pitch.checked = state.preservePitch;
    for (const chip of ui.chips) {
      const [[name, value]] = Object.entries(chip.dataset);
      chip.setAttribute('aria-pressed', String(Number(value) === state[name]));
    }
    ui.progressive.checked = state.progressive;
    ui.progressive.disabled = !b;
    ui.ramp.hidden = !state.progressive;
    ui.hint.hidden = !!b;
    ui.status.textContent =
      speed >= state.target ? 'At the target. Lower the speed or raise the target.'
      : `Speeding up to ${state.target}× as it loops.`;
    renderTimeline();
  }

  // ---------------------------------------------------------------- clock

  // timeupdate only fires ~4 times a second, too coarse for a tight loop.
  function tick() {
    if (!document.body) return;
    if (!ui.menu) build();
    mount();
    checkTrack();
    if (!state.b || !isLive() || active.seeking) return;
    if (state.startAtA) {
      if (active.paused) return;
      state.startAtA = false;
      seek(state.a.time);
    } else if (active.currentTime >= state.b.time) {
      // Only count a repeat that was played through, not a manual seek past B.
      if (active.currentTime - state.b.time < 1.5) speedUp();
      seek(state.a.time);
    }
  }

  setInterval(tick, 30);
})();

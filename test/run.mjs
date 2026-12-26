// Drives headless Chrome over the DevTools protocol against a mock player bar.
// Usage: node test/run.mjs [screenshot.png]   (set CHROME to override the binary)
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const chrome = spawn(process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', [
  '--headless=new', '--remote-debugging-port=0', '--autoplay-policy=no-user-gesture-required',
  `--user-data-dir=${mkdtempSync(join(tmpdir(), 'spc-'))}`, 'about:blank',
]);
const port = await new Promise((resolve, reject) => {
  chrome.on('error', reject);
  chrome.stderr.on('data', (d) => {
    const match = /ws:\/\/127\.0\.0\.1:(\d+)/.exec(d);
    if (match) resolve(match[1]);
  });
});

try {
  const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
  const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
  await new Promise((resolve) => ws.addEventListener('open', resolve));
  const pending = new Map();
  let id = 0;
  ws.addEventListener('message', ({ data }) => {
    const message = JSON.parse(data);
    pending.get(message.id)?.(message);
  });
  const send = (method, params = {}) => new Promise((resolve) => {
    pending.set(++id, resolve);
    ws.send(JSON.stringify({ id, method, params }));
  });
  const run = async (expression) => {
    const { result } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    assert.ok(!result.exceptionDetails, result.exceptionDetails?.exception?.description);
    return result.result.value;
  };
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const click = (selector) => run(`document.querySelector('${selector}').click()`);

  await send('Page.enable');
  await send('Page.addScriptToEvaluateOnNewDocument', { source: read('../src/content.js') });
  await send('Page.navigate', { url: new URL('mock.html', import.meta.url).href });
  await sleep(500);
  await run(`document.head.insertAdjacentHTML('beforeend', ${JSON.stringify(`<style>${read('../src/content.css')}</style>`)})`);

  // Before anything has played, A and B come from the position Spotify shows.
  const shown = (text) => run(`document.querySelector('[data-testid="playback-position"]').textContent = '${text}'`);
  await shown('0:03');
  await click('#spc-a');
  await shown('0:05');
  await click('#spc-b');
  assert.equal(await run(`document.querySelector('.spc-flag-b').textContent`), 'B 0:05');

  // A detached <audio> playing 10s of silence, like Spotify's.
  await run(`(async () => {
    const rate = 8000, samples = rate * 10;
    const view = new DataView(new ArrayBuffer(44 + samples * 2));
    const text = (at, s) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
    text(0, 'RIFF'); view.setUint32(4, 36 + samples * 2, true); text(8, 'WAVEfmt ');
    view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
    view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true);
    view.setUint16(32, 2, true); view.setUint16(34, 16, true);
    text(36, 'data'); view.setUint32(40, samples * 2, true);
    window.audio = new Audio(URL.createObjectURL(new Blob([view], { type: 'audio/wav' })));
    await audio.play();
  })()`);

  await sleep(300);
  const first = await run('audio.currentTime');
  assert.ok(first >= 3 && first < 5, `first play starts at A, at ${first}`);
  await click('#spc-clear');
  await shown('0:01');
  assert.equal(await run(`document.querySelectorAll('.spc-button').length`), 4);
  assert.equal(await run(`document.querySelector('[data-testid="lyrics-button"]').nextElementSibling.id`), 'spc-settings');

  await click('#spc-settings');
  await run(`const s = document.querySelector('#spc-speed'); s.value = 0.75; s.dispatchEvent(new Event('input'))`);
  assert.equal(await run('audio.playbackRate'), 0.75);
  await run('audio.playbackRate = 1'); // Spotify trying to reset it
  assert.equal(await run('audio.playbackRate'), 0.75);
  assert.equal(await run('audio.preservesPitch'), true);
  for (const speed of [0.25, 3]) {
    await run(`{ const r = document.querySelector('#spc-speed'); r.value = ${speed}; r.dispatchEvent(new Event('input')) }`);
    assert.equal(await run('audio.playbackRate'), speed);
  }
  assert.equal(await run(`document.querySelectorAll('.spc-chip[data-speed]').length`), 5);
  for (const speed of [0.5, 1, 1.5, 2, 0.75]) {
    await click(`.spc-chip[data-speed="${speed}"]`);
    assert.equal(await run('audio.playbackRate'), speed);
    assert.equal(await run(`document.querySelector('.spc-chip[data-speed][aria-pressed="true"]').textContent`), `${speed}×`);
  }
  await click('#spc-pitch');
  assert.equal(await run('audio.preservesPitch'), false);

  const at = (time) => run(`audio.currentTime = ${time};
    document.querySelector('[data-testid="playback-position"]').textContent = '0:0${Math.floor(time)}'`);
  const flag = (name) => run(`document.querySelector('.spc-flag-${name}:not([hidden])')?.textContent ?? null`);
  await at(1);
  await click('#spc-a');
  assert.equal(await flag('a'), 'A 0:01');
  assert.equal(await flag('b'), null);
  await at(2);
  await click('#spc-b');
  assert.equal(await flag('b'), 'B 0:02');
  assert.match(await run(`document.querySelector('.spc-timeline').className`), /spc-looping/);
  assert.ok(Math.abs(parseFloat(await run(`document.querySelector('.spc-range').style.width`)) - 10) < 1);
  await sleep(3000);
  const inside = await run('audio.currentTime');
  assert.ok(inside >= 1 && inside < 2.2, `looped, at ${inside}`);
  if (process.argv[2]) {
    const { result } = await send('Page.captureScreenshot');
    writeFileSync(process.argv[2], Buffer.from(result.data, 'base64'));
  }
  await click('#spc-clear');
  assert.equal(await flag('a'), null);
  await sleep(2000);
  assert.ok(await run('audio.currentTime') > 2.2, 'plays past B once cleared');

  // Hovering a selected chip keeps its text readable.
  const chip = '.spc-chip[data-speed][aria-pressed="true"]';
  const spot = await run(`(() => { const r = document.querySelector('${chip}').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`);
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...spot });
  assert.equal(await run(`document.querySelector('${chip}').matches(':hover')`), true);
  assert.equal(await run(`getComputedStyle(document.querySelector('${chip}')).color`), 'rgb(0, 0, 0)');

  // Progressive mode: each repeat is one step faster and stops at the target.
  const tipShown = () => run(`getComputedStyle(document.querySelector('#spc-tip')).display !== 'none'`);
  assert.equal(await tipShown(), false);
  await click('#spc-info');
  assert.equal(await tipShown(), true);
  await click('#spc-info');
  const progressive = () => run(`(({ checked, disabled }) => ({ checked, disabled }))(document.querySelector('#spc-progressive'))`);
  await click('#spc-clear');
  await click('#spc-progressive');
  assert.deepEqual(await progressive(), { checked: false, disabled: true });
  assert.ok(await run(`document.querySelector('#spc-progressive').offsetParent !== null`), 'disabled, not hidden');
  assert.match(await run(`document.querySelector('#spc-tip').textContent`), /only works while an A-B loop is active/);
  if (process.argv[2]) {
    await click('#spc-info');
    const { result } = await send('Page.captureScreenshot');
    writeFileSync(process.argv[2], Buffer.from(result.data, 'base64'));
    await click('#spc-info');
  }
  await click('.spc-chip[data-speed="0.5"]');
  await at(1);
  await click('#spc-a');
  await at(2);
  await click('#spc-b');
  await click('#spc-progressive');
  await click('.spc-chip[data-step="0.25"]');
  assert.deepEqual(await progressive(), { checked: true, disabled: false });
  assert.equal(await run('audio.playbackRate'), 0.5, 'setting B does not count as a repeat');
  await sleep(2500);
  assert.equal(await run('audio.playbackRate'), 0.75);
  await sleep(4000);
  assert.equal(await run('audio.playbackRate'), 1, 'stops at the target');
  await click('#spc-clear');
  assert.deepEqual(await progressive(), { checked: false, disabled: true });

  // Re-render drops our buttons; they come back.
  await run(`document.querySelector('#spc-settings').remove()`);
  await sleep(100);
  assert.ok(await run(`!!document.querySelector('#spc-settings')`));

  // New song: speed and loop reset.
  await run(`document.querySelector('[data-testid="now-playing-widget"]').setAttribute('aria-label', 'Now playing: Two')`);
  await sleep(100);
  assert.equal(await run('audio.playbackRate'), 1);
  assert.equal(await run(`document.querySelector('#spc-b').disabled`), true);
  assert.equal(await flag('a'), null);
  console.log('All checks passed');
} finally {
  chrome.kill();
}

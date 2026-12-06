const KEY = 'trace';
const IDLE_SECONDS = 300;
const MAX_GAP = 65_000;
const MAX_ROWS = 10_000;
let queue = Promise.resolve();

function target(tab) {
  if (!tab?.url || tab.incognito) return null;
  const url = new URL(tab.url);
  if (!['https://chatgpt.com', 'https://chat.openai.com'].includes(url.origin)) return null;
  return {
    key: url.origin + url.pathname,
    title: (tab.title || 'ChatGPT').replace(/\s*[-–|]\s*ChatGPT$/i, '').slice(0, 512)
  };
}

function closeInterval(state, now) {
  const active = state.active;
  if (!active) return;
  const end = now - active.last <= MAX_GAP ? now : active.last;
  let cursor = active.last;
  while (cursor < end) {
    const midnight = new Date(cursor);
    midnight.setHours(24, 0, 0, 0);
    const stop = Math.min(end, +midnight);
    const previous = state.rows.at(-1);
    if (previous?.key === active.key && previous.end === cursor &&
        new Date(previous.start).toDateString() === new Date(cursor).toDateString()) {
      previous.end = stop;
      previous.title = active.title;
    } else {
      state.rows.push({key: active.key, title: active.title, start: cursor, end: stop});
    }
    cursor = stop;
  }
}

async function update(command, now) {
  const state = (await chrome.storage.local.get(KEY))[KEY] ||
    {rows: [], active: null, paused: false};
  if (command !== 'reset' && command !== 'clear') closeInterval(state, now);
  if (command === 'clear') state.rows = [];
  if (command === 'pause') state.paused = !state.paused;

  let next = null;
  if (!state.paused && command !== 'unfocused' &&
      await chrome.idle.queryState(IDLE_SECONDS) === 'active') {
    const window = await chrome.windows.getLastFocused();
    if (window.focused && !window.incognito) {
      const [tab] = await chrome.tabs.query({active: true, windowId: window.id});
      next = target(tab);
    }
  }
  state.active = next ? {...next, last: now} : null;
  if (state.rows.length > MAX_ROWS) state.rows = state.rows.slice(-MAX_ROWS);
  await chrome.storage.local.set({[KEY]: state});
  return state;
}

function run(command = 'get') {
  const now = Date.now();
  const pending = queue.then(() => update(command, now));
  queue = pending.catch(error => console.error('TimeTrace update failed', error));
  return pending;
}

async function ensureAlarm() {
  if (!await chrome.alarms.get('tick')) {
    await chrome.alarms.create('tick', {periodInMinutes: 0.5});
  }
}
ensureAlarm().catch(console.error);
chrome.idle.setDetectionInterval(IDLE_SECONDS);
chrome.alarms.onAlarm.addListener(alarm => { if (alarm.name === 'tick') run(); });
chrome.tabs.onActivated.addListener(() => run());
chrome.tabs.onUpdated.addListener((_id, change, tab) => {
  if (tab.active && (change.url || change.title || change.status === 'complete')) run();
});
chrome.tabs.onRemoved.addListener(() => run());
chrome.windows.onFocusChanged.addListener(id =>
  run(id === chrome.windows.WINDOW_ID_NONE ? 'unfocused' : 'get'));
chrome.idle.onStateChanged.addListener(() => run());
chrome.runtime.onStartup.addListener(() => run('reset'));
chrome.runtime.onInstalled.addListener(() => run('reset'));

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.url !== chrome.runtime.getURL('popup.html') ||
      !['get', 'pause', 'clear'].includes(message?.type)) return false;
  run(message.type).then(reply, error => reply({error: String(error)}));
  return true;
});

const $ = id => document.getElementById(id);
const messages = {
  en: {date:'Date', paused:'Paused', waiting:'Waiting for ChatGPT activity', recording:'Recording', pause:'Pause', resume:'Resume', clear:'Clear data', confirm:'Permanently clear all local records?', export:'Export CSV', summary:'By conversation', timeline:'Activity timeline', note:'Estimated time · stored locally', empty:'No records for this date', error:'TimeTrace could not load. Reopen the popup to retry.'},
  zh: {date:'日期', paused:'已暂停', waiting:'等待 ChatGPT 活动', recording:'记录中', pause:'暂停', resume:'继续', clear:'清除数据', confirm:'永久清除全部本地记录？', export:'导出 CSV', summary:'按聊天统计', timeline:'活动时间线', note:'估算时长 · 仅本地存储', empty:'当天暂无记录', error:'加载失败，请重新打开插件。'}
};
let language = localStorage.getItem('language') || (navigator.language.startsWith('zh') ? 'zh' : 'en');
let state;
let busy = false;
let failed = false;

function date(timestamp) {
  const value = new Date(timestamp);
  const pad = number => String(number).padStart(2, '0');
  return [value.getFullYear(), pad(value.getMonth() + 1), pad(value.getDate())].join('-');
}
function duration(milliseconds) {
  const seconds = Math.floor(milliseconds / 1000);
  return language === 'zh'
    ? `${Math.floor(seconds / 3600)}时 ${Math.floor(seconds / 60) % 60}分 ${seconds % 60}秒`
    : `${Math.floor(seconds / 3600)}h ${Math.floor(seconds / 60) % 60}m ${seconds % 60}s`;
}
function row(parent, title, value) {
  const item = document.createElement('div');
  item.className = 'row';
  const name = document.createElement('span');
  name.className = 'name';
  name.textContent = title;
  const time = document.createElement('span');
  time.className = 'duration';
  time.textContent = value;
  item.append(name, time);
  parent.append(item);
}
function render() {
  const copy = messages[language];
  document.documentElement.lang = language === 'zh' ? 'zh-CN' : 'en';
  $('language').textContent = language === 'zh' ? 'English' : '中文';
  $('day').setAttribute('aria-label', copy.date);
  $('summary-heading').textContent = copy.summary;
  $('timeline-heading').textContent = copy.timeline;
  $('clear').textContent = copy.clear;
  $('export').textContent = copy.export;
  $('note').textContent = copy.note;
  $('pause').textContent = state?.paused ? copy.resume : copy.pause;
  for (const id of ['pause', 'export', 'clear']) $(id).disabled = !state || failed;
  if (failed) $('status').textContent = copy.error;
  if (!state) return;

  const rows = state.rows.filter(record => date(record.start) === $('day').value);
  const total = rows.reduce((sum, record) => sum + record.end - record.start, 0);
  $('total').textContent = duration(total);
  if (!failed) $('status').textContent = state.paused ? copy.paused : state.active ? copy.recording : copy.waiting;
  $('summary').replaceChildren();
  $('timeline').replaceChildren();
  const groups = new Map();
  for (const record of rows) {
    const group = groups.get(record.key) || {ms: 0};
    group.title = record.title;
    group.ms += record.end - record.start;
    groups.set(record.key, group);
  }
  for (const group of [...groups.values()].sort((a, b) => b.ms - a.ms)) {
    row($('summary'), group.title, duration(group.ms));
    const bar = document.createElement('div');
    bar.className = 'bar';
    bar.style.width = (group.ms / total * 100) + '%';
    $('summary').append(bar);
  }
  const clock = timestamp => new Date(timestamp).toLocaleTimeString([], {hour12:false});
  for (const record of rows.slice().reverse()) {
    row($('timeline'), `${clock(record.start)}–${clock(record.end)} ${record.title}`, duration(record.end - record.start));
  }
  if (!rows.length) row($('timeline'), copy.empty, '');
}
async function refresh(type = 'get') {
  if (busy && type === 'get') return;
  busy = true;
  try {
    const response = await chrome.runtime.sendMessage({type});
    if (!response || response.error) throw Error(response?.error);
    state = response;
    failed = false;
  } catch {
    failed = true;
  } finally {
    busy = false;
    render();
  }
}
function csvCell(value) {
  const escaped = String(value)
    .replace(/^(?:[\t\r\n]|[\s\uFEFF]*[=+\-@＝＋－＠])/, "'$&")
    .replaceAll('"', '""');
  return '"' + escaped + '"';
}
$('day').value = date(Date.now());
$('day').onchange = render;
$('language').onclick = () => {
  language = language === 'en' ? 'zh' : 'en';
  localStorage.setItem('language', language);
  render();
};
$('pause').onclick = () => refresh('pause');
$('clear').onclick = () => {
  if (confirm(messages[language].confirm)) refresh('clear');
};
$('export').onclick = () => {
  const csv = state.rows.map(record => [
    record.title, record.key, new Date(record.start).toISOString(),
    new Date(record.end).toISOString(), (record.end - record.start) / 1000
  ].map(csvCell).join(','));
  const url = URL.createObjectURL(new Blob(['\ufeff', 'title,conversation,start,end,seconds\r\n', csv.join('\r\n')], {type:'text/csv'}));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'timetrace.csv';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
render();
refresh();
setInterval(refresh, 3000);

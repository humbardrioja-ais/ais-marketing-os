/**
 * AIS Marketing OS — App Logic
 * Pure vanilla JS. No frameworks. No build step.
 */

// ─── CONFIG ───────────────────────────────────────────────────────────────────
const CONFIG = {
  SCRIPT_URL:    localStorage.getItem('ais_script_url') || 'https://script.google.com/macros/s/AKfycbyEo1uEwr8cASUvW-jyKpL39QXraT0lgWPl1JtwFmIPHg2hFF5OnFYqyWjH66FunJho/exec',
  SYNC_INTERVAL: 30_000,   // 30 seconds
  LS_KEY:        'ais_data',
  LS_QUEUE:      'ais_queue',
  CAMPUSES:      ['MTT','TK','CA','TAK','SR'],
  PRIORITIES:    ['low','medium','high','critical'],
  TASK_STATUSES: ['todo','in_progress','in_review','done','blocked'],
  LEAVE_TYPES:   ['annual','sick','emergency','maternity','unpaid','other'],
  PLATFORMS:     ['facebook','instagram','tiktok','youtube','linkedin'],
};

// ─── STATE ────────────────────────────────────────────────────────────────────
const DB = {
  Tasks: [], Subtasks: [], Task_Comments: [], Campaigns: [],
  Leave_Requests: [], Missions: [], Comp_Days: [], Events: [],
  Shoots: [], Media_Assets: [], Content: [], Meetings: [],
  Meeting_Actions: [], Departments: [], Members: [], Enrollment: [], Social_Metrics: []
};

let currentView    = 'dashboard';
let currentFilter  = { task: 'all', campaign: 'all', people: 'all', pool: 'all', mediaTab: 'shoots' };
let calDate        = new Date();
let drawerMode     = null;   // { entity, item } or null
let confirmCb      = null;
let syncTimer      = null;
let isSyncing      = false;
let pendingQueue   = [];

// ─── INIT ─────────────────────────────────────────────────────────────────────
window.addEventListener('DOMContentLoaded', () => {
  // Restore from localStorage immediately
  loadFromLS();
  renderAll();

  // Register service worker
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(e => console.warn('SW:', e));
  }

  // Online/offline
  window.addEventListener('online',  () => { hideBanner(); flushQueue(); toast('Back online — syncing…', 'info'); });
  window.addEventListener('offline', () => showBanner());
  if (!navigator.onLine) showBanner();

  // Initial sync
  fetchFromSheets();

  // Auto-sync every 30s
  syncTimer = setInterval(fetchFromSheets, CONFIG.SYNC_INTERVAL);

  // Restore settings
  const url = localStorage.getItem('ais_script_url');
  if (url) { CONFIG.SCRIPT_URL = url; const el = document.getElementById('settings-url'); if(el) el.value = url; }

  // Mobile: show menu button
  if (window.innerWidth <= 768) document.getElementById('menu-btn').style.display = 'flex';

  // Restore pending queue
  pendingQueue = JSON.parse(localStorage.getItem(CONFIG.LS_QUEUE) || '[]');

  // Dashboard date
  const el = document.getElementById('dash-date');
  if (el) el.textContent = new Date().toLocaleDateString('en', { weekday:'long', year:'numeric', month:'long', day:'numeric' });
});

// ─── LOCAL STORAGE ────────────────────────────────────────────────────────────
function saveToLS() {
  try { localStorage.setItem(CONFIG.LS_KEY, JSON.stringify(DB)); } catch(e) {}
}
function loadFromLS() {
  try {
    const raw = localStorage.getItem(CONFIG.LS_KEY);
    if (!raw) return;
    const d = JSON.parse(raw);
    Object.keys(DB).forEach(k => { if (d[k]) DB[k] = d[k]; });
  } catch(e) {}
}
function saveQueue() {
  localStorage.setItem(CONFIG.LS_QUEUE, JSON.stringify(pendingQueue));
}

// ─── SYNC — FETCH ─────────────────────────────────────────────────────────────
async function fetchFromSheets() {
  if (!CONFIG.SCRIPT_URL || isSyncing) return;
  isSyncing = true;
  try {
    const res  = await fetch(CONFIG.SCRIPT_URL + '?t=' + Date.now());
    const json = await res.json();
    if (!json.ok) throw new Error(json.error);
    Object.keys(DB).forEach(k => { if (json.data[k]) DB[k] = json.data[k]; });
    saveToLS();
    renderAll();
    updateSyncTime();
  } catch(e) {
    console.warn('Sync failed:', e.message);
  } finally {
    isSyncing = false;
  }
}

function manualSync() {
  toast('Syncing…', 'info');
  fetchFromSheets().then(() => toast('Sync complete ✓', 'success'));
}

function updateSyncTime() {
  const el = document.getElementById('last-synced');
  if (el) el.textContent = new Date().toLocaleTimeString();
}

// ─── SYNC — PUSH ──────────────────────────────────────────────────────────────
async function pushToSheets(payload) {
  if (!CONFIG.SCRIPT_URL) return true; // no URL configured — work offline only
  if (!navigator.onLine) { enqueue(payload); return false; }
  try {
    const res  = await fetch(CONFIG.SCRIPT_URL, {
      method: 'POST',
      body: JSON.stringify(payload),
      headers: { 'Content-Type': 'application/json' },
    });
    const json = await res.json();
    if (!json.ok) throw new Error(json.error);
    return true;
  } catch(e) {
    enqueue(payload);
    toast('Queued — will sync when online', 'warning');
    return false;
  }
}

function enqueue(payload) {
  pendingQueue.push({ ...payload, _ts: Date.now() });
  saveQueue();
}

async function flushQueue() {
  if (!CONFIG.SCRIPT_URL || pendingQueue.length === 0) return;
  const batch = [...pendingQueue];
  pendingQueue = [];
  saveQueue();
  for (const op of batch) {
    try { await pushToSheets(op); } catch(e) { pendingQueue.push(op); }
  }
  if (pendingQueue.length) { saveQueue(); toast(`${pendingQueue.length} ops still pending`, 'warning'); }
  else toast('Queue flushed ✓', 'success');
}

// ─── CRUD HELPERS ─────────────────────────────────────────────────────────────
function genId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2,7);
}

async function dbAppend(sheet, data) {
  data.id = data.id || genId();
  data.created_at = data.created_at || new Date().toISOString();
  DB[sheet].unshift(data);
  saveToLS();
  renderAll();
  await pushToSheets({ action: 'append', sheet, data });
  return data;
}

async function dbUpdate(sheet, id, patch) {
  const idx = DB[sheet].findIndex(r => r.id === id);
  if (idx < 0) return;
  DB[sheet][idx] = { ...DB[sheet][idx], ...patch };
  saveToLS();
  renderAll();
  await pushToSheets({ action: 'update', sheet, id, data: DB[sheet][idx] });
}

async function dbDelete(sheet, id) {
  DB[sheet] = DB[sheet].filter(r => r.id !== id);
  saveToLS();
  renderAll();
  await pushToSheets({ action: 'delete', sheet, id });
}

// ─── ROUTER ───────────────────────────────────────────────────────────────────
const VIEW_TITLES = {
  dashboard:'Dashboard', tasks:'Tasks', campaigns:'Campaigns', people:'People',
  calendar:'Calendar', media:'Media', social:'Social', enrollment:'Enrollment',
  meetings:'Meetings', admin:'Admin'
};

function navigate(view) {
  currentView = view;
  document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
  document.getElementById('view-' + view)?.classList.add('active');
  document.querySelectorAll('.nav-item[data-view]').forEach(n => n.classList.toggle('active', n.dataset.view === view));
  document.querySelectorAll('.mob-nav-item[data-view]').forEach(n => n.classList.toggle('active', n.dataset.view === view));
  document.getElementById('topbar-title').textContent = VIEW_TITLES[view] || view;
  window.location.hash = view;
  renderView(view);
}

function renderView(v) {
  switch(v) {
    case 'dashboard':  renderDashboard();  break;
    case 'tasks':      renderTasks();      break;
    case 'campaigns':  renderCampaigns();  break;
    case 'people':     renderPeople();     break;
    case 'calendar':   renderCalendar();   break;
    case 'media':      renderMedia();      break;
    case 'social':     renderSocial();     break;
    case 'enrollment': renderEnrollment(); break;
    case 'meetings':   renderMeetings();   break;
    case 'admin':      renderAdmin();      break;
  }
}

function renderAll() { renderView(currentView); }

// ─── UTILS ────────────────────────────────────────────────────────────────────
function pill(status) {
  const s = (status || '').toLowerCase().replace(/ /g,'');
  const map = {
    in_progress:'inprogress', inprogress:'inprogress', 'in progress':'inprogress',
    in_review:'inreview', inreview:'inreview',
  };
  const cls = map[s] || s;
  const labels = {
    todo:'To Do', inprogress:'In Progress', inreview:'In Review', done:'Done', blocked:'Blocked',
    active:'Active', draft:'Draft', completed:'Completed', paused:'Paused',
    low:'Low', medium:'Medium', high:'High', critical:'Critical',
    approved:'Approved', pending:'Pending', rejected:'Rejected',
    annual:'Annual', sick:'Sick', emergency:'Emergency', maternity:'Maternity', unpaid:'Unpaid',
    leave:'Leave', mission:'Mission',
  };
  return `<span class="pill pill-${cls}">${labels[cls] || status}</span>`;
}

function avatar(name, color) {
  const initials = (name || '?').split(' ').map(w=>w[0]).slice(0,2).join('').toUpperCase();
  const bg = color || stringToColor(name);
  return `<span class="avatar" style="background:${bg}">${initials}</span>`;
}

function stringToColor(str) {
  let h = 0;
  for (let c of (str||'')) h = ((h << 5) - h) + c.charCodeAt(0);
  return `hsl(${Math.abs(h) % 360},55%,48%)`;
}

function fmtDate(d, opts) {
  if (!d) return '—';
  try { return new Date(d + (d.length === 10 ? 'T00:00:00' : '')).toLocaleDateString('en', opts || { month:'short', day:'numeric' }); }
  catch(e) { return d; }
}

function daysUntil(d) {
  if (!d) return null;
  const today = new Date(); today.setHours(0,0,0,0);
  return Math.ceil((new Date(d+'T00:00:00') - today) / 86400000);
}

function deptColor(slug) {
  const d = DB.Departments.find(d => d.slug === slug || d.name === slug);
  return d?.color || '#64748B';
}

function deptName(slug) {
  const d = DB.Departments.find(d => d.slug === slug);
  return d?.name || slug || '—';
}

function truncate(s, n=40) { return (s||'').length > n ? s.slice(0,n)+'…' : s||'—'; }

function isOverdue(due) {
  if (!due) return false;
  return new Date(due+'T00:00:00') < new Date();
}

function delBtn(sheet, id, label='Delete') {
  return `<button class="btn btn-sm btn-outline" style="color:var(--red);border-color:var(--red)" onclick="confirmDelete('${sheet}','${id}','${label}')">🗑</button>`;
}

// ─── DASHBOARD ────────────────────────────────────────────────────────────────
function renderDashboard() {
  // KPIs
  const activeTasks      = DB.Tasks.filter(t => t.status !== 'done' && t.status !== 'blocked').length;
  const activeCampaigns  = DB.Campaigns.filter(c => c.status === 'active').length;
  const pendingPeople    = [...DB.Leave_Requests, ...DB.Missions].filter(r => r.status === 'pending').length;
  const upcomingEvents   = DB.Events.filter(e => daysUntil(e.date) >= 0 && daysUntil(e.date) <= 14).length;

  document.getElementById('dash-kpis').innerHTML = [
    { label:'Active Tasks',     value: activeTasks,     sub:'open tasks',       color:'#3B82F6' },
    { label:'Active Campaigns', value: activeCampaigns, sub:'running now',      color:'#A855F7' },
    { label:'People Records',   value: pendingPeople,   sub:'pending records',  color:'#F59E0B' },
    { label:'Events (14d)',     value: upcomingEvents,  sub:'upcoming',         color:'#22C55E' },
    { label:'Team Members',     value: DB.Members.length, sub:'registered',     color:'#EC4899' },
    { label:'Meetings Logged',  value: DB.Meetings.length,sub:'all time',       color:'#64748B' },
  ].map(k => `
    <div class="kpi-card" style="border-top:3px solid ${k.color}">
      <div class="kpi-label">${k.label}</div>
      <div class="kpi-value" style="color:${k.color}">${k.value}</div>
      <div class="kpi-sub">${k.sub}</div>
    </div>`).join('');

  // My tasks (first 5 open)
  const myTasks = DB.Tasks.filter(t => t.status !== 'done').slice(0,5);
  document.getElementById('dash-tasks').innerHTML = myTasks.length
    ? myTasks.map(t => `
      <div class="task-row" onclick="navigate('tasks')" style="margin-bottom:6px">
        <div class="task-check ${t.status==='done'?'done':''}"></div>
        <div class="task-title ${t.status==='done'?'done':''}">${truncate(t.title,50)}</div>
        <div class="task-meta">
          ${t.due_date ? `<span class="task-due ${isOverdue(t.due_date)&&t.status!=='done'?'overdue':''}">${fmtDate(t.due_date)}</span>` : ''}
          ${pill(t.priority)}
        </div>
      </div>`).join('')
    : '<div style="color:var(--text-3);font-size:13px;padding:8px 0">No open tasks 🎉</div>';

  // Upcoming events
  const events = DB.Events.filter(e => daysUntil(e.date) >= 0).sort((a,b) => a.date.localeCompare(b.date)).slice(0,4);
  document.getElementById('dash-events').innerHTML = events.length
    ? events.map(e => `
      <div style="display:flex;align-items:center;gap:10px;padding:8px 0;border-bottom:1px solid var(--border)">
        <div style="text-align:center;min-width:36px">
          <div style="font-size:16px;font-weight:800;color:var(--accent)">${new Date(e.date+'T00:00:00').getDate()}</div>
          <div style="font-size:9px;color:var(--text-3);text-transform:uppercase">${fmtDate(e.date,{month:'short'})}</div>
        </div>
        <div>
          <div style="font-size:13px;font-weight:600">${e.title}</div>
          <div style="font-size:11px;color:var(--text-3)">${e.campus||''} ${e.time||''}</div>
        </div>
      </div>`).join('')
    : '<div style="color:var(--text-3);font-size:13px">No upcoming events</div>';

  // Active campaigns
  const campaigns = DB.Campaigns.filter(c => c.status === 'active').slice(0,3);
  document.getElementById('dash-campaigns').innerHTML = campaigns.length
    ? campaigns.map(c => `
      <div style="display:flex;align-items:center;gap:10px;padding:8px 0;border-bottom:1px solid var(--border)">
        <div style="width:8px;height:8px;border-radius:50%;background:${deptColor(c.department)};flex-shrink:0"></div>
        <div style="flex:1">
          <div style="font-size:13px;font-weight:600">${c.title}</div>
          <div style="font-size:11px;color:var(--text-3)">${deptName(c.department)} · ends ${fmtDate(c.end_date)}</div>
        </div>
      </div>`).join('')
    : '<div style="color:var(--text-3);font-size:13px">No active campaigns</div>';
}

// ─── TASKS ────────────────────────────────────────────────────────────────────
let taskFilterStatus = 'all';
let taskFilterDept   = '';

function renderTasks() {
  // Populate dept dropdown
  const deptSel = document.getElementById('task-dept');
  if (deptSel && DB.Departments.length) {
    deptSel.innerHTML = '<option value="">All Departments</option>' +
      DB.Departments.map(d => `<option value="${d.slug}">${d.name}</option>`).join('');
    deptSel.value = taskFilterDept;
  }

  const search = (document.getElementById('task-search')?.value || '').toLowerCase();
  let tasks = DB.Tasks.filter(t => {
    if (taskFilterStatus !== 'all' && t.status !== taskFilterStatus) return false;
    if (taskFilterDept && t.department !== taskFilterDept) return false;
    if (search && !t.title.toLowerCase().includes(search) && !(t.assignee_name||'').toLowerCase().includes(search)) return false;
    return true;
  });

  // Group by status
  const order  = ['todo','in_progress','in_review','blocked','done'];
  const labels = { todo:'To Do', in_progress:'In Progress', in_review:'In Review', blocked:'Blocked', done:'Done' };
  const groups  = {};
  order.forEach(s => { groups[s] = []; });
  tasks.forEach(t => { const s = t.status||'todo'; if(!groups[s]) groups[s]=[]; groups[s].push(t); });

  const total  = DB.Tasks.length;
  const open   = DB.Tasks.filter(t => t.status !== 'done').length;
  document.getElementById('tasks-sub').textContent = `${open} open · ${total} total`;

  // Update badge
  const badge = document.getElementById('badge-tasks');
  if (badge) { badge.textContent = open; badge.style.display = open ? 'inline' : 'none'; }

  if (taskFilterStatus !== 'all') {
    document.getElementById('tasks-list').innerHTML =
      tasks.length ? tasks.map(taskRowHTML).join('') : emptyState('No tasks found');
    return;
  }

  document.getElementById('tasks-list').innerHTML = order.map(s => {
    if (!groups[s].length) return '';
    return `<div class="task-group-header">
      <span style="color:${statusColor(s)}">${labels[s]}</span>
      <span class="task-group-count">${groups[s].length}</span>
    </div>` + groups[s].map(taskRowHTML).join('');
  }).join('') || emptyState('No tasks found');
}

function taskRowHTML(t) {
  const due = t.due_date ? daysUntil(t.due_date) : null;
  const dueStr = due === null ? '' : due === 0 ? '<span style="color:var(--red);font-size:11px;font-weight:700">Today</span>'
    : due < 0 ? `<span style="color:var(--red);font-size:11px;font-weight:700">${Math.abs(due)}d overdue</span>`
    : `<span style="font-size:11px;color:var(--text-3)">${fmtDate(t.due_date)}</span>`;
  const color = deptColor(t.department);
  return `<div class="task-row" onclick="openEditDrawer('Tasks','${t.id}')">
    <div class="task-check ${t.status==='done'?'done':''}" onclick="event.stopPropagation();toggleTaskDone('${t.id}')">
      ${t.status==='done'?'<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="3" style="width:10px;height:10px"><polyline points="20 6 9 17 4 12"/></svg>':''}
    </div>
    <div style="width:3px;height:32px;border-radius:2px;background:${color};flex-shrink:0"></div>
    <div class="task-title ${t.status==='done'?'done':''}" style="flex:1">${t.title}</div>
    <div class="task-meta">
      ${dueStr}
      ${t.assignee_name ? avatar(t.assignee_name) : ''}
      ${pill(t.priority)}
      ${delBtn('Tasks', t.id)}
    </div>
  </div>`;
}

function statusColor(s) {
  return { todo:'#64748B', in_progress:'#3B82F6', in_review:'#F59E0B', done:'#22C55E', blocked:'#EF4444' }[s] || '#64748B';
}

function setTaskFilter(status, el) {
  taskFilterStatus = status;
  document.querySelectorAll('[data-filter]').forEach(b => b.classList.remove('active'));
  el.classList.add('active');
  renderTasks();
}

function filterTasks() { renderTasks(); }

async function toggleTaskDone(id) {
  const t = DB.Tasks.find(r => r.id === id);
  if (!t) return;
  const next = t.status === 'done' ? 'todo' : 'done';
  await dbUpdate('Tasks', id, { status: next });
  toast(next === 'done' ? '✓ Task completed' : 'Task reopened', 'success');
}

// ─── CAMPAIGNS ────────────────────────────────────────────────────────────────
let campaignFilter = 'all';

function renderCampaigns() {
  const search = (document.getElementById('campaign-search')?.value || '').toLowerCase();
  const campaigns = DB.Campaigns.filter(c => {
    if (campaignFilter !== 'all' && c.status !== campaignFilter) return false;
    if (search && !c.title.toLowerCase().includes(search)) return false;
    return true;
  });
  document.getElementById('campaigns-sub').textContent = `${DB.Campaigns.filter(c=>c.status==='active').length} active · ${DB.Campaigns.length} total`;
  document.getElementById('campaigns-list').innerHTML = campaigns.length
    ? campaigns.map(c => `
      <div class="campaign-card" onclick="openEditDrawer('Campaigns','${c.id}')">
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px">
          ${pill(c.status)}
          ${delBtn('Campaigns', c.id)}
        </div>
        <div class="campaign-name">${c.title}</div>
        <div class="campaign-dept">${deptName(c.department)} · ${c.campus||'All Campuses'}</div>
        ${c.description ? `<div style="font-size:12px;color:var(--text-2);margin-bottom:8px">${truncate(c.description,80)}</div>` : ''}
        <div class="campaign-dates">
          📅 ${fmtDate(c.start_date)} → ${fmtDate(c.end_date)}
          ${c.budget ? `<span style="margin-left:auto;font-weight:700;color:var(--accent)">$${Number(c.budget).toLocaleString()}</span>` : ''}
        </div>
      </div>`).join('')
    : emptyState('No campaigns found');
}

function setCampaignFilter(f, el) {
  campaignFilter = f;
  document.querySelectorAll('[data-cfilter]').forEach(b => b.classList.remove('active'));
  el.classList.add('active');
  renderCampaigns();
}
function filterCampaigns() { renderCampaigns(); }

// ─── PEOPLE ───────────────────────────────────────────────────────────────────
let peopleFilter = 'all';

function renderPeople() {
  const search = (document.getElementById('people-search')?.value || '').toLowerCase();
  const leaveRows   = DB.Leave_Requests.map(d => ({ kind:'leave',   data:d }));
  const missionRows = DB.Missions.map(d => {
    const comp = DB.Comp_Days.find(c => c.mission_id === d.id);
    return { kind:'mission', data:d, comp };
  });
  let rows = [...leaveRows, ...missionRows]
    .sort((a,b) => (b.data.created_at||'').localeCompare(a.data.created_at||''))
    .filter(r => {
      if (peopleFilter === 'leave'    && r.kind !== 'leave')    return false;
      if (peopleFilter === 'mission'  && r.kind !== 'mission')  return false;
      if (peopleFilter === 'approved' && r.data.status !== 'approved') return false;
      if (search && !(r.data.member_name||'').toLowerCase().includes(search)) return false;
      return true;
    });

  document.getElementById('people-body').innerHTML = rows.length
    ? rows.map(r => {
        const d = r.data;
        const isLeave = r.kind === 'leave';
        const dateStr = isLeave
          ? `${fmtDate(d.start_date)} – ${fmtDate(d.end_date)} <span style="color:var(--text-3)">·${d.days_count}d</span>`
          : fmtDate(d.mission_date, { weekday:'short', month:'short', day:'numeric' });
        const details = isLeave
          ? pill(d.leave_type)
          : `<span style="font-size:12px;font-weight:600">${truncate(d.title,30)}</span>`;
        const compCell = (!isLeave && d.status === 'approved' && r.comp)
          ? compExpiryHTML(r.comp) : '<span style="color:var(--text-3)">—</span>';

        return `<tr onclick="openEditDrawer('${isLeave?'Leave_Requests':'Missions'}','${d.id}')">
          <td>${isLeave
            ? '<span class="pill pill-leave">🌿 Leave</span>'
            : '<span class="pill pill-mission">⚡ Mission</span>'}</td>
          <td><div style="display:flex;align-items:center;gap:8px">${avatar(d.member_name)}<span>${d.member_name}</span></div></td>
          <td>${details}</td>
          <td style="font-size:12px;white-space:nowrap">${dateStr}</td>
          <td>${pill(d.status)}</td>
          <td>${compCell}</td>
          <td>${delBtn(isLeave?'Leave_Requests':'Missions', d.id)}</td>
        </tr>`;
      }).join('')
    : `<tr><td colspan="7" class="table-empty">No records found</td></tr>`;
}

function compExpiryHTML(comp) {
  if (comp.comp_date) return '<span class="pill pill-approved">✓ Scheduled</span>';
  if (comp.status === 'expired') return '<span class="pill pill-rejected">Expired</span>';
  if (!comp.expires_at) return '<span style="color:var(--text-3)">—</span>';
  const d = daysUntil(comp.expires_at);
  const color = d <= 7 ? '#EF4444' : d <= 21 ? '#F59E0B' : '#22C55E';
  return `<span class="pill" style="background:${color}18;color:${color}">${d<=0?'Today!':d+'d left'}</span>`;
}

function setPeopleFilter(f, el) {
  peopleFilter = f;
  document.querySelectorAll('[data-pfilter]').forEach(b => b.classList.remove('active'));
  el.classList.add('active');
  renderPeople();
}
function filterPeople() { renderPeople(); }

// ─── CALENDAR ─────────────────────────────────────────────────────────────────
function renderCalendar() {
  const y = calDate.getFullYear(), m = calDate.getMonth();
  document.getElementById('cal-title').textContent =
    calDate.toLocaleDateString('en', { month:'long', year:'numeric' });

  const firstDay = new Date(y, m, 1).getDay(); // 0=Sun
  const daysInMonth = new Date(y, m+1, 0).getDate();
  const startOffset = (firstDay + 6) % 7; // Mon-start
  const today = new Date();

  const allEvents = [
    ...DB.Events.map(e => ({ ...e, _type:'event', _color:'#64748B' })),
    ...DB.Tasks.filter(t=>t.due_date).map(t => ({ id:t.id, title:t.title, date:t.due_date, _type:'task', _color:'#3B82F6' })),
    ...DB.Shoots.map(s => ({ ...s, _type:'shoot', _color:'#EC4899' })),
  ];

  let html = '';
  // Day labels
  ['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].forEach(d => {
    html += `<div class="cal-day-label">${d}</div>`;
  });

  // Empty cells before month start
  for (let i = 0; i < startOffset; i++) html += '<div class="cal-cell other-month"></div>';

  // Days
  for (let day = 1; day <= daysInMonth; day++) {
    const date     = new Date(y, m, day);
    const dateStr  = `${y}-${String(m+1).padStart(2,'0')}-${String(day).padStart(2,'0')}`;
    const isToday  = date.toDateString() === today.toDateString();
    const dayEvs   = allEvents.filter(e => e.date === dateStr);

    html += `<div class="cal-cell ${isToday?'today':''}" onclick="showCalDay('${dateStr}')">
      <div class="cal-date">${day}</div>
      ${dayEvs.slice(0,3).map(e =>
        `<div class="cal-event" style="background:${e._color}" title="${e.title}">${truncate(e.title,18)}</div>`
      ).join('')}
      ${dayEvs.length > 3 ? `<div style="font-size:9px;color:var(--text-3);padding:1px 4px">+${dayEvs.length-3} more</div>` : ''}
    </div>`;
  }

  document.getElementById('cal-grid').innerHTML = html;
}

function calPrev()  { calDate.setMonth(calDate.getMonth()-1); renderCalendar(); }
function calNext()  { calDate.setMonth(calDate.getMonth()+1); renderCalendar(); }
function calToday() { calDate = new Date(); renderCalendar(); }

function showCalDay(dateStr) {
  const allEvents = [
    ...DB.Events.filter(e=>e.date===dateStr),
    ...DB.Tasks.filter(t=>t.due_date===dateStr),
    ...DB.Shoots.filter(s=>s.date===dateStr),
  ];
  const detail = document.getElementById('cal-day-detail');
  if (!allEvents.length) { detail.style.display='none'; return; }
  detail.style.display = 'block';
  detail.innerHTML = `<div class="card">
    <div class="card-header"><span class="card-title">📅 ${fmtDate(dateStr, {weekday:'long',month:'long',day:'numeric'})}</span></div>
    <div class="card-body">${allEvents.map(e=>`
      <div style="display:flex;align-items:center;gap:10px;padding:8px 0;border-bottom:1px solid var(--border)">
        <div style="width:8px;height:8px;border-radius:50%;background:${e.status==='done'?'#22C55E':'#3B82F6'};flex-shrink:0"></div>
        <div style="flex:1"><div style="font-size:13px;font-weight:600">${e.title}</div>
        <div style="font-size:11px;color:var(--text-3)">${e.time||e.campus||e.assignee_name||''}</div></div>
      </div>`).join('')}
    </div>
  </div>`;
}

// ─── MEDIA ────────────────────────────────────────────────────────────────────
function setMediaTab(tab, el) {
  currentFilter.mediaTab = tab;
  document.getElementById('media-shoots').style.display = tab==='shoots' ? 'block' : 'none';
  document.getElementById('media-pool').style.display   = tab==='pool'   ? 'block' : 'none';
  document.querySelectorAll('#view-media .btn-outline').forEach(b => b.classList.remove('active'));
  el.classList.add('active');
  renderMedia();
}

function renderMedia() {
  // Shoots
  document.getElementById('shoots-body').innerHTML = DB.Shoots.length
    ? DB.Shoots.map(s => `<tr onclick="openEditDrawer('Shoots','${s.id}')">
        <td style="font-weight:600">${s.title}</td>
        <td>${fmtDate(s.date)}</td><td>${s.campus||'—'}</td>
        <td>${s.director||'—'}</td><td>${pill(s.status)}</td>
        <td>${delBtn('Shoots',s.id)}</td>
      </tr>`).join('')
    : '<tr><td colspan="6" class="table-empty">No shoots scheduled</td></tr>';

  // Pool
  const poolFilter = currentFilter.pool;
  const assets = DB.Media_Assets.filter(a => {
    if (a.status === 'posted' || a.status === 'archived') return false;
    if (poolFilter !== 'all' && a.status !== poolFilter) return false;
    return true;
  });
  document.getElementById('pool-body').innerHTML = assets.length
    ? assets.map(a => {
        const days = a.created_at ? Math.floor((Date.now()-new Date(a.created_at))/86400000) : 0;
        const age  = days > 14 ? 'color:var(--red)' : days > 7 ? 'color:var(--amber)' : '';
        return `<tr onclick="openEditDrawer('Media_Assets','${a.id}')">
          <td style="font-weight:600">${a.title}</td><td>${a.type||'—'}</td>
          <td>${a.campus||'—'}</td><td>${a.platform||'—'}</td><td>${pill(a.status)}</td>
          <td style="${age}">${days}d</td><td>${delBtn('Media_Assets',a.id)}</td>
        </tr>`;
      }).join('')
    : '<tr><td colspan="7" class="table-empty">Content pool is empty</td></tr>';
}

function setPoolFilter(f, el) {
  currentFilter.pool = f;
  document.querySelectorAll('[data-poolfilter]').forEach(b => b.classList.remove('active'));
  el.classList.add('active');
  renderMedia();
}

// ─── SOCIAL ───────────────────────────────────────────────────────────────────
function renderSocial() {
  const platform = document.getElementById('social-platform')?.value || '';
  const period   = document.getElementById('social-period')?.value || '';
  const metrics  = DB.Social_Metrics.filter(m => {
    if (platform && m.platform !== platform) return false;
    if (period   && m.period_type !== period) return false;
    return true;
  }).sort((a,b) => b.period_start?.localeCompare(a.period_start||'')||0);

  document.getElementById('social-body').innerHTML = metrics.length
    ? metrics.map(m => `<tr onclick="openEditDrawer('Social_Metrics','${m.id}')">
        <td><span style="font-weight:700;text-transform:capitalize">${m.platform}</span></td>
        <td style="font-size:11px">${fmtDate(m.period_start)} – ${fmtDate(m.period_end)}</td>
        <td>${Number(m.reach||0).toLocaleString()}</td>
        <td>${Number(m.impressions||0).toLocaleString()}</td>
        <td>${m.engagement_rate||0}%</td>
        <td>+${Number(m.followers_gained||0).toLocaleString()}</td>
        <td>${m.posts_count||0}</td>
        <td>${delBtn('Social_Metrics',m.id)}</td>
      </tr>`).join('')
    : '<tr><td colspan="8" class="table-empty">No metrics logged yet</td></tr>';
}
function filterSocial() { renderSocial(); }

// ─── ENROLLMENT ───────────────────────────────────────────────────────────────
function renderEnrollment() {
  const campus = document.getElementById('enroll-campus')?.value || '';
  const year   = document.getElementById('enroll-year')?.value || '';
  const rows   = DB.Enrollment.filter(e => {
    if (campus && e.campus !== campus) return false;
    if (year   && String(e.year) !== year) return false;
    return true;
  }).sort((a,b) => `${b.year}${String(b.month).padStart(2,'0')}`.localeCompare(`${a.year}${String(a.month).padStart(2,'0')}`));

  // Populate years
  const yearSel = document.getElementById('enroll-year');
  if (yearSel) {
    const years = [...new Set(DB.Enrollment.map(e => e.year))].sort().reverse();
    if (yearSel.options.length <= 1) {
      years.forEach(y => yearSel.appendChild(Object.assign(document.createElement('option'), { value:y, textContent:y })));
    }
  }

  document.getElementById('enrollment-body').innerHTML = rows.length
    ? rows.map(e => {
        const conv = e.leads ? ((e.enrolled/e.leads)*100).toFixed(1)+'%' : e.conversion_rate||'—';
        return `<tr onclick="openEditDrawer('Enrollment','${e.id}')">
          <td>${e.campus}</td>
          <td>${new Date(2000, (e.month||1)-1).toLocaleString('en',{month:'short'})}</td>
          <td>${e.year}</td>
          <td style="font-weight:700">${e.leads||0}</td>
          <td style="font-weight:700;color:var(--green)">${e.enrolled||0}</td>
          <td>${conv}</td>
          <td style="font-size:11px;color:var(--text-3)">${truncate(e.notes||'',40)}</td>
          <td>${delBtn('Enrollment',e.id)}</td>
        </tr>`;
      }).join('')
    : '<tr><td colspan="8" class="table-empty">No enrollment data</td></tr>';
}
function filterEnrollment() { renderEnrollment(); }

// ─── MEETINGS ─────────────────────────────────────────────────────────────────
function renderMeetings() {
  const meetings = [...DB.Meetings].sort((a,b)=>b.date?.localeCompare(a.date||'')||0);
  document.getElementById('meetings-list').innerHTML = meetings.length
    ? meetings.map(m => `
        <div onclick="showMeeting('${m.id}')" style="padding:10px 12px;border-radius:8px;cursor:pointer;margin-bottom:4px;transition:background .1s" onmouseover="this.style.background='var(--bg-input)'" onmouseout="this.style.background=''">
          <div style="font-size:13px;font-weight:700">${m.title}</div>
          <div style="font-size:11px;color:var(--text-3)">${fmtDate(m.date, {month:'short',day:'numeric',year:'numeric'})}</div>
        </div>`).join('')
    : '<div style="padding:16px;color:var(--text-3);font-size:13px">No meetings logged</div>';
}

function showMeeting(id) {
  const m = DB.Meetings.find(x=>x.id===id);
  if (!m) return;
  const actions = DB.Meeting_Actions.filter(a=>a.meeting_id===id);
  document.getElementById('meeting-detail').innerHTML = `
    <div style="padding:20px">
      <div style="font-size:18px;font-weight:800;margin-bottom:4px">${m.title}</div>
      <div style="font-size:12px;color:var(--text-3);margin-bottom:16px">${fmtDate(m.date,{weekday:'long',month:'long',day:'numeric',year:'numeric'})}</div>
      ${m.summary ? `<div style="background:var(--bg-input);padding:12px;border-radius:8px;font-size:13px;margin-bottom:16px;line-height:1.6">${m.summary}</div>` : ''}
      <div style="font-size:13px;font-weight:700;margin-bottom:10px">Action Items (${actions.length})</div>
      ${actions.length ? actions.map(a=>`
        <div style="display:flex;align-items:center;gap:10px;padding:8px 0;border-bottom:1px solid var(--border)">
          <input type="checkbox" ${a.pushed==='true'||a.pushed===true?'checked':''} onchange="pushActionItem('${a.id}','${id}')" style="width:16px;height:16px;accent-color:var(--accent)" />
          <div style="flex:1">
            <div style="font-size:13px;font-weight:600;${(a.pushed==='true'||a.pushed===true)?'text-decoration:line-through;color:var(--text-3)':''}">${a.title}</div>
            <div style="font-size:11px;color:var(--text-3)">${a.assignee_name||''} ${a.due_date?'· '+fmtDate(a.due_date):''}</div>
          </div>
          ${(a.pushed==='true'||a.pushed===true)?'<span class="pill pill-done">In Tasks</span>':'<button class="btn btn-sm btn-primary" onclick="pushActionItem(\''+a.id+'\',\''+id+'\')">Push →</button>'}
        </div>`).join('') : '<div style="color:var(--text-3);font-size:13px">No action items</div>'}
      <div style="margin-top:16px;display:flex;gap:8px">
        <button class="btn btn-outline btn-sm" onclick="openEditDrawer('Meetings','${id}')">Edit Meeting</button>
        ${delBtn('Meetings', id, 'Delete Meeting')}
      </div>
    </div>`;
}

async function pushActionItem(actionId, meetingId) {
  const a = DB.Meeting_Actions.find(x=>x.id===actionId);
  if (!a || a.pushed==='true' || a.pushed===true) return;
  const m = DB.Meetings.find(x=>x.id===meetingId);
  const task = await dbAppend('Tasks', {
    title: a.title, assignee_name: a.assignee_name||'', due_date: a.due_date||'',
    status: 'todo', priority: 'medium', meeting_id: meetingId, meeting_source: m?.title||'',
    department: 'social', tags: 'meeting-action',
  });
  await dbUpdate('Meeting_Actions', actionId, { pushed: 'true', task_id: task.id });
  toast('Task created from action item ✓', 'success');
  showMeeting(meetingId);
}

// ─── ADMIN ────────────────────────────────────────────────────────────────────
function renderAdmin() {
  // Departments
  document.getElementById('admin-depts').innerHTML = DB.Departments.length
    ? DB.Departments.sort((a,b)=>a.position-b.position).map(d=>`
        <div style="display:flex;align-items:center;gap:10px;padding:8px 10px;border-radius:8px;hover:background:var(--bg-input)">
          <span style="width:12px;height:12px;border-radius:50%;background:${d.color};flex-shrink:0;display:inline-block"></span>
          <span style="font-size:13px;font-weight:600;flex:1">${d.name}</span>
          <span style="font-size:10px;color:var(--text-3)">${d.slug}</span>
          <button class="btn btn-sm btn-outline" onclick="openEditDrawer('Departments','${d.id}')">Edit</button>
          ${delBtn('Departments', d.id)}
        </div>`).join('')
    : '<div style="color:var(--text-3);padding:16px;font-size:13px">No departments</div>';

  // Members
  document.getElementById('admin-members').innerHTML = DB.Members.length
    ? DB.Members.map(m=>`
        <div style="display:flex;align-items:center;gap:10px;padding:8px 10px;border-radius:8px">
          ${avatar(m.full_name)}
          <div style="flex:1">
            <div style="font-size:13px;font-weight:600">${m.full_name}</div>
            <div style="font-size:11px;color:var(--text-3)">${m.role||''} · ${m.department||''}</div>
          </div>
          <button class="btn btn-sm btn-outline" onclick="openEditDrawer('Members','${m.id}')">Edit</button>
          ${delBtn('Members', m.id)}
        </div>`).join('')
    : '<div style="color:var(--text-3);padding:16px;font-size:13px">No members added</div>';

  // Settings URL
  const urlEl = document.getElementById('settings-url');
  if (urlEl && CONFIG.SCRIPT_URL) urlEl.value = CONFIG.SCRIPT_URL;
}

function saveSettings() {
  const url = document.getElementById('settings-url')?.value?.trim();
  if (!url) return toast('Enter the Apps Script URL', 'error');
  CONFIG.SCRIPT_URL = url;
  localStorage.setItem('ais_script_url', url);
  toast('Settings saved. Testing connection…', 'info');
  fetchFromSheets().then(() => toast('Connection successful ✓', 'success')).catch(() => toast('Connection failed', 'error'));
}

// ─── DRAWER ───────────────────────────────────────────────────────────────────
let drawerEntity = null;
let drawerItem   = null;

const FORMS = {
  Tasks: (item={}) => `
    <div class="form-group"><label class="form-label">Title *</label><input class="form-input" name="title" value="${item.title||''}" placeholder="Task title…" /></div>
    <div class="form-row">
      <div class="form-group"><label class="form-label">Status</label><select class="form-select" name="status">
        ${CONFIG.TASK_STATUSES.map(s=>`<option value="${s}" ${item.status===s?'selected':''}>${s.replace('_',' ')}</option>`).join('')}
      </select></div>
      <div class="form-group"><label class="form-label">Priority</label><select class="form-select" name="priority">
        ${CONFIG.PRIORITIES.map(p=>`<option value="${p}" ${item.priority===p?'selected':''}>${p}</option>`).join('')}
      </select></div>
    </div>
    <div class="form-row">
      <div class="form-group"><label class="form-label">Department</label><select class="form-select" name="department">
        <option value="">— Select —</option>
        ${DB.Departments.map(d=>`<option value="${d.slug}" ${item.department===d.slug?'selected':''}>${d.name}</option>`).join('')}
      </select></div>
      <div class="form-group"><label class="form-label">Campus</label><select class="form-select" name="campus">
        <option value="">All</option>${CONFIG.CAMPUSES.map(c=>`<option ${item.campus===c?'selected':''}>${c}</option>`).join('')}
      </select></div>
    </div>
    <div class="form-row">
      <div class="form-group"><label class="form-label">Assignee</label><select class="form-select" name="assignee_name">
        <option value="">— Unassigned —</option>
        ${DB.Members.map(m=>`<option value="${m.full_name}" ${item.assignee_name===m.full_name?'selected':''}>${m.full_name}</option>`).join('')}
      </select></div>
      <div class="form-group"><label class="form-label">Due Date</label><input class="form-input" type="date" name="due_date" value="${item.due_date||''}" /></div>
    </div>
    <div class="form-group"><label class="form-label">Description</label><textarea class="form-textarea" name="description">${item.description||''}</textarea></div>
    <div class="form-group"><label class="form-label">Tags <span style="font-weight:400;color:var(--text-3)">(comma separated)</span></label><input class="form-input" name="tags" value="${item.tags||''}" placeholder="design, urgent, …" /></div>`,

  Campaigns: (item={}) => `
    <div class="form-group"><label class="form-label">Campaign Name *</label><input class="form-input" name="title" value="${item.title||''}" placeholder="Campaign name…" /></div>
    <div class="form-row">
      <div class="form-group"><label class="form-label">Status</label><select class="form-select" name="status">
        ${['draft','active','completed','paused'].map(s=>`<option value="${s}" ${item.status===s?'selected':''}>${s}</option>`).join('')}
      </select></div>
      <div class="form-group"><label class="form-label">Campus</label><select class="form-select" name="campus">
        <option value="">All Campuses</option>${CONFIG.CAMPUSES.map(c=>`<option ${item.campus===c?'selected':''}>${c}</option>`).join('')}
      </select></div>
    </div>
    <div class="form-group"><label class="form-label">Department</label><select class="form-select" name="department">
      <option value="">— Select —</option>
      ${DB.Departments.map(d=>`<option value="${d.slug}" ${item.department===d.slug?'selected':''}>${d.name}</option>`).join('')}
    </select></div>
    <div class="form-row">
      <div class="form-group"><label class="form-label">Start Date</label><input class="form-input" type="date" name="start_date" value="${item.start_date||''}" /></div>
      <div class="form-group"><label class="form-label">End Date</label><input class="form-input" type="date" name="end_date" value="${item.end_date||''}" /></div>
    </div>
    <div class="form-group"><label class="form-label">Budget (USD)</label><input class="form-input" type="number" name="budget" value="${item.budget||''}" placeholder="0" /></div>
    <div class="form-group"><label class="form-label">Description</label><textarea class="form-textarea" name="description">${item.description||''}</textarea></div>`,

  Leave_Requests: (item={}) => `
    <div class="form-row">
      <div class="form-group"><label class="form-label">Member Name *</label>
        <select class="form-select" name="member_name">
          <option value="">— Select —</option>
          ${DB.Members.map(m=>`<option value="${m.full_name}" ${item.member_name===m.full_name?'selected':''}>${m.full_name}</option>`).join('')}
        </select>
      </div>
      <div class="form-group"><label class="form-label">Department</label><select class="form-select" name="department">
        <option value="">—</option>
        ${DB.Departments.map(d=>`<option value="${d.slug}" ${item.department===d.slug?'selected':''}>${d.name}</option>`).join('')}
      </select></div>
    </div>
    <div class="form-group"><label class="form-label">Leave Type</label><select class="form-select" name="leave_type">
      ${CONFIG.LEAVE_TYPES.map(t=>`<option value="${t}" ${item.leave_type===t?'selected':''}>${t}</option>`).join('')}
    </select></div>
    <div class="form-row">
      <div class="form-group"><label class="form-label">Start Date *</label><input class="form-input" type="date" name="start_date" value="${item.start_date||''}" /></div>
      <div class="form-group"><label class="form-label">End Date *</label><input class="form-input" type="date" name="end_date" value="${item.end_date||''}" /></div>
    </div>
    <div class="form-group"><label class="form-label">Days Count</label><input class="form-input" type="number" name="days_count" value="${item.days_count||1}" min="0.5" step="0.5" /></div>
    <div class="form-group"><label class="form-label">Reason</label><textarea class="form-textarea" name="reason" rows="2">${item.reason||''}</textarea></div>
    <div class="form-group"><label class="form-label">Status</label><select class="form-select" name="status">
      ${['pending','approved','rejected','cancelled'].map(s=>`<option value="${s}" ${item.status===s?'selected':''}>${s}</option>`).join('')}
    </select></div>`,

  Missions: (item={}) => `
    <div class="form-row">
      <div class="form-group"><label class="form-label">Member Name *</label>
        <select class="form-select" name="member_name">
          <option value="">— Select —</option>
          ${DB.Members.map(m=>`<option value="${m.full_name}" ${item.member_name===m.full_name?'selected':''}>${m.full_name}</option>`).join('')}
        </select>
      </div>
      <div class="form-group"><label class="form-label">Department</label><select class="form-select" name="department">
        <option value="">—</option>
        ${DB.Departments.map(d=>`<option value="${d.slug}" ${item.department===d.slug?'selected':''}>${d.name}</option>`).join('')}
      </select></div>
    </div>
    <div class="form-group"><label class="form-label">Mission Title *</label><input class="form-input" name="title" value="${item.title||''}" placeholder="e.g. Open Day Coverage" /></div>
    <div class="form-row">
      <div class="form-group"><label class="form-label">Date *</label><input class="form-input" type="date" name="mission_date" value="${item.mission_date||''}" /></div>
      <div class="form-group"><label class="form-label">Location</label><input class="form-input" name="location" value="${item.location||''}" placeholder="Campus / venue" /></div>
    </div>
    <div class="form-row">
      <div class="form-group"><label class="form-label">Start Time</label><input class="form-input" type="time" name="start_time" value="${item.start_time||''}" /></div>
      <div class="form-group"><label class="form-label">End Time</label><input class="form-input" type="time" name="end_time" value="${item.end_time||''}" /></div>
    </div>
    <div class="form-group"><label class="form-label">Description</label><textarea class="form-textarea" name="description" rows="2">${item.description||''}</textarea></div>
    <div class="form-group"><label class="form-label">Status</label><select class="form-select" name="status">
      ${['pending','approved','rejected'].map(s=>`<option value="${s}" ${item.status===s?'selected':''}>${s}</option>`).join('')}
    </select></div>`,

  Events: (item={}) => `
    <div class="form-group"><label class="form-label">Event Title *</label><input class="form-input" name="title" value="${item.title||''}" /></div>
    <div class="form-row">
      <div class="form-group"><label class="form-label">Date *</label><input class="form-input" type="date" name="date" value="${item.date||''}" /></div>
      <div class="form-group"><label class="form-label">Time</label><input class="form-input" type="time" name="time" value="${item.time||''}" /></div>
    </div>
    <div class="form-row">
      <div class="form-group"><label class="form-label">Campus</label><select class="form-select" name="campus">
        <option value="">All</option>${CONFIG.CAMPUSES.map(c=>`<option ${item.campus===c?'selected':''}>${c}</option>`).join('')}
      </select></div>
      <div class="form-group"><label class="form-label">Status</label><select class="form-select" name="status">
        ${['upcoming','ongoing','completed','cancelled'].map(s=>`<option value="${s}" ${item.status===s?'selected':''}>${s}</option>`).join('')}
      </select></div>
    </div>
    <div class="form-group"><label class="form-label">Location</label><input class="form-input" name="location" value="${item.location||''}" /></div>
    <div class="form-group"><label class="form-label">Description</label><textarea class="form-textarea" name="description" rows="2">${item.description||''}</textarea></div>`,

  Shoots: (item={}) => `
    <div class="form-group"><label class="form-label">Shoot Title *</label><input class="form-input" name="title" value="${item.title||''}" /></div>
    <div class="form-row">
      <div class="form-group"><label class="form-label">Date *</label><input class="form-input" type="date" name="date" value="${item.date||''}" /></div>
      <div class="form-group"><label class="form-label">Campus</label><select class="form-select" name="campus">
        <option value="">—</option>${CONFIG.CAMPUSES.map(c=>`<option ${item.campus===c?'selected':''}>${c}</option>`).join('')}
      </select></div>
    </div>
    <div class="form-row">
      <div class="form-group"><label class="form-label">Start Time</label><input class="form-input" type="time" name="start_time" value="${item.start_time||''}" /></div>
      <div class="form-group"><label class="form-label">End Time</label><input class="form-input" type="time" name="end_time" value="${item.end_time||''}" /></div>
    </div>
    <div class="form-group"><label class="form-label">Director</label><select class="form-select" name="director">
      <option value="">— Select —</option>
      ${DB.Members.map(m=>`<option value="${m.full_name}" ${item.director===m.full_name?'selected':''}>${m.full_name}</option>`).join('')}
    </select></div>
    <div class="form-group"><label class="form-label">Location</label><input class="form-input" name="location" value="${item.location||''}" /></div>
    <div class="form-group"><label class="form-label">Status</label><select class="form-select" name="status">
      ${['scheduled','in_progress','wrapped','cancelled'].map(s=>`<option value="${s}" ${item.status===s?'selected':''}>${s}</option>`).join('')}
    </select></div>
    <div class="form-group"><label class="form-label">Notes</label><textarea class="form-textarea" name="notes" rows="2">${item.notes||''}</textarea></div>`,

  Media_Assets: (item={}) => `
    <div class="form-group"><label class="form-label">Title *</label><input class="form-input" name="title" value="${item.title||''}" /></div>
    <div class="form-row">
      <div class="form-group"><label class="form-label">Type</label><select class="form-select" name="type">
        ${['video','photo','reel','broll','story','graphic'].map(t=>`<option ${item.type===t?'selected':''}>${t}</option>`).join('')}
      </select></div>
      <div class="form-group"><label class="form-label">Platform</label><select class="form-select" name="platform">
        <option value="">—</option>${CONFIG.PLATFORMS.map(p=>`<option ${item.platform===p?'selected':''}>${p}</option>`).join('')}
      </select></div>
    </div>
    <div class="form-row">
      <div class="form-group"><label class="form-label">Campus</label><select class="form-select" name="campus">
        <option value="">—</option>${CONFIG.CAMPUSES.map(c=>`<option ${item.campus===c?'selected':''}>${c}</option>`).join('')}
      </select></div>
      <div class="form-group"><label class="form-label">Status</label><select class="form-select" name="status">
        ${['raw','editing','ready','posted','archived'].map(s=>`<option ${item.status===s?'selected':''}>${s}</option>`).join('')}
      </select></div>
    </div>
    <div class="form-group"><label class="form-label">Tags</label><input class="form-input" name="tags" value="${item.tags||''}" /></div>`,

  Social_Metrics: (item={}) => `
    <div class="form-row">
      <div class="form-group"><label class="form-label">Platform *</label><select class="form-select" name="platform">
        ${CONFIG.PLATFORMS.map(p=>`<option ${item.platform===p?'selected':''}>${p}</option>`).join('')}
      </select></div>
      <div class="form-group"><label class="form-label">Period Type</label><select class="form-select" name="period_type">
        ${['monthly','quarterly','weekly'].map(t=>`<option ${item.period_type===t?'selected':''}>${t}</option>`).join('')}
      </select></div>
    </div>
    <div class="form-row">
      <div class="form-group"><label class="form-label">Period Start</label><input class="form-input" type="date" name="period_start" value="${item.period_start||''}" /></div>
      <div class="form-group"><label class="form-label">Period End</label><input class="form-input" type="date" name="period_end" value="${item.period_end||''}" /></div>
    </div>
    <div class="form-row">
      <div class="form-group"><label class="form-label">Reach</label><input class="form-input" type="number" name="reach" value="${item.reach||0}" /></div>
      <div class="form-group"><label class="form-label">Impressions</label><input class="form-input" type="number" name="impressions" value="${item.impressions||0}" /></div>
    </div>
    <div class="form-row">
      <div class="form-group"><label class="form-label">Engagement %</label><input class="form-input" type="number" step="0.01" name="engagement_rate" value="${item.engagement_rate||0}" /></div>
      <div class="form-group"><label class="form-label">Followers Gained</label><input class="form-input" type="number" name="followers_gained" value="${item.followers_gained||0}" /></div>
    </div>
    <div class="form-row">
      <div class="form-group"><label class="form-label">Posts Count</label><input class="form-input" type="number" name="posts_count" value="${item.posts_count||0}" /></div>
      <div class="form-group"><label class="form-label">Total Followers</label><input class="form-input" type="number" name="total_followers" value="${item.total_followers||0}" /></div>
    </div>`,

  Enrollment: (item={}) => `
    <div class="form-row">
      <div class="form-group"><label class="form-label">Campus *</label><select class="form-select" name="campus">
        ${CONFIG.CAMPUSES.map(c=>`<option ${item.campus===c?'selected':''}>${c}</option>`).join('')}
      </select></div>
      <div class="form-group"><label class="form-label">Month</label><select class="form-select" name="month">
        ${Array.from({length:12},(_,i)=>`<option value="${i+1}" ${item.month==i+1?'selected':''}>${new Date(2000,i).toLocaleString('en',{month:'long'})}</option>`).join('')}
      </select></div>
    </div>
    <div class="form-group"><label class="form-label">Year</label><input class="form-input" type="number" name="year" value="${item.year||new Date().getFullYear()}" /></div>
    <div class="form-row">
      <div class="form-group"><label class="form-label">Leads</label><input class="form-input" type="number" name="leads" value="${item.leads||0}" /></div>
      <div class="form-group"><label class="form-label">Enrolled</label><input class="form-input" type="number" name="enrolled" value="${item.enrolled||0}" /></div>
    </div>
    <div class="form-group"><label class="form-label">Notes</label><textarea class="form-textarea" name="notes" rows="2">${item.notes||''}</textarea></div>`,

  Meetings: (item={}) => `
    <div class="form-group"><label class="form-label">Meeting Title *</label><input class="form-input" name="title" value="${item.title||''}" /></div>
    <div class="form-group"><label class="form-label">Date</label><input class="form-input" type="date" name="date" value="${item.date||''}" /></div>
    <div class="form-group"><label class="form-label">Attendees</label><input class="form-input" name="attendees" value="${item.attendees||''}" placeholder="Names, separated by commas" /></div>
    <div class="form-group"><label class="form-label">Summary</label><textarea class="form-textarea" name="summary" rows="3">${item.summary||''}</textarea></div>
    <div class="form-group"><label class="form-label">Transcript / Notes</label><textarea class="form-textarea" name="transcript" rows="5" placeholder="Paste raw transcript or meeting notes…">${item.transcript||''}</textarea></div>`,

  Departments: (item={}) => `
    <div class="form-group"><label class="form-label">Name *</label><input class="form-input" name="name" value="${item.name||''}" /></div>
    <div class="form-group"><label class="form-label">Slug *</label><input class="form-input" name="slug" value="${item.slug||''}" placeholder="e.g. social-media" /></div>
    <div class="form-group"><label class="form-label">Color</label><input class="form-input" type="color" name="color" value="${item.color||'#3B82F6'}" style="height:40px;padding:4px" /></div>
    <div class="form-group"><label class="form-label">Position</label><input class="form-input" type="number" name="position" value="${item.position||1}" /></div>`,

  Members: (item={}) => `
    <div class="form-group"><label class="form-label">Full Name *</label><input class="form-input" name="full_name" value="${item.full_name||''}" /></div>
    <div class="form-group"><label class="form-label">Email</label><input class="form-input" type="email" name="email" value="${item.email||''}" /></div>
    <div class="form-row">
      <div class="form-group"><label class="form-label">Role</label><input class="form-input" name="role" value="${item.role||''}" placeholder="e.g. Marketing Director" /></div>
      <div class="form-group"><label class="form-label">Campus</label><select class="form-select" name="campus">
        <option value="">—</option>${CONFIG.CAMPUSES.map(c=>`<option ${item.campus===c?'selected':''}>${c}</option>`).join('')}
      </select></div>
    </div>
    <div class="form-group"><label class="form-label">Department</label><select class="form-select" name="department">
      <option value="">—</option>
      ${DB.Departments.map(d=>`<option value="${d.slug}" ${item.department===d.slug?'selected':''}>${d.name}</option>`).join('')}
    </select></div>`,
};

const ENTITY_MAP = {
  tasks: 'Tasks', campaigns: 'Campaigns', people: 'Leave_Requests',
  calendar: 'Events', media: 'Shoots', social: 'Social_Metrics',
  enrollment: 'Enrollment', meetings: 'Meetings', admin: 'Departments',
  dept: 'Departments', member: 'Members',
};

function openAddDrawer(entity) {
  const sheet = entity ? ENTITY_MAP[entity] || entity : ENTITY_MAP[currentView] || 'Tasks';
  drawerEntity = sheet;
  drawerItem   = null;
  document.getElementById('drawer-title').textContent = `Add ${sheet.replace(/_/g,' ')}`;
  document.getElementById('drawer-body').innerHTML    = (FORMS[sheet] || (() => '<p style="color:var(--text-3)">No form available</p>'))();
  openDrawer();
}

function openEditDrawer(sheet, id) {
  const item = DB[sheet]?.find(r => r.id === id);
  if (!item) return;
  drawerEntity = sheet;
  drawerItem   = item;
  document.getElementById('drawer-title').textContent = `Edit ${sheet.replace(/_/g,' ')}`;
  document.getElementById('drawer-body').innerHTML    = (FORMS[sheet] || (() => ''))(item);
  openDrawer();
}

function openDrawer()  {
  document.getElementById('drawer').classList.add('open');
  document.getElementById('drawer-overlay').classList.add('open');
}
function closeDrawer() {
  document.getElementById('drawer').classList.remove('open');
  document.getElementById('drawer-overlay').classList.remove('open');
  drawerEntity = null; drawerItem = null;
}

async function saveDrawer() {
  if (!drawerEntity) return;
  const form  = document.getElementById('drawer-body');
  const data  = {};
  form.querySelectorAll('[name]').forEach(el => { data[el.name] = el.value; });

  // Basic validation
  const required = { Tasks:['title'], Campaigns:['title'], Leave_Requests:['member_name','start_date','end_date'], Missions:['member_name','title','mission_date'], Events:['title','date'], Departments:['name','slug'], Members:['full_name'] };
  for (const field of (required[drawerEntity]||[])) {
    if (!data[field]?.trim()) { toast(`${field.replace(/_/g,' ')} is required`, 'error'); return; }
  }

  const btn = document.getElementById('drawer-save');
  btn.textContent = 'Saving…'; btn.disabled = true;

  try {
    if (drawerItem) {
      await dbUpdate(drawerEntity, drawerItem.id, data);
      toast('Updated ✓', 'success');
    } else {
      await dbAppend(drawerEntity, data);
      toast('Saved ✓', 'success');
    }
    closeDrawer();
    renderView(currentView);
    if (drawerEntity === 'Departments' || drawerEntity === 'Members') renderAdmin();
  } catch(e) {
    toast('Error: ' + e.message, 'error');
  } finally {
    btn.textContent = 'Save'; btn.disabled = false;
  }
}

// ─── DELETE CONFIRM ───────────────────────────────────────────────────────────
function confirmDelete(sheet, id, label='this record') {
  document.getElementById('confirm-msg').textContent = `Delete "${label}"? This cannot be undone.`;
  document.getElementById('confirm-overlay').classList.add('open');
  confirmCb = async (yes) => {
    if (!yes) return;
    await dbDelete(sheet, id);
    closeDrawer();
    toast('Deleted', 'success');
  };
}

function confirmResolve(yes) {
  document.getElementById('confirm-overlay').classList.remove('open');
  if (confirmCb) { confirmCb(yes); confirmCb = null; }
}

// ─── TOAST ────────────────────────────────────────────────────────────────────
function toast(msg, type='info') {
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = msg;
  document.getElementById('toast-container').appendChild(el);
  requestAnimationFrame(() => { el.classList.add('show'); });
  setTimeout(() => { el.classList.remove('show'); setTimeout(() => el.remove(), 300); }, 3000);
}

// ─── THEME ────────────────────────────────────────────────────────────────────
function toggleTheme() {
  const body  = document.body;
  const theme = body.dataset.theme === 'dark' ? 'light' : 'dark';
  body.dataset.theme = theme;
  localStorage.setItem('ais_theme', theme);
}

// ─── SEARCH ───────────────────────────────────────────────────────────────────
function onSearch(val) {
  if (currentView === 'tasks')     { document.getElementById('task-search').value     = val; filterTasks(); }
  if (currentView === 'campaigns') { document.getElementById('campaign-search').value = val; filterCampaigns(); }
  if (currentView === 'people')    { document.getElementById('people-search').value   = val; filterPeople(); }
}

// ─── EXPORT CSV ───────────────────────────────────────────────────────────────
function exportCSV() {
  const sheetMap = { tasks:'Tasks', campaigns:'Campaigns', people:'Leave_Requests', calendar:'Events', media:'Shoots', social:'Social_Metrics', enrollment:'Enrollment', meetings:'Meetings' };
  const sheet    = sheetMap[currentView];
  if (!sheet || !DB[sheet]?.length) { toast('Nothing to export', 'warning'); return; }
  const rows  = DB[sheet];
  const keys  = Object.keys(rows[0]);
  const csv   = [keys.join(','), ...rows.map(r => keys.map(k => JSON.stringify(r[k]||'')).join(','))].join('\n');
  const a     = document.createElement('a');
  a.href      = 'data:text/csv;charset=utf-8,' + encodeURIComponent(csv);
  a.download  = `${sheet}_${new Date().toISOString().slice(0,10)}.csv`;
  a.click();
  toast('Exported ✓', 'success');
}

// ─── IMPORT CSV ───────────────────────────────────────────────────────────────
function importCSV(input) {
  const file = input.files[0];
  if (!file) return;
  const sheetMap = { tasks:'Tasks', campaigns:'Campaigns', people:'Leave_Requests', calendar:'Events', media:'Shoots' };
  const sheet    = sheetMap[currentView];
  if (!sheet) { toast('Import not supported on this view', 'warning'); return; }

  const reader = new FileReader();
  reader.onload = async (e) => {
    try {
      const lines   = e.target.result.trim().split('\n');
      const headers = lines[0].split(',').map(h => h.replace(/"/g,'').trim());
      const rows    = lines.slice(1).map(line => {
        const vals = line.match(/(".*?"|[^,]+)/g) || [];
        return Object.fromEntries(headers.map((h,i) => [h, (vals[i]||'').replace(/"/g,'').trim()]));
      });
      let count = 0;
      for (const row of rows) {
        if (!row.id) row.id = genId();
        if (!row.created_at) row.created_at = new Date().toISOString();
        await dbAppend(sheet, row);
        count++;
      }
      toast(`Imported ${count} records ✓`, 'success');
    } catch(err) {
      toast('Import failed: ' + err.message, 'error');
    }
    input.value = '';
  };
  reader.readAsText(file);
}

// ─── MOBILE SIDEBAR ───────────────────────────────────────────────────────────
function toggleSidebar() {
  document.getElementById('sidebar').classList.toggle('open');
}

// ─── OFFLINE BANNER ───────────────────────────────────────────────────────────
function showBanner() { document.getElementById('offline-banner').classList.add('show'); }
function hideBanner() { document.getElementById('offline-banner').classList.remove('show'); }

// ─── HELPERS ──────────────────────────────────────────────────────────────────
function emptyState(msg) {
  return `<div style="padding:48px;text-align:center;color:var(--text-3);font-size:14px">${msg}</div>`;
}

// ─── START ────────────────────────────────────────────────────────────────────
// Restore theme
const savedTheme = localStorage.getItem('ais_theme');
if (savedTheme) document.body.dataset.theme = savedTheme;

// Hash routing
const hash = window.location.hash.slice(1);
if (hash && VIEW_TITLES[hash]) navigate(hash);
else navigate('dashboard');

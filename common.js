/* ClassTrack v2 — Shared Utilities (IST/Local-safe dates, CSV, Auth, Helpers) */
(function (global) {
  'use strict';

  const STUDENT_DOMAIN = '@students.classtrack.invalid';
  const DAYS_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const DAYS_FULL = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0]; // Mon..Sun

  const $ = (id) => document.getElementById(id);

  function esc(val) {
    return String(val ?? '').replace(/[&<>"']/g, (ch) => (
      { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]
    ));
  }

  // Local-timezone-safe date strings (prevents UTC off-by-one bugs in IST / UTC+5:30).
  function todayLocal() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function currentMonthLocal() {
    return todayLocal().slice(0, 7);
  }

  function formatDate(ymd) {
    if (!ymd) return '—';
    const d = new Date(ymd.slice(0, 10) + 'T00:00:00');
    if (Number.isNaN(d.getTime())) return String(ymd);
    return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  }

  function formatDateTime(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleString(undefined, {
      day: 'numeric', month: 'short', year: 'numeric',
      hour: '2-digit', minute: '2-digit',
    });
  }

  function formatTime12(hhmm) {
    if (!hhmm || !hhmm.includes(':')) return '';
    const [hStr, mStr] = hhmm.split(':');
    let h = Number(hStr);
    const m = String(mStr).padStart(2, '0');
    if (Number.isNaN(h)) return hhmm;
    const ampm = h >= 12 ? 'PM' : 'AM';
    h = h % 12 || 12;
    return `${h}:${m} ${ampm}`;
  }

  function formatMonthTitle(year, monthIndex) {
    return new Date(year, monthIndex, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
  }

  function monthBounds(ym) {
    const [y, m] = ym.split('-').map(Number);
    const lastDay = new Date(y, m, 0).getDate();
    return {
      start: `${y}-${String(m).padStart(2, '0')}-01`,
      end: `${y}-${String(m).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`,
    };
  }

  function calcStats(records, targetPct = 75) {
    const list = Array.isArray(records) ? records : [];
    const heldList = list.filter((r) => r && r.status !== 'noclass');
    const present = heldList.filter((r) => r.status === 'present').length;
    const held = heldList.length;
    const absent = held - present;
    const noclass = list.length - held;
    const rate = held ? Math.round((present / held) * 100) : null;

    let guidance = 'No classes recorded yet.';
    if (held > 0) {
      if (rate >= targetPct) {
        const canMiss = Math.floor((present * 100) / targetPct - held);
        guidance = canMiss > 0
          ? `Safe at ${rate}%. Can miss up to ${canMiss} class${canMiss === 1 ? '' : 'es'} and stay ≥ ${targetPct}%.`
          : `On track at ${rate}%. Attend next class to stay ≥ ${targetPct}%.`;
      } else {
        const need = Math.ceil(((targetPct * held) - (100 * present)) / (100 - targetPct));
        guidance = `Below ${targetPct}% target (${rate}%). Need ${Math.max(1, need)} consecutive present class${need === 1 ? '' : 'es'} to reach ${targetPct}%.`;
      }
    }
    return { held, present, absent, noclass, rate, guidance, isLow: rate !== null && rate < targetPct };
  }

  function exportCSV(filename, headers, rows) {
    const csvEscape = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const content = [headers.map(csvEscape).join(',')]
      .concat(rows.map((row) => row.map(csvEscape).join(',')))
      .join('\r\n');
    const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function copyText(text) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (_) {}
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch (_) {
      return false;
    }
  }

  function generatePassword() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
    let out = 'Ct-';
    const arr = new Uint32Array(9);
    if (window.crypto && window.crypto.getRandomValues) {
      window.crypto.getRandomValues(arr);
    } else {
      for (let i = 0; i < arr.length; i++) arr[i] = Math.floor(Math.random() * 1e9);
    }
    for (let i = 0; i < arr.length; i++) out += chars[arr[i] % chars.length];
    return out;
  }

  let toastTimer = null;
  function toast(message, type = 'info') {
    let el = $('ctToast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'ctToast';
      document.body.appendChild(el);
    }
    el.textContent = message;
    el.className = 'toast ' + (type === 'ok' ? 'ok' : type === 'error' ? 'error' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.className = 'hidden'; }, 3400);
  }

  function setNotice(id, message, type = '') {
    const el = $(id);
    if (!el) return;
    el.textContent = message || '';
    el.className = 'notice' + (type ? ' ' + type : '');
  }

  function applyTheme() {
    const dark = localStorage.getItem('classtrack-theme') === 'dark';
    document.body.classList.toggle('dark', dark);
    const btn = $('themeToggle');
    if (btn) btn.textContent = dark ? '☀ Light' : '☾ Dark';
  }

  function toggleTheme() {
    const dark = !document.body.classList.contains('dark');
    document.body.classList.toggle('dark', dark);
    localStorage.setItem('classtrack-theme', dark ? 'dark' : 'light');
    const btn = $('themeToggle');
    if (btn) btn.textContent = dark ? '☀ Light' : '☾ Dark';
  }

  function initPasswordToggles() {
    document.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-toggle-pass]');
      if (!btn) return;
      const inp = $(btn.dataset.togglePass);
      if (!inp) return;
      const show = inp.type === 'password';
      inp.type = show ? 'text' : 'password';
      btn.textContent = show ? 'Hide' : 'Show';
      btn.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
    });
  }

  function getSupabaseConfig() {
    const cfg = window.CLASSTRACK_SUPABASE || {};
    const ok = Boolean(
      cfg.url && cfg.anonKey &&
      !String(cfg.url).includes('YOUR_PROJECT') &&
      !String(cfg.anonKey).includes('YOUR_SUPABASE')
    );
    return { cfg, configured: ok };
  }

  function createSupabaseClient() {
    const { cfg, configured } = getSupabaseConfig();
    if (!configured || !window.supabase || !window.supabase.createClient) {
      return { client: null, cfg, configured };
    }
    const client = window.supabase.createClient(cfg.url, cfg.anonKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
    });
    return { client, cfg, configured };
  }

  async function callEdgeFunction(client, cfg, fnName, payload) {
    const { data: { session } } = await client.auth.getSession();
    if (!session) throw new Error('Your session expired. Please sign in again.');
    const url = `${cfg.url.replace(/\/$/, '')}/functions/v1/${fnName}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + session.access_token,
        apikey: cfg.anonKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload || {}),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || `Request failed (HTTP ${res.status})`);
    return body;
  }

  function studentLoginUrl() {
    try {
      const base = location.href.split('#')[0].split('?')[0];
      const dir = base.endsWith('.html') ? base.slice(0, base.lastIndexOf('/') + 1) : (base.endsWith('/') ? base : base + '/');
      return dir + 'student.html';
    } catch (_) {
      return './student.html';
    }
  }

  function renderWeeklyGridHtml(slots, subjectMap, options = {}) {
    const canDelete = Boolean(options.canDelete);
    const cols = WEEK_ORDER.map((day) => {
      const daySlots = slots
        .filter((s) => Number(s.day_of_week) === day)
        .sort((a, b) => String(a.start_time || '').localeCompare(String(b.start_time || '')));
      const cards = daySlots.length
        ? daySlots.map((s) => `
          <div class="slot-card">
            <b>${esc(subjectMap.get(s.subject_id)?.name || 'Subject')}</b>
            <small>${esc(formatTime12(s.start_time))}${s.end_time ? ' – ' + esc(formatTime12(s.end_time)) : ''}</small>
            ${s.room ? `<small>Room: ${esc(s.room)}</small>` : ''}
            ${canDelete ? `<button class="btn sm danger" type="button" data-delete-slot="${esc(s.id)}">Remove</button>` : ''}
          </div>`).join('')
        : '<small class="hint">No classes</small>';
      return `<div class="week-col"><h3>${DAYS_FULL[day]}</h3>${cards}</div>`;
    }).join('');
    return `<div class="week-wrap"><div class="week-grid">${cols}</div></div>`;
  }

  function initServiceWorker() {
    if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('./service-worker.js').catch(() => {});
      });
    }
  }

  global.CT = {
    STUDENT_DOMAIN,
    DAYS_SHORT,
    DAYS_FULL,
    WEEK_ORDER,
    $,
    esc,
    todayLocal,
    currentMonthLocal,
    formatDate,
    formatDateTime,
    formatTime12,
    formatMonthTitle,
    monthBounds,
    calcStats,
    exportCSV,
    copyText,
    generatePassword,
    toast,
    setNotice,
    applyTheme,
    toggleTheme,
    initPasswordToggles,
    getSupabaseConfig,
    createSupabaseClient,
    callEdgeFunction,
    studentLoginUrl,
    renderWeeklyGridHtml,
    initServiceWorker,
  };
})(window);

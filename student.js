/* ClassTrack v2 — Student Portal (100% View-Only) */
(function () {
  'use strict';
  const {
    $, esc, STUDENT_DOMAIN, DAYS_SHORT, todayLocal, currentMonthLocal,
    formatDate, formatTime12, formatMonthTitle, calcStats, exportCSV,
    toast, setNotice, applyTheme, toggleTheme, initPasswordToggles,
    createSupabaseClient, renderWeeklyGridHtml, initServiceWorker,
  } = window.CT;

  const { client, configured } = createSupabaseClient();
  let activeUser = null;
  let profile = null;
  let subjects = [];
  let subjectMap = new Map();
  let records = [];
  let timetable = [];
  let holidays = [];
  let exams = [];
  let calYear = new Date().getFullYear();
  let calMonth = new Date().getMonth();
  let selectedDate = todayLocal();
  let authBusy = false;

  const TARGET_PCT = 75;

  function showLogin() {
    activeUser = null;
    profile = null;
    $('studentApp').classList.add('hidden');
    $('loginView').classList.remove('hidden');
  }

  function showApp() {
    $('loginView').classList.add('hidden');
    $('studentApp').classList.remove('hidden');
  }

  function switchTab(tab) {
    document.querySelectorAll('.tab[data-tab]').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
    ['overview', 'calendar', 'history', 'schedule'].forEach((name) => {
      $('tab-' + name).classList.toggle('hidden', name !== tab);
    });
    if (tab === 'calendar') renderCalendar();
    if (tab === 'history') renderHistory();
    if (tab === 'schedule') renderSchedule();
  }

  async function loadAllData() {
    const btn = $('refreshBtn');
    if (btn) btn.disabled = true;
    try {
      const [subRes, recRes, ttRes, holRes, exRes] = await Promise.all([
        client.from('subjects').select('id,name,code,teacher,class_name,is_active').order('name'),
        client.from('attendance_records').select('id,subject_id,class_date,status,topic,notes').eq('student_id', activeUser.id).order('class_date', { ascending: false }),
        client.from('timetable_slots').select('id,day_of_week,subject_id,start_time,end_time,room').order('start_time'),
        client.from('holidays').select('id,holiday_date,name').order('holiday_date'),
        client.from('exams').select('id,subject_id,title,exam_date,exam_time,max_marks,venue').order('exam_date'),
      ]);

      if (recRes.error) {
        if (/relation .* does not exist/i.test(recRes.error.message)) {
          throw new Error('Database setup is incomplete. Ask your administrator to run schema-v2.sql in Supabase.');
        }
        throw recRes.error;
      }

      subjects = subRes.data || [];
      subjectMap = new Map(subjects.map((s) => [s.id, s]));
      records = recRes.data || [];
      timetable = ttRes.data || [];
      holidays = holRes.data || [];
      exams = exRes.data || [];

      populateSubjectFilter();
      renderIdentity();
      renderOverview();
      renderCalendar();
      renderHistory();
      renderSchedule();
    } catch (err) {
      toast(err.message || 'Could not load attendance data.', 'error');
      $('overviewGuidance').textContent = err.message || 'Could not load data.';
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  function renderIdentity() {
    const name = profile?.display_name || 'Student';
    const code = profile?.student_code || (activeUser?.email || '').replace(STUDENT_DOMAIN, '').toUpperCase();
    $('studentIdentity').textContent = code ? `${name} · ${code}` : name;
    const cls = $('studentClassBadge');
    if (profile?.class_name) {
      cls.textContent = profile.class_name;
      cls.classList.remove('hidden');
    } else {
      cls.classList.add('hidden');
    }
    $('overviewGreeting').textContent = `Welcome, ${name}`;
    $('printStudentTitle').textContent = `Attendance Report — ${name}${code ? ' (' + code + ')' : ''}`;
    $('printStudentSub').textContent = `Generated on ${formatDate(todayLocal())}${profile?.class_name ? ' · Class: ' + profile.class_name : ''}`;
  }

  function populateSubjectFilter() {
    const sel = $('filterSubject');
    const prev = sel.value;
    sel.innerHTML = '<option value="">All subjects</option>' +
      subjects.map((s) => `<option value="${esc(s.id)}">${esc(s.name)}</option>`).join('');
    if (subjects.some((s) => s.id === prev)) sel.value = prev;
  }

  function statusBadge(status) {
    if (status === 'present') return '<span class="badge present">Present</span>';
    if (status === 'absent') return '<span class="badge absent">Absent</span>';
    return '<span class="badge noclass">No class</span>';
  }

  function renderOverview() {
    const st = calcStats(records, TARGET_PCT);
    $('kpiRate').textContent = st.rate === null ? '—' : `${st.rate}%`;
    $('kpiHeld').textContent = st.held;
    $('kpiPresent').textContent = st.present;
    $('kpiAbsent').textContent = st.absent;
    $('overviewGuidance').textContent = st.guidance;

    const rateStat = $('kpiRate').closest('.stat');
    rateStat.className = 'stat ' + (st.rate === null ? 'accent' : st.isLow ? 'bad' : 'good');

    const badge = $('overviewStatusBadge');
    if (st.rate === null) { badge.textContent = 'No data yet'; badge.className = 'badge muted'; }
    else if (st.isLow) { badge.textContent = `Below ${TARGET_PCT}%`; badge.className = 'badge bad'; }
    else { badge.textContent = `Safe · ≥${TARGET_PCT}%`; badge.className = 'badge good'; }

    const bar = $('overviewBar');
    bar.style.width = `${st.rate || 0}%`;
    bar.className = st.rate === null ? '' : st.isLow ? 'bad' : 'good';

    // Subject cards
    const activeSubIds = new Set(records.map((r) => r.subject_id));
    const displaySubjects = subjects.filter((s) => s.is_active !== false || activeSubIds.has(s.id));
    if (!displaySubjects.length) {
      $('subjectCards').innerHTML = '<div class="empty" style="grid-column:1/-1"><b>No subjects yet</b>Your administrator will add subjects soon.</div>';
    } else {
      $('subjectCards').innerHTML = displaySubjects.map((sub) => {
        const subRecs = records.filter((r) => r.subject_id === sub.id);
        const s = calcStats(subRecs, TARGET_PCT);
        const tone = s.rate === null ? '' : s.isLow ? 'bad' : 'good';
        return `<div class="subject-card">
          <div>
            <b>${esc(sub.name)}</b>
            <small>${sub.code ? esc(sub.code) + ' · ' : ''}${sub.teacher ? esc(sub.teacher) : 'Subject'}</small>
          </div>
          <div class="subject-rate ${tone}">${s.rate === null ? '—' : s.rate + '%'}</div>
          <div class="bar"><i class="${tone}" style="width:${s.rate || 0}%"></i></div>
          <small>${s.present} present · ${s.absent} absent · ${s.held} conducted</small>
        </div>`;
      }).join('');
    }

    // Recent classes
    const recent = records.slice(0, 8);
    $('recentTable').innerHTML = recent.length
      ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>Date</th><th>Subject</th><th>Topic</th><th>Status</th></tr></thead><tbody>${
          recent.map((r) => `<tr>
            <td>${esc(formatDate(r.class_date))}</td>
            <td><b>${esc(subjectMap.get(r.subject_id)?.name || 'Subject')}</b></td>
            <td>${esc(r.topic || '—')}</td>
            <td>${statusBadge(r.status)}</td>
          </tr>`).join('')
        }</tbody></table></div>`
      : '<div class="empty"><b>No attendance recorded yet</b>Once your administrator marks attendance, your classes will appear here.</div>';
  }

  function renderCalendar() {
    $('calMonthTitle').textContent = formatMonthTitle(calYear, calMonth);
    const firstDow = new Date(calYear, calMonth, 1).getDay();
    const totalDays = new Date(calYear, calMonth + 1, 0).getDate();
    const today = todayLocal();
    const holSet = new Set(holidays.map((h) => h.holiday_date));

    let html = DAYS_SHORT.map((d) => `<div class="cal-dow">${d}</div>`).join('');
    for (let i = 0; i < firstDow; i++) html += '<div class="cal-day empty-day"></div>';

    for (let d = 1; d <= totalDays; d++) {
      const ymd = `${calYear}-${String(calMonth + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      const dayRecs = records.filter((r) => r.class_date === ymd);
      const held = dayRecs.filter((r) => r.status !== 'noclass');
      let cls = '';
      if (held.length) {
        const p = held.filter((r) => r.status === 'present').length;
        cls = p === held.length ? 'green' : p === 0 ? 'red' : 'yellow';
      } else if (dayRecs.length || holSet.has(ymd)) {
        cls = 'grey';
      }
      if (ymd === today) cls += ' today';
      if (ymd === selectedDate) cls += ' selected';
      html += `<button type="button" class="cal-day ${cls}" data-date="${ymd}">${d}</button>`;
    }
    $('calGrid').innerHTML = html;
    renderCalendarDay();
  }

  function renderCalendarDay() {
    $('calSelectedTitle').textContent = formatDate(selectedDate);
    const hol = holidays.find((h) => h.holiday_date === selectedDate);
    const holBadge = $('calHolidayBadge');
    if (hol) {
      holBadge.textContent = 'Holiday: ' + hol.name;
      holBadge.classList.remove('hidden');
    } else {
      holBadge.classList.add('hidden');
    }
    const dayRecs = records.filter((r) => r.class_date === selectedDate);
    $('calDayDetails').innerHTML = dayRecs.length
      ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>Subject</th><th>Topic</th><th>Notes</th><th>Status</th></tr></thead><tbody>${
          dayRecs.map((r) => `<tr>
            <td><b>${esc(subjectMap.get(r.subject_id)?.name || 'Subject')}</b></td>
            <td>${esc(r.topic || '—')}</td>
            <td>${esc(r.notes || '—')}</td>
            <td>${statusBadge(r.status)}</td>
          </tr>`).join('')
        }</tbody></table></div>`
      : `<div class="empty">${hol ? `<b>Holiday — ${esc(hol.name)}</b>No classes scheduled.` : 'No attendance records on this date.'}</div>`;
  }

  function getFilteredHistory() {
    const sub = $('filterSubject').value;
    const month = $('filterMonth').value;
    const status = $('filterStatus').value;
    const q = ($('filterSearch').value || '').trim().toLowerCase();
    return records.filter((r) => {
      if (sub && r.subject_id !== sub) return false;
      if (month && !String(r.class_date || '').startsWith(month)) return false;
      if (status && r.status !== status) return false;
      if (q) {
        const hay = `${subjectMap.get(r.subject_id)?.name || ''} ${r.topic || ''} ${r.notes || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function renderHistory() {
    const list = getFilteredHistory();
    const st = calcStats(list, TARGET_PCT);
    $('historySummary').textContent = `Showing ${list.length} record${list.length === 1 ? '' : 's'} · ${st.present} present · ${st.absent} absent · Rate: ${st.rate === null ? '—' : st.rate + '%'}`;
    $('historyTable').innerHTML = list.length
      ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>Date</th><th>Subject</th><th>Topic</th><th>Notes</th><th>Status</th></tr></thead><tbody>${
          list.map((r) => `<tr>
            <td>${esc(formatDate(r.class_date))}</td>
            <td><b>${esc(subjectMap.get(r.subject_id)?.name || 'Subject')}</b></td>
            <td>${esc(r.topic || '—')}</td>
            <td>${esc(r.notes || '—')}</td>
            <td>${statusBadge(r.status)}</td>
          </tr>`).join('')
        }</tbody></table></div>`
      : '<div class="empty">No matching attendance records found.</div>';
  }

  function renderSchedule() {
    $('studentWeekGrid').innerHTML = timetable.length
      ? renderWeeklyGridHtml(timetable, subjectMap, { canDelete: false })
      : '<div class="empty">No weekly timetable added yet.</div>';

    const upcomingExams = exams;
    $('studentExams').innerHTML = upcomingExams.length
      ? `<div class="table-wrap"><table class="data-table" style="min-width:0"><thead><tr><th>Date</th><th>Exam</th><th>Details</th></tr></thead><tbody>${
          upcomingExams.map((ex) => `<tr>
            <td><b>${esc(formatDate(ex.exam_date))}</b>${ex.exam_time ? `<br><small class="hint">${esc(formatTime12(ex.exam_time))}</small>` : ''}</td>
            <td><b>${esc(ex.title)}</b><br><small class="hint">${esc(subjectMap.get(ex.subject_id)?.name || 'Subject')}</small></td>
            <td><small>${esc(ex.max_marks)} marks${ex.venue ? ' · ' + esc(ex.venue) : ''}</small></td>
          </tr>`).join('')
        }</tbody></table></div>`
      : '<div class="empty">No upcoming exams posted yet.</div>';

    $('studentHolidays').innerHTML = holidays.length
      ? `<div class="table-wrap"><table class="data-table" style="min-width:0"><thead><tr><th>Date</th><th>Holiday</th></tr></thead><tbody>${
          holidays.map((h) => `<tr><td><b>${esc(formatDate(h.holiday_date))}</b></td><td>${esc(h.name)}</td></tr>`).join('')
        }</tbody></table></div>`
      : '<div class="empty">No holidays listed yet.</div>';
  }

  async function verifyAndEnter(user) {
    const { data, error } = await client
      .from('profiles')
      .select('id,display_name,student_code,class_name,role,is_active,created_at')
      .eq('id', user.id)
      .single();
    if (error) throw error;
    if (data?.is_active === false) {
      await client.auth.signOut();
      throw new Error('Your account has been disabled by your administrator.');
    }
    if (data?.role === 'admin') {
      await client.auth.signOut();
      throw new Error('This is an Administrator account. Please use Admin Login.');
    }
    activeUser = user;
    profile = data;
    showApp();
    await loadAllData();
  }

  function bindEvents() {
    applyTheme();
    initPasswordToggles();
    initServiceWorker();

    $('themeToggle')?.addEventListener('click', toggleTheme);
    $('refreshBtn')?.addEventListener('click', loadAllData);
    $('goHistoryBtn')?.addEventListener('click', () => switchTab('history'));

    document.querySelectorAll('.tab[data-tab]').forEach((b) => {
      b.addEventListener('click', () => switchTab(b.dataset.tab));
    });

    $('calPrev').addEventListener('click', () => {
      calMonth -= 1;
      if (calMonth < 0) { calMonth = 11; calYear -= 1; }
      renderCalendar();
    });
    $('calNext').addEventListener('click', () => {
      calMonth += 1;
      if (calMonth > 11) { calMonth = 0; calYear += 1; }
      renderCalendar();
    });
    $('calGrid').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-date]');
      if (!btn) return;
      selectedDate = btn.dataset.date;
      renderCalendar();
    });

    ['filterSubject', 'filterMonth', 'filterStatus', 'filterSearch'].forEach((id) => {
      $(id).addEventListener('input', renderHistory);
      $(id).addEventListener('change', renderHistory);
    });
    $('filterClearBtn').addEventListener('click', () => {
      $('filterSubject').value = '';
      $('filterMonth').value = '';
      $('filterStatus').value = '';
      $('filterSearch').value = '';
      renderHistory();
    });

    $('exportCsvBtn').addEventListener('click', () => {
      const list = getFilteredHistory();
      if (!list.length) { toast('No records to export.', 'error'); return; }
      const code = (profile?.student_code || 'student').toLowerCase();
      exportCSV(
        `classtrack-${code}-${currentMonthLocal()}.csv`,
        ['Date', 'Subject', 'Status', 'Topic', 'Notes'],
        list.map((r) => [r.class_date, subjectMap.get(r.subject_id)?.name || 'Subject', r.status, r.topic || '', r.notes || ''])
      );
      toast('CSV exported!', 'ok');
    });

    $('printBtn').addEventListener('click', () => {
      switchTab('history');
      setTimeout(() => window.print(), 100);
    });

    $('signOutBtn').addEventListener('click', async () => {
      if (!confirm('Sign out of ClassTrack?')) return;
      if (client) await client.auth.signOut();
      showLogin();
      setNotice('loginNotice', 'Signed out successfully.', 'ok');
    });

    $('studentLoginForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      if (authBusy) return;
      const code = $('studentCode').value.trim();
      const password = $('studentPassword').value;
      if (code.includes('@')) {
        setNotice('loginNotice', 'Please enter your Student Code (not an email). Administrators can sign in on Admin Login.', 'error');
        return;
      }
      if (!client) {
        setNotice('loginNotice', configured ? 'Could not reach the cloud service. Check your internet connection and reload.' : 'Cloud setup is incomplete. Check supabase-config.js.', 'error');
        return;
      }
      authBusy = true;
      $('studentLoginBtn').disabled = true;
      setNotice('loginNotice', 'Signing in…', 'info');
      try {
        const email = code.toLowerCase() + STUDENT_DOMAIN;
        const { data, error } = await client.auth.signInWithPassword({ email, password });
        if (error) {
          throw new Error(/invalid login/i.test(error.message)
            ? 'Incorrect Student Code or password. Check with your administrator.'
            : error.message);
        }
        await verifyAndEnter(data.user);
      } catch (err) {
        setNotice('loginNotice', err.message || 'Could not sign in.', 'error');
      } finally {
        authBusy = false;
        $('studentLoginBtn').disabled = false;
      }
    });
  }

  async function init() {
    bindEvents();
    if (!configured) {
      setNotice('loginNotice', 'Cloud setup is incomplete. Check supabase-config.js.', 'error');
      return;
    }
    if (!client) {
      setNotice('loginNotice', 'Could not reach the cloud service. Check your internet connection and reload.', 'error');
      return;
    }
    client.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_OUT') showLogin();
    });
    const { data } = await client.auth.getSession();
    if (data && data.session) {
      try {
        await verifyAndEnter(data.session.user);
      } catch (err) {
        showLogin();
        setNotice('loginNotice', err.message, 'error');
      }
    }
  }

  document.addEventListener('DOMContentLoaded', init, { once: true });
})();

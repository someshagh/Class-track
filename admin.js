/* ClassTrack v2 — Admin Console (Bulk Attendance, Alerts, Full CRUD) */
(function () {
  'use strict';
  const {
    $, esc, todayLocal, currentMonthLocal, formatDate, formatDateTime,
    formatTime12, calcStats, exportCSV, copyText, generatePassword,
    toast, setNotice, applyTheme, toggleTheme, initPasswordToggles,
    createSupabaseClient, callEdgeFunction, studentLoginUrl,
    renderWeeklyGridHtml, initServiceWorker,
  } = window.CT;

  const { client, cfg, configured } = createSupabaseClient();
  const TARGET_PCT = 75;

  let activeUser = null;
  let adminProfile = null;
  let students = [];
  let subjects = [];
  let subjectMap = new Map();
  let attendance = [];
  let timetable = [];
  let holidays = [];
  let exams = [];
  let draftMarks = new Map(); // student_id -> 'present' | 'absent' | 'noclass'
  let lastCreated = null;
  let authBusy = false;

  function showLogin() {
    activeUser = null;
    adminProfile = null;
    $('adminApp').classList.add('hidden');
    $('resetView').classList.add('hidden');
    $('loginView').classList.remove('hidden');
  }

  function showReset() {
    $('loginView').classList.add('hidden');
    $('adminApp').classList.add('hidden');
    $('resetView').classList.remove('hidden');
  }

  function showApp() {
    $('loginView').classList.add('hidden');
    $('resetView').classList.add('hidden');
    $('adminApp').classList.remove('hidden');
  }

  function switchTab(tab) {
    document.querySelectorAll('.tab[data-tab]').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
    ['take', 'dashboard', 'students', 'schedule', 'reports'].forEach((name) => {
      $('tab-' + name).classList.toggle('hidden', name !== tab);
    });
    if (tab === 'take') loadDraftForSelection();
    if (tab === 'dashboard') renderDashboard();
    if (tab === 'students') renderStudents();
    if (tab === 'schedule') renderScheduleManager();
    if (tab === 'reports') renderReports();
  }

  function uniqueClasses() {
    const set = new Set();
    students.forEach((s) => { if (s.class_name) set.add(s.class_name); });
    return [...set].sort();
  }

  function populateDropdowns() {
    const prevAttSub = $('attSubject').value;
    const prevRepSub = $('repSubject').value;
    const subOpts = subjects.map((s) => `<option value="${esc(s.id)}">${esc(s.name)}${s.code ? ' (' + esc(s.code) + ')' : ''}</option>`).join('');

    $('attSubject').innerHTML = subjects.length ? subOpts : '<option value="">Add a subject first</option>';
    if (subjects.some((s) => s.id === prevAttSub)) $('attSubject').value = prevAttSub;

    $('slotSubject').innerHTML = subjects.length ? subOpts : '<option value="">Add a subject first</option>';
    $('exSubject').innerHTML = subjects.length ? subOpts : '<option value="">Add a subject first</option>';

    $('repSubject').innerHTML = '<option value="">All subjects</option>' + subOpts;
    if (subjects.some((s) => s.id === prevRepSub)) $('repSubject').value = prevRepSub;

    const classes = uniqueClasses();
    const clsOpts = classes.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join('');
    const prevAttCls = $('attClassFilter').value;
    const prevRepCls = $('repClass').value;
    $('attClassFilter').innerHTML = '<option value="">All active students</option>' + clsOpts;
    if (classes.includes(prevAttCls)) $('attClassFilter').value = prevAttCls;
    $('repClass').innerHTML = '<option value="">All classes</option>' + clsOpts;
    if (classes.includes(prevRepCls)) $('repClass').value = prevRepCls;
  }

  async function loadAllData() {
    const btn = $('refreshBtn');
    if (btn) btn.disabled = true;
    const banner = $('setupBanner');
    banner.classList.add('hidden');
    try {
      const [stuRes, subRes, attRes, ttRes, holRes, exRes] = await Promise.all([
        client.from('profiles').select('id,display_name,student_code,class_name,role,is_active,created_at').eq('role', 'student').order('display_name'),
        client.from('subjects').select('id,name,code,teacher,class_name,is_active,created_at').order('name'),
        client.from('attendance_records').select('id,student_id,subject_id,class_date,status,topic,notes,updated_at').order('class_date', { ascending: false }),
        client.from('timetable_slots').select('id,day_of_week,subject_id,start_time,end_time,room').order('start_time'),
        client.from('holidays').select('id,holiday_date,name').order('holiday_date'),
        client.from('exams').select('id,subject_id,title,exam_date,exam_time,max_marks,venue').order('exam_date'),
      ]);

      const err = subRes.error || attRes.error || ttRes.error || holRes.error || exRes.error;
      if (err) {
        if (/relation .* does not exist/i.test(err.message)) {
          banner.innerHTML = '<b>Database setup needed:</b> Run <b>schema-v2.sql</b> in Supabase → SQL Editor, then click Refresh.';
          banner.classList.remove('hidden');
        } else {
          throw err;
        }
      }
      if (stuRes.error) throw stuRes.error;

      students = stuRes.data || [];
      subjects = subRes.data || [];
      subjectMap = new Map(subjects.map((s) => [s.id, s]));
      attendance = attRes.data || [];
      timetable = ttRes.data || [];
      holidays = holRes.data || [];
      exams = exRes.data || [];

      const name = adminProfile?.display_name || 'Administrator';
      $('adminIdentity').textContent = `${name} · ${activeUser.email || ''}`;

      populateDropdowns();
      loadDraftForSelection();
      renderDashboard();
      renderStudents();
      renderScheduleManager();
      renderReports();
    } catch (err) {
      toast(err.message || 'Could not load data.', 'error');
      banner.textContent = 'Error loading data: ' + (err.message || err);
      banner.classList.remove('hidden');
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  // ---- TAB 1: BULK TAKE ATTENDANCE ----
  function getTargetStudentsForTake() {
    const cls = $('attClassFilter').value;
    return students.filter((s) => s.is_active !== false && (!cls || s.class_name === cls));
  }

  function loadDraftForSelection() {
    const date = $('attDate').value;
    const subId = $('attSubject').value;
    const hol = holidays.find((h) => h.holiday_date === date);
    const holTag = $('attHolidayTag');
    if (hol) {
      holTag.textContent = 'Holiday: ' + hol.name;
      holTag.classList.remove('hidden');
    } else {
      holTag.classList.add('hidden');
    }

    draftMarks = new Map();
    let existingTopic = '';
    let existingNotes = '';
    let existingCount = 0;
    if (date && subId) {
      attendance.forEach((r) => {
        if (r.class_date === date && r.subject_id === subId) {
          draftMarks.set(r.student_id, r.status);
          if (!existingTopic && r.topic) existingTopic = r.topic;
          if (!existingNotes && r.notes) existingNotes = r.notes;
          existingCount++;
        }
      });
    }
    $('attTopic').value = existingTopic;
    $('attNotes').value = existingNotes;
    if (existingCount > 0) {
      setNotice('attNotice', `Loaded ${existingCount} saved record${existingCount === 1 ? '' : 's'} for ${formatDate(date)}. Edit and click Save Attendance to update.`, 'info');
    } else {
      setNotice('attNotice', '');
    }
    renderTakeAttendanceList();
  }

  function updateAttCounts() {
    const target = getTargetStudentsForTake();
    let p = 0, a = 0, nc = 0;
    target.forEach((s) => {
      const m = draftMarks.get(s.id);
      if (m === 'present') p++;
      else if (m === 'absent') a++;
      else if (m === 'noclass') nc++;
    });
    const unmarked = target.length - p - a - nc;
    $('attLiveCounts').innerHTML = `<b>${p}</b> Present · <b>${a}</b> Absent · <b>${nc}</b> No class` +
      (unmarked > 0 ? ` · <span class="hint" style="margin:0">${unmarked} unmarked</span>` : '');
  }

  function renderTakeAttendanceList() {
    const list = getTargetStudentsForTake();
    const container = $('attStudentList');
    if (!subjects.length) {
      container.innerHTML = '<div class="empty"><b>No subjects yet</b>Go to <b>Subjects &amp; Schedule</b> to add your first subject.</div>';
      updateAttCounts();
      return;
    }
    if (!list.length) {
      container.innerHTML = '<div class="empty"><b>No active students found</b>Go to <b>Students</b> to add students.</div>';
      updateAttCounts();
      return;
    }
    container.innerHTML = list.map((s) => {
      const status = draftMarks.get(s.id) || '';
      const rowCls = status ? `is-${status}` : '';
      return `<div class="att-row ${rowCls}" data-stu-id="${esc(s.id)}">
        <div class="att-student">
          <b>${esc(s.display_name || 'Student')}</b>
          <small><span class="mono">${esc(s.student_code || '—')}</span>${s.class_name ? ' · ' + esc(s.class_name) : ''}</small>
        </div>
        <div class="seg" role="group" aria-label="Attendance for ${esc(s.display_name || 'student')}">
          <button type="button" class="p ${status === 'present' ? 'active' : ''}" data-mark="present" data-stu="${esc(s.id)}">Present</button>
          <button type="button" class="a ${status === 'absent' ? 'active' : ''}" data-mark="absent" data-stu="${esc(s.id)}">Absent</button>
          <button type="button" class="nc ${status === 'noclass' ? 'active' : ''}" data-mark="noclass" data-stu="${esc(s.id)}">No class</button>
        </div>
      </div>`;
    }).join('');
    updateAttCounts();
  }

  async function saveBulkAttendance() {
    const date = $('attDate').value;
    const subjectId = $('attSubject').value;
    const topic = $('attTopic').value.trim();
    const notes = $('attNotes').value.trim();
    if (!date) { setNotice('attNotice', 'Choose a class date first.', 'error'); return; }
    if (!subjectId) { setNotice('attNotice', 'Choose a subject first (add one in Subjects & Schedule).', 'error'); return; }

    const target = getTargetStudentsForTake();
    const payload = [];
    target.forEach((s) => {
      const status = draftMarks.get(s.id);
      if (status) {
        payload.push({
          student_id: s.id,
          subject_id: subjectId,
          class_date: date,
          status,
          topic,
          notes,
          marked_by: activeUser.id,
        });
      }
    });

    if (!payload.length) {
      setNotice('attNotice', 'Mark at least one student (or click "Mark all Present") before saving.', 'error');
      return;
    }

    const btn = $('saveAttendanceBtn');
    btn.disabled = true;
    setNotice('attNotice', `Saving attendance for ${payload.length} student${payload.length === 1 ? '' : 's'}…`, 'info');
    try {
      const { error } = await client
        .from('attendance_records')
        .upsert(payload, { onConflict: 'student_id,subject_id,class_date' });
      if (error) throw error;
      toast(`Saved attendance for ${payload.length} student${payload.length === 1 ? '' : 's'}!`, 'ok');
      setNotice('attNotice', `✓ Saved ${payload.length} student record${payload.length === 1 ? '' : 's'} for ${formatDate(date)}.`, 'ok');
      await loadAllData();
    } catch (err) {
      setNotice('attNotice', 'Save failed: ' + err.message, 'error');
      toast('Save failed: ' + err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  }

  // ---- TAB 2: DASHBOARD & ALERTS ----
  function renderDashboard() {
    const active = students.filter((s) => s.is_active !== false);
    const disabled = students.length - active.length;
    const allStats = calcStats(attendance, TARGET_PCT);
    const monthPrefix = currentMonthLocal();
    const monthCount = attendance.filter((r) => String(r.class_date || '').startsWith(monthPrefix)).length;

    const lowStudents = [];
    active.forEach((s) => {
      const recs = attendance.filter((r) => r.student_id === s.id);
      const st = calcStats(recs, TARGET_PCT);
      if (st.isLow) lowStudents.push({ student: s, stats: st });
    });
    lowStudents.sort((a, b) => (a.stats.rate ?? 0) - (b.stats.rate ?? 0));

    $('dashTotal').textContent = active.length;
    $('dashDisabledNote').textContent = `${disabled} disabled`;
    $('dashAvg').textContent = allStats.rate === null ? '—' : `${allStats.rate}%`;
    $('dashAvg').closest('.stat').className = 'stat ' + (allStats.rate === null ? '' : allStats.isLow ? 'bad' : 'good');
    $('dashLow').textContent = lowStudents.length;
    $('dashMonthCount').textContent = monthCount;

    $('lowAttendanceList').innerHTML = lowStudents.length
      ? lowStudents.map(({ student: s, stats: st }) => `
          <div class="alert-row">
            <div>
              <b>${esc(s.display_name || 'Student')} <span class="code-chip">${esc(s.student_code || '—')}</span></b>
              <small>${st.present} present / ${st.held} conducted · <b>${st.rate}%</b>${s.class_name ? ' · ' + esc(s.class_name) : ''}</small>
            </div>
            <button class="btn sm" type="button" data-open-detail="${esc(s.id)}">View details</button>
          </div>`).join('')
      : `<div class="empty"><b>No low-attendance alerts 🎉</b>${active.length ? 'All tracked students are at or above 75%.' : 'Add students and mark attendance to see alerts.'}</div>`;

    $('dashSubjectTable').innerHTML = subjects.length
      ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>Subject</th><th>Conducted</th><th>Present</th><th>Absent</th><th>Class Rate</th></tr></thead><tbody>${
          subjects.map((sub) => {
            const st = calcStats(attendance.filter((r) => r.subject_id === sub.id), TARGET_PCT);
            const tone = st.rate === null ? '' : st.isLow ? 'bad' : 'good';
            return `<tr>
              <td><b>${esc(sub.name)}</b>${sub.code ? ` <small class="hint">${esc(sub.code)}</small>` : ''}</td>
              <td>${st.held}</td>
              <td>${st.present}</td>
              <td>${st.absent}</td>
              <td><b style="color:${st.rate === null ? 'var(--muted)' : st.isLow ? 'var(--red)' : 'var(--green)'}">${st.rate === null ? '—' : st.rate + '%'}</b><div class="bar" style="width:110px;margin-top:4px"><i class="${tone}" style="width:${st.rate || 0}%"></i></div></td>
            </tr>`;
          }).join('')
        }</tbody></table></div>`
      : '<div class="empty">No subjects added yet.</div>';
  }

  // ---- TAB 3: STUDENTS ----
  function renderStudents() {
    const q = ($('stuSearch').value || '').trim().toLowerCase();
    const statusFilter = $('stuStatusFilter').value;
    const filtered = students.filter((s) => {
      const act = s.is_active !== false;
      if (statusFilter === 'active' && !act) return false;
      if (statusFilter === 'disabled' && act) return false;
      if (!q) return true;
      return `${s.display_name || ''} ${s.student_code || ''} ${s.class_name || ''}`.toLowerCase().includes(q);
    });
    $('stuCountHint').textContent = `${filtered.length} of ${students.length} student${students.length === 1 ? '' : 's'}`;

    if (!filtered.length) {
      $('studentsTable').innerHTML = `<div class="empty"><b>${students.length ? 'No matching students' : 'No students yet'}</b>${students.length ? 'Try clearing your search filter.' : 'Create your first student account above.'}</div>`;
      return;
    }

    $('studentsTable').innerHTML = `<div class="table-wrap"><table class="data-table"><thead><tr><th>Student</th><th>Code</th><th>Class</th><th>Attendance</th><th>Status</th><th>Actions</th></tr></thead><tbody>${
      filtered.map((s) => {
        const act = s.is_active !== false;
        const st = calcStats(attendance.filter((r) => r.student_id === s.id), TARGET_PCT);
        const tone = st.rate === null ? '' : st.isLow ? 'bad' : 'good';
        return `<tr>
          <td><b>${esc(s.display_name || 'Student')}</b><br><small class="hint">Joined ${esc(formatDate(s.created_at))}</small></td>
          <td><span class="code-chip">${esc(s.student_code || '—')}</span></td>
          <td>${esc(s.class_name || '—')}</td>
          <td>${st.held > 0
            ? `<b style="color:${st.isLow ? 'var(--red)' : 'var(--green)'}">${st.rate}%</b> <small class="hint">(${st.present}/${st.held})</small><div class="bar" style="width:90px;margin-top:4px"><i class="${tone}" style="width:${st.rate}%"></i></div>`
            : '<small class="hint">No marks yet</small>'}</td>
          <td><span class="badge ${act ? 'active' : 'disabled'}">${act ? 'Active' : 'Disabled'}</span></td>
          <td><div class="actions">
            <button class="btn sm primary" type="button" data-stu-act="view" data-id="${esc(s.id)}">View</button>
            <button class="btn sm" type="button" data-stu-act="edit" data-id="${esc(s.id)}">Edit</button>
            <button class="btn sm" type="button" data-stu-act="reset" data-id="${esc(s.id)}">Reset pass</button>
            <button class="btn sm ${act ? 'danger' : ''}" type="button" data-stu-act="toggle" data-id="${esc(s.id)}">${act ? 'Disable' : 'Enable'}</button>
            <button class="btn sm danger" type="button" data-stu-act="delete" data-id="${esc(s.id)}">Delete</button>
          </div></td>
        </tr>`;
      }).join('')
    }</tbody></table></div>`;
  }

  function openStudentDetail(id) {
    const s = students.find((x) => x.id === id);
    if (!s) return;
    const act = s.is_active !== false;
    const recs = attendance.filter((r) => r.student_id === s.id);
    const st = calcStats(recs, TARGET_PCT);

    $('detailTitle').textContent = s.display_name || 'Student';
    $('detailSub').textContent = `Code: ${s.student_code || '—'}${s.class_name ? ' · ' + s.class_name : ''} · ${act ? 'Active' : 'Disabled'}`;

    const subRows = subjects.map((sub) => {
      const ss = calcStats(recs.filter((r) => r.subject_id === sub.id), TARGET_PCT);
      return `<tr><td><b>${esc(sub.name)}</b></td><td>${ss.held}</td><td>${ss.present}</td><td>${ss.absent}</td><td><b style="color:${ss.rate === null ? 'var(--muted)' : ss.isLow ? 'var(--red)' : 'var(--green)'}">${ss.rate === null ? '—' : ss.rate + '%'}</b></td></tr>`;
    }).join('');

    const recRows = recs.slice(0, 20).map((r) => `<tr>
      <td>${esc(formatDate(r.class_date))}</td>
      <td>${esc(subjectMap.get(r.subject_id)?.name || 'Subject')}</td>
      <td>${esc(r.topic || '—')}</td>
      <td><span class="badge ${esc(r.status)}">${r.status === 'present' ? 'Present' : r.status === 'absent' ? 'Absent' : 'No class'}</span></td>
    </tr>`).join('');

    $('detailBody').innerHTML = `
      <div class="kv-grid">
        <div class="kv"><small>Overall Rate</small><strong style="color:${st.rate === null ? 'var(--muted)' : st.isLow ? 'var(--red)' : 'var(--green)'}">${st.rate === null ? '—' : st.rate + '%'}</strong></div>
        <div class="kv"><small>Conducted</small><strong>${st.held}</strong></div>
        <div class="kv"><small>Present</small><strong style="color:var(--green)">${st.present}</strong></div>
        <div class="kv"><small>Absent</small><strong style="color:var(--red)">${st.absent}</strong></div>
        <div class="kv"><small>Joined</small><strong>${esc(formatDateTime(s.created_at))}</strong></div>
        <div class="kv"><small>Login Code</small><strong class="mono">${esc(s.student_code || '—')}</strong></div>
      </div>
      <div class="notice ${st.isLow ? 'error' : 'info'}" style="margin:0">${esc(st.guidance)}</div>
      ${subjects.length ? `<div class="table-wrap"><table class="data-table" style="min-width:0"><thead><tr><th>Subject</th><th>Held</th><th>Present</th><th>Absent</th><th>Rate</th></tr></thead><tbody>${subRows}</tbody></table></div>` : ''}
      ${recs.length ? `<div><h3 style="margin:0 0 6px;font-size:14px">Recent Attendance</h3><div class="table-wrap"><table class="data-table" style="min-width:0"><thead><tr><th>Date</th><th>Subject</th><th>Topic</th><th>Status</th></tr></thead><tbody>${recRows}</tbody></table></div></div>` : '<div class="empty">No attendance recorded for this student yet.</div>'}
      <div class="actions" style="justify-content:flex-end;border-top:1px solid var(--line);padding-top:12px">
        <button class="btn sm" type="button" id="detailCopyBtn">Copy login details</button>
        ${recs.length ? '<button class="btn sm primary" type="button" id="detailCsvBtn">Export CSV</button>' : ''}
      </div>
    `;

    $('detailCopyBtn')?.addEventListener('click', async () => {
      const ok = await copyText(`ClassTrack Student Login\nName: ${s.display_name}\nStudent Code: ${s.student_code}\nLogin Link: ${studentLoginUrl()}`);
      toast(ok ? 'Login details copied!' : 'Could not copy.', ok ? 'ok' : 'error');
    });
    $('detailCsvBtn')?.addEventListener('click', () => {
      exportCSV(
        `classtrack-${(s.student_code || 'student').toLowerCase()}.csv`,
        ['Date', 'Subject', 'Status', 'Topic', 'Notes'],
        recs.map((r) => [r.class_date, subjectMap.get(r.subject_id)?.name || 'Subject', r.status, r.topic || '', r.notes || ''])
      );
      toast('CSV exported!', 'ok');
    });

    $('studentDetailModal').showModal();
  }

  // ---- TAB 4: SUBJECTS, TIMETABLE, HOLIDAYS, EXAMS ----
  function renderScheduleManager() {
    $('subjectsTable').innerHTML = subjects.length
      ? `<div class="table-wrap"><table class="data-table" style="min-width:0"><thead><tr><th>Subject</th><th>Code</th><th>Teacher</th><th>Classes Marked</th><th></th></tr></thead><tbody>${
          subjects.map((sub) => {
            const count = attendance.filter((r) => r.subject_id === sub.id).length;
            return `<tr>
              <td><b>${esc(sub.name)}</b></td>
              <td>${esc(sub.code || '—')}</td>
              <td>${esc(sub.teacher || '—')}</td>
              <td>${count}</td>
              <td style="text-align:right"><button class="btn sm danger" type="button" data-del-subject="${esc(sub.id)}">Delete</button></td>
            </tr>`;
          }).join('')
        }</tbody></table></div>`
      : '<div class="empty">No subjects yet. Add your first subject above.</div>';

    $('adminWeekGrid').innerHTML = timetable.length
      ? renderWeeklyGridHtml(timetable, subjectMap, { canDelete: true })
      : '<div class="empty">No timetable slots added yet.</div>';

    $('holidaysTable').innerHTML = holidays.length
      ? `<div class="table-wrap"><table class="data-table" style="min-width:0"><thead><tr><th>Date</th><th>Holiday</th><th></th></tr></thead><tbody>${
          holidays.map((h) => `<tr><td><b>${esc(formatDate(h.holiday_date))}</b></td><td>${esc(h.name)}</td><td style="text-align:right"><button class="btn sm danger" type="button" data-del-hol="${esc(h.id)}">Delete</button></td></tr>`).join('')
        }</tbody></table></div>`
      : '<div class="empty">No holidays yet.</div>';

    $('examsTable').innerHTML = exams.length
      ? `<div class="table-wrap"><table class="data-table" style="min-width:0"><thead><tr><th>Date</th><th>Exam</th><th></th></tr></thead><tbody>${
          exams.map((ex) => `<tr><td><b>${esc(formatDate(ex.exam_date))}</b>${ex.exam_time ? `<br><small class="hint">${esc(formatTime12(ex.exam_time))}</small>` : ''}</td><td><b>${esc(ex.title)}</b><br><small class="hint">${esc(subjectMap.get(ex.subject_id)?.name || 'Subject')} · ${esc(ex.max_marks)} marks${ex.venue ? ' · ' + esc(ex.venue) : ''}</small></td><td style="text-align:right"><button class="btn sm danger" type="button" data-del-exam="${esc(ex.id)}">Delete</button></td></tr>`).join('')
        }</tbody></table></div>`
      : '<div class="empty">No exams yet.</div>';
  }

  // ---- TAB 5: REPORTS ----
  function buildReportRows() {
    const month = $('repMonth').value;
    const subId = $('repSubject').value;
    const cls = $('repClass').value;
    const filteredStudents = students.filter((s) => !cls || s.class_name === cls);
    const filteredAtt = attendance.filter((r) => {
      if (month && !String(r.class_date || '').startsWith(month)) return false;
      if (subId && r.subject_id !== subId) return false;
      return true;
    });
    return filteredStudents.map((s) => {
      const st = calcStats(filteredAtt.filter((r) => r.student_id === s.id), TARGET_PCT);
      return { student: s, stats: st };
    });
  }

  function renderReports() {
    const rows = buildReportRows();
    const month = $('repMonth').value;
    const subId = $('repSubject').value;
    const cls = $('repClass').value;
    const label = [
      month ? `Month: ${month}` : 'All time',
      subId ? `Subject: ${subjectMap.get(subId)?.name || ''}` : 'All subjects',
      cls ? `Class: ${cls}` : 'All classes',
    ].join(' · ');
    $('repSummary').textContent = `${label} · ${rows.length} student${rows.length === 1 ? '' : 's'}`;
    $('printReportMeta').textContent = `${label} · Printed on ${formatDate(todayLocal())}`;

    $('repTable').innerHTML = rows.length
      ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>Student</th><th>Code</th><th>Class</th><th>Conducted</th><th>Present</th><th>Absent</th><th>Rate</th><th>Status</th></tr></thead><tbody>${
          rows.map(({ student: s, stats: st }) => `<tr>
            <td><b>${esc(s.display_name || 'Student')}</b></td>
            <td><span class="code-chip">${esc(s.student_code || '—')}</span></td>
            <td>${esc(s.class_name || '—')}</td>
            <td>${st.held}</td>
            <td>${st.present}</td>
            <td>${st.absent}</td>
            <td><b style="color:${st.rate === null ? 'var(--muted)' : st.isLow ? 'var(--red)' : 'var(--green)'}">${st.rate === null ? '—' : st.rate + '%'}</b></td>
            <td>${st.rate === null ? '<span class="badge muted">No data</span>' : st.isLow ? '<span class="badge bad">Below 75%</span>' : '<span class="badge good">Safe</span>'}</td>
          </tr>`).join('')
        }</tbody></table></div>`
      : '<div class="empty">No students match this filter.</div>';
  }

  // ---- AUTH ----
  async function verifyAndEnter(user) {
    const { data, error } = await client
      .from('profiles')
      .select('id,display_name,role,is_active,created_at')
      .eq('id', user.id)
      .single();
    if (error) throw error;
    if (data?.is_active === false) {
      await client.auth.signOut();
      throw new Error('This administrator account has been disabled.');
    }
    if (data?.role !== 'admin') {
      await client.auth.signOut();
      throw new Error('This is a Student account. Please sign in on Student Login.');
    }
    activeUser = user;
    adminProfile = data;
    showApp();
    await loadAllData();
  }

  function bindEvents() {
    applyTheme();
    initPasswordToggles();
    initServiceWorker();

    $('attDate').value = todayLocal();
    $('repMonth').value = currentMonthLocal();

    $('themeToggle').addEventListener('click', toggleTheme);
    $('refreshBtn').addEventListener('click', loadAllData);

    document.querySelectorAll('.tab[data-tab]').forEach((b) => {
      b.addEventListener('click', () => switchTab(b.dataset.tab));
    });

    // Take Attendance
    ['attDate', 'attSubject', 'attClassFilter'].forEach((id) => {
      $(id).addEventListener('change', loadDraftForSelection);
    });
    $('attStudentList').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-mark]');
      if (!btn) return;
      const stuId = btn.dataset.stu;
      const mark = btn.dataset.mark;
      draftMarks.set(stuId, mark);
      const row = btn.closest('.att-row');
      if (row) {
        row.className = `att-row is-${mark}`;
        row.querySelectorAll('button[data-mark]').forEach((b) => b.classList.toggle('active', b.dataset.mark === mark));
      }
      updateAttCounts();
    });
    $('markAllPresent').addEventListener('click', () => {
      getTargetStudentsForTake().forEach((s) => draftMarks.set(s.id, 'present'));
      renderTakeAttendanceList();
    });
    $('markAllAbsent').addEventListener('click', () => {
      getTargetStudentsForTake().forEach((s) => draftMarks.set(s.id, 'absent'));
      renderTakeAttendanceList();
    });
    $('markAllNoClass').addEventListener('click', () => {
      getTargetStudentsForTake().forEach((s) => draftMarks.set(s.id, 'noclass'));
      renderTakeAttendanceList();
    });
    $('saveAttendanceBtn').addEventListener('click', saveBulkAttendance);

    // Dashboard alert details
    $('lowAttendanceList').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-open-detail]');
      if (btn) openStudentDetail(btn.dataset.openDetail);
    });

    // Students CRUD
    $('genPassBtn').addEventListener('click', () => {
      const inp = $('newStuPass');
      inp.value = generatePassword();
      inp.type = 'text';
      const toggle = document.querySelector('[data-toggle-pass="newStuPass"]');
      if (toggle) toggle.textContent = 'Hide';
    });
    $('copyCredsBtn').addEventListener('click', async () => {
      if (!lastCreated) return;
      const txt = `ClassTrack Student Login\nName: ${lastCreated.name}\nStudent Code: ${lastCreated.code}\nPassword: ${lastCreated.password}\nLogin Page: ${studentLoginUrl()}`;
      const ok = await copyText(txt);
      toast(ok ? 'Login details copied!' : 'Could not copy.', ok ? 'ok' : 'error');
    });
    $('createStudentForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const name = $('newStuName').value.trim();
      const code = $('newStuCode').value.trim().toUpperCase();
      const class_name = $('newStuClass').value.trim();
      const password = $('newStuPass').value;
      const btn = $('createStudentBtn');
      btn.disabled = true;
      setNotice('createStudentNotice', 'Creating student account…', 'info');
      try {
        const res = await callEdgeFunction(client, cfg, 'admin-create-student', { name, code, password, class_name });
        const finalName = res.student?.name || name;
        const finalCode = res.student?.code || code;
        lastCreated = { name: finalName, code: finalCode, password };
        $('createdCredsItems').innerHTML = `<span>Name: <b>${esc(finalName)}</b></span><span>Code: <b class="mono">${esc(finalCode)}</b></span><span>Password: <b class="mono">${esc(password)}</b></span>`;
        $('createdCredsBox').classList.remove('hidden');
        setNotice('createStudentNotice', `✓ Created ${finalName} (${finalCode}).`, 'ok');
        $('createStudentForm').reset();
        $('newStuPass').type = 'password';
        const toggle = document.querySelector('[data-toggle-pass="newStuPass"]');
        if (toggle) toggle.textContent = 'Show';
        toast('Student created!', 'ok');
        await loadAllData();
      } catch (err) {
        setNotice('createStudentNotice', 'Could not create student: ' + err.message, 'error');
      } finally {
        btn.disabled = false;
      }
    });

    $('stuSearch').addEventListener('input', renderStudents);
    $('stuStatusFilter').addEventListener('change', renderStudents);
    $('exportStudentsBtn').addEventListener('click', () => {
      if (!students.length) { toast('No students to export.', 'error'); return; }
      exportCSV(
        `classtrack-students-${todayLocal()}.csv`,
        ['Name', 'Student Code', 'Class', 'Status', 'Conducted', 'Present', 'Absent', 'Attendance %'],
        students.map((s) => {
          const st = calcStats(attendance.filter((r) => r.student_id === s.id), TARGET_PCT);
          return [s.display_name, s.student_code, s.class_name || '', s.is_active !== false ? 'Active' : 'Disabled', st.held, st.present, st.absent, st.rate === null ? '' : st.rate + '%'];
        })
      );
      toast('Students CSV exported!', 'ok');
    });

    $('studentsTable').addEventListener('click', async (e) => {
      const btn = e.target.closest('button[data-stu-act]');
      if (!btn) return;
      const act = btn.dataset.stuAct;
      const id = btn.dataset.id;
      const s = students.find((x) => x.id === id);
      if (!s) return;

      if (act === 'view') {
        openStudentDetail(id);
      } else if (act === 'edit') {
        $('editStuId').value = s.id;
        $('editStuSub').textContent = `Code: ${s.student_code || '—'}`;
        $('editStuName').value = s.display_name || '';
        $('editStuClass').value = s.class_name || '';
        setNotice('editStuNotice', '');
        $('editStudentModal').showModal();
      } else if (act === 'reset') {
        $('resetStuId').value = s.id;
        $('resetStuCode').value = s.student_code || '';
        $('resetStuSub').textContent = `${s.display_name} (${s.student_code || '—'})`;
        $('resetStuNewPass').value = '';
        $('resetStuNewPass').type = 'password';
        setNotice('resetStuNotice', '');
        $('resetPassModal').showModal();
      } else if (act === 'toggle') {
        const nextActive = s.is_active === false;
        if (!confirm(`${nextActive ? 'Enable' : 'Disable'} ${s.display_name} (${s.student_code})?`)) return;
        try {
          await callEdgeFunction(client, cfg, 'admin-manage-student', { action: 'set_active', user_id: id, is_active: nextActive });
          toast(`Student ${nextActive ? 'enabled' : 'disabled'}.`, 'ok');
          await loadAllData();
        } catch (err) {
          toast('Update failed: ' + err.message, 'error');
        }
      } else if (act === 'delete') {
        const typed = prompt(`Type ${s.student_code || 'DELETE'} to permanently delete ${s.display_name} and all their attendance records:`);
        if (typed !== (s.student_code || 'DELETE')) return;
        try {
          await callEdgeFunction(client, cfg, 'admin-manage-student', { action: 'delete_student', user_id: id });
          toast('Student deleted.', 'ok');
          await loadAllData();
        } catch (err) {
          toast('Delete failed: ' + err.message, 'error');
        }
      }
    });

    $('editStudentForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const id = $('editStuId').value;
      const display_name = $('editStuName').value.trim();
      const class_name = $('editStuClass').value.trim();
      $('editStuSubmit').disabled = true;
      setNotice('editStuNotice', 'Saving…', 'info');
      try {
        const { error } = await client.from('profiles').update({ display_name, class_name }).eq('id', id);
        if (error) throw error;
        toast('Student updated!', 'ok');
        $('editStudentModal').close();
        await loadAllData();
      } catch (err) {
        setNotice('editStuNotice', err.message, 'error');
      } finally {
        $('editStuSubmit').disabled = false;
      }
    });

    $('resetStuGenBtn').addEventListener('click', () => {
      const inp = $('resetStuNewPass');
      inp.value = generatePassword();
      inp.type = 'text';
      const toggle = document.querySelector('[data-toggle-pass="resetStuNewPass"]');
      if (toggle) toggle.textContent = 'Hide';
    });

    $('resetStuPassForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const user_id = $('resetStuId').value;
      const password = $('resetStuNewPass').value;
      $('resetStuSubmit').disabled = true;
      setNotice('resetStuNotice', 'Updating password…', 'info');
      try {
        await callEdgeFunction(client, cfg, 'admin-manage-student', { action: 'reset_password', user_id, password });
        toast('Password updated!', 'ok');
        $('resetPassModal').close();
      } catch (err) {
        setNotice('resetStuNotice', err.message, 'error');
      } finally {
        $('resetStuSubmit').disabled = false;
      }
    });

    // Subjects CRUD
    $('subjectForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const name = $('subName').value.trim();
      const code = $('subCode').value.trim().toUpperCase();
      const teacher = $('subTeacher').value.trim();
      if (!name) return;
      try {
        const { error } = await client.from('subjects').insert({ name, code, teacher, created_by: activeUser.id });
        if (error) throw error;
        $('subjectForm').reset();
        toast(`Added "${name}"!`, 'ok');
        await loadAllData();
      } catch (err) {
        toast('Could not add subject: ' + err.message, 'error');
      }
    });
    $('subjectsTable').addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-del-subject]');
      if (!btn) return;
      const sub = subjectMap.get(btn.dataset.delSubject);
      if (!confirm(`Delete "${sub?.name || 'subject'}" and all its attendance records, timetable slots, and exams?`)) return;
      try {
        const { error } = await client.from('subjects').delete().eq('id', btn.dataset.delSubject);
        if (error) throw error;
        toast('Subject deleted.', 'ok');
        await loadAllData();
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    // Timetable CRUD
    $('slotForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const day_of_week = Number($('slotDay').value);
      const subject_id = $('slotSubject').value;
      const start_time = $('slotStart').value;
      const end_time = $('slotEnd').value;
      const room = $('slotRoom').value.trim();
      if (!subject_id) { toast('Add a subject first.', 'error'); return; }
      try {
        const { error } = await client.from('timetable_slots').insert({ day_of_week, subject_id, start_time, end_time, room });
        if (error) throw error;
        $('slotRoom').value = '';
        toast('Timetable slot added!', 'ok');
        await loadAllData();
      } catch (err) {
        toast(err.message, 'error');
      }
    });
    $('adminWeekGrid').addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-delete-slot]');
      if (!btn) return;
      try {
        const { error } = await client.from('timetable_slots').delete().eq('id', btn.dataset.deleteSlot);
        if (error) throw error;
        toast('Slot removed.', 'ok');
        await loadAllData();
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    // Holidays CRUD
    $('holidayForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const holiday_date = $('holDate').value;
      const name = $('holName').value.trim();
      try {
        const { error } = await client.from('holidays').upsert({ holiday_date, name }, { onConflict: 'holiday_date' });
        if (error) throw error;
        $('holidayForm').reset();
        toast('Holiday saved!', 'ok');
        await loadAllData();
      } catch (err) {
        toast(err.message, 'error');
      }
    });
    $('holidaysTable').addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-del-hol]');
      if (!btn) return;
      try {
        const { error } = await client.from('holidays').delete().eq('id', btn.dataset.delHol);
        if (error) throw error;
        toast('Holiday removed.', 'ok');
        await loadAllData();
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    // Exams CRUD
    $('examForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const subject_id = $('exSubject').value;
      const title = $('exTitle').value.trim();
      const exam_date = $('exDate').value;
      const exam_time = $('exTime').value;
      const max_marks = Number($('exMax').value) || 100;
      const venue = $('exVenue').value.trim();
      if (!subject_id) { toast('Add a subject first.', 'error'); return; }
      try {
        const { error } = await client.from('exams').insert({ subject_id, title, exam_date, exam_time, max_marks, venue });
        if (error) throw error;
        $('examForm').reset();
        $('exMax').value = '100';
        toast('Exam added!', 'ok');
        await loadAllData();
      } catch (err) {
        toast(err.message, 'error');
      }
    });
    $('examsTable').addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-del-exam]');
      if (!btn) return;
      try {
        const { error } = await client.from('exams').delete().eq('id', btn.dataset.delExam);
        if (error) throw error;
        toast('Exam removed.', 'ok');
        await loadAllData();
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    // Reports
    ['repMonth', 'repSubject', 'repClass'].forEach((id) => $(id).addEventListener('change', renderReports));
    $('repClearBtn').addEventListener('click', () => {
      $('repMonth').value = '';
      $('repSubject').value = '';
      $('repClass').value = '';
      renderReports();
    });
    $('repExportCsvBtn').addEventListener('click', () => {
      const rows = buildReportRows();
      if (!rows.length) { toast('No report data to export.', 'error'); return; }
      exportCSV(
        `classtrack-report-${$('repMonth').value || 'all-time'}.csv`,
        ['Student', 'Code', 'Class', 'Conducted', 'Present', 'Absent', 'Rate %', 'Status'],
        rows.map(({ student: s, stats: st }) => [
          s.display_name, s.student_code, s.class_name || '',
          st.held, st.present, st.absent, st.rate === null ? '' : st.rate + '%',
          st.rate === null ? 'No data' : st.isLow ? 'Below 75%' : 'Safe',
        ])
      );
      toast('Report CSV exported!', 'ok');
    });
    $('repPrintBtn').addEventListener('click', () => {
      switchTab('reports');
      setTimeout(() => window.print(), 100);
    });

    // Auth forms
    $('adminLoginForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      if (authBusy) return;
      const email = $('adminEmail').value.trim();
      const password = $('adminPassword').value;
      if (!client) {
        setNotice('loginNotice', configured ? 'Could not reach the cloud service. Check your internet connection and reload.' : 'Cloud setup is incomplete. Check supabase-config.js.', 'error');
        return;
      }
      authBusy = true;
      $('adminLoginBtn').disabled = true;
      setNotice('loginNotice', 'Signing in…', 'info');
      try {
        const { data, error } = await client.auth.signInWithPassword({ email, password });
        if (error) throw new Error(/invalid login/i.test(error.message) ? 'Incorrect administrator email or password.' : error.message);
        await verifyAndEnter(data.user);
      } catch (err) {
        setNotice('loginNotice', err.message || 'Could not sign in.', 'error');
      } finally {
        authBusy = false;
        $('adminLoginBtn').disabled = false;
      }
    });

    $('forgotBtn').addEventListener('click', async () => {
      const email = $('adminEmail').value.trim();
      if (!email) {
        setNotice('loginNotice', 'Enter your administrator email first, then click Forgot admin password.', 'error');
        $('adminEmail').focus();
        return;
      }
      if (!client) {
        setNotice('loginNotice', 'Could not reach the cloud service. Check your internet connection.', 'error');
        return;
      }
      setNotice('loginNotice', 'Sending password reset email…', 'info');
      try {
        const { error } = await client.auth.resetPasswordForEmail(email, {
          redirectTo: location.origin + location.pathname,
        });
        if (error) throw error;
        setNotice('loginNotice', 'Reset link sent if that administrator account exists.', 'ok');
      } catch (err) {
        setNotice('loginNotice', err.message, 'error');
      }
    });

    $('resetForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const p1 = $('resetPass').value;
      const p2 = $('resetPassConfirm').value;
      if (p1 !== p2) { setNotice('resetNotice', 'Passwords do not match.', 'error'); return; }
      $('resetSubmitBtn').disabled = true;
      setNotice('resetNotice', 'Updating password…', 'info');
      try {
        const { error } = await client.auth.updateUser({ password: p1 });
        if (error) throw error;
        await client.auth.signOut();
        showLogin();
        setNotice('loginNotice', 'Password updated! Sign in with your new password.', 'ok');
      } catch (err) {
        setNotice('resetNotice', err.message, 'error');
      } finally {
        $('resetSubmitBtn').disabled = false;
      }
    });

    $('signOutBtn').addEventListener('click', async () => {
      if (!confirm('Sign out of ClassTrack Admin?')) return;
      if (client) await client.auth.signOut();
      showLogin();
      setNotice('loginNotice', 'Signed out successfully.', 'ok');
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
      else if (event === 'PASSWORD_RECOVERY') showReset();
    });
    if (location.hash.includes('type=recovery')) {
      showReset();
      return;
    }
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

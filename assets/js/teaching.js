// The Teaching page for staff: level advisers approve course forms,
// lecturers take class registers, and the exams officer and heads of
// department set the lecture and exam timetables, with clash warnings.
// Every action is checked again by the database, so a button here never
// grants more than the person's role.
(function () {
  var cfg = window.ARRIDA;
  var db = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);
  var app = document.getElementById('teaching-app');
  var state = { tab: '', roles: {}, semester: null, semesters: [], programmes: [], courses: [], staff: [], status: 'submitted', openReg: null, meeting: null, course: '' };

  var input = 'rounded border border-gray-300 px-3 py-2 text-sm focus:border-green-600 focus:outline-none';
  var btn = 'rounded bg-green-700 px-4 py-2 text-sm font-semibold text-white hover:bg-green-800 disabled:opacity-50';
  var btn2 = 'rounded border border-gray-300 bg-white px-3 py-1.5 text-sm text-gray-800 hover:border-green-600';
  var DAYS = ['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  var MARKS = ['Present', 'Late', 'Absent', 'Excused'];

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function when(t) { return t ? new Date(t).toLocaleString('en-NG', { dateStyle: 'medium', timeStyle: 'short' }) : ''; }
  function today() { return new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' }); }
  function msg(e) {
    var m = (e && e.message) || String(e);
    if (/row-level security|permission denied/i.test(m)) return 'Your role can\u2019t do this.';
    if (/does not exist|schema cache/i.test(m)) return 'The teaching tables aren\u2019t on the database yet.';
    return m;
  }
  function flash(text, bad) {
    var el = document.getElementById('flash'); if (!el) return alert(text);
    el.textContent = text; el.className = 'mb-4 rounded border px-4 py-3 text-sm ' + (bad ? 'border-red-200 bg-red-50 text-red-800' : 'border-green-200 bg-green-50 text-green-900');
    el.hidden = false; window.scrollTo({ top: 0, behavior: 'smooth' });
    clearTimeout(flash.t); flash.t = setTimeout(function () { el.hidden = true; }, 8000);
  }
  async function rpc(name, args) {
    var r = await db.rpc(name, args || {});
    if (r.error) { flash(msg(r.error), true); return null; }
    return r;
  }
  function courseName(id) { var c = state.courses.find(function (x) { return x.id === id; }); return c ? c.code + ' ' + c.title : ''; }
  function staffName(id) { var s = state.staff.find(function (x) { return x.user_id === id; }); return s ? s.full_name : ''; }
  function courseOptions(value, filter) {
    return '<option value="">Choose a course</option>' + state.courses.filter(filter || function () { return true; }).map(function (c) {
      return '<option value="' + esc(c.id) + '"' + (c.id === value ? ' selected' : '') + '>' + esc(c.code + ' ' + c.title + ' (' + c.programme + ', ' + c.level + '00)') + '</option>';
    }).join('');
  }
  function staffOptions(value) {
    return '<option value="">Not set</option>' + state.staff.map(function (s) { return '<option value="' + esc(s.user_id) + '"' + (s.user_id === value ? ' selected' : '') + '>' + esc(s.full_name) + '</option>'; }).join('');
  }

  // ------------------------------------------------------------- course forms
  async function renderForms() {
    var panel = document.getElementById('panel');
    if (state.openReg) return renderOneForm();
    var r = await rpc('registration_queue', { p_semester: state.semester, p_status: state.status || null });
    var rows = r ? r.data : [];
    panel.innerHTML = '<form id="f" class="mb-4 flex flex-wrap items-end gap-3"><label class="text-sm">Show<br><select name="status" class="' + input + '">' +
      [['submitted', 'Waiting for approval'], ['returned', 'Returned to students'], ['approved', 'Approved'], ['', 'All']].map(function (o) {
        return '<option value="' + o[0] + '"' + (o[0] === state.status ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select></label></form>' +
      (rows.length ? '<div class="overflow-x-auto rounded border border-gray-200 bg-white"><table class="w-full text-left text-sm"><thead class="bg-gray-50 text-xs uppercase text-gray-500"><tr><th class="p-3">Student</th><th class="p-3">Programme</th><th class="p-3">Level</th><th class="p-3">Units</th><th class="p-3">Carry-overs</th><th class="p-3">Sent</th><th class="p-3"></th></tr></thead><tbody>' +
        rows.map(function (x) {
          return '<tr class="border-t border-gray-100"><td class="p-3"><b>' + esc(x.name) + '</b><br><span class="text-xs text-gray-500">' + esc(x.matric_no || x.admission_no) + '</span></td><td class="p-3">' + esc(x.programme) +
            '</td><td class="p-3">' + esc(x.level) + '00</td><td class="p-3">' + esc(x.total_units) + '</td><td class="p-3">' + esc(x.carry_overs) + '</td><td class="p-3">' + esc(when(x.submitted_at)) +
            '</td><td class="p-3"><button class="' + btn2 + '" data-open="' + esc(x.id) + '" data-adm="' + esc(x.admission_no) + '">Open</button></td></tr>';
        }).join('') + '</tbody></table></div>' : '<p class="text-gray-600">No course forms here for your programmes.</p>');
    panel.querySelector('select[name=status]').onchange = function (e) { state.status = e.target.value; renderForms(); };
    panel.querySelectorAll('[data-open]').forEach(function (b) { b.onclick = function () { state.openReg = { id: b.getAttribute('data-open'), adm: b.getAttribute('data-adm') }; renderForms(); }; });
  }

  async function renderOneForm() {
    var panel = document.getElementById('panel');
    var r = await rpc('registration_options', { p_adm: state.openReg.adm, p_semester: state.semester });
    if (!r) { state.openReg = null; return; }
    var o = r.data, reg = o.registration;
    var mine = (reg ? reg.courses : []);
    var KIND = { normal: '', carry_over: 'Carry-over', added: 'Added by adviser' };
    panel.innerHTML = '<button id="back" class="' + btn2 + ' mb-4">Back to the list</button>' +
      '<div class="rounded border border-gray-200 bg-white p-5"><h3 class="font-serif text-xl">' + esc(o.student.name) + '</h3><p class="mb-4 text-sm text-gray-600">' + esc(o.student.matric_no || o.student.admission_no) + ', ' +
      esc(o.student.programme) + ', level ' + esc(o.student.level) + '00. ' + esc(reg.total_units) + ' units (allowed ' + (o.min_units ? o.min_units + ' to ' : 'up to ') + o.max_units + '). Status: ' + esc(reg.status) + '.</p>' +
      '<table class="mb-4 w-full text-left text-sm"><tbody>' + mine.map(function (c) {
        return '<tr class="border-t border-gray-100"><td class="p-2 font-mono font-semibold">' + esc(c.code) + '</td><td class="p-2">' + esc(c.title) + '</td><td class="p-2">' + esc(c.units) + '</td><td class="p-2 text-xs text-gray-500">' + esc(KIND[c.kind]) + (c.reason ? ': ' + esc(c.reason) : '') +
          '</td><td class="p-2">' + (reg.status !== 'approved' ? '<button class="text-xs text-red-700 underline" data-drop="' + esc(c.id) + '">Drop</button>' : '') + '</td></tr>';
      }).join('') + '</tbody></table>' +
      (reg.status !== 'approved' ? '<form id="add" class="mb-5 flex flex-wrap items-end gap-2"><label class="text-sm">Add a course<br><select name="course" class="' + input + '">' + courseOptions('', function (c) { return !mine.some(function (m) { return m.id === c.id; }); }) +
        '</select></label><label class="text-sm">Reason<br><input name="reason" class="' + input + '" placeholder="For example, spill-over allowed"></label><button class="' + btn2 + '">Add</button></form>' : '') +
      (reg.status === 'submitted' ? '<form id="decide" class="flex flex-wrap items-end gap-2 border-t border-gray-100 pt-4"><label class="text-sm grow">Note to the student (needed to return it)<br><input name="note" class="' + input + ' w-full"></label>' +
        '<button name="go" value="approve" class="' + btn + '">Approve and lock</button><button name="go" value="return" class="' + btn2 + '">Return for changes</button></form>' : '') +
      (reg.status === 'approved' ? '<div class="flex flex-wrap gap-2 border-t border-gray-100 pt-4"><button id="print" class="' + btn2 + '">Download course form</button>' +
        (state.roles.registrar ? '<button id="unlock" class="' + btn2 + '">Unlock for a correction</button>' : '') + '</div>' : '') + '</div>';
    panel.querySelector('#back').onclick = function () { state.openReg = null; renderForms(); };
    panel.querySelectorAll('[data-drop]').forEach(function (b) { b.onclick = async function () {
      var why = prompt('Why drop this course?'); if (!why) return;
      if (await rpc('adviser_drop_course', { p_reg: reg.id, p_course: b.getAttribute('data-drop'), p_reason: why })) { flash('Course dropped.'); renderOneForm(); }
    }; });
    var add = panel.querySelector('#add');
    if (add) add.onsubmit = async function (e) { e.preventDefault();
      if (await rpc('adviser_add_course', { p_reg: reg.id, p_course: add.elements.course.value, p_reason: add.elements.reason.value })) { flash('Course added.'); renderOneForm(); }
    };
    var dec = panel.querySelector('#decide');
    if (dec) dec.onsubmit = async function (e) { e.preventDefault();
      var ok = e.submitter && e.submitter.value === 'approve';
      if (await rpc('review_registration', { p_reg: reg.id, p_approve: ok, p_note: dec.elements.note.value || null })) { flash(ok ? 'Approved. The student can now print the course form.' : 'Returned to the student.'); state.openReg = null; renderForms(); }
    };
    var pr = panel.querySelector('#print');
    if (pr) pr.onclick = async function () { var f = await rpc('course_form', { p_reg: reg.id }); if (f) window.ArridaCourseForm.pdf(f.data); };
    var un = panel.querySelector('#unlock');
    if (un) un.onclick = async function () { var why = prompt('Why unlock this course form?'); if (!why) return;
      if (await rpc('unlock_registration', { p_reg: reg.id, p_reason: why })) { flash('Unlocked and returned to the student.'); renderOneForm(); } };
  }

  // ------------------------------------------------------------- registers
  async function myCourses() {
    if (state.roles.hod) return state.courses;
    var u = (await db.auth.getUser()).data.user;
    var r = await db.from('lecturer_courses').select('course_id').eq('semester_id', state.semester).eq('user_id', u.id);
    var ids = (r.data || []).map(function (x) { return x.course_id; });
    return state.courses.filter(function (c) { return ids.indexOf(c.id) >= 0; });
  }
  async function renderRegisters() {
    var panel = document.getElementById('panel');
    var list = await myCourses();
    if (!list.length) { panel.innerHTML = '<p class="text-gray-600">No courses are assigned to you this semester. The head of department assigns lecturers on the College setup page.</p>'; return; }
    if (!state.course || !list.some(function (c) { return c.id === state.course; })) state.course = list[0].id;
    var meets = await db.from('class_meetings').select('*').eq('course_id', state.course).eq('semester_id', state.semester).order('held_on', { ascending: false });
    panel.innerHTML = '<div class="mb-5 flex flex-wrap items-end gap-3"><label class="text-sm">Course<br><select id="course" class="' + input + '">' + list.map(function (c) {
        return '<option value="' + esc(c.id) + '"' + (c.id === state.course ? ' selected' : '') + '>' + esc(c.code + ' ' + c.title) + '</option>'; }).join('') + '</select></label>' +
      '<button id="summary" class="' + btn2 + '">Attendance so far</button></div>' +
      '<form id="open" class="mb-6 flex flex-wrap items-end gap-2 rounded border border-gray-200 bg-white p-4"><label class="text-sm">Date<br><input type="date" name="d" value="' + today() + '" max="' + today() + '" class="' + input + '"></label>' +
      '<label class="text-sm">Time<br><input type="time" name="t" value="08:00" class="' + input + '"></label><label class="text-sm grow">Topic<br><input name="topic" class="' + input + ' w-full"></label><button class="' + btn + '">Take register</button></form>' +
      '<div id="reg"></div><h3 class="mb-2 mt-6 font-semibold">Classes held</h3><ul class="divide-y divide-gray-100 rounded border border-gray-200 bg-white text-sm">' +
      ((meets.data || []).map(function (m) { return '<li class="flex items-center justify-between p-3"><span>' + esc(m.held_on) + ' ' + esc(String(m.starts_at).slice(0, 5)) + (m.topic ? ', ' + esc(m.topic) : '') + '</span><button class="' + btn2 + '" data-m="' + esc(m.id) + '">Open register</button></li>'; }).join('') || '<li class="p-3 text-gray-600">None yet.</li>') + '</ul>';
    panel.querySelector('#course').onchange = function (e) { state.course = e.target.value; state.meeting = null; renderRegisters(); };
    panel.querySelector('#open').onsubmit = async function (e) { e.preventDefault(); var f = e.target.elements;
      var r = await rpc('open_meeting', { p_course: state.course, p_held_on: f.d.value, p_starts_at: f.t.value, p_topic: f.topic.value || null, p_semester: state.semester });
      if (r) { state.meeting = r.data; renderRegisters(); } };
    panel.querySelectorAll('[data-m]').forEach(function (b) { b.onclick = function () { state.meeting = b.getAttribute('data-m'); showRegister(); }; });
    panel.querySelector('#summary').onclick = showSummary;
    if (state.meeting) showRegister();
  }
  async function showRegister() {
    var box = document.getElementById('reg');
    var r = await rpc('meeting_register', { p_meeting: state.meeting }); if (!r) return;
    if (!r.data.length) { box.innerHTML = '<p class="rounded border border-gray-200 bg-white p-4 text-gray-600">No students have an approved course form with this course yet.</p>'; return; }
    box.innerHTML = '<form id="marks" class="rounded border border-gray-200 bg-white"><div class="flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 p-3"><b>Register</b><span class="flex gap-2"><button type="button" id="allp" class="' + btn2 + '">Mark all present</button><button class="' + btn + '">Save register</button></span></div>' +
      r.data.map(function (s) {
        return '<fieldset class="flex flex-wrap items-center justify-between gap-2 border-t border-gray-100 p-3"><legend class="sr-only">' + esc(s.name) + '</legend><span class="text-sm"><b>' + esc(s.name) + '</b><br><span class="text-xs text-gray-500">' + esc(s.matric_no || s.admission_no) + '</span></span><span class="flex flex-wrap gap-1">' +
          MARKS.map(function (k) { return '<label class="cursor-pointer rounded border border-gray-300 px-2 py-1 text-xs has-[:checked]:border-green-700 has-[:checked]:bg-green-700 has-[:checked]:text-white"><input type="radio" class="sr-only" name="' + esc(s.admission_no) + '" value="' + k + '"' + (s.status === k ? ' checked' : '') + '>' + k + '</label>'; }).join('') + '</span></fieldset>';
      }).join('') + '</form>';
    box.querySelector('#allp').onclick = function () { box.querySelectorAll('input[value=Present]').forEach(function (i) { var g = box.querySelector('input[name="' + i.name + '"]:checked'); if (!g) i.checked = true; }); };
    box.querySelector('#marks').onsubmit = async function (e) { e.preventDefault();
      var marks = []; box.querySelectorAll('input[type=radio]:checked').forEach(function (i) { marks.push({ adm: i.name, status: i.value }); });
      if (!marks.length) return flash('Mark at least one student.', true);
      var x = await rpc('mark_attendance', { p_meeting: state.meeting, p_marks: marks }); if (x) flash(x.data + ' marks saved.');
    };
    box.scrollIntoView({ behavior: 'smooth' });
  }
  async function showSummary() {
    var box = document.getElementById('reg');
    var r = await rpc('course_attendance', { p_course: state.course, p_semester: state.semester }); if (!r) return;
    box.innerHTML = '<div class="overflow-x-auto rounded border border-gray-200 bg-white"><table class="w-full text-left text-sm"><thead class="bg-gray-50 text-xs uppercase text-gray-500"><tr><th class="p-3">Student</th><th class="p-3">Attended</th><th class="p-3">Excused</th><th class="p-3">Attendance</th></tr></thead><tbody>' +
      (r.data.map(function (s) { return '<tr class="border-t border-gray-100"><td class="p-3">' + esc(s.name) + '<br><span class="text-xs text-gray-500">' + esc(s.matric_no || s.admission_no) + '</span></td><td class="p-3">' + s.attended + ' of ' + (s.held - s.excused) +
        '</td><td class="p-3">' + s.excused + '</td><td class="p-3 ' + (s.short ? 'font-semibold text-red-700' : '') + '">' + (s.percent == null ? '' : s.percent + '%') + (s.short ? ' (below the minimum)' : '') + '</td></tr>'; }).join('') || '<tr><td class="p-3 text-gray-600" colspan="4">No students yet.</td></tr>') + '</tbody></table></div>';
  }

  // ------------------------------------------------------------- timetables
  async function renderTimetable() {
    var panel = document.getElementById('panel');
    var r = await Promise.all([
      db.from('timetable_slots').select('*').eq('semester_id', state.semester).order('day_of_week').order('starts_at'),
      db.from('exam_timetable').select('*').eq('semester_id', state.semester).order('exam_date').order('starts_at'),
      db.rpc('timetable_clashes', { p_semester: state.semester })]);
    var slots = r[0].data || [], exams = r[1].data || [], clashes = r[2].data || [];
    var clashIds = {}; clashes.forEach(function (c) { clashIds[c.first_id] = clashIds[c.second_id] = true; });
    var canLect = state.roles.hod || state.roles.exams_officer, canExam = state.roles.exams_officer;
    panel.innerHTML = (clashes.length ? '<div class="mb-5 rounded border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900"><b>' + clashes.length + ' clash' + (clashes.length > 1 ? 'es' : '') + ' to look at</b><ul class="mt-1 list-disc pl-5">' +
        clashes.map(function (c) { return '<li>' + (c.timetable === 'exams' ? 'Exams: ' : 'Lectures: ') + esc(c.detail) + '</li>'; }).join('') + '</ul></div>' : '<p class="mb-5 text-sm text-green-800">No clashes found.</p>') +
      '<h3 class="mb-2 font-serif text-lg">Lectures</h3>' +
      (canLect ? '<form id="addl" class="mb-3 grid gap-2 rounded border border-gray-200 bg-white p-4 md:grid-cols-6"><select name="course" required class="' + input + ' md:col-span-2">' + courseOptions('') + '</select><select name="day" class="' + input + '">' +
        DAYS.slice(1, 7).map(function (d, i) { return '<option value="' + (i + 1) + '">' + d + '</option>'; }).join('') + '</select><input type="time" name="s" required value="08:00" class="' + input + '"><input type="time" name="e" required value="10:00" class="' + input + '">' +
        '<input name="venue" required placeholder="Venue" class="' + input + '"><select name="lect" class="' + input + ' md:col-span-2">' + staffOptions('') + '</select><button class="' + btn + '">Add lecture</button></form>' : '') +
      '<ul class="mb-8 divide-y divide-gray-100 rounded border border-gray-200 bg-white text-sm">' + (slots.map(function (s) {
        return '<li class="flex flex-wrap items-center justify-between gap-2 p-3' + (clashIds[s.id] ? ' bg-amber-50' : '') + '"><span><b>' + DAYS[s.day_of_week] + '</b> ' + esc(String(s.starts_at).slice(0, 5)) + '\u2013' + esc(String(s.ends_at).slice(0, 5)) + ', ' + esc(courseName(s.course_id)) + ', ' + esc(s.venue) +
          (s.lecturer_id ? ', ' + esc(staffName(s.lecturer_id)) : '') + '</span>' + (canLect ? '<button class="text-xs text-red-700 underline" data-dl="' + esc(s.id) + '">Remove</button>' : '') + '</li>';
      }).join('') || '<li class="p-3 text-gray-600">No lectures yet.</li>') + '</ul>' +
      '<h3 class="mb-2 font-serif text-lg">Exams</h3>' +
      (canExam ? '<form id="adde" class="mb-3 grid gap-2 rounded border border-gray-200 bg-white p-4 md:grid-cols-6"><select name="course" required class="' + input + ' md:col-span-2">' + courseOptions('') + '</select><input type="date" name="d" required class="' + input + '"><input type="time" name="s" required value="09:00" class="' + input + '"><input type="time" name="e" required value="11:00" class="' + input + '">' +
        '<input name="venue" required placeholder="Venue" class="' + input + '"><select name="inv" class="' + input + ' md:col-span-2">' + staffOptions('') + '</select><button class="' + btn + '">Add exam</button></form>' : '') +
      '<ul class="divide-y divide-gray-100 rounded border border-gray-200 bg-white text-sm">' + (exams.map(function (x) {
        return '<li class="flex flex-wrap items-center justify-between gap-2 p-3' + (clashIds[x.id] ? ' bg-amber-50' : '') + '"><span><b>' + esc(x.exam_date) + '</b> ' + esc(String(x.starts_at).slice(0, 5)) + '\u2013' + esc(String(x.ends_at).slice(0, 5)) + ', ' + esc(courseName(x.course_id)) + ', ' + esc(x.venue) +
          (x.invigilator_id ? ', invigilator ' + esc(staffName(x.invigilator_id)) : '') + '</span>' + (canExam ? '<button class="text-xs text-red-700 underline" data-de="' + esc(x.id) + '">Remove</button>' : '') + '</li>';
      }).join('') || '<li class="p-3 text-gray-600">No exams yet.</li>') + '</ul>';
    var al = panel.querySelector('#addl');
    if (al) al.onsubmit = async function (e) { e.preventDefault(); var f = al.elements;
      var x = await db.from('timetable_slots').insert({ semester_id: state.semester, course_id: f.course.value, day_of_week: Number(f.day.value), starts_at: f.s.value, ends_at: f.e.value, venue: f.venue.value, lecturer_id: f.lect.value || null });
      if (x.error) return flash(msg(x.error), true); flash('Lecture added.'); renderTimetable(); };
    var ae = panel.querySelector('#adde');
    if (ae) ae.onsubmit = async function (e) { e.preventDefault(); var f = ae.elements;
      var x = await db.from('exam_timetable').insert({ semester_id: state.semester, course_id: f.course.value, exam_date: f.d.value, starts_at: f.s.value, ends_at: f.e.value, venue: f.venue.value, invigilator_id: f.inv.value || null });
      if (x.error) return flash(/duplicate|unique/i.test(x.error.message) ? 'That course already has an exam this semester. Remove it first to move it.' : msg(x.error), true); flash('Exam added.'); renderTimetable(); };
    panel.querySelectorAll('[data-dl]').forEach(function (b) { b.onclick = async function () { if (!confirm('Remove this lecture?')) return;
      var x = await db.from('timetable_slots').delete().eq('id', b.getAttribute('data-dl')); if (x.error) return flash(msg(x.error), true); renderTimetable(); }; });
    panel.querySelectorAll('[data-de]').forEach(function (b) { b.onclick = async function () { if (!confirm('Remove this exam?')) return;
      var x = await db.from('exam_timetable').delete().eq('id', b.getAttribute('data-de')); if (x.error) return flash(msg(x.error), true); renderTimetable(); }; });
  }

  // ------------------------------------------------------------- page
  var TABS = {
    forms: { label: 'Course forms', show: function (r) { return r.level_adviser || r.hod || r.registrar; }, draw: renderForms },
    registers: { label: 'Class registers', show: function (r) { return r.lecturer || r.hod; }, draw: renderRegisters },
    timetable: { label: 'Timetables', show: function () { return true; }, draw: renderTimetable }
  };
  function render() {
    var tabs = Object.keys(TABS).filter(function (t) { return TABS[t].show(state.roles); });
    if (tabs.indexOf(state.tab) < 0) state.tab = tabs[0];
    app.innerHTML = '<div class="mb-6 flex flex-wrap items-end justify-between gap-3"><nav class="flex flex-wrap gap-2" aria-label="Teaching sections">' + tabs.map(function (t) {
      return '<button data-tab="' + t + '" class="rounded px-3 py-2 text-sm ' + (state.tab === t ? 'bg-green-800 text-white' : 'border border-gray-200 bg-white text-gray-800 hover:border-green-600') + '">' + TABS[t].label + '</button>';
    }).join('') + '</nav><label class="text-sm">Semester<br><select id="sem" class="' + input + '">' + state.semesters.map(function (s) {
      return '<option value="' + esc(s.id) + '"' + (s.id === state.semester ? ' selected' : '') + '>' + esc(s.label) + '</option>'; }).join('') + '</select></label></div>' +
      '<div id="flash" hidden></div><h2 class="mb-4 font-serif text-2xl text-gray-900">' + TABS[state.tab].label + '</h2><div id="panel"><p class="text-gray-600">Loading&hellip;</p></div>';
    app.querySelectorAll('[data-tab]').forEach(function (b) { b.onclick = function () { state.tab = b.getAttribute('data-tab'); state.openReg = null; state.meeting = null; history.replaceState(null, '', '#' + state.tab); render(); }; });
    app.querySelector('#sem').onchange = function (e) { state.semester = e.target.value; state.openReg = null; state.meeting = null; render(); };
    TABS[state.tab].draw();
  }

  function signIn(note) {
    app.innerHTML = '<form id="login" class="mx-auto max-w-sm rounded border border-gray-200 bg-white p-6"><h2 class="mb-1 font-serif text-xl">Staff sign in</h2><p class="mb-4 text-sm text-gray-600">' + esc(note || 'Sign in with your staff email.') + '</p>' +
      '<label class="mb-3 block text-sm">Email<br><input name="email" type="email" autocomplete="username" required class="' + input + ' w-full"></label>' +
      '<label class="mb-4 block text-sm">Password<br><input name="password" type="password" autocomplete="current-password" required class="' + input + ' w-full"></label><button class="' + btn + ' w-full">Sign in</button><p id="err" class="mt-3 text-sm text-red-700"></p></form>';
    app.querySelector('#login').onsubmit = async function (e) { e.preventDefault(); var f = e.target.elements;
      var r = await db.auth.signInWithPassword({ email: f.email.value.trim(), password: f.password.value });
      if (r.error) { app.querySelector('#err').textContent = r.error.message; return; } start(); };
  }

  async function start() {
    var s = await db.auth.getSession();
    var user = s.data && s.data.session && s.data.session.user;
    if (!user) return signIn();
    var names = ['admin', 'registrar', 'hod', 'level_adviser', 'lecturer', 'exams_officer'];
    var checks = await Promise.all(names.map(function (r) { return db.rpc('has_role', { want: r }); }));
    if (checks[0].error) { app.innerHTML = '<p class="text-gray-700">The college tables aren\u2019t on the database yet.</p>'; return; }
    names.forEach(function (n, i) { state.roles[n] = checks[i].data === true; });
    if (!names.some(function (n) { return state.roles[n]; }) && !(await db.rpc('is_staff')).data) {
      await db.auth.signOut(); return signIn('That account is not on the staff list.');
    }
    var t = await db.rpc('current_semester_id');
    if (t.error) { app.innerHTML = '<p class="text-gray-700">The teaching tables aren\u2019t on the database yet. Once they are added, this page will work.</p>'; return; }
    document.getElementById('who').textContent = user.email || '';
    var r = await Promise.all([
      db.from('semesters').select('id, number, is_current, academic_sessions(name)').order('is_current', { ascending: false }),
      db.from('courses').select('id, code, title, level, programme_id, programmes(name)').eq('active', true).order('code'),
      db.from('staff').select('user_id, full_name').eq('active', true).order('full_name')]);
    state.semesters = (r[0].data || []).map(function (x) { return { id: x.id, label: (x.academic_sessions ? x.academic_sessions.name + ' ' : '') + ['', 'first', 'second', 'third'][x.number] + ' semester' }; });
    state.semester = t.data || (state.semesters[0] && state.semesters[0].id);
    state.courses = (r[1].data || []).map(function (c) { return { id: c.id, code: c.code, title: c.title, level: c.level, programme: c.programmes ? c.programmes.name : '' }; });
    state.staff = r[2].data || [];
    if (!state.semester) { app.innerHTML = '<p class="text-gray-700">No semester is set up yet. The registrar adds one on the College setup page.</p>'; return; }
    var h = location.hash.replace('#', ''); if (TABS[h]) state.tab = h;
    render();
  }
  start();
})();

// The Teaching page for staff: level advisers approve course forms,
// lecturers take class registers, and the exams officer and heads of
// department set the lecture and exam timetables, with clash warnings.
// Lecturers fill result sheets, which go to the HOD, the exams officer, the
// academic board and the registrar, who publishes them.
// At the end of the session the registrar confirms promotion lists, and the
// postings coordinator places students at hospitals and community sites.
// Final-year students then go through clearance, the graduation list,
// certificates and transcripts (exit-staff.js).
// Every action is checked again by the database, so a button here never
// grants more than the person's role.
(function () {
  var cfg = window.ARRIDA;
  var db = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);
  var app = document.getElementById('teaching-app');
  var state = { tab: '', roles: {}, semester: null, semesters: [], programmes: [], courses: [], staff: [], status: 'submitted', openReg: null, meeting: null, course: '', sheet: null };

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


  // ------------------------------------------------------------- result sheets
  var SHEET = {
    draft: ['With the lecturer', 'border-gray-200 bg-gray-50 text-gray-800'],
    submitted: ['Waiting for the HOD', 'border-amber-200 bg-amber-50 text-amber-900'],
    hod_approved: ['Waiting for the exams officer', 'border-amber-200 bg-amber-50 text-amber-900'],
    checked: ['Waiting for the academic board', 'border-amber-200 bg-amber-50 text-amber-900'],
    board_approved: ['Waiting for the registrar to publish', 'border-blue-200 bg-blue-50 text-blue-900'],
    published: ['Published and locked', 'border-green-200 bg-green-50 text-green-900']
  };
  var NEXT = {
    draft: ['submit', 'Send to the HOD'], submitted: ['hod_approve', 'Approve as HOD'], hod_approved: ['check', 'Mark as checked'],
    checked: ['board', 'Record the board\u2019s approval'], board_approved: ['publish', 'Publish to students']
  };
  var STEP = { open: 'Opened', submit: 'Sent to the HOD', hod_approve: 'Approved by the HOD', check: 'Checked by the exams officer',
    board: 'Approved by the academic board', publish: 'Published', 'return': 'Returned' };
  function badge(st) { var b = SHEET[st] || [st, 'border-gray-200']; return '<span class="whitespace-nowrap rounded border px-2 py-0.5 text-xs ' + b[1] + '">' + esc(b[0]) + '</span>'; }
  function num(v) { return v == null ? '' : String(Number(v)); }

  async function renderResults() {
    var panel = document.getElementById('panel');
    if (state.sheet) return renderSheet();
    var q = await rpc('result_sheets_queue', { p_semester: state.semester, p_status: null });
    var rows = q ? q.data : [];
    var mine = [];
    if (state.roles.lecturer || state.roles.admin) {
      var lc = await db.from('lecturer_courses').select('course_id').eq('semester_id', state.semester);
      var ids = (lc.data || []).map(function (x) { return x.course_id; });
      mine = state.courses.filter(function (c) { return state.roles.admin || ids.indexOf(c.id) >= 0; })
        .filter(function (c) { return !rows.some(function (r) { return r.course_id === c.id; }); });
    }
    panel.innerHTML = (mine.length ? '<form id="start" class="mb-5 flex flex-wrap items-end gap-3"><label class="text-sm">Start a result sheet<br><select name="course" class="' + input + '">' +
        courseOptions('', function (c) { return mine.indexOf(c) >= 0; }) + '</select></label><button class="' + btn + '">Open sheet</button></form>' : '') +
      (rows.length ? '<div class="overflow-x-auto rounded border border-gray-200 bg-white"><table class="w-full text-left text-sm"><thead class="bg-gray-50 text-xs uppercase text-gray-500"><tr><th class="p-3">Course</th><th class="p-3">Programme</th><th class="p-3">Students</th><th class="p-3">Scored</th><th class="p-3">Stage</th><th class="p-3"></th></tr></thead><tbody>' +
        rows.map(function (x) {
          return '<tr class="border-t border-gray-100' + (x.waiting_on_me ? ' bg-amber-50/40' : '') + '"><td class="p-3"><b class="font-mono">' + esc(x.code) + '</b> ' + esc(x.title) + (x.return_note && x.status === 'draft' ? '<br><span class="text-xs text-red-700">Returned: ' + esc(x.return_note) + '</span>' : '') +
            '</td><td class="p-3">' + esc(x.programme) + ', ' + esc(x.level) + '00</td><td class="p-3">' + esc(x.students) + '</td><td class="p-3">' + esc(x.entered) + '</td><td class="p-3">' + badge(x.status) +
            (x.waiting_on_me ? '<br><span class="text-xs font-semibold text-amber-800">Waiting on you</span>' : '') + '</td><td class="p-3"><button class="' + btn2 + '" data-sheet="' + esc(x.id) + '">Open</button></td></tr>';
        }).join('') + '</tbody></table></div>' : '<p class="text-gray-600">No result sheets for this semester yet' + (mine.length ? '. Start one above for a course you teach.' : '.') + '</p>');
    var f = panel.querySelector('#start');
    if (f) f.onsubmit = async function (e) { e.preventDefault(); var c = f.elements.course.value; if (!c) return;
      var r = await rpc('open_result_sheet', { p_course: c, p_semester: state.semester }); if (r) { state.sheet = r.data; renderResults(); } };
    panel.querySelectorAll('[data-sheet]').forEach(function (b) { b.onclick = function () { state.sheet = b.getAttribute('data-sheet'); renderResults(); }; });
  }

  async function renderSheet() {
    var panel = document.getElementById('panel');
    var r = await rpc('result_sheet', { p_sheet: state.sheet });
    if (!r) { state.sheet = null; return; }
    var s = r.data, edit = s.can_edit;
    var next = NEXT[s.status];
    var cell = 'w-20 rounded border border-gray-300 px-2 py-1 text-right text-sm';
    panel.innerHTML = '<button id="back" class="' + btn2 + ' mb-4">Back to the list</button>' +
      '<div class="rounded border border-gray-200 bg-white p-5"><div class="mb-3 flex flex-wrap items-start justify-between gap-3"><div><h3 class="font-serif text-xl"><span class="font-mono">' + esc(s.code) + '</span> ' + esc(s.title) + '</h3>' +
      '<p class="text-sm text-gray-600">' + esc(s.programme) + ', ' + esc(s.semester) + ', ' + esc(s.units) + ' units. CA out of ' + esc(num(s.ca_max)) + ', exam out of ' + esc(num(s.exam_max)) + '.</p></div>' + badge(s.status) + '</div>' +
      (s.status === 'draft' && s.return_note ? '<p class="mb-3 rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">Returned: ' + esc(s.return_note) + '</p>' : '') +
      (edit ? '<div class="mb-3 flex flex-wrap gap-2"><button id="cbt" class="' + btn2 + '">Fill the exam column from CBT</button><button id="post" class="' + btn2 + '">Fill from postings</button><span class="self-center text-xs text-gray-500">Scores you typed yourself are kept.</span></div>' : '') +
      '<div class="overflow-x-auto"><table class="w-full text-left text-sm"><thead class="text-xs uppercase text-gray-500"><tr><th class="p-2">Student</th><th class="p-2 text-right">CA</th><th class="p-2 text-right">Exam</th><th class="p-2 text-right">Total</th><th class="p-2">Grade</th><th class="p-2">Note</th><th class="p-2"></th></tr></thead><tbody>' +
      s.entries.map(function (e) {
        return '<tr class="border-t border-gray-100" data-adm="' + esc(e.admission_no) + '"><td class="p-2"><b>' + esc(e.name) + '</b><br><span class="text-xs text-gray-500">' + esc(e.matric_no || e.admission_no) + '</span></td>' +
          (edit ? '<td class="p-2 text-right"><input name="ca" type="number" step="0.5" min="0" max="' + esc(s.ca_max) + '" value="' + esc(num(e.ca)) + '" class="' + cell + '" aria-label="CA for ' + esc(e.name) + '"></td>' +
            '<td class="p-2 text-right"><input name="exam" type="number" step="0.5" min="0" max="' + esc(s.exam_max) + '" value="' + esc(num(e.exam)) + '" class="' + cell + '" aria-label="Exam for ' + esc(e.name) + '">' + (e.source === 'cbt' ? '<br><span class="text-xs text-gray-500">from CBT</span>' : e.source === 'posting' ? '<br><span class="text-xs text-gray-500">from posting</span>' : '') + '</td>'
          : '<td class="p-2 text-right">' + esc(num(e.ca)) + '</td><td class="p-2 text-right">' + esc(num(e.exam)) + (e.source === 'cbt' ? '<br><span class="text-xs text-gray-500">CBT</span>' : '') + '</td>') +
          '<td class="p-2 text-right font-semibold">' + esc(num(e.total)) + '</td><td class="p-2">' + esc(e.grade || '') + '</td><td class="p-2">' +
          (edit ? '<select name="status" class="rounded border border-gray-300 px-2 py-1 text-sm"><option value="normal">Sat the exam</option><option value="absent"' + (e.status === 'absent' ? ' selected' : '') + '>Absent</option><option value="withheld"' + (e.status === 'withheld' ? ' selected' : '') + '>Withheld</option></select>'
            : esc(e.status === 'normal' ? (e.remark || '') : e.status === 'absent' ? 'Absent' : 'Withheld')) + (e.amendment ? '<br><span class="text-xs text-amber-800">Amendment waiting</span>' : '') +
          '</td><td class="p-2">' + (s.can_amend && !e.amendment ? '<button class="text-xs text-green-800 underline" data-amend="' + esc(e.id) + '">Amend</button>' : '') + '</td></tr>';
      }).join('') + '</tbody></table></div>' +
      (s.entries.length ? '' : '<p class="py-3 text-sm text-gray-600">No students yet. Students appear here once their course forms are approved.</p>') +
      '<div class="mt-4 flex flex-wrap items-end gap-3">' + (edit && s.entries.length ? '<button id="save" class="' + btn2 + '">Save scores</button>' : '') +
      (s.can_act && next ? (next[0] === 'board' ? '<label class="text-sm">Board meeting and minute<br><input id="note" class="' + input + ' w-72" placeholder="e.g. Academic board, 12 Feb, minute 4"></label>' : '') +
        '<button id="next" class="' + btn + '">' + esc(next[1]) + '</button>' : '') +
      (s.can_act && s.status !== 'draft' && s.status !== 'published' ? '<button id="ret" class="' + btn2 + '">Return with a note</button>' : '') + '</div>' +
      (s.board_ref ? '<p class="mt-3 text-sm text-gray-600">Board: ' + esc(s.board_ref) + '</p>' : '') +
      '<h4 class="mb-2 mt-6 text-sm font-semibold uppercase text-gray-500">History</h4><ol class="space-y-1 text-sm text-gray-700">' + s.steps.map(function (x) {
        return '<li>' + esc(when(x.at)) + ': ' + esc(STEP[x.action] || x.action) + (x.by ? ' by ' + esc(x.by) : '') + (x.note ? ' (' + esc(x.note) + ')' : '') + '</li>'; }).join('') + '</ol></div>';
    panel.querySelector('#back').onclick = function () { state.sheet = null; renderResults(); };
    function collect() {
      return Array.prototype.map.call(panel.querySelectorAll('tr[data-adm]'), function (tr) {
        var ca = tr.querySelector('[name=ca]').value, ex = tr.querySelector('[name=exam]').value;
        return { adm: tr.getAttribute('data-adm'), ca: ca === '' ? null : Number(ca), exam: ex === '' ? null : Number(ex), status: tr.querySelector('[name=status]').value };
      });
    }
    async function save(quiet) { var x = await rpc('save_result_scores', { p_sheet: s.id, p_scores: collect() }); if (x && !quiet) { flash('Scores saved.'); renderSheet(); } return !!x; }
    var b = panel.querySelector('#save'); if (b) b.onclick = function () { save(false); };
    b = panel.querySelector('#cbt'); if (b) b.onclick = async function () {
      if (!(await save(true))) return;
      var x = await rpc('fill_exam_from_cbt', { p_sheet: s.id }); if (!x) return;
      flash(x.data.filled + ' exam score(s) filled from CBT.' + (x.data.missing ? ' ' + x.data.missing + ' student(s) have no CBT result.' : '')); renderSheet(); };
    b = panel.querySelector('#post'); if (b) b.onclick = async function () {
      if (!(await save(true))) return;
      var x = await rpc('fill_from_postings', { p_sheet: s.id }); if (!x) return;
      flash(x.data.filled + ' score(s) filled from the supervisors\u2019 scores.' + (x.data.waiting ? ' ' + x.data.waiting + ' student(s) are still waiting for a score or an approved logbook.' : '')); renderSheet(); };
    b = panel.querySelector('#next'); if (b) b.onclick = async function () {
      if (edit && !(await save(true))) return;
      var note = panel.querySelector('#note') ? panel.querySelector('#note').value.trim() : null;
      if (next[0] === 'publish' && !confirm('Publish ' + s.code + '? Students will see their results, and the sheet locks.')) return;
      var x = await rpc('advance_result_sheet', { p_sheet: s.id, p_action: next[0], p_note: note || null }); if (x) { flash(next[1] + ': done.'); renderSheet(); } };
    b = panel.querySelector('#ret'); if (b) b.onclick = async function () {
      var note = prompt('What needs to change? The lecturer sees this note.'); if (!note) return;
      var x = await rpc('advance_result_sheet', { p_sheet: s.id, p_action: 'return', p_note: note }); if (x) { flash('Returned to the lecturer.'); renderSheet(); } };
    panel.querySelectorAll('[data-amend]').forEach(function (a) { a.onclick = function () { amendForm(s, s.entries.find(function (e) { return e.id === a.getAttribute('data-amend'); })); }; });
  }

  function amendForm(s, e) {
    var panel = document.getElementById('panel');
    var box = document.createElement('div');
    box.className = 'mt-4 rounded border border-amber-200 bg-amber-50 p-4';
    box.innerHTML = '<h4 class="mb-2 font-semibold">Amend ' + esc(e.name) + ' (' + esc(e.matric_no || e.admission_no) + ')</h4><p class="mb-3 text-sm text-gray-700">Published: CA ' + esc(num(e.ca)) + ', exam ' + esc(num(e.exam)) + ', total ' + esc(num(e.total)) + ' (' + esc(e.grade || e.status) + '). The HOD or exams officer approves first, then the registrar. Both scores are kept.</p>' +
      '<form class="flex flex-wrap items-end gap-3"><label class="text-sm">New CA<br><input name="ca" type="number" step="0.5" value="' + esc(num(e.ca)) + '" class="' + input + ' w-24"></label><label class="text-sm">New exam<br><input name="exam" type="number" step="0.5" value="' + esc(num(e.exam)) + '" class="' + input + ' w-24"></label>' +
      '<label class="text-sm">Note<br><select name="status" class="' + input + '"><option value="normal">Sat the exam</option><option value="absent">Absent</option><option value="withheld">Withheld</option></select></label>' +
      '<label class="text-sm">Reason<br><input name="reason" required class="' + input + ' w-72" placeholder="e.g. CA script found after marking"></label><button class="' + btn + '">Ask for the amendment</button><button type="button" class="' + btn2 + '" data-x>Cancel</button></form>';
    panel.appendChild(box); box.scrollIntoView({ behavior: 'smooth' });
    box.querySelector('[data-x]').onclick = function () { box.remove(); };
    box.querySelector('form').onsubmit = async function (ev) { ev.preventDefault(); var f = ev.target.elements;
      var x = await rpc('request_result_amendment', { p_entry: e.id, p_ca: f.ca.value === '' ? null : Number(f.ca.value), p_exam: f.exam.value === '' ? null : Number(f.exam.value), p_status: f.status.value, p_reason: f.reason.value.trim() });
      if (x) { flash('Amendment sent for approval.'); renderSheet(); } };
  }

  async function renderAmendments() {
    var panel = document.getElementById('panel');
    var q = await rpc('result_amendments_queue', { p_status: null });
    var rows = q ? q.data : [];
    var ST = { pending: 'Waiting for the first approval', first_approved: 'Waiting for the registrar', applied: 'Applied', rejected: 'Rejected' };
    function sc(ca, ex, tot, gr, st) {
      if (st && st !== 'normal') return st === 'absent' ? 'Absent' : 'Withheld';
      if (tot == null && (ca != null || ex != null)) tot = Number(ca || 0) + Number(ex || 0);
      return esc(num(ca)) + ' + ' + esc(num(ex)) + ' = <b>' + esc(num(tot)) + '</b> ' + esc(gr || ''); }
    panel.innerHTML = rows.length ? '<div class="overflow-x-auto rounded border border-gray-200 bg-white"><table class="w-full text-left text-sm"><thead class="bg-gray-50 text-xs uppercase text-gray-500"><tr><th class="p-3">Student</th><th class="p-3">Course</th><th class="p-3">Published</th><th class="p-3">Asked for</th><th class="p-3">Reason</th><th class="p-3">Stage</th><th class="p-3"></th></tr></thead><tbody>' +
      rows.map(function (a) {
        return '<tr class="border-t border-gray-100"><td class="p-3"><b>' + esc(a.name) + '</b><br><span class="text-xs text-gray-500">' + esc(a.matric_no || a.admission_no) + '</span></td><td class="p-3"><span class="font-mono">' + esc(a.code) + '</span><br><span class="text-xs text-gray-500">' + esc(a.semester) + '</span></td>' +
          '<td class="p-3">' + sc(a.old_ca, a.old_exam, a.old_total, a.old_grade, a.old_status) + '</td><td class="p-3">' + sc(a.new_ca, a.new_exam, a.new_total, a.new_grade, a.new_status) + '</td>' +
          '<td class="p-3">' + esc(a.reason) + '<br><span class="text-xs text-gray-500">' + esc(a.requested_by || '') + ', ' + esc(when(a.requested_at)) + '</span></td><td class="p-3">' + esc(ST[a.status] || a.status) +
          (a.first_by ? '<br><span class="text-xs text-gray-500">First approval: ' + esc(a.first_by) + '</span>' : '') + (a.reject_note ? '<br><span class="text-xs text-red-700">' + esc(a.reject_note) + '</span>' : '') + '</td><td class="p-3">' +
          (a.waiting_on_me ? '<button class="' + btn2 + ' mb-1" data-ok="' + esc(a.id) + '">Approve</button> <button class="text-xs text-red-700 underline" data-no="' + esc(a.id) + '">Reject</button>' : '') + '</td></tr>';
      }).join('') + '</tbody></table></div>' : '<p class="text-gray-600">No amendments.</p>';
    panel.querySelectorAll('[data-ok]').forEach(function (b) { b.onclick = async function () {
      var x = await rpc('review_result_amendment', { p_amendment: b.getAttribute('data-ok'), p_approve: true, p_note: null }); if (x) { flash(x.data.status === 'applied' ? 'Approved. The new score is in, and GPAs are updated.' : 'Approved. It now goes to the registrar.'); renderAmendments(); } }; });
    panel.querySelectorAll('[data-no]').forEach(function (b) { b.onclick = async function () {
      var note = prompt('Why is it rejected? The person who asked sees this.'); if (!note) return;
      var x = await rpc('review_result_amendment', { p_amendment: b.getAttribute('data-no'), p_approve: false, p_note: note }); if (x) { flash('Rejected.'); renderAmendments(); } }; });
  }

  // ------------------------------------------------------------- promotion
  var REC = { promote: 'Move up', promote_probation: 'Move up on probation', repeat: 'Repeat the level', withdraw: 'Advise to withdraw',
    completed: 'Completed the programme', no_results: 'No results this session' };
  async function renderPromotion() {
    var panel = document.getElementById('panel');
    if (state.list) return renderPromotionList();
    var r = await rpc('promotion_overview', {});
    var rows = r ? r.data : [];
    var manage = state.roles.registrar || state.roles.exams_officer || state.roles.admin;
    panel.innerHTML = '<p class="mb-4 max-w-3xl text-sm text-gray-600">At the end of the session, draw up a list for each programme and level. Each student gets a recommendation from their results and the college rules. The exams officer or registrar can change a decision with a note, and the registrar confirms the list once the academic board has approved it. Levels move up only then.</p>' +
      (rows.length ? '<div class="overflow-x-auto rounded border border-gray-200 bg-white"><table class="w-full text-left text-sm"><thead class="bg-gray-50 text-xs uppercase text-gray-500"><tr><th class="p-3">Programme</th><th class="p-3">Level</th><th class="p-3">Students</th><th class="p-3">List</th><th class="p-3"></th></tr></thead><tbody>' +
        rows.map(function (x) {
          var st = !x.list_id ? '<span class="text-gray-500">Not drawn up</span>' : x.status === 'confirmed' ? '<span class="text-green-800">Confirmed ' + esc(when(x.confirmed_at)) + '</span>'
            : '<span class="text-amber-800">Draft, ' + esc(x.decided) + ' of ' + esc(x.students) + ' decided</span>';
          var final = x.duration_years && x.level >= x.duration_years ? ' <span class="text-xs text-gray-500">(final year)</span>' : '';
          return '<tr class="border-t border-gray-100"><td class="p-3">' + esc(x.programme) + '</td><td class="p-3">' + esc(x.level) + '00' + final + '</td><td class="p-3">' + esc(x.students) + '</td><td class="p-3">' + st + '</td><td class="p-3">' +
            (x.list_id ? '<button class="' + btn2 + '" data-list="' + esc(x.list_id) + '">Open</button> ' : '') +
            (manage && x.status !== 'confirmed' ? '<button class="' + btn2 + '" data-draft="' + esc(x.programme_id) + '" data-level="' + esc(x.level) + '">' + (x.list_id ? 'Refresh' : 'Draw up') + '</button>' : '') + '</td></tr>';
        }).join('') + '</tbody></table></div>' : '<p class="text-gray-600">No matriculated students with a level yet.</p>');
    panel.querySelectorAll('[data-list]').forEach(function (b) { b.onclick = function () { state.list = b.getAttribute('data-list'); renderPromotion(); }; });
    panel.querySelectorAll('[data-draft]').forEach(function (b) { b.onclick = async function () {
      var x = await rpc('draft_promotion_list', { p_programme: b.getAttribute('data-draft'), p_level: Number(b.getAttribute('data-level')) });
      if (x) { state.list = x.data; flash('List drawn up from the published results. Decisions someone changed are kept.'); renderPromotion(); } }; });
  }

  async function renderPromotionList() {
    var panel = document.getElementById('panel');
    var r = await rpc('promotion_list', { p_list: state.list });
    if (!r) { state.list = null; return; }
    var l = r.data, edit = l.can_edit;
    var choices = l.final_year ? ['completed', 'repeat', 'withdraw'] : ['promote', 'promote_probation', 'repeat', 'withdraw'];
    var undecided = l.entries.filter(function (e) { return !e.decision; }).length;
    panel.innerHTML = '<button id="back" class="' + btn2 + ' mb-4">Back to the lists</button>' +
      '<div class="rounded border border-gray-200 bg-white p-5"><div class="mb-3 flex flex-wrap items-start justify-between gap-3"><div><h3 class="font-serif text-xl">' + esc(l.programme) + ', ' + esc(l.level) + '00 level</h3>' +
      '<p class="text-sm text-gray-600">' + esc(l.session) + ' session' + (l.final_year ? ', final year' : '') + '. ' + esc(l.entries.length) + ' students.</p></div>' +
      (l.status === 'confirmed' ? '<span class="rounded border border-green-200 bg-green-50 px-2 py-0.5 text-xs text-green-900">Confirmed and locked</span>' : '<span class="rounded border border-amber-200 bg-amber-50 px-2 py-0.5 text-xs text-amber-900">Draft</span>') + '</div>' +
      '<div class="overflow-x-auto"><table class="w-full text-left text-sm"><thead class="text-xs uppercase text-gray-500"><tr><th class="p-2">Student</th><th class="p-2 text-right">GPA</th><th class="p-2 text-right">CGPA</th><th class="p-2 text-right">Units failed</th><th class="p-2 text-right">Carry-overs</th><th class="p-2">Recommended</th><th class="p-2">Decision</th></tr></thead><tbody>' +
      l.entries.map(function (e) {
        var dec = edit ? '<select class="rounded border border-gray-300 px-2 py-1 text-sm" data-entry="' + esc(e.id) + '" data-rec="' + esc(e.recommendation) + '"><option value="">Choose</option>' +
            choices.map(function (c) { return '<option value="' + c + '"' + (c === e.decision ? ' selected' : '') + '>' + esc(REC[c]) + '</option>'; }).join('') + '</select>'
          : esc(REC[e.decision] || 'Not decided');
        return '<tr class="border-t border-gray-100' + (!e.decision ? ' bg-amber-50/40' : '') + '"><td class="p-2"><b>' + esc(e.name) + '</b><br><span class="text-xs text-gray-500">' + esc(e.matric_no || e.admission_no) + '</span></td>' +
          '<td class="p-2 text-right">' + esc(e.gpa == null ? '' : Number(e.gpa).toFixed(2)) + '</td><td class="p-2 text-right">' + esc(e.cgpa == null ? '' : Number(e.cgpa).toFixed(2)) + '</td>' +
          '<td class="p-2 text-right">' + esc(e.units_failed) + '</td><td class="p-2 text-right">' + esc(e.carry_overs) + '</td>' +
          '<td class="p-2">' + esc(REC[e.recommendation] || e.recommendation) + (e.reason ? '<br><span class="text-xs text-gray-500">' + esc(e.reason) + '</span>' : '') + '</td>' +
          '<td class="p-2">' + dec + (e.note ? '<br><span class="text-xs text-gray-600">' + esc(e.note) + '</span>' : '') + '</td></tr>';
      }).join('') + '</tbody></table></div>' +
      (l.can_confirm ? '<div class="mt-5 flex flex-wrap items-end gap-3 border-t border-gray-100 pt-4"><label class="text-sm">Academic board meeting and minute<br><input id="board" class="' + input + ' w-80" placeholder="e.g. Academic board, 5 Jan 2027, minute 2"></label>' +
        '<button id="confirm" class="' + btn + '"' + (undecided ? ' disabled title="Every student needs a decision first"' : '') + '>Confirm the list</button>' +
        (undecided ? '<span class="text-sm text-amber-800">' + esc(undecided) + ' student(s) have no decision yet.</span>' : '') + '</div>' : '') +
      (l.board_ref ? '<p class="mt-3 text-sm text-gray-600">Board: ' + esc(l.board_ref) + '</p>' : '') + '</div>';
    panel.querySelector('#back').onclick = function () { state.list = null; renderPromotion(); };
    panel.querySelectorAll('[data-entry]').forEach(function (s) { s.onchange = async function () {
      var v = s.value, note = null; if (!v) return;
      if (v !== s.getAttribute('data-rec')) { note = prompt('Why does this differ from the recommendation? This note is kept with the decision.'); if (!note) { renderPromotionList(); return; } }
      var x = await rpc('set_promotion_decision', { p_entry: s.getAttribute('data-entry'), p_decision: v, p_note: note }); renderPromotionList(); if (x) flash('Decision saved.'); }; });
    var c = panel.querySelector('#confirm'); if (c) c.onclick = async function () {
      var ref = panel.querySelector('#board').value.trim(); if (!ref) return flash('Record the board meeting and minute first.', true);
      if (!confirm('Confirm this list? Levels change for every student on it, and the list locks.')) return;
      var x = await rpc('confirm_promotion_list', { p_list: l.id, p_board_ref: ref }); if (x) { flash('Confirmed. ' + x.data.students + ' students updated.'); renderPromotionList(); } };
  }

  // ------------------------------------------------------------- postings
  var FKIND = { hospital: 'Hospital', health_centre: 'Health centre', pharmacy: 'Pharmacy', laboratory: 'Laboratory', community: 'Community', other: 'Other' };
  var PST = { planned: 'Planned', active: 'On posting', completed: 'Completed', cancelled: 'Cancelled' };
  var LOG = { pending: 'Logbook waiting for review', approved: 'Logbook approved', rejected: 'Logbook sent back' };
  async function renderPostings() {
    var panel = document.getElementById('panel');
    var r = await Promise.all([rpc('postings_list', { p_semester: state.semester }), db.from('facilities').select('*').order('name')]);
    var rows = r[0] ? r[0].data : [], fac = r[1].data || [];
    var coord = state.roles.postings_coordinator || state.roles.admin;
    var active = fac.filter(function (f) { return f.active; });
    var postable = state.courses.filter(function (c) { return /post|clinical|field|practicum|attach/i.test(c.title); });
    panel.innerHTML =
      (coord ? '<details class="mb-5 rounded border border-gray-200 bg-white p-4"' + (active.length ? '' : ' open') + '><summary class="cursor-pointer font-semibold">Facilities (' + esc(fac.length) + ')</summary>' +
        '<form id="fac" class="mt-3 grid gap-3 sm:grid-cols-3"><input name="name" required placeholder="Name, e.g. General Hospital Suleja" class="' + input + '"><select name="kind" class="' + input + '">' +
        Object.keys(FKIND).map(function (k) { return '<option value="' + k + '">' + FKIND[k] + '</option>'; }).join('') + '</select><input name="lga" placeholder="LGA" class="' + input + '">' +
        '<input name="address" placeholder="Address" class="' + input + '"><input name="contact_name" placeholder="Contact person" class="' + input + '"><input name="contact_phone" placeholder="Contact phone" class="' + input + '">' +
        '<input name="capacity" type="number" min="1" placeholder="Students at a time (blank for no limit)" class="' + input + '"><input name="state" placeholder="State" value="Niger" class="' + input + '"><button class="' + btn + '">Add facility</button></form>' +
        (fac.length ? '<ul class="mt-3 divide-y divide-gray-100 text-sm">' + fac.map(function (f) {
          return '<li class="flex flex-wrap items-center justify-between gap-2 py-2"><span><b>' + esc(f.name) + '</b> <span class="text-gray-500">' + esc(FKIND[f.kind] || f.kind) + (f.lga ? ', ' + esc(f.lga) : '') + (f.capacity ? ', ' + esc(f.capacity) + ' at a time' : '') + '</span>' + (f.active ? '' : ' <span class="text-xs text-red-700">not in use</span>') + '</span>' +
            '<button class="text-xs text-green-800 underline" data-fact="' + esc(f.id) + '">' + (f.active ? 'Stop using' : 'Use again') + '</button></li>'; }).join('') + '</ul>' : '') + '</details>' +
        '<details class="mb-5 rounded border border-gray-200 bg-white p-4"><summary class="cursor-pointer font-semibold">Post a student</summary><form id="place" class="mt-3 grid gap-3 sm:grid-cols-3">' +
        '<input name="admission_no" required placeholder="Admission number, e.g. ACHSTS0012" class="' + input + '"><select name="facility_id" required class="' + input + '"><option value="">Choose a facility</option>' +
        active.map(function (f) { return '<option value="' + esc(f.id) + '">' + esc(f.name) + '</option>'; }).join('') + '</select>' +
        '<select name="kind" class="' + input + '"><option value="clinical">Clinical posting</option><option value="community">Community posting</option></select>' +
        '<label class="text-sm">Starts<br><input name="starts_on" type="date" required class="' + input + ' w-full"></label><label class="text-sm">Ends<br><input name="ends_on" type="date" required class="' + input + ' w-full"></label>' +
        '<label class="text-sm">Course it scores (optional)<br><select name="course_id" class="' + input + ' w-full">' + courseOptions('', postable.length ? function (c) { return postable.indexOf(c) >= 0; } : null) + '</select></label>' +
        '<input name="supervisor_name" placeholder="Supervisor at the facility" class="' + input + '"><input name="supervisor_phone" placeholder="Supervisor phone" class="' + input + '"><button class="' + btn + '">Post the student</button></form></details>' : '') +
      (rows.length ? '<div class="overflow-x-auto rounded border border-gray-200 bg-white"><table class="w-full text-left text-sm"><thead class="bg-gray-50 text-xs uppercase text-gray-500"><tr><th class="p-3">Student</th><th class="p-3">Facility</th><th class="p-3">Dates</th><th class="p-3">Supervisor</th><th class="p-3">Logbook</th><th class="p-3">Score</th><th class="p-3"></th></tr></thead><tbody>' +
        rows.map(function (x) {
          var m = x.can_manage && x.status !== 'cancelled';
          return '<tr class="border-t border-gray-100"><td class="p-3"><b>' + esc(x.name) + '</b><br><span class="text-xs text-gray-500">' + esc(x.matric_no || x.admission_no) + ', ' + esc(x.programme) + '</span></td>' +
            '<td class="p-3">' + esc(x.facility) + '<br><span class="text-xs text-gray-500">' + (x.kind === 'community' ? 'Community' : 'Clinical') + (x.course ? ', ' + esc(x.course) : '') + '</span></td>' +
            '<td class="p-3 whitespace-nowrap">' + esc(x.starts_on) + '<br>' + esc(x.ends_on) + '<br><span class="text-xs text-gray-500">' + esc(PST[x.status] || x.status) + '</span></td>' +
            '<td class="p-3">' + esc(x.supervisor_name || '') + (x.supervisor_phone ? '<br><span class="text-xs text-gray-500">' + esc(x.supervisor_phone) + '</span>' : '') + '</td>' +
            '<td class="p-3">' + (x.has_logbook ? '<button class="text-xs text-green-800 underline" data-log="' + esc(x.id) + '">Open logbook</button><br><span class="text-xs">' + esc(LOG[x.logbook_status] || '') + '</span>' : '<span class="text-xs text-gray-500">Not uploaded</span>') +
              (x.logbook_note ? '<br><span class="text-xs text-red-700">' + esc(x.logbook_note) + '</span>' : '') +
              (m && x.has_logbook && x.logbook_status === 'pending' ? '<br><button class="' + btn2 + ' mt-1" data-lok="' + esc(x.id) + '">Approve</button> <button class="text-xs text-red-700 underline" data-lno="' + esc(x.id) + '">Send back</button>' : '') + '</td>' +
            '<td class="p-3">' + (x.score == null ? '' : '<b>' + esc(num(x.score)) + '</b>/100') + (m && x.score == null ? '<button class="' + btn2 + '" data-score="' + esc(x.id) + '">Record score</button>' : '') + '</td>' +
            '<td class="p-3">' + (m && x.score == null ? '<button class="text-xs text-red-700 underline" data-cancel="' + esc(x.id) + '">Cancel</button>' : '') + '</td></tr>';
        }).join('') + '</tbody></table></div>' : '<p class="text-gray-600">No postings this semester yet.</p>') +
      '<p class="mt-3 text-xs text-gray-500">The supervisor\u2019s score is out of 100. On the course\u2019s result sheet, the lecturer fills it in with \u201cFill from postings\u201d, and it is split between CA and exam in the usual proportion.</p>';
    var f = panel.querySelector('#fac'); if (f) f.onsubmit = async function (e) { e.preventDefault();
      var p = {}; Array.prototype.forEach.call(f.elements, function (el) { if (el.name) p[el.name] = el.value.trim(); });
      if (await rpc('save_facility', { p: p })) { flash('Facility added.'); renderPostings(); } };
    panel.querySelectorAll('[data-fact]').forEach(function (b) { b.onclick = async function () {
      var x = fac.find(function (y) { return y.id === b.getAttribute('data-fact'); });
      if (await rpc('save_facility', { p: { id: x.id, name: x.name, kind: x.kind, lga: x.lga, state: x.state, address: x.address, contact_name: x.contact_name, contact_phone: x.contact_phone, capacity: x.capacity, notes: x.notes, active: !x.active } })) renderPostings(); }; });
    var pl = panel.querySelector('#place'); if (pl) pl.onsubmit = async function (e) { e.preventDefault();
      var p = { semester_id: state.semester }; Array.prototype.forEach.call(pl.elements, function (el) { if (el.name && el.value) p[el.name] = el.value.trim(); });
      p.admission_no = (p.admission_no || '').toUpperCase();
      if (await rpc('save_posting', { p: p })) { flash('Student posted.'); renderPostings(); } };
    panel.querySelectorAll('[data-log]').forEach(function (b) { b.onclick = async function () {
      var x = await rpc('logbook_path', { p_posting: b.getAttribute('data-log') }); if (!x || !x.data) return flash('You can\u2019t open this logbook.', true);
      var s = await db.storage.from('documents').createSignedUrl(x.data, 300); if (s.error) return flash(msg(s.error), true); window.open(s.data.signedUrl, '_blank', 'noopener'); }; });
    panel.querySelectorAll('[data-lok]').forEach(function (b) { b.onclick = async function () {
      if (await rpc('review_logbook', { p_posting: b.getAttribute('data-lok'), p_approve: true, p_note: null })) { flash('Logbook approved.'); renderPostings(); } }; });
    panel.querySelectorAll('[data-lno]').forEach(function (b) { b.onclick = async function () {
      var note = prompt('What does the student need to fix? They see this note.'); if (!note) return;
      if (await rpc('review_logbook', { p_posting: b.getAttribute('data-lno'), p_approve: false, p_note: note })) { flash('Sent back to the student.'); renderPostings(); } }; });
    panel.querySelectorAll('[data-score]').forEach(function (b) { b.onclick = async function () {
      var v = prompt('The supervisor\u2019s score, out of 100'); if (v == null || v.trim() === '') return;
      var note = prompt('A note with the score (optional)') || null;
      if (await rpc('record_posting_score', { p_posting: b.getAttribute('data-score'), p_score: Number(v), p_note: note })) { flash('Score recorded.'); renderPostings(); } }; });
    panel.querySelectorAll('[data-cancel]').forEach(function (b) { b.onclick = async function () {
      var note = prompt('Why is this posting cancelled?'); if (!note) return;
      if (await rpc('cancel_posting', { p_posting: b.getAttribute('data-cancel'), p_note: note })) { flash('Posting cancelled.'); renderPostings(); } }; });
  }

  // ------------------------------------------------------------- page
  var TABS = {
    forms: { label: 'Course forms', show: function (r) { return r.level_adviser || r.hod || r.registrar; }, draw: renderForms },
    registers: { label: 'Class registers', show: function (r) { return r.lecturer || r.hod; }, draw: renderRegisters },
    timetable: { label: 'Timetables', show: function () { return true; }, draw: renderTimetable },
    results: { label: 'Result sheets', show: function (r) { return r.lecturer || r.hod || r.exams_officer || r.registrar; }, draw: renderResults },
    amendments: { label: 'Amendments', show: function (r) { return r.lecturer || r.hod || r.exams_officer || r.registrar; }, draw: renderAmendments },
    promotion: { label: 'Promotion', show: function (r) { return r.registrar || r.exams_officer || r.hod; }, draw: renderPromotion },
    postings: { label: 'Postings', show: function (r) { return r.postings_coordinator || r.hod || r.registrar || r.lecturer; }, draw: renderPostings }
  };
  // Clearance, graduation, transcripts and alumni come from exit-staff.js.
  if (window.ArridaExitTabs) Object.assign(TABS, window.ArridaExitTabs({ db: db, state: state, rpc: rpc, flash: flash, esc: esc, when: when, msg: msg, input: input, btn: btn, btn2: btn2 }));
  function render() {
    var tabs = Object.keys(TABS).filter(function (t) { return TABS[t].show(state.roles); });
    if (tabs.indexOf(state.tab) < 0) state.tab = tabs[0];
    app.innerHTML = '<div class="mb-6 flex flex-wrap items-end justify-between gap-3"><nav class="flex flex-wrap gap-2" aria-label="Teaching sections">' + tabs.map(function (t) {
      return '<button data-tab="' + t + '" class="rounded px-3 py-2 text-sm ' + (state.tab === t ? 'bg-green-800 text-white' : 'border border-gray-200 bg-white text-gray-800 hover:border-green-600') + '">' + TABS[t].label + '</button>';
    }).join('') + '</nav><label class="text-sm">Semester<br><select id="sem" class="' + input + '">' + state.semesters.map(function (s) {
      return '<option value="' + esc(s.id) + '"' + (s.id === state.semester ? ' selected' : '') + '>' + esc(s.label) + '</option>'; }).join('') + '</select></label></div>' +
      '<div id="flash" hidden></div><h2 class="mb-4 font-serif text-2xl text-gray-900">' + TABS[state.tab].label + '</h2><div id="panel"><p class="text-gray-600">Loading&hellip;</p></div>';
    app.querySelectorAll('[data-tab]').forEach(function (b) { b.onclick = function () { state.tab = b.getAttribute('data-tab'); state.openReg = null; state.meeting = null; state.sheet = null; state.list = null; history.replaceState(null, '', '#' + state.tab); render(); }; });
    app.querySelector('#sem').onchange = function (e) { state.semester = e.target.value; state.openReg = null; state.meeting = null; state.sheet = null; render(); };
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
    // If another account signs in or out on this browser, start again as that account.
    if (db.auth.onAuthStateChange) db.auth.onAuthStateChange(function (e, ss) { var id = ss && ss.user ? ss.user.id : null; if (e !== 'INITIAL_SESSION' && id !== user.id) location.reload(); });
    var names = ['admin', 'registrar', 'hod', 'level_adviser', 'lecturer', 'exams_officer', 'postings_coordinator', 'bursar', 'librarian'];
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
    state.courses = (r[1].data || []).map(function (c) { return { id: c.id, code: c.code, title: c.title, level: c.level, programme_id: c.programme_id, programme: c.programmes ? c.programmes.name : '' }; });
    state.staff = r[2].data || [];
    if (!state.semester) { app.innerHTML = '<p class="text-gray-700">No semester is set up yet. The registrar adds one on the College setup page.</p>'; return; }
    var h = location.hash.replace('#', ''); if (TABS[h]) state.tab = h;
    render();
  }
  start();
})();

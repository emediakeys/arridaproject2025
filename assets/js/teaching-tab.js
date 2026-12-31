// Student portal: course registration (with the printable course form),
// timetable, attendance, published results with level history, and postings with logbook upload. Each render returns false when the teaching
// tables aren't on the database yet, so the portal can show its older page.
(function () {
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function day(t) { return t ? new Date(t).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric' }) : ''; }
  function missing(e) { return e && (/does not exist|schema cache|Could not find the function/i.test(e.message || '') || e.code === 'PGRST202' || e.code === '42883'); }
  var DAYS = ['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  var STATUS = {
    submitted: ['Waiting for your level adviser', 'border-amber-200 bg-amber-50 text-amber-900'],
    returned: ['Returned to you for changes', 'border-red-200 bg-red-50 text-red-800'],
    approved: ['Approved and locked', 'border-green-200 bg-green-50 text-green-900']
  };

  // ------------------------------------------------------------- registration
  async function registration(content, ctx) {
    var r = await ctx.db.rpc('registration_options', {});
    if (r.error && missing(r.error)) return false;
    if (r.error) { content.innerHTML = '<div class="card p-6 text-gray-700">' + esc(r.error.message) + '</div>'; return true; }
    draw(content, ctx, r.data);
    return true;
  }

  function draw(content, ctx, o) {
    var reg = o.registration, st = reg ? reg.status : null;
    var editable = !st || st === 'returned';
    var picked = {};
    if (reg) reg.courses.forEach(function (c) { picked[c.id] = true; });
    var now = o.carry_overs.filter(function (c) { return c.this_semester; });
    var later = o.carry_overs.filter(function (c) { return !c.this_semester; });
    var list = now.map(function (c) { return { id: c.id, code: c.code, title: c.title, units: c.units, fixed: true, tag: 'Carry-over' }; })
      .concat(o.courses.filter(function (c) { return !now.some(function (x) { return x.id === c.id; }); }).map(function (c) {
        return { id: c.id, code: c.code, title: c.title, units: c.units, fixed: c.core, tag: c.core ? 'Core' : 'Elective' };
      }));
    var extra = reg ? reg.courses.filter(function (c) { return !list.some(function (x) { return x.id === c.id; }); }) : [];

    var head = '<div class="mb-5 flex flex-wrap items-start justify-between gap-3"><div><h3 class="font-serif text-xl text-gray-900">' + esc(o.semester.label) + '</h3>' +
      '<p class="text-sm text-gray-600">' + esc(o.student.programme || '') + ', level ' + esc(o.student.level) + '00. Units allowed: ' +
      (o.min_units > 0 ? esc(o.min_units) + ' to ' : 'up to ') + esc(o.max_units) + '.</p></div>' +
      (st ? '<span class="rounded border px-3 py-1 text-sm ' + STATUS[st][1] + '">' + STATUS[st][0] + '</span>' : '') + '</div>';
    var note = reg && reg.adviser_note ? '<div class="mb-4 rounded border border-gray-200 bg-gray-50 px-4 py-3 text-sm text-gray-800"><b>Level adviser:</b> ' + esc(reg.adviser_note) + '</div>' : '';
    var blocks = !st && o.blocks.length ? '<div class="mb-4 rounded border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">' + o.blocks.map(esc).join('<br>') + '</div>' : '';
    if (st === 'returned' && o.blocks.length) blocks = '<div class="mb-4 rounded border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">' + o.blocks.map(esc).join('<br>') + '</div>';

    var rows = list.map(function (c) {
      var on = c.fixed || picked[c.id];
      return '<tr class="border-t border-gray-100"><td class="p-3"><input type="checkbox" data-id="' + esc(c.id) + '" data-units="' + c.units + '"' + (on ? ' checked' : '') +
        (c.fixed || !editable ? ' disabled' : '') + ' class="h-4 w-4 accent-green-700" aria-label="' + esc(c.code) + '"></td>' +
        '<td class="p-3 font-mono font-semibold">' + esc(c.code) + '</td><td class="p-3">' + esc(c.title) + '</td><td class="p-3 text-center">' + esc(c.units) + '</td>' +
        '<td class="p-3 text-xs text-gray-500">' + esc(c.tag) + '</td></tr>';
    }).join('') + extra.map(function (c) {
      return '<tr class="border-t border-gray-100"><td class="p-3"><input type="checkbox" checked disabled class="h-4 w-4"></td><td class="p-3 font-mono font-semibold">' + esc(c.code) +
        '</td><td class="p-3">' + esc(c.title) + '</td><td class="p-3 text-center">' + esc(c.units) + '</td><td class="p-3 text-xs text-gray-500">Added by adviser' + (c.reason ? ': ' + esc(c.reason) : '') + '</td></tr>';
    }).join('');
    var table = list.length + extra.length ? '<div class="overflow-x-auto"><table class="w-full text-left text-sm"><thead class="bg-gray-50 text-xs uppercase text-gray-500"><tr><th class="p-3"></th><th class="p-3">Code</th><th class="p-3">Title</th><th class="p-3 text-center">Units</th><th class="p-3"></th></tr></thead><tbody>' + rows + '</tbody></table></div>'
      : '<p class="p-4 text-gray-600">No courses are set up for your level this semester yet.</p>';
    var laterNote = later.length ? '<p class="mt-3 text-xs text-gray-500">Carry-overs for the other semester: ' + later.map(function (c) { return esc(c.code); }).join(', ') + '.</p>' : '';

    var foot = '<div class="mt-4 flex flex-wrap items-center justify-between gap-3"><p class="text-sm">Total: <b id="tr-units">0</b> units</p>';
    if (editable) foot += '<button id="tr-send" class="rounded bg-green-700 px-5 py-2 text-sm font-semibold text-white hover:bg-green-800 disabled:opacity-50"' + (o.blocks.length ? ' disabled' : '') + '>Send to level adviser</button>';
    if (st === 'approved') foot += '<button id="tr-print" class="rounded bg-green-700 px-5 py-2 text-sm font-semibold text-white hover:bg-green-800">Download course form</button>';
    foot += '</div>';

    content.innerHTML = '<div class="mx-auto max-w-4xl"><div class="card p-6">' + head + note + blocks + table + laterNote + foot + '</div></div>';

    function total() {
      var n = 0; content.querySelectorAll('input[data-id]').forEach(function (b) { if (b.checked) n += Number(b.getAttribute('data-units')); });
      extra.forEach(function (c) { n += c.units; });
      var el = content.querySelector('#tr-units'); el.textContent = n;
      el.className = n > o.max_units || n < o.min_units ? 'text-red-700' : '';
    }
    content.querySelectorAll('input[data-id]').forEach(function (b) { b.onchange = total; });
    total();

    var send = content.querySelector('#tr-send');
    if (send) send.onclick = async function () {
      var ids = []; content.querySelectorAll('input[data-id]').forEach(function (b) { if (b.checked) ids.push(b.getAttribute('data-id')); });
      send.disabled = true;
      var r = await ctx.db.rpc('submit_registration', { p_courses: ids });
      send.disabled = false;
      if (r.error) return ctx.say('Not sent', r.error.message, true);
      ctx.say('Sent', 'Your courses are with your level adviser. You can print the course form once it is approved.', false);
      draw(content, ctx, r.data);
    };
    var pr = content.querySelector('#tr-print');
    if (pr) pr.onclick = async function () {
      pr.disabled = true;
      var r = await ctx.db.rpc('course_form', { p_reg: reg.id });
      if (r.error) { pr.disabled = false; return ctx.say('Course form', r.error.message, true); }
      try { await window.ArridaCourseForm.pdf(r.data); } catch (e) { ctx.say('Course form', e.message, true); }
      pr.disabled = false;
    };
  }

  // ------------------------------------------------------------- course form PDF
  var qrReady = null;
  function loadQr() {
    if (window.qrcode) return Promise.resolve();
    if (!qrReady) qrReady = new Promise(function (ok, bad) {
      var s = document.createElement('script');
      s.src = 'https://cdnjs.cloudflare.com/ajax/libs/qrcode-generator/1.4.4/qrcode.min.js';
      s.onload = ok; s.onerror = function () { qrReady = null; bad(new Error('QR code library did not load')); };
      document.head.appendChild(s);
    });
    return qrReady;
  }
  async function pdf(f, save) {
    await loadQr();
    var J = window.jspdf.jsPDF, doc = new J({ unit: 'mm', format: 'a4' });
    var g = [15, 58, 29], x = 18, y = 18;
    doc.setFillColor(g[0], g[1], g[2]); doc.rect(0, 0, 210, 6, 'F');
    doc.setFont('times', 'bold'); doc.setFontSize(15); doc.setTextColor(20, 20, 20);
    doc.text('ARRIDA College of Health Science Technology, Suleja', 105, y, { align: 'center' });
    doc.setFont('helvetica', 'normal'); doc.setFontSize(10);
    doc.text('Course registration form', 105, y + 6, { align: 'center' });
    doc.text(f.semester.label, 105, y + 11, { align: 'center' });
    y += 22;
    var info = [['Name', f.student.name], ['Matric number', f.student.matric_no || f.student.admission_no], ['Programme', f.student.programme],
                ['Level', f.student.level + '00'], ['Approved by', (f.registration.reviewed_by || '') + (f.registration.reviewed_at ? ', ' + day(f.registration.reviewed_at) : '')]];
    info.forEach(function (r, i) { doc.setFont('helvetica', 'bold'); doc.text(r[0], x, y + i * 6); doc.setFont('helvetica', 'normal'); doc.text(String(r[1] || ''), x + 34, y + i * 6); });
    var code = f.verify_code;
    if (code && window.qrcode) {
      var qr = window.qrcode(0, 'M'); qr.addData(location.origin + '/verify.html?code=' + encodeURIComponent(code)); qr.make();
      var n = qr.getModuleCount(), size = 26, cell = size / n, qx = 166, qy = y - 4;
      doc.setFillColor(0, 0, 0);
      for (var a = 0; a < n; a++) for (var b = 0; b < n; b++) if (qr.isDark(a, b)) doc.rect(qx + b * cell, qy + a * cell, cell + 0.02, cell + 0.02, 'F');
    }
    y += 36;
    doc.setFillColor(240, 243, 240); doc.rect(x, y - 5, 174, 8, 'F');
    doc.setFont('helvetica', 'bold'); doc.text('Code', x + 2, y); doc.text('Course title', x + 30, y); doc.text('Units', x + 140, y); doc.text('Type', x + 154, y);
    doc.setFont('helvetica', 'normal'); y += 8;
    var KIND = { normal: '', carry_over: 'Carry-over', added: 'Added' };
    f.registration.courses.forEach(function (c) {
      if (y > 260) { doc.addPage(); y = 20; }
      doc.text(c.code, x + 2, y); doc.text(doc.splitTextToSize(c.title, 105)[0], x + 30, y); doc.text(String(c.units), x + 143, y); doc.text(KIND[c.kind] || '', x + 154, y);
      doc.setDrawColor(225); doc.line(x, y + 2.5, x + 174, y + 2.5); y += 7;
    });
    doc.setFont('helvetica', 'bold'); doc.text('Total units', x + 30, y + 2); doc.text(String(f.registration.total_units), x + 143, y + 2);
    y += 22;
    doc.setFont('helvetica', 'normal'); doc.setDrawColor(120);
    doc.line(x, y, x + 60, y); doc.line(x + 114, y, x + 174, y);
    doc.setFontSize(9); doc.text("Student's signature", x, y + 5); doc.text("Head of department's signature", x + 114, y + 5);
    doc.setTextColor(110); doc.text('Approved online. Scan the code or visit ' + location.host + '/verify.html to check this student.', 105, 285, { align: 'center' });
    var name = 'course-form-' + String(f.student.matric_no || f.student.admission_no).replace(/[^A-Za-z0-9]+/g, '-') + '.pdf';
    if (save === false) return doc;
    doc.save(name);
    return doc;
  }

  // ------------------------------------------------------------- timetable
  async function timetable(content, ctx) {
    var r = await ctx.db.rpc('my_timetable', {});
    if (r.error && missing(r.error)) return false;
    if (r.error) { content.innerHTML = '<div class="card p-6 text-gray-700">' + esc(r.error.message) + '</div>'; return true; }
    var t = r.data, by = {};
    t.lectures.forEach(function (l) { (by[l.day] = by[l.day] || []).push(l); });
    var week = Object.keys(by).length ? Object.keys(by).sort().map(function (d) {
      return '<section class="card p-4"><h4 class="mb-2 font-semibold text-gray-900">' + DAYS[d] + '</h4><ul class="space-y-2 text-sm">' + by[d].map(function (l) {
        return '<li class="flex gap-3"><span class="w-24 shrink-0 font-mono text-gray-600">' + esc(l.starts) + '\u2013' + esc(l.ends) + '</span><span><b>' + esc(l.code) + '</b> ' + esc(l.title) +
          '<br><span class="text-gray-500">' + esc(l.venue) + (l.lecturer ? ', ' + esc(l.lecturer) : '') + '</span></span></li>';
      }).join('') + '</ul></section>';
    }).join('') : '<p class="text-gray-600">The lecture timetable isn\u2019t out yet.</p>';
    var exams = t.exams.length ? '<ul class="divide-y divide-gray-100 text-sm">' + t.exams.map(function (e) {
      return '<li class="flex flex-wrap gap-3 py-2"><span class="w-32 font-semibold">' + esc(day(e.date)) + '</span><span class="w-24 font-mono text-gray-600">' + esc(e.starts) + '\u2013' + esc(e.ends) + '</span><span><b>' + esc(e.code) + '</b> ' + esc(e.title) + ', ' + esc(e.venue) + '</span></li>';
    }).join('') + '</ul>' : '<p class="text-gray-600">The exam timetable isn\u2019t out yet.</p>';
    content.innerHTML = '<div class="mx-auto max-w-4xl space-y-6"><p class="text-sm text-gray-600">' + esc(t.semester || '') + '</p>' +
      '<div class="grid gap-4 md:grid-cols-2">' + week + '</div><section class="card p-5"><h3 class="mb-3 font-serif text-lg text-gray-900">Exams</h3>' + exams + '</section></div>';
    return true;
  }

  // ------------------------------------------------------------- attendance
  async function attendance(content, ctx) {
    var r = await ctx.db.rpc('my_attendance', {});
    if (r.error && missing(r.error)) return false;
    if (r.error) { content.innerHTML = '<div class="card p-6 text-gray-700">' + esc(r.error.message) + '</div>'; return true; }
    var a = r.data;
    var rows = a.courses.length ? a.courses.map(function (c) {
      var p = c.percent == null ? null : Number(c.percent);
      var bar = p == null ? '<span class="text-xs text-gray-500">No classes marked yet</span>' :
        '<div class="h-2 w-full rounded bg-gray-100"><div class="h-2 rounded ' + (c.short ? 'bg-red-600' : 'bg-green-700') + '" style="width:' + Math.min(100, p) + '%"></div></div>';
      return '<li class="py-3"><div class="mb-1 flex justify-between text-sm"><span><b>' + esc(c.code) + '</b> ' + esc(c.title) + '</span><span class="' + (c.short ? 'font-semibold text-red-700' : 'text-gray-700') + '">' +
        (p == null ? '' : p + '%') + '</span></div>' + bar + '<p class="mt-1 text-xs text-gray-500">' + c.attended + ' of ' + (c.held - c.excused) + ' classes' + (c.excused ? ', ' + c.excused + ' excused' : '') + '</p></li>';
    }).join('') : '<li class="py-3 text-gray-600">Your attendance shows here once your course form is approved and classes are marked.</li>';
    var short = a.courses.filter(function (c) { return c.short; });
    content.innerHTML = '<div class="mx-auto max-w-3xl"><div class="card p-6"><p class="mb-3 text-sm text-gray-600">' + esc(a.semester || '') +
      (a.minimum > 0 ? '. You need ' + a.minimum + '% attendance in a course to sit its exam.' : '') + '</p>' +
      (short.length ? '<div class="mb-3 rounded border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">Below the minimum in ' + short.map(function (c) { return esc(c.code); }).join(', ') + '. See your lecturer.</div>' : '') +
      '<ul class="divide-y divide-gray-100">' + rows + '</ul></div></div>';
    return true;
  }


  // ------------------------------------------------------------- results
  var STANDING = { good: ['Good standing', 'text-green-800'], probation: ['On probation', 'text-amber-800'], withdraw: ['Advised to withdraw', 'text-red-700'] };
  function n2(v) { return v == null ? '' : Number(v).toFixed(2); }
  function n0(v) { return v == null ? '' : String(Number(v)); }
  async function results(content, ctx) {
    var r = await ctx.db.rpc('my_results');
    if (r.error && missing(r.error)) return false;
    if (r.error) { content.innerHTML = '<div class="card p-6 text-gray-700">' + esc(r.error.message) + '</div>'; return true; }
    var o = r.data, sems = o.semesters || [], last = sems[sems.length - 1];
    var table = function (courses, withPoint) {
      return '<table class="w-full text-left text-sm"><thead class="text-xs uppercase text-gray-500"><tr><th class="p-2">Code</th><th class="p-2">Course</th><th class="p-2 text-right">Units</th><th class="p-2 text-right">CA</th><th class="p-2 text-right">Exam</th><th class="p-2 text-right">Total</th><th class="p-2">Grade</th>' + (withPoint ? '<th class="p-2 text-right">Point</th>' : '') + '</tr></thead><tbody>' +
        courses.map(function (c) {
          return '<tr class="border-t border-gray-100"><td class="p-2 font-mono font-semibold">' + esc(c.code) + '</td><td class="p-2">' + esc(c.title) + '</td><td class="p-2 text-right">' + esc(c.units) + '</td><td class="p-2 text-right">' + esc(n0(c.ca)) +
            '</td><td class="p-2 text-right">' + esc(n0(c.exam)) + '</td><td class="p-2 text-right font-semibold">' + esc(n0(c.total)) + '</td><td class="p-2">' + esc(c.grade || c.remark || '') + '</td>' + (withPoint ? '<td class="p-2 text-right">' + esc(n0(c.point)) + '</td>' : '') + '</tr>';
        }).join('') + '</tbody></table>';
    };
    var html = '<div class="mx-auto max-w-4xl">';
    if (last) {
      var st = STANDING[last.standing] || ['', ''];
      html += '<div class="mb-5 grid gap-3 sm:grid-cols-3"><div class="card p-5"><p class="text-xs uppercase text-gray-500">CGPA</p><p class="font-serif text-4xl text-gray-900">' + esc(n2(last.cgpa)) + '</p><p class="text-xs text-gray-500">out of 4.00</p></div>' +
        '<div class="card p-5"><p class="text-xs uppercase text-gray-500">Last semester GPA</p><p class="font-serif text-4xl text-gray-900">' + esc(n2(last.gpa)) + '</p><p class="text-xs text-gray-500">' + esc(last.semester) + '</p></div>' +
        '<div class="card p-5"><p class="text-xs uppercase text-gray-500">Standing</p><p class="mt-2 text-lg font-semibold ' + st[1] + '">' + esc(st[0]) + '</p></div></div>';
    }
    var lh = {}; try { lh = await ctx.db.rpc('my_level_history'); } catch (e) { lh = {}; }
    var moves = (Array.isArray(lh.data) ? lh.data : []).filter(function (h) { return h.decision !== 'entry'; });
    if (moves.length) html += '<div class="card mb-5 p-5"><h3 class="mb-2 font-serif text-lg text-gray-900">Level history</h3><ul class="space-y-1 text-sm text-gray-700">' + moves.map(function (h) {
      return '<li>' + esc(h.session || day(h.at)) + ': ' + esc(MOVE[h.decision] || h.decision) + (h.to_level !== h.from_level ? ', ' + esc(h.from_level) + '00 to ' + esc(h.to_level) + '00 level' : ', stays at ' + esc(h.from_level) + '00 level') + '</li>'; }).join('') + '</ul></div>';
    if (o.carry_overs && o.carry_overs.length) html += '<div class="mb-5 rounded border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">Carry-overs to register again: ' + o.carry_overs.map(function (c) { return esc(c.code) + ' ' + esc(c.title); }).join(', ') + '.</div>';
    sems.slice().reverse().forEach(function (x) {
      html += '<div class="card mb-5 overflow-x-auto p-5"><div class="mb-2 flex flex-wrap justify-between gap-2"><h3 class="font-serif text-lg text-gray-900">' + esc(x.semester) + '</h3><p class="text-sm text-gray-600">GPA ' + esc(n2(x.gpa)) + ', CGPA ' + esc(n2(x.cgpa)) + ', ' + esc(x.units_passed) + ' of ' + esc(x.units_taken) + ' units passed</p></div>' + table(x.courses, true) + '</div>';
    });
    if (o.earlier && o.earlier.length) html += '<div class="card mb-5 overflow-x-auto p-5"><h3 class="font-serif text-lg text-gray-900">Earlier results</h3><p class="mb-2 text-sm text-gray-600">Copied from the college\u2019s older records. They are not counted in your GPA.</p>' + table(o.earlier, false) + '</div>';
    if (!sems.length && !(o.earlier && o.earlier.length)) html += '<div class="card p-6 text-gray-600">Your results show here once the registrar publishes them.</div>';
    else html += '<button id="stmt" class="rounded bg-green-800 px-4 py-2 text-sm font-semibold text-white hover:bg-green-900">Download statement of results</button>';
    content.innerHTML = html + '</div>';
    var b = content.querySelector('#stmt'); if (b) b.onclick = function () { statement(o); };
    return true;
  }

  var MOVE = { promote: 'Moved up', promote_probation: 'Moved up on probation', repeat: 'Repeating the level', withdraw: 'Advised to withdraw', completed: 'Completed the programme' };

  // ------------------------------------------------------------- postings
  var PST = { planned: 'Coming up', active: 'On posting', completed: 'Completed' };
  var LOG = { pending: ['Logbook sent, waiting for review', 'text-amber-800'], approved: ['Logbook approved', 'text-green-800'], rejected: ['Logbook sent back', 'text-red-700'] };
  async function postings(content, ctx) {
    var r = await ctx.db.rpc('my_postings');
    if (r.error && missing(r.error)) return false;
    if (r.error) { content.innerHTML = '<div class="card p-6 text-gray-700">' + esc(r.error.message) + '</div>'; return true; }
    var rows = r.data || [];
    content.innerHTML = '<div class="mx-auto max-w-4xl">' + (rows.length ? rows.map(function (x) {
      var lg = LOG[x.logbook_status];
      return '<div class="card mb-5 p-5"><div class="mb-2 flex flex-wrap items-start justify-between gap-2"><div><h3 class="font-serif text-lg text-gray-900">' + esc(x.facility) + '</h3>' +
        '<p class="text-sm text-gray-600">' + (x.kind === 'community' ? 'Community posting' : 'Clinical posting') + (x.course ? ', ' + esc(x.course) : '') + (x.lga ? '. ' + esc(x.lga) : '') + (x.address ? ', ' + esc(x.address) : '') + '</p></div>' +
        '<span class="rounded border border-gray-200 px-2 py-0.5 text-xs">' + esc(PST[x.status] || x.status) + '</span></div>' +
        '<p class="text-sm text-gray-800">' + esc(day(x.starts_on)) + ' to ' + esc(day(x.ends_on)) + (x.supervisor_name ? '. Supervisor: ' + esc(x.supervisor_name) + (x.supervisor_phone ? ', ' + esc(x.supervisor_phone) : '') : '') + '</p>' +
        (lg ? '<p class="mt-2 text-sm ' + lg[1] + '">' + esc(lg[0]) + (x.logbook_note ? ': ' + esc(x.logbook_note) : '') + '</p>' : '') +
        (x.score_published != null ? '<p class="mt-2 text-sm">Score on your published result: <b>' + esc(n0(x.score_published)) + '</b></p>' : '') +
        (x.logbook_status !== 'approved' ? '<form class="mt-3 flex flex-wrap items-center gap-3" data-post="' + esc(x.id) + '"><input type="file" name="f" accept=".pdf,image/*" required class="text-sm">' +
          '<button class="rounded bg-green-700 px-4 py-2 text-sm font-semibold text-white hover:bg-green-800 disabled:opacity-50">' + (x.has_logbook ? 'Upload again' : 'Upload logbook') + '</button><span class="text-xs text-gray-500">A PDF or photo of the signed logbook, up to 10 MB.</span></form>' : '') + '</div>';
    }).join('') : '<div class="card p-6 text-gray-600">Your clinical and community postings show here once the postings coordinator places you.</div>') + '</div>';
    content.querySelectorAll('form[data-post]').forEach(function (f) { f.onsubmit = async function (e) {
      e.preventDefault(); var file = f.elements.f.files[0]; if (!file) return;
      if (file.size > 10 * 1024 * 1024) return ctx.say('Too large', 'The logbook file must be 10 MB or less.', false);
      var u = await ctx.db.auth.getUser(); var uid = u.data && u.data.user && u.data.user.id; if (!uid) return ctx.say('Signed out', 'Sign in again, then upload.', false);
      var ext = (file.name.split('.').pop() || 'pdf').toLowerCase().replace(/[^a-z0-9]/g, '');
      var path = 'applications/' + uid + '/logbook/' + f.getAttribute('data-post') + '-' + Date.now() + '.' + ext;
      var b = f.querySelector('button'); b.disabled = true;
      var up = await ctx.db.storage.from('documents').upload(path, file, { upsert: false, contentType: file.type || undefined });
      if (up.error) { b.disabled = false; return ctx.say('Upload failed', up.error.message, false); }
      var x = await ctx.db.rpc('submit_logbook', { p_posting: f.getAttribute('data-post'), p_path: path });
      b.disabled = false;
      if (x.error) return ctx.say('Not sent', x.error.message, false);
      ctx.say('Logbook sent', 'The postings coordinator will review it.'); postings(content, ctx); }; });
    return true;
  }

  function statement(o) {
    var J = window.jspdf.jsPDF, doc = new J({ unit: 'mm', format: 'a4' });
    var g = [15, 58, 29], x = 18, y = 18;
    function head() {
      doc.setFillColor(g[0], g[1], g[2]); doc.rect(0, 0, 210, 6, 'F');
      doc.setFont('times', 'bold'); doc.setFontSize(15); doc.setTextColor(20, 20, 20);
      doc.text('ARRIDA College of Health Science Technology, Suleja', 105, y, { align: 'center' });
      doc.setFont('helvetica', 'normal'); doc.setFontSize(10);
      doc.text('Statement of results', 105, y + 6, { align: 'center' });
    }
    head(); y += 16;
    var s = o.student || {};
    [['Name', s.name], ['Matric number', s.matric_no || s.admission_no], ['Programme', s.programme], ['Level', s.level ? s.level + '00' : '']].forEach(function (r, i) {
      doc.setFont('helvetica', 'bold'); doc.text(r[0], x, y + i * 6); doc.setFont('helvetica', 'normal'); doc.text(String(r[1] || ''), x + 34, y + i * 6); });
    y += 30;
    function block(title, courses, foot, withPoint) {
      if (y > 240) { doc.addPage(); y = 20; }
      doc.setFont('helvetica', 'bold'); doc.text(title, x, y); y += 6;
      doc.setFillColor(240, 243, 240); doc.rect(x, y - 5, 174, 7, 'F');
      doc.text('Code', x + 2, y); doc.text('Course title', x + 24, y); doc.text('Units', x + 112, y); doc.text('CA', x + 124, y); doc.text('Exam', x + 134, y); doc.text('Total', x + 147, y); doc.text('Grade', x + 160, y);
      doc.setFont('helvetica', 'normal'); y += 7;
      courses.forEach(function (c) {
        if (y > 275) { doc.addPage(); y = 20; }
        doc.text(c.code, x + 2, y); doc.text(doc.splitTextToSize(c.title, 85)[0], x + 24, y); doc.text(String(c.units), x + 114, y);
        doc.text(n0(c.ca), x + 124, y); doc.text(n0(c.exam), x + 134, y); doc.text(n0(c.total), x + 147, y); doc.text(String(c.grade || c.remark || ''), x + 160, y);
        y += 6;
      });
      if (foot) { doc.setFont('helvetica', 'bold'); doc.text(foot, x, y + 1); doc.setFont('helvetica', 'normal'); y += 6; }
      y += 6;
    }
    (o.semesters || []).forEach(function (m) {
      block(m.semester, m.courses, 'GPA ' + n2(m.gpa) + '    CGPA ' + n2(m.cgpa) + '    ' + (STANDING[m.standing] || [''])[0], true);
    });
    if (o.earlier && o.earlier.length) block('Earlier results (from older records, not in the GPA)', o.earlier, null, false);
    if (y > 255) { doc.addPage(); y = 20; }
    doc.setFontSize(8); doc.setTextColor(90, 90, 90);
    doc.text('Grades: ' + (o.scale || []).map(function (b) { return b.grade + ' ' + n0(b.min) + '-' + n0(b.max); }).join(', ') + '.', x, y, { maxWidth: 174 });
    doc.text('Printed by the student on ' + day(new Date()) + '. This statement is not a transcript. The registrar issues official transcripts.', x, y + 8, { maxWidth: 174 });
    doc.save('statement-of-results-' + String(s.matric_no || s.admission_no || 'student').replace(/[^A-Za-z0-9]+/g, '-') + '.pdf');
  }

  window.ArridaTeaching = { registration: registration, timetable: timetable, attendance: attendance, results: results, postings: postings };
  window.ArridaCourseForm = { pdf: pdf };
})();

// Staff side of leaving the college: final clearance (each office signs),
// graduation lists, certificates, board exams, transcripts and alumni.
// teaching.js adds these tabs to the Teaching page; the database checks
// every action again, so a button here never grants more than the role.
(function () {
  window.ArridaExitTabs = function (h) {
    var db = h.db, rpc = h.rpc, flash = h.flash, esc = h.esc, when = h.when, input = h.input, btn = h.btn, btn2 = h.btn2;
    var view = { clr: 'pending', grad: null, gsec: 'lists', trn: 'requested', prog: '' };
    var programmes = null;
    function day(t) { return t ? new Date(t).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric' }) : ''; }
    function naira(n) { return '\u20a6' + Number(n || 0).toLocaleString('en-NG'); }
    function panel() { return document.getElementById('panel'); }
    function table(head, rows, empty) {
      if (!rows.length) return '<p class="text-gray-600">' + empty + '</p>';
      return '<div class="overflow-x-auto rounded border border-gray-200 bg-white"><table class="w-full text-left text-sm"><thead class="bg-gray-50 text-xs uppercase text-gray-500"><tr>' +
        head.map(function (x) { return '<th class="p-3">' + x + '</th>'; }).join('') + '</tr></thead><tbody>' + rows.join('') + '</tbody></table></div>';
    }
    function td(x) { return '<td class="p-3 align-top">' + x + '</td>'; }
    function who(x) { return '<b>' + esc(x.name) + '</b><br><span class="text-xs text-gray-500">' + esc(x.matric_no || x.admission_no) + (x.programme ? ', ' + esc(x.programme) : '') + '</span>'; }
    function choose(name, value, opts) {
      return '<select name="' + name + '" class="' + input + '">' + opts.map(function (o) {
        return '<option value="' + esc(o[0]) + '"' + (o[0] === value ? ' selected' : '') + '>' + esc(o[1]) + '</option>'; }).join('') + '</select>';
    }
    async function loadProgrammes() {
      if (programmes) return programmes;
      var r = await db.from('programmes').select('id, name').eq('active', true).order('name');
      programmes = r.data || []; return programmes;
    }
    function on(sel, fn) { panel().querySelectorAll(sel).forEach(function (b) { b.onclick = function () { fn(b); }; }); }

    // ----------------------------------------------------------- clearance
    var CST = { pending: 'Waiting', cleared: 'Cleared', blocked: 'Held' };
    async function renderClearance() {
      var r = await rpc('clearance_queue', { p_status: view.clr || null }); var rows = (r && r.data) || [];
      var reg = h.state.roles.registrar;
      var offices = reg ? ((await db.from('clearance_offices').select('*').order('sort_order')).data || []) : [];
      panel().innerHTML = '<div class="mb-4 flex flex-wrap items-end gap-3"><label class="text-sm">Show<br>' +
        choose('st', view.clr, [['pending', 'Waiting for you'], ['blocked', 'Held, waiting for the student'], ['cleared', 'Cleared'], ['', 'All']]) + '</label></div>' +
        table(['Student', 'Office', 'Status', 'Note', ''], rows.map(function (x) {
          return '<tr class="border-t border-gray-100">' + td(who(x)) + td(esc(x.office) + (x.owing != null ? '<br><span class="text-xs ' + (x.owing > 0 ? 'text-red-700' : 'text-gray-500') + '">Owes ' + naira(x.owing) + '</span>' : '')) +
            td(esc(CST[x.status]) + (x.signed_at ? '<br><span class="text-xs text-gray-500">' + esc(day(x.signed_at)) + '</span>' : '')) + td(esc(x.note || '')) +
            td(x.status !== 'cleared' ? '<button class="' + btn2 + '" data-ok="' + esc(x.id) + '">Clear</button> <button class="text-xs text-red-700 underline" data-hold="' + esc(x.id) + '">Hold</button>' : '') + '</tr>';
        }), 'Nobody is waiting for your office.') +
        '<p class="mt-3 text-xs text-gray-500">A student starts final clearance once the academic board confirms that they finished their final year. Each office clears them, or holds them with a note that the student sees.</p>' +
        (reg ? '<div class="mt-8 grid gap-6 md:grid-cols-2"><form id="openc" class="rounded border border-gray-200 bg-white p-4"><h3 class="mb-2 font-semibold">Start clearance for a student</h3><p class="mb-3 text-xs text-gray-500">Students usually start it themselves from their portal.</p>' +
          '<div class="flex gap-2"><input name="adm" placeholder="Admission number" required class="' + input + ' flex-1"><button class="' + btn + '">Start</button></div></form>' +
          '<div class="rounded border border-gray-200 bg-white p-4"><h3 class="mb-2 font-semibold">Clearance offices</h3><ul class="mb-3 space-y-1 text-sm">' + offices.map(function (o) {
            return '<li class="flex items-center justify-between gap-2"><span' + (o.active ? '' : ' class="text-gray-400 line-through"') + '>' + esc(o.name) + ' <span class="text-xs text-gray-500">(' + esc(o.signer_role.replace('_', ' ')) + (o.needs_no_balance ? ', student must owe nothing' : '') + ')</span></span>' +
              '<button class="text-xs underline" data-off="' + esc(o.id) + '" data-act="' + (o.active ? 'false' : 'true') + '">' + (o.active ? 'Stop using' : 'Use again') + '</button></li>'; }).join('') + '</ul>' +
          '<form id="addo" class="flex flex-wrap gap-2"><input name="code" placeholder="Code, e.g. HOS" required class="' + input + ' w-28"><input name="name" placeholder="Name, e.g. Hostel" required class="' + input + ' flex-1">' +
          choose('signer_role', 'registrar', [['registrar', 'Registrar signs'], ['bursar', 'Bursar signs'], ['librarian', 'Librarian signs'], ['hod', 'HOD signs'], ['postings_coordinator', 'Postings coordinator signs'], ['admin', 'Admin signs']]) +
          '<button class="' + btn2 + '">Add</button></form></div></div>' : '');
      panel().querySelector('select[name=st]').onchange = function (e) { view.clr = e.target.value; renderClearance(); };
      on('[data-ok]', async function (b) { if (await rpc('sign_clearance', { p_item: b.getAttribute('data-ok'), p_clear: true, p_note: null })) { flash('Cleared.'); renderClearance(); } });
      on('[data-hold]', async function (b) { var n = prompt('What does the student need to settle? They see this note.'); if (!n) return;
        if (await rpc('sign_clearance', { p_item: b.getAttribute('data-hold'), p_clear: false, p_note: n })) { flash('Held, with your note to the student.'); renderClearance(); } });
      on('[data-off]', async function (b) { if (await rpc('save_clearance_office', { p: { id: b.getAttribute('data-off'), active: b.getAttribute('data-act') === 'true' } })) renderClearance(); });
      var oc = panel().querySelector('#openc'); if (oc) oc.onsubmit = async function (e) { e.preventDefault();
        var x = await rpc('open_final_clearance', { p_adm: oc.elements.adm.value.trim().toUpperCase() }); if (x) { flash('Clearance started with ' + x.data.opened + ' office(s).'); renderClearance(); } };
      var ao = panel().querySelector('#addo'); if (ao) ao.onsubmit = async function (e) { e.preventDefault();
        if (await rpc('save_clearance_office', { p: { code: ao.elements.code.value, name: ao.elements.name.value, signer_role: ao.elements.signer_role.value } })) { flash('Office added. Students who start clearance from now on need it too.'); renderClearance(); } };
    }

    // ----------------------------------------------------------- graduation
    async function renderGraduation() {
      var reg = h.state.roles.registrar;
      var secs = [['lists', 'Graduation lists']].concat(reg ? [['certs', 'Certificates']] : []).concat([['board', 'Board exams']]);
      var nav = '<nav class="mb-5 flex flex-wrap gap-2">' + secs.map(function (s) {
        return '<button data-sec="' + s[0] + '" class="rounded px-3 py-1.5 text-sm ' + (view.gsec === s[0] ? 'bg-gray-900 text-white' : 'border border-gray-200 bg-white') + '">' + s[1] + '</button>'; }).join('') + '</nav>';
      if (view.gsec === 'certs' && reg) await drawCerts(nav);
      else if (view.gsec === 'board') await drawBoard(nav);
      else if (view.grad) await drawList(nav);
      else await drawOverview(nav);
      on('[data-sec]', function (b) { view.gsec = b.getAttribute('data-sec'); view.grad = null; renderGraduation(); });
    }

    async function drawOverview(nav) {
      var r = await rpc('graduation_overview', {}); var rows = (r && r.data) || [];
      var reg = h.state.roles.registrar;
      panel().innerHTML = nav + table(['Programme', 'Finished final year', 'List', 'Graduating', ''], rows.map(function (x) {
        return '<tr class="border-t border-gray-100">' + td('<b>' + esc(x.programme) + '</b>') + td(esc(x.finalists)) +
          td(x.list_id ? (x.status === 'approved' ? 'Approved ' + esc(day(x.approved_at)) : 'Draft') : '<span class="text-gray-500">None yet</span>') +
          td(x.list_id ? esc(x.on_list) + (x.graduation_date ? '<br><span class="text-xs text-gray-500">' + esc(day(x.graduation_date)) + '</span>' : '') : '') +
          td((x.list_id ? '<button class="' + btn2 + '" data-list="' + esc(x.list_id) + '">Open</button> ' : '') +
             (reg && x.status !== 'approved' && (x.finalists > 0 || x.list_id) ? '<button class="' + btn2 + '" data-draft="' + esc(x.programme_id) + '">' + (x.list_id ? 'Check again' : 'Make the list') + '</button>' : '')) + '</tr>';
      }), 'No programme has students who finished their final year this session.') +
        '<p class="mt-3 text-xs text-gray-500">A student appears here once the academic board confirms on the promotion list that they finished their final year. The list shows each one\u2019s CGPA and final class, and anything that still stops them: a course to pass, money owed, or an office that hasn\u2019t cleared them.</p>';
      on('[data-list]', function (b) { view.grad = b.getAttribute('data-list'); renderGraduation(); });
      on('[data-draft]', async function (b) { var x = await rpc('draft_graduation_list', { p_programme: b.getAttribute('data-draft') }); if (x) { view.grad = x.data; renderGraduation(); } });
    }

    async function drawList(nav) {
      var r = await rpc('graduation_list', { p_list: view.grad }); if (!r) { view.grad = null; return; }
      var l = r.data, ed = l.can_edit, on_ = l.entries.filter(function (e) { return e.include; }).length;
      panel().innerHTML = nav + '<button id="back" class="' + btn2 + ' mb-4">All programmes</button>' +
        '<div class="mb-4 rounded border border-gray-200 bg-white p-5"><h3 class="font-serif text-xl">' + esc(l.programme) + ', ' + esc(l.session) + '</h3><p class="text-sm text-gray-600">' +
        (l.status === 'approved' ? 'Approved on ' + esc(day(l.approved_at)) + ', graduation ' + esc(day(l.graduation_date)) + '. Board: ' + esc(l.board_ref) + '.' : on_ + ' of ' + l.entries.length + ' can graduate. Nothing changes for students until you approve the list.') + '</p></div>' +
        table(['Student', 'CGPA', 'Final class', 'Still to settle', 'Graduates'], l.entries.map(function (e) {
          return '<tr class="border-t border-gray-100">' + td(who(e)) + td(esc(e.cgpa == null ? '' : Number(e.cgpa).toFixed(2)) + '<br><span class="text-xs text-gray-500">' + esc(e.units || 0) + ' units</span>') + td(esc(e.final_class || '')) +
            td(e.problems.length ? '<ul class="list-disc pl-4 text-xs text-red-800">' + e.problems.map(function (p) { return '<li>' + esc(p) + '</li>'; }).join('') + '</ul>' : '<span class="text-xs text-green-800">Nothing</span>') +
            td(e.certificate_no ? '<span class="text-xs">' + esc(e.certificate_no) + '</span>' : ed ? (e.include ? 'Yes <button class="text-xs text-red-700 underline" data-out="' + esc(e.id) + '">Leave off</button>' : (e.problems.length ? 'No' : 'No <button class="text-xs underline" data-in="' + esc(e.id) + '">Put back</button>')) + (e.note ? '<br><span class="text-xs text-gray-500">' + esc(e.note) + '</span>' : '') : (e.include ? 'Yes' : 'No')) + '</tr>';
        }), 'Nobody is on this list.') +
        (ed ? '<div class="mt-4 flex flex-wrap gap-3"><button id="again" class="' + btn2 + '">Check everyone again</button></div>' +
          '<form id="appr" class="mt-6 rounded border border-gray-200 bg-white p-4"><h3 class="mb-1 font-semibold">Approve the list</h3><p class="mb-3 text-sm text-gray-600">This graduates the ' + on_ + ' student(s) marked Yes, gives each a certificate number, and locks the list. It can\u2019t be undone here.</p>' +
          '<div class="flex flex-wrap items-end gap-3"><label class="text-sm">Board decision<br><input name="ref" required placeholder="e.g. Academic Board, 20 Feb, minute 4" class="' + input + ' w-80"></label>' +
          '<label class="text-sm">Graduation date<br><input name="date" type="date" required class="' + input + '"></label><button class="' + btn + '"' + (on_ ? '' : ' disabled') + '>Approve and graduate</button></div></form>' : '');
      panel().querySelector('#back').onclick = function () { view.grad = null; renderGraduation(); };
      on('[data-out]', async function (b) { var n = prompt('Why is this student left off? This note stays on the list.'); if (!n) return;
        if (await rpc('set_graduation_entry', { p_entry: b.getAttribute('data-out'), p_include: false, p_note: n })) renderGraduation(); });
      on('[data-in]', async function (b) { if (await rpc('set_graduation_entry', { p_entry: b.getAttribute('data-in'), p_include: true, p_note: null })) renderGraduation(); });
      var ag = panel().querySelector('#again'); if (ag) ag.onclick = async function () {
        var lr = await db.from('graduation_lists').select('programme_id, session_id').eq('id', view.grad).single();
        if (lr.data && await rpc('draft_graduation_list', { p_programme: lr.data.programme_id, p_session: lr.data.session_id })) { flash('Checked again.'); renderGraduation(); } };
      var ap = panel().querySelector('#appr'); if (ap) ap.onsubmit = async function (e) { e.preventDefault();
        if (!confirm('Graduate ' + on_ + ' student(s) and lock this list?')) return;
        var x = await rpc('approve_graduation_list', { p_list: view.grad, p_board_ref: ap.elements.ref.value.trim(), p_graduation_date: ap.elements.date.value });
        if (x) { flash(x.data.graduated + ' student(s) graduated. Their certificates are under Certificates.'); renderGraduation(); } };
    }

    async function drawCerts(nav) {
      var r = await rpc('certificates_list', { p_programme: null, p_search: view.search || null }); var rows = (r && r.data) || [];
      panel().innerHTML = nav + '<form id="srch" class="mb-4 flex gap-2"><input name="q" value="' + esc(view.search || '') + '" placeholder="Name, matric or certificate number" class="' + input + ' w-80"><button class="' + btn2 + '">Search</button></form>' +
        table(['Graduate', 'Certificate', 'Class', 'Collected', ''], rows.map(function (c) {
          return '<tr class="border-t border-gray-100">' + td(who(c)) + td(esc(c.certificate_no) + '<br><span class="text-xs text-gray-500">' + esc(day(c.graduation_date)) + ', check code ' + esc(c.verify_code) + '</span>' + (c.status === 'revoked' ? '<br><span class="text-xs text-red-700">Revoked: ' + esc(c.revoked_reason) + '</span>' : '')) +
            td(esc(c.final_class) + '<br><span class="text-xs text-gray-500">CGPA ' + esc(Number(c.cgpa).toFixed(2)) + '</span>') +
            td(c.collected_at ? esc(day(c.collected_at)) + '<br><span class="text-xs text-gray-500">' + esc(c.collected_note) + '</span>' : (c.status === 'valid' ? '<button class="' + btn2 + '" data-col="' + esc(c.id) + '">Record collection</button>' : '')) +
            td(c.status === 'valid' ? '<button class="text-xs underline" data-pdf="' + esc(c.id) + '">Print</button> <button class="text-xs text-red-700 underline" data-rev="' + esc(c.id) + '">Revoke</button>' : '') + '</tr>';
        }), 'No certificates yet. They are made when you approve a graduation list.') +
        '<p class="mt-3 text-xs text-gray-500">The printed certificate is a plain layout until the school\u2019s own design is ready. Anyone can check one by its code on the public check page.</p>';
      panel().querySelector('#srch').onsubmit = function (e) { e.preventDefault(); view.search = e.target.elements.q.value.trim(); renderGraduation(); };
      on('[data-col]', async function (b) { var n = prompt('Who collected it, and what ID did they show?'); if (!n) return;
        if (await rpc('record_certificate_collection', { p_cert: b.getAttribute('data-col'), p_note: n })) { flash('Collection recorded.'); renderGraduation(); } });
      on('[data-rev]', async function (b) { var n = prompt('Why is this certificate revoked? Include the board\u2019s decision. The public check will show it as revoked.'); if (!n) return;
        if (await rpc('revoke_certificate', { p_cert: b.getAttribute('data-rev'), p_reason: n })) { flash('Certificate revoked.'); renderGraduation(); } });
      on('[data-pdf]', function (b) { var c = rows.find(function (x) { return x.id === b.getAttribute('data-pdf'); });
        window.ArridaExitPdf.certificate(c).catch(function (e) { flash(e.message, true); }); });
    }

    async function drawBoard(nav) {
      var r = await rpc('board_exams_list', {}); var rows = (r && r.data) || [];
      var reg = h.state.roles.registrar, RES = { registered: 'Registered', passed: 'Passed', failed: 'Failed', absent: 'Absent' };
      panel().innerHTML = nav + (reg ? '<form id="be" class="mb-5 flex flex-wrap items-end gap-2 rounded border border-gray-200 bg-white p-4"><label class="text-sm">Admission no.<br><input name="admission_no" required class="' + input + ' w-36"></label>' +
          '<label class="text-sm">Board<br><input name="body" required placeholder="e.g. CHPRBN" class="' + input + ' w-28"></label><label class="text-sm">Reg. no.<br><input name="reg_no" class="' + input + ' w-32"></label>' +
          '<label class="text-sm">Exam date<br><input name="exam_date" type="date" class="' + input + '"></label><button class="' + btn2 + '">Add</button></form>' : '') +
        table(['Student', 'Board', 'Exam', 'Result'], rows.map(function (x) {
          return '<tr class="border-t border-gray-100">' + td(who(x)) + td(esc(x.body) + (x.reg_no ? '<br><span class="text-xs text-gray-500">' + esc(x.reg_no) + '</span>' : '')) + td(esc(day(x.exam_date))) +
            td(reg ? choose('res-' + x.id, x.result, Object.keys(RES).map(function (k) { return [k, RES[k]]; })) : esc(RES[x.result])) + '</tr>';
        }), 'No board exam entries yet.') + '<p class="mt-3 text-xs text-gray-500">Professional board exams (for example CHPRBN) are recorded here so graduates\u2019 licensing results stay with their record.</p>';
      var f = panel().querySelector('#be'); if (f) f.onsubmit = async function (e) { e.preventDefault();
        var p = {}; Array.prototype.forEach.call(f.elements, function (el) { if (el.name) p[el.name] = el.value.trim(); }); p.admission_no = p.admission_no.toUpperCase();
        if (await rpc('save_board_exam', { p: p })) { flash('Added.'); renderGraduation(); } };
      rows.forEach(function (x) { var s = panel().querySelector('select[name="res-' + x.id + '"]'); if (s) s.onchange = async function () {
        if (await rpc('save_board_exam', { p: { id: x.id, reg_no: x.reg_no, exam_date: x.exam_date, note: x.note, result: s.value } })) flash('Result saved.'); }; });
    }

    // ----------------------------------------------------------- transcripts
    var TST = { requested: 'Waiting', issued: 'Issued', rejected: 'Turned down', cancelled: 'Cancelled' };
    async function renderTranscripts() {
      var r = await rpc('transcript_queue', { p_status: view.trn || null }); var rows = (r && r.data) || [];
      var reg = h.state.roles.registrar, bur = h.state.roles.bursar;
      panel().innerHTML = '<div class="mb-4"><label class="text-sm">Show<br>' + choose('st', view.trn, [['requested', 'Waiting'], ['issued', 'Issued'], ['rejected', 'Turned down'], ['', 'All']]) + '</label></div>' +
        table(['Student', 'For', 'Fee', 'Status', ''], rows.map(function (x) {
          var waiting = x.status === 'requested';
          return '<tr class="border-t border-gray-100">' + td(who(x)) + td(esc(x.destination_name) + (x.destination_email ? '<br><span class="text-xs text-gray-500">' + esc(x.destination_email) + '</span>' : '') + '<br><span class="text-xs text-gray-500">' + (x.kind === 'statement' ? 'Statement of result' : 'Transcript') + ', ' + esc(x.copies) + ' cop' + (x.copies > 1 ? 'ies' : 'y') + '</span>') +
            td(Number(x.fee_amount) ? naira(x.fee_amount) + '<br><span class="text-xs ' + (x.paid ? 'text-green-800' : 'text-red-700') + '">' + (x.paid ? 'Paid' : 'Not paid') + '</span>' : 'Free') +
            td(esc(TST[x.status]) + '<br><span class="text-xs text-gray-500">' + esc(day(x.reviewed_at || x.created_at)) + '</span>' + (x.review_note ? '<br><span class="text-xs">' + esc(x.review_note) + '</span>' : '')) +
            td((waiting && bur && !x.paid ? '<button class="' + btn2 + '" data-pay="' + esc(x.id) + '">Record payment</button> ' : '') +
               (waiting && reg ? (x.paid ? '<button class="' + btn2 + '" data-issue="' + esc(x.id) + '">Issue</button> ' : '') + '<button class="text-xs text-red-700 underline" data-rej="' + esc(x.id) + '">Turn down</button>' : '') +
               (x.status === 'issued' && reg ? '<button class="text-xs underline" data-doc="' + esc(x.id) + '">Download</button>' : '')) + '</tr>';
        }), 'No requests here.') +
        '<p class="mt-3 text-xs text-gray-500">When you issue a transcript, the published results are frozen into it, so the paper and its public check always agree. Sending it to the receiver is done by the Registry as usual.</p>';
      panel().querySelector('select[name=st]').onchange = function (e) { view.trn = e.target.value; renderTranscripts(); };
      on('[data-pay]', async function (b) {
        var m = (prompt('How was it paid? Type bank, pos or cash.') || '').trim().toLowerCase(); if (!m) return;
        var ref = m === 'cash' ? null : prompt('The teller or POS slip number'); if (m !== 'cash' && !ref) return;
        var x = await rpc('record_transcript_payment', { p_req: b.getAttribute('data-pay'), p_method: m, p_bank_ref: ref, p_paid_on: null });
        if (x) { flash('Payment recorded. Receipt ' + x.data.receipt_no + '.'); renderTranscripts(); } });
      on('[data-issue]', async function (b) { if (!confirm('Issue this transcript now? Its results are frozen as they stand today.')) return;
        if (await rpc('review_transcript', { p_req: b.getAttribute('data-issue'), p_issue: true, p_note: null })) { flash('Issued. You can download it, and the student can too.'); renderTranscripts(); } });
      on('[data-rej]', async function (b) { var n = prompt('Why is it turned down? The student sees this note.'); if (!n) return;
        if (await rpc('review_transcript', { p_req: b.getAttribute('data-rej'), p_issue: false, p_note: n })) { flash('Turned down.'); renderTranscripts(); } });
      on('[data-doc]', async function (b) { var x = await rpc('transcript_document', { p_req: b.getAttribute('data-doc') }); if (!x) return;
        window.ArridaExitPdf.transcript(x.data).catch(function (e) { flash(e.message, true); }); });
    }

    // ----------------------------------------------------------- alumni
    async function renderAlumni() {
      var progs = await loadProgrammes();
      var r = await rpc('alumni_list', { p_programme: view.prog || null, p_year: view.year ? Number(view.year) : null }); var rows = (r && r.data) || [];
      panel().innerHTML = '<form id="af" class="mb-4 flex flex-wrap items-end gap-3"><label class="text-sm">Programme<br>' + choose('prog', view.prog, [['', 'All']].concat(progs.map(function (p) { return [p.id, p.name]; }))) + '</label>' +
        '<label class="text-sm">Graduation year<br><input name="year" type="number" min="2000" max="2100" value="' + esc(view.year || '') + '" class="' + input + ' w-28"></label><button class="' + btn2 + '">Show</button>' +
        (rows.some(function (x) { return x.opt_in; }) ? '<button type="button" id="csv" class="' + btn2 + '">Download contacts (CSV)</button>' : '') + '</form>' +
        table(['Graduate', 'Graduated', 'Class', 'Contact', 'Work'], rows.map(function (x) {
          return '<tr class="border-t border-gray-100">' + td(who(x)) + td(esc(day(x.graduation_date))) + td(esc(x.final_class || '')) +
            td(x.opt_in ? esc(x.phone || '') + '<br>' + esc(x.email || '') : '<span class="text-xs text-gray-500">Not on the alumni list</span>') + td(x.opt_in ? esc([x.occupation, x.employer].filter(Boolean).join(', ')) : '') + '</tr>';
        }), 'No graduates here yet.') +
        '<p class="mt-3 text-xs text-gray-500">Contact details show only for graduates who chose to join the alumni list from their portal.</p>';
      panel().querySelector('#af').onsubmit = function (e) { e.preventDefault(); view.prog = e.target.elements.prog.value; view.year = e.target.elements.year.value; renderAlumni(); };
      var c = panel().querySelector('#csv'); if (c) c.onclick = function () {
        var q = function (v) { return '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"'; };
        var lines = [['Name', 'Matric no.', 'Programme', 'Graduated', 'Class', 'Phone', 'Email', 'Occupation', 'Employer'].map(q).join(',')].concat(rows.filter(function (x) { return x.opt_in; }).map(function (x) {
          return [x.name, x.matric_no, x.programme, x.graduation_date, x.final_class, x.phone, x.email, x.occupation, x.employer].map(q).join(','); }));
        var a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/csv' })); a.download = 'arrida-alumni.csv'; a.click(); };
    }

    return {
      clearance: { label: 'Clearance', show: function (r) { return r.registrar || r.hod || r.librarian || r.bursar || r.postings_coordinator; }, draw: renderClearance },
      graduation: { label: 'Graduation', show: function (r) { return r.registrar || r.exams_officer || r.hod; }, draw: renderGraduation },
      transcripts: { label: 'Transcripts', show: function (r) { return r.registrar || r.bursar; }, draw: renderTranscripts },
      alumni: { label: 'Alumni', show: function (r) { return r.registrar; }, draw: renderAlumni }
    };
  };
})();

// Admissions desk for the registrar: applicants and their entry check,
// screening scores, admission lists, documents, clearance, matric numbers,
// and the school's admission settings. Each action is checked again by the
// database, so a button here never grants more than the person's role.
(function () {
  var cfg = window.ARRIDA;
  var db = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);
  var app = document.getElementById('desk-app');
  var state = { tab: 'applicants', programme: '', status: '', rows: [], lists: [], sessions: [], programmes: [], selected: {}, open: null };

  var STAGES = {
    applied: 'Applied', admitted: 'Offered admission', waiting_list: 'Waiting list', not_admitted: 'Not admitted',
    accepted: 'Accepted offer', cleared: 'Cleared', matriculated: 'Matriculated', offer_lapsed: 'Offer lapsed',
    withdrawn: 'Withdrawn', started: 'Started the form'
  };
  var DOCS = {
    passport: 'Passport photo', birth_certificate: 'Birth certificate', olevel_result: 'O\u2019Level result', lga_letter: 'LGA letter',
    medical_report: 'Medical report', jamb_result: 'JAMB result', guarantor_form: 'Guarantor form', other: 'Other'
  };
  var DECISIONS = { admitted: 'Admit', waiting_list: 'Waiting list', not_admitted: 'Not admitted' };
  var input = 'rounded border border-gray-300 px-3 py-2 text-sm focus:border-green-600 focus:outline-none';
  var btn = 'rounded bg-green-700 px-4 py-2 text-sm font-semibold text-white hover:bg-green-800';
  var btn2 = 'rounded border border-gray-300 bg-white px-3 py-1.5 text-sm text-gray-800 hover:border-green-600';

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function day(t) { return t ? new Date(t).toLocaleDateString('en-NG', { dateStyle: 'medium' }) : ''; }
  function when(t) { return t ? new Date(t).toLocaleString('en-NG', { dateStyle: 'medium', timeStyle: 'short' }) : ''; }
  function msg(e) {
    var m = (e && e.message) || String(e);
    if (/row-level security|permission denied/i.test(m)) return 'Your role can\u2019t do this.';
    if (/duplicate key|unique/i.test(m)) return 'That already exists.';
    if (/does not exist|schema cache/i.test(m)) return 'The admissions tables aren\u2019t on the database yet.';
    return m;
  }
  function flash(text, bad) {
    var el = document.getElementById('flash'); if (!el) return alert(text);
    el.textContent = text; el.className = 'mb-4 rounded border px-4 py-3 text-sm ' + (bad ? 'border-red-200 bg-red-50 text-red-800' : 'border-green-200 bg-green-50 text-green-900');
    el.hidden = false; window.scrollTo({ top: 0, behavior: 'smooth' });
    clearTimeout(flash.t); flash.t = setTimeout(function () { el.hidden = true; }, 7000);
  }
  async function rpc(name, args) {
    var r = await db.rpc(name, args || {});
    if (r.error) { flash(msg(r.error), true); return null; }
    return r;
  }

  // ------------------------------------------------------------- applicants
  function checkText(c) {
    if (!c) return '';
    if (c.reason) return c.reason;
    if (!c.has_results) return 'No O\u2019Level results yet';
    if (c.meets) return 'Meets the rules';
    var bits = [];
    if (c.credits < c.min_credits) bits.push(c.credits + ' of ' + c.min_credits + ' credits');
    if (c.missing_subjects && c.missing_subjects.length) bits.push('needs ' + c.missing_subjects.join(', '));
    if (c.sittings > c.max_sittings) bits.push(c.sittings + ' sittings');
    if (c.jamb_missing) bits.push('no JAMB number');
    return 'Not yet: ' + bits.join('; ');
  }
  function scoreText(s) {
    if (!s) return '';
    return Object.keys(s).map(function (k) { return (k === 'cbt' ? 'CBT' : k === 'interview' ? 'Interview' : 'Other') + ' ' + s[k].score + '/' + s[k].max; }).join(', ');
  }

  async function loadApplicants() {
    var r = await db.rpc('applicant_overview', { p_programme: state.programme || null, p_status: state.status || null });
    if (r.error) throw r.error;
    state.rows = r.data || [];
  }
  async function loadLists() {
    var r = await db.from('admission_lists').select('*').order('created_at', { ascending: false });
    state.lists = r.data || [];
  }

  async function renderApplicants() {
    var panel = document.getElementById('panel');
    panel.innerHTML = '<p class="text-sm text-gray-600">Loading\u2026</p>';
    try { await Promise.all([loadApplicants(), loadLists()]); } catch (e) { panel.innerHTML = '<p class="text-sm text-red-700">' + esc(msg(e)) + '</p>'; return; }
    var open = state.lists.filter(function (l) { return !l.published_at; });
    var picked = Object.keys(state.selected).filter(function (k) { return state.selected[k]; });
    panel.innerHTML =
      '<div class="mb-4 flex flex-wrap items-end gap-3">' +
        '<label class="text-sm">Programme<br><select id="f-prog" class="' + input + '"><option value="">All programmes</option>' + state.programmes.map(function (p) { return '<option value="' + p.id + '"' + (p.id === state.programme ? ' selected' : '') + '>' + esc(p.name) + '</option>'; }).join('') + '</select></label>' +
        '<label class="text-sm">Stage<br><select id="f-stage" class="' + input + '"><option value="">Every stage</option>' + Object.keys(STAGES).filter(function (k) { return k !== 'started'; }).map(function (k) { return '<option value="' + k + '"' + (k === state.status ? ' selected' : '') + '>' + STAGES[k] + '</option>'; }).join('') + '</select></label>' +
        '<button id="lapse" class="' + btn2 + ' ml-auto">Close offers past their deadline</button>' +
      '</div>' +
      '<div class="mb-3 flex flex-wrap items-center gap-2 rounded border border-gray-200 bg-white p-3 text-sm">' +
        '<span class="text-gray-700">' + picked.length + ' chosen.</span>' +
        (open.length ? '<select id="b-dec" class="' + input + '">' + Object.keys(DECISIONS).map(function (k) { return '<option value="' + k + '">' + DECISIONS[k] + '</option>'; }).join('') + '</select>' +
          '<span>on</span><select id="b-list" class="' + input + '">' + open.map(function (l) { return '<option value="' + l.id + '">' + esc(l.name) + '</option>'; }).join('') + '</select>' +
          '<button id="b-go" class="' + btn + '"' + (picked.length ? '' : ' disabled') + '>Put on the list</button>'
          : '<span class="text-gray-600">Make an admission list first, under Admission lists.</span>') +
        '<button id="b-meets" class="' + btn2 + '">Choose all who meet the rules</button>' +
      '</div>' +
      '<div class="overflow-x-auto rounded border border-gray-200 bg-white"><table class="min-w-full text-sm"><thead class="bg-gray-50 text-left text-gray-600"><tr>' +
        '<th class="px-3 py-2"><span class="sr-only">Choose</span></th><th class="px-3 py-2 font-medium">Applicant</th><th class="px-3 py-2 font-medium">Programme</th><th class="px-3 py-2 font-medium">Stage</th><th class="px-3 py-2 font-medium">Entry rules</th><th class="px-3 py-2 font-medium">Screening</th><th class="px-3 py-2 font-medium">List</th><th></th></tr></thead><tbody>' +
      (state.rows.length ? state.rows.map(function (r) {
        var c = r.check_result || {};
        return '<tr class="border-t border-gray-100 align-top">' +
          '<td class="px-3 py-2"><input type="checkbox" data-pick="' + esc(r.admission_no) + '"' + (state.selected[r.admission_no] ? ' checked' : '') + ' aria-label="Choose ' + esc(r.full_name) + '"></td>' +
          '<td class="px-3 py-2"><b class="text-gray-900">' + esc(r.full_name || '(no name)') + '</b><br><span class="text-xs text-gray-500">' + esc(r.admission_no) + (r.matric_no ? ' \u00b7 ' + esc(r.matric_no) : '') + '</span></td>' +
          '<td class="px-3 py-2">' + esc(r.programme || '') + '</td>' +
          '<td class="px-3 py-2">' + esc(STAGES[r.status] || r.status) + (r.status === 'admitted' && r.offer_expires_at ? '<br><span class="text-xs text-gray-500">Accept by ' + esc(day(r.offer_expires_at)) + '</span>' : '') + '</td>' +
          '<td class="px-3 py-2 ' + (c.meets ? 'text-green-800' : 'text-amber-800') + '">' + esc(checkText(c)) + '</td>' +
          '<td class="px-3 py-2">' + esc(scoreText(r.screening)) + '</td>' +
          '<td class="px-3 py-2">' + (r.decision ? esc(DECISIONS[r.decision]) + '<br><span class="text-xs text-gray-500">' + esc(r.list_name) + (r.list_published ? ', published' : ', not published') + '</span>' : '') + '</td>' +
          '<td class="px-3 py-2 text-right"><button data-open="' + esc(r.admission_no) + '" class="font-medium text-green-700 hover:underline">Open</button></td></tr>';
      }).join('') : '<tr><td colspan="8" class="px-3 py-4 text-gray-500">No applicants match.</td></tr>') +
      '</tbody></table></div><div id="detail"></div>';

    document.getElementById('f-prog').onchange = function (e) { state.programme = e.target.value; renderApplicants(); };
    document.getElementById('f-stage').onchange = function (e) { state.status = e.target.value; renderApplicants(); };
    panel.querySelectorAll('[data-pick]').forEach(function (b) { b.onchange = function () { state.selected[b.getAttribute('data-pick')] = b.checked; renderApplicants(); }; });
    panel.querySelectorAll('[data-open]').forEach(function (b) { b.onclick = function () { state.open = b.getAttribute('data-open'); renderDetail(); }; });
    document.getElementById('b-meets').onclick = function () {
      state.rows.forEach(function (r) { if (r.check_result && r.check_result.meets && r.status === 'applied') state.selected[r.admission_no] = true; });
      renderApplicants();
    };
    document.getElementById('lapse').onclick = async function () {
      if (!confirm('Close every offer whose acceptance deadline has passed without payment? You can give someone more time afterwards.')) return;
      var r = await rpc('lapse_expired_offers'); if (!r) return;
      flash(r.data ? r.data + ' offer' + (r.data === 1 ? '' : 's') + ' closed.' : 'No offer is past its deadline.'); renderApplicants();
    };
    var go = document.getElementById('b-go');
    if (go) go.onclick = async function () {
      var list = document.getElementById('b-list').value, dec = document.getElementById('b-dec').value;
      var rows = picked.map(function (a) { return { admission_no: a, list_id: list, decision: dec }; });
      var r = await db.from('admission_decisions').upsert(rows, { onConflict: 'admission_no,list_id' }).select();
      if (r.error) return flash(msg(r.error), true);
      state.selected = {}; flash(r.data.length + ' put on the list. Nobody sees it until you publish the list.'); renderApplicants();
    };
    if (state.open) renderDetail();
  }

  async function renderDetail() {
    var box = document.getElementById('detail');
    var a = state.rows.find(function (r) { return r.admission_no === state.open; });
    if (!a || !box) return;
    box.innerHTML = '<p class="mt-6 text-sm text-gray-600">Loading\u2026</p>';
    var q = await Promise.all([
      db.from('olevel_results').select('*').eq('admission_no', a.admission_no).order('exam_year').order('subject'),
      db.from('status_history').select('*').eq('admission_no', a.admission_no).order('changed_at'),
      db.from('screening_scores').select('*').eq('admission_no', a.admission_no),
      db.from('students').select('jamb_no, phone, email').eq('admission_no', a.admission_no).maybeSingle()
    ]);
    var results = q[0].data || [], hist = q[1].data || [], scores = q[2].data || [], extra = q[3].data || {};
    var c = a.check_result || {};
    var sittings = {};
    results.forEach(function (x) { var k = x.exam_type + ' ' + x.exam_year + ' (' + x.exam_number + ')'; (sittings[k] = sittings[k] || []).push(x); });
    var docs = a.documents || [];

    var actions = '';
    if (a.status === 'admitted' || a.status === 'offer_lapsed') actions += '<form id="extend" class="flex flex-wrap items-end gap-2"><label class="text-sm">Give more time to accept, until<br><input type="date" required id="ext-date" class="' + input + '"></label><button class="' + btn2 + '">Save new deadline</button></form>';
    if (a.status === 'accepted') actions += '<button id="clear" class="' + btn + '">Clear this student</button><p class="text-xs text-gray-500 mt-1">Every document in the settings list must be approved first.</p>';
    if (a.status === 'cleared') actions += '<button id="matric" class="' + btn + '">Give a matric number</button><p class="text-xs text-gray-500 mt-1">Uses the matric format in Settings. School fees must be paid if Settings says so.</p>';

    box.innerHTML = '<section class="mt-6 rounded border border-green-200 bg-white p-5">' +
      '<div class="flex flex-wrap items-start justify-between gap-3"><div><h3 class="font-serif text-xl text-gray-900">' + esc(a.full_name) + '</h3><p class="text-sm text-gray-600">' + esc(a.admission_no) + ' \u00b7 ' + esc(a.programme || '') + ' \u00b7 ' + esc(STAGES[a.status] || a.status) + '</p>' +
      '<p class="text-sm text-gray-600">' + esc(extra.email || a.email || '') + (extra.phone || a.phone ? ' \u00b7 ' + esc(extra.phone || a.phone) : '') + (extra.jamb_no ? ' \u00b7 JAMB ' + esc(extra.jamb_no) : '') + '</p></div>' +
      '<button id="close-detail" class="' + btn2 + '">Close</button></div>' +

      '<div class="mt-5 grid gap-6 lg:grid-cols-2">' +
        '<div><h4 class="font-semibold text-gray-900">O\u2019Level results</h4><p class="text-sm ' + (c.meets ? 'text-green-800' : 'text-amber-800') + '">' + esc(checkText(c)) + '</p>' +
          (Object.keys(sittings).length ? Object.keys(sittings).map(function (k) {
            return '<p class="mt-3 text-sm font-medium text-gray-800">' + esc(k) + '</p><ul class="text-sm text-gray-700">' + sittings[k].map(function (x) { return '<li>' + esc(x.subject) + ': <b>' + esc(x.grade) + '</b></li>'; }).join('') + '</ul>';
          }).join('') : '<p class="mt-2 text-sm text-gray-500">The applicant hasn\u2019t entered results yet.</p>') + '</div>' +

        '<div><h4 class="font-semibold text-gray-900">Screening</h4>' +
          (scores.length ? '<ul class="text-sm text-gray-700">' + scores.map(function (s) { return '<li>' + esc(s.kind === 'cbt' ? 'CBT' : s.kind === 'interview' ? 'Interview' : 'Other') + ': ' + esc(s.score) + ' of ' + esc(s.max_score) + (s.note ? ' (' + esc(s.note) + ')' : '') + '</li>'; }).join('') + '</ul>' : '<p class="text-sm text-gray-500">No scores yet.</p>') +
          '<form id="score" class="mt-3 flex flex-wrap items-end gap-2"><select id="sc-kind" class="' + input + '"><option value="interview">Interview</option><option value="cbt">CBT</option><option value="other">Other</option></select>' +
          '<input id="sc-score" type="number" step="any" min="0" required placeholder="Score" class="' + input + ' w-24"><span class="text-sm">of</span><input id="sc-max" type="number" step="any" min="1" value="100" class="' + input + ' w-20">' +
          '<input id="sc-note" maxlength="200" placeholder="Note (optional)" class="' + input + '"><button class="' + btn2 + '">Save score</button></form></div>' +
      '</div>' +

      '<h4 class="mt-6 font-semibold text-gray-900">Documents</h4>' +
      (docs.length ? '<ul class="mt-2 divide-y divide-gray-100 rounded border border-gray-200">' + docs.map(function (d) {
        return '<li class="flex flex-wrap items-center gap-3 px-3 py-2 text-sm"><span class="w-40 font-medium text-gray-800">' + esc(DOCS[d.kind] || d.kind) + '</span>' +
          '<span class="' + (d.status === 'approved' ? 'text-green-800' : d.status === 'rejected' ? 'text-red-700' : 'text-amber-800') + '">' + (d.status === 'approved' ? 'Approved' : d.status === 'rejected' ? 'Not accepted' + (d.note ? ': ' + esc(d.note) : '') : 'Waiting for review') + '</span>' +
          '<span class="ml-auto flex gap-2"><button data-view="' + esc(d.path) + '" class="' + btn2 + '">View</button>' +
          (d.status !== 'approved' ? '<button data-ok="' + d.id + '" class="' + btn2 + '">Approve</button>' : '') +
          (d.status !== 'rejected' ? '<button data-no="' + d.id + '" class="' + btn2 + '">Not accepted</button>' : '') + '</span></li>';
      }).join('') + '</ul>' : '<p class="text-sm text-gray-500">No documents uploaded.</p>') +

      (actions ? '<div class="mt-6">' + actions + '</div>' : '') +

      '<h4 class="mt-6 font-semibold text-gray-900">History</h4><ol class="mt-1 text-sm text-gray-700">' +
      hist.map(function (h) { return '<li>' + esc(when(h.changed_at)) + ': ' + esc(STAGES[h.to_status] || h.to_status) + (h.note ? ' \u00b7 ' + esc(h.note) : '') + '</li>'; }).join('') + '</ol>' +
      '</section>';
    box.scrollIntoView({ behavior: 'smooth', block: 'start' });

    document.getElementById('close-detail').onclick = function () { state.open = null; box.innerHTML = ''; };
    document.getElementById('score').onsubmit = async function (e) {
      e.preventDefault();
      var r = await db.from('screening_scores').upsert({ admission_no: a.admission_no, kind: document.getElementById('sc-kind').value,
        score: Number(document.getElementById('sc-score').value), max_score: Number(document.getElementById('sc-max').value) || 100,
        note: document.getElementById('sc-note').value.trim() || null }, { onConflict: 'admission_no,kind' });
      if (r.error) return flash(/check/i.test(r.error.message) ? 'The score can\u2019t be more than the total.' : msg(r.error), true);
      flash('Score saved.'); renderApplicants();
    };
    box.querySelectorAll('[data-view]').forEach(function (b) {
      b.onclick = async function () {
        var w = window.open('', '_blank');
        var r = await db.storage.from('documents').createSignedUrl(b.getAttribute('data-view'), 600);
        if (r.error) { if (w) w.close(); return flash('That file couldn\u2019t be opened. It may have been removed.', true); }
        if (w) w.location = r.data.signedUrl; else location.href = r.data.signedUrl;
      };
    });
    box.querySelectorAll('[data-ok]').forEach(function (b) {
      b.onclick = async function () { if (await rpc('review_document', { p_id: b.getAttribute('data-ok'), p_approve: true, p_note: null })) { flash('Document approved.'); renderApplicants(); } };
    });
    box.querySelectorAll('[data-no]').forEach(function (b) {
      b.onclick = async function () {
        var why = prompt('Why isn\u2019t this document accepted? The student sees this, so they can upload a better one.');
        if (!why) return;
        if (await rpc('review_document', { p_id: b.getAttribute('data-no'), p_approve: false, p_note: why })) { flash('Marked as not accepted.'); renderApplicants(); }
      };
    });
    var ext = document.getElementById('extend');
    if (ext) ext.onsubmit = async function (e) {
      e.preventDefault();
      if (await rpc('extend_offer', { p_adm: a.admission_no, p_until: document.getElementById('ext-date').value })) { flash('New deadline saved.'); renderApplicants(); }
    };
    var cl = document.getElementById('clear');
    if (cl) cl.onclick = async function () {
      if (!confirm('Clear ' + a.full_name + '? This confirms their documents were checked.')) return;
      if (await rpc('clear_student', { p_adm: a.admission_no, p_note: null })) { flash('Cleared.'); renderApplicants(); }
    };
    var mt = document.getElementById('matric');
    if (mt) mt.onclick = async function () {
      if (!confirm('Give ' + a.full_name + ' a matric number now? Numbers are given in order and can\u2019t be reused.')) return;
      var r = await rpc('issue_matric', { p_adm: a.admission_no });
      if (r) { flash('Matric number ' + r.data + ' given.'); renderApplicants(); }
    };
  }

  // ------------------------------------------------------------- lists
  async function renderLists() {
    var panel = document.getElementById('panel');
    await loadLists();
    var d = await db.from('admission_decisions').select('list_id, decision, admission_no');
    if (d.error) { panel.innerHTML = '<p class="text-sm text-red-700">' + esc(msg(d.error)) + '</p>'; return; }
    var counts = {};
    (d.data || []).forEach(function (x) { var c = counts[x.list_id] = counts[x.list_id] || { admitted: 0, waiting_list: 0, not_admitted: 0 }; c[x.decision]++; });
    var cur = state.sessions.find(function (s) { return s.is_current; });
    panel.innerHTML =
      '<form id="new-list" class="mb-6 flex flex-wrap items-end gap-3 rounded border border-gray-200 bg-white p-4">' +
        '<label class="text-sm">Name of the list<br><input id="nl-name" required maxlength="80" placeholder="For example: First list" class="' + input + '"></label>' +
        '<label class="text-sm">Session<br><select id="nl-session" class="' + input + '">' + state.sessions.map(function (s) { return '<option value="' + s.id + '"' + (cur && s.id === cur.id ? ' selected' : '') + '>' + esc(s.name) + '</option>'; }).join('') + '</select></label>' +
        '<button class="' + btn + '">Make the list</button></form>' +
      '<p class="mb-3 max-w-3xl text-sm text-gray-600">Put applicants on a list from the Applicants page. Nobody sees a list until you publish it. Publishing tells each applicant their result and starts the acceptance deadline for those offered admission. A published list can\u2019t be changed, so any later change goes on a new list.</p>' +
      '<div class="space-y-3">' + (state.lists.length ? state.lists.map(function (l) {
        var c = counts[l.id] || { admitted: 0, waiting_list: 0, not_admitted: 0 };
        var s = state.sessions.find(function (x) { return x.id === l.session_id; });
        return '<div class="flex flex-wrap items-center gap-3 rounded border border-gray-200 bg-white p-4"><div><b class="text-gray-900">' + esc(l.name) + '</b> <span class="text-sm text-gray-500">' + esc(s ? s.name : '') + '</span><br>' +
          '<span class="text-sm text-gray-700">' + c.admitted + ' offered admission, ' + c.waiting_list + ' on the waiting list, ' + c.not_admitted + ' not admitted</span></div>' +
          '<span class="ml-auto flex flex-wrap gap-2"><button data-csv="' + l.id + '" class="' + btn2 + '">Download</button>' +
          (l.published_at ? '<span class="text-sm text-green-800">Published ' + esc(day(l.published_at)) + '</span>' : '<button data-pub="' + l.id + '" class="' + btn + '">Publish</button>') + '</span></div>';
      }).join('') : '<p class="text-sm text-gray-500">No lists yet.</p>') + '</div>';

    document.getElementById('new-list').onsubmit = async function (e) {
      e.preventDefault();
      var r = await db.from('admission_lists').insert({ name: document.getElementById('nl-name').value.trim(), session_id: document.getElementById('nl-session').value });
      if (r.error) return flash(msg(r.error), true);
      flash('List made. Now choose applicants for it on the Applicants page.'); renderLists();
    };
    panel.querySelectorAll('[data-pub]').forEach(function (b) {
      b.onclick = async function () {
        var l = state.lists.find(function (x) { return x.id === b.getAttribute('data-pub'); });
        if (!confirm('Publish "' + l.name + '"? Every applicant on it will see their result, and the acceptance deadline starts today. You can\u2019t change this list afterwards.')) return;
        var r = await rpc('publish_admission_list', { p_list: l.id });
        if (r) { flash('Published. ' + r.data + ' applicant' + (r.data === 1 ? '' : 's') + ' can now see their result.'); renderLists(); }
      };
    });
    panel.querySelectorAll('[data-csv]').forEach(function (b) {
      b.onclick = async function () {
        var id = b.getAttribute('data-csv');
        var all = (await db.rpc('applicant_overview', {})).data || [];
        var byAdm = {}; all.forEach(function (a) { byAdm[a.admission_no] = a; });
        var rows = (d.data || []).filter(function (x) { return x.list_id === id; }).map(function (x) {
          var a = byAdm[x.admission_no] || {};
          return [x.admission_no, a.full_name, a.programme, DECISIONS[x.decision], scoreText(a.screening)];
        });
        var csv = [['Application no', 'Name', 'Programme', 'Decision', 'Screening']].concat(rows).map(function (r) {
          return r.map(function (v) { v = String(v == null ? '' : v); if (/^[=+\-@]/.test(v)) v = "'" + v; return '"' + v.replace(/"/g, '""') + '"'; }).join(',');
        }).join('\r\n');
        var l = state.lists.find(function (x) { return x.id === id; });
        var a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv' }));
        a.download = (l ? l.name : 'admission-list').replace(/[^\w\- ]+/g, '') + '.csv'; a.click();
      };
    });
  }

  // ------------------------------------------------------------- settings
  async function renderSettings() {
    var panel = document.getElementById('panel');
    var r = await db.from('college_settings').select('*').order('sort_order');
    // Fee rules and the receipt note are the Bursary's, on the bursary page.
    if (!r.error) r.data = r.data.filter(function (s) { return !/^fee_|^receipt_/.test(s.key); });
    if (r.error) { panel.innerHTML = '<p class="text-sm text-red-700">' + esc(msg(r.error)) + '</p>'; return; }
    panel.innerHTML = '<p class="mb-5 max-w-3xl text-sm text-gray-600">These are the school\u2019s own decisions. The starting values are placeholders, so please replace anything marked \u201cSchool to confirm\u201d. Changes apply to letters and matric numbers made after you save. Every change is logged with your name.</p>' +
      '<div class="space-y-4">' + r.data.map(function (s) {
        var v = s.value, id = 'set_' + s.key, field;
        if (typeof v === 'boolean') field = '<label class="flex items-center gap-2 text-sm"><input id="' + id + '" type="checkbox"' + (v ? ' checked' : '') + ' class="h-4 w-4"> Yes</label>';
        else if (typeof v === 'number') field = '<input id="' + id + '" type="number" min="1" value="' + esc(v) + '" class="' + input + ' w-32">';
        else if (Array.isArray(v)) field = '<textarea id="' + id + '" rows="5" class="' + input + ' w-full">' + esc(v.join('\n')) + '</textarea><p class="text-xs text-gray-500">One per line.</p>';
        else if (s.key === 'letter_body') field = '<textarea id="' + id + '" rows="10" class="' + input + ' w-full">' + esc(v) + '</textarea>';
        else field = '<input id="' + id + '" value="' + esc(v) + '" class="' + input + ' w-full max-w-xl">';
        return '<form data-key="' + esc(s.key) + '" class="rounded border border-gray-200 bg-white p-4"><label for="' + id + '" class="block font-medium text-gray-900">' + esc(s.label) + '</label>' +
          (s.help ? '<p class="mb-2 text-sm text-gray-600">' + esc(s.help) + '</p>' : '') + field +
          (s.key === 'matric_format' ? '<p class="mt-1 text-sm text-gray-700">Example: <b id="matric-example"></b></p>' : '') +
          '<div class="mt-3 flex items-center gap-3"><button class="' + btn2 + '">Save</button><span class="text-xs text-gray-500">' + (s.updated_by ? 'Last changed ' + esc(when(s.updated_at)) : 'Not changed yet') + '</span></div></form>';
      }).join('') + '</div>';

    function example() {
      var el = document.getElementById('matric-example'); if (!el) return;
      var f = document.getElementById('set_matric_format').value, code = (document.getElementById('set_college_code') || {}).value || 'ACHSTS';
      el.textContent = f.replace('{CODE}', code).replace('{PROG}', 'MLT').replace('{YEAR}', '2026').replace('{YY}', '26').replace('{SEQ4}', '0014').replace('{SEQ3}', '014').replace('{SEQ}', '14');
    }
    var mf = document.getElementById('set_matric_format'); if (mf) { mf.oninput = example; example(); }
    panel.querySelectorAll('form[data-key]').forEach(function (f) {
      f.onsubmit = async function (e) {
        e.preventDefault();
        var key = f.getAttribute('data-key'), old = r.data.find(function (x) { return x.key === key; }).value, el = document.getElementById('set_' + key), v;
        if (typeof old === 'boolean') v = el.checked;
        else if (typeof old === 'number') { v = Number(el.value); if (!(v > 0)) return flash('Please enter a number above 0.', true); }
        else if (Array.isArray(old)) v = el.value.split('\n').map(function (x) { return x.trim(); }).filter(Boolean);
        else { v = el.value.trim(); if (!v) return flash('This can\u2019t be empty.', true); }
        var u = await db.from('college_settings').update({ value: v }).eq('key', key).select();
        if (u.error || !u.data.length) return flash(u.error ? msg(u.error) : 'Your role can\u2019t change settings.', true);
        flash('Saved.'); renderSettings();
      };
    });
  }

  // ------------------------------------------------------------- page
  var TABS = { applicants: 'Applicants', lists: 'Admission lists', settings: 'Settings' };
  function render() {
    app.innerHTML = '<nav class="mb-6 flex flex-wrap gap-2" aria-label="Admissions sections">' + Object.keys(TABS).map(function (t) {
      return '<button data-tab="' + t + '" class="rounded px-3 py-2 text-sm ' + (state.tab === t ? 'bg-green-800 text-white' : 'border border-gray-200 bg-white text-gray-800 hover:border-green-600') + '">' + TABS[t] + '</button>';
    }).join('') + '</nav><div id="flash" hidden></div><h2 class="mb-4 font-serif text-2xl text-gray-900">' + TABS[state.tab] + '</h2><div id="panel"></div>';
    app.querySelectorAll('[data-tab]').forEach(function (b) { b.onclick = function () { state.tab = b.getAttribute('data-tab'); state.open = null; history.replaceState(null, '', '#' + state.tab); render(); }; });
    ({ applicants: renderApplicants, lists: renderLists, settings: renderSettings })[state.tab]();
  }

  async function start() {
    var s = await db.auth.getSession();
    var user = s.data && s.data.session && s.data.session.user;
    if (!user) { app.innerHTML = '<p class="text-gray-700">Please <a class="text-green-700 underline" href="admin_portal.html">sign in to the staff portal</a> first.</p>'; return; }
    // If another account signs in or out on this browser, start again as that account.
    if (db.auth.onAuthStateChange) db.auth.onAuthStateChange(function (e, ss) { var id = ss && ss.user ? ss.user.id : null; if (e !== 'INITIAL_SESSION' && id !== user.id) location.reload(); });
    var reg = await db.rpc('has_role', { want: 'registrar' });
    if (reg.error) { app.innerHTML = '<p class="text-gray-700">The college tables aren\u2019t on the database yet.</p>'; return; }
    if (!reg.data) { app.innerHTML = '<p class="text-gray-700">The admissions desk is for the registrar and admins.</p>'; return; }
    var t = await db.from('college_settings').select('key').limit(1);
    if (t.error) { app.innerHTML = '<p class="text-gray-700">The admissions tables aren\u2019t on the database yet. Once they are added, this page will work.</p>'; return; }
    document.getElementById('who').textContent = user.email || '';
    var r = await Promise.all([db.from('programmes').select('id,name').order('sort_order'), db.from('academic_sessions').select('id,name,is_current').order('name', { ascending: false })]);
    state.programmes = r[0].data || []; state.sessions = r[1].data || [];
    var h = location.hash.replace('#', ''); if (TABS[h]) state.tab = h;
    render();
  }
  start();
})();

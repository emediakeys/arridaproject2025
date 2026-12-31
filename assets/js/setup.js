// College setup: programmes and their entry requirements, sessions and
// semesters, courses, grading, fees and staff roles. Every change is checked
// again by the database's own rules, so a button showing here never grants
// more than the person's role allows. Fee changes and setup changes are logged.
(function () {
  var cfg = window.ARRIDA;
  var db = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);
  var app = document.getElementById('setup-app');
  var state = { tab: 'programmes', roles: {}, refs: {}, editing: null, me: null };

  var ROLES = ['admin', 'registrar', 'bursar', 'exams_officer', 'hod', 'level_adviser', 'lecturer', 'postings_coordinator', 'librarian'];
  var ROLE_NAMES = { admin: 'Admin', registrar: 'Registrar', bursar: 'Bursar', exams_officer: 'Exams officer', hod: 'Head of department',
    level_adviser: 'Level adviser', lecturer: 'Lecturer', postings_coordinator: 'Postings coordinator', librarian: 'Librarian' };

  var SECTIONS = {
    programmes: {
      title: 'Programmes and entry requirements', table: 'programmes', order: 'sort_order', editor: 'registrar',
      note: 'What you save here shows on the public Programmes page and in the application form straight away.',
      cols: [
        { k: 'code', l: 'Code', t: 'text', req: true, hint: 'Capital letters, for example MLT' },
        { k: 'name', l: 'Name', t: 'text', req: true },
        { k: 'award', l: 'Award', t: 'text', hint: 'For example Certificate or National Diploma' },
        { k: 'duration_years', l: 'Length in years', t: 'number' },
        { k: 'summary', l: 'Short summary', t: 'textarea' },
        { k: 'description', l: 'Longer description', t: 'textarea', hide: true },
        { k: 'required_subjects', l: 'Required O\u2019Level subjects', t: 'list', hint: 'One per line' },
        { k: 'min_credits', l: 'Credits needed', t: 'number' },
        { k: 'max_sittings', l: 'Most sittings allowed', t: 'number' },
        { k: 'jamb_required', l: 'JAMB number needed', t: 'bool' },
        { k: 'other_requirements', l: 'Other requirements', t: 'list', hint: 'One per line' },
        { k: 'department_id', l: 'Department', t: 'ref', ref: 'departments', hide: true },
        { k: 'sort_order', l: 'Order on the page', t: 'number', hide: true },
        { k: 'active', l: 'Open for applications', t: 'bool' }
      ]
    },
    sessions: {
      title: 'Academic sessions', table: 'academic_sessions', order: 'name', desc: true, editor: 'registrar',
      note: 'Only one session can be the current one. Untick the old one first.',
      cols: [
        { k: 'name', l: 'Session', t: 'text', req: true, hint: 'For example 2026/2027' },
        { k: 'starts_on', l: 'Starts', t: 'date' },
        { k: 'ends_on', l: 'Ends', t: 'date' },
        { k: 'is_current', l: 'Current', t: 'bool' }
      ]
    },
    semesters: {
      title: 'Semesters', table: 'semesters', order: 'number', editor: 'registrar',
      note: 'Only one semester can be the current one.',
      cols: [
        { k: 'session_id', l: 'Session', t: 'ref', ref: 'academic_sessions', req: true },
        { k: 'number', l: 'Semester', t: 'number', req: true },
        { k: 'starts_on', l: 'Starts', t: 'date' },
        { k: 'ends_on', l: 'Ends', t: 'date' },
        { k: 'registration_opens', l: 'Course registration opens', t: 'date', hide: true },
        { k: 'registration_closes', l: 'Course registration closes', t: 'date', hide: true },
        { k: 'results_due', l: 'Results due', t: 'date', hide: true },
        { k: 'is_current', l: 'Current', t: 'bool' }
      ]
    },
    courses: {
      title: 'Courses', table: 'courses', order: 'code', editor: 'registrar',
      cols: [
        { k: 'programme_id', l: 'Programme', t: 'ref', ref: 'programmes', req: true },
        { k: 'code', l: 'Code', t: 'text', req: true },
        { k: 'title', l: 'Title', t: 'text', req: true },
        { k: 'units', l: 'Units', t: 'number' },
        { k: 'level', l: 'Year', t: 'number' },
        { k: 'semester_no', l: 'Semester', t: 'number' },
        { k: 'is_core', l: 'Compulsory', t: 'bool' },
        { k: 'active', l: 'In use', t: 'bool' }
      ]
    },
    grading: {
      title: 'Grading scale', table: 'grading_scale', order: 'min_score', desc: true, editor: 'exams_officer',
      note: 'The starting scale is a common one. Please check it against the college\u2019s approved scale.',
      cols: [
        { k: 'grade', l: 'Grade', t: 'text', req: true },
        { k: 'min_score', l: 'From score', t: 'number', req: true },
        { k: 'max_score', l: 'To score', t: 'number', req: true },
        { k: 'point', l: 'Grade point', t: 'number', req: true },
        { k: 'remark', l: 'Remark', t: 'text' }
      ]
    },
    fees: {
      title: 'Fees', table: 'fee_items', order: 'amount', editor: 'bursar', noteOnSave: true, noDelete: true,
      note: 'A new amount applies to bills made after you save it. Bills already given to students stay as they are. Every change is kept in the fee log below. To stop charging a fee, untick In use.',
      cols: [
        { k: 'name', l: 'Fee', t: 'text', req: true },
        { k: 'category', l: 'Kind', t: 'select', opts: ['Application', 'Acceptance', 'Tuition', 'Other'], req: true },
        { k: 'amount', l: 'Amount (\u20a6)', t: 'number', req: true, money: true },
        { k: 'programme_id', l: 'Programme', t: 'ref', ref: 'programmes', empty: 'Every programme' },
        { k: 'level', l: 'Year', t: 'number', empty: 'Every year' },
        { k: 'session_id', l: 'Session', t: 'ref', ref: 'academic_sessions', empty: 'Every session' },
        { k: 'applies_to', l: 'Who pays', t: 'select', opts: ['all', 'new', 'returning'], names: { all: 'Everyone', 'new': 'New students', returning: 'Returning students' } },
        { k: 'allow_instalments', l: 'Instalments allowed', t: 'bool' },
        { k: 'min_first_payment', l: 'Smallest first payment (\u20a6)', t: 'number', money: true, hide: true },
        { k: 'active', l: 'In use', t: 'bool' }
      ]
    },
    staff: { title: 'Staff and roles', custom: true }
  };

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function naira(n) { return n == null || n === '' ? '' : '\u20a6' + Number(n).toLocaleString('en-NG', { maximumFractionDigits: 2 }); }
  function when(t) { return t ? new Date(t).toLocaleString('en-NG', { dateStyle: 'medium', timeStyle: 'short' }) : ''; }
  function can(role) { return state.roles.admin || state.roles[role]; }
  function flash(msg, bad) {
    var el = document.getElementById('flash');
    el.textContent = msg; el.className = 'mb-4 rounded border px-4 py-3 text-sm ' + (bad ? 'border-red-200 bg-red-50 text-red-800' : 'border-green-200 bg-green-50 text-green-900');
    el.hidden = false; clearTimeout(flash.t); flash.t = setTimeout(function () { el.hidden = true; }, 6000);
  }
  function friendly(err) {
    var m = (err && err.message) || String(err);
    if (/row-level security|permission denied/i.test(m)) return 'Your role can\u2019t make this change.';
    if (/one_current/i.test(m)) return 'Another one is already marked current. Untick it first.';
    if (/duplicate key|unique/i.test(m)) return 'That already exists.';
    if (/check constraint/i.test(m)) return 'One of the values isn\u2019t allowed. Please check the form.';
    if (/does not exist|schema cache/i.test(m)) return 'The setup tables aren\u2019t on the database yet.';
    return m;
  }

  function label(ref, id) {
    var row = (state.refs[ref] || []).find(function (r) { return r.id === id; });
    if (!row) return '';
    return row.name || row.code || '';
  }
  function show(c, v) {
    if (c.t === 'bool') return v ? 'Yes' : 'No';
    if (c.t === 'list') return (v || []).map(esc).join('<br>');
    if (c.t === 'ref') return esc(label(c.ref, v) || c.empty || '');
    if (c.t === 'select' && c.names) return esc(c.names[v] || v);
    if (c.money) return esc(naira(v));
    if (v == null || v === '') return esc(c.empty || '');
    return esc(v);
  }
  function input(c, v) {
    var id = 'f_' + c.k, base = 'w-full rounded border border-gray-300 px-3 py-2 text-sm focus:border-green-600 focus:outline-none';
    var lab = '<label for="' + id + '" class="block text-sm font-medium text-gray-800 mb-1">' + esc(c.l) + (c.req ? '' : ' <span class="font-normal text-gray-500">(optional)</span>') + '</label>';
    var hint = c.hint ? '<p class="text-xs text-gray-500 mt-1">' + esc(c.hint) + '</p>' : '';
    var el;
    if (c.t === 'bool') return '<label class="flex items-center gap-2 text-sm text-gray-800"><input id="' + id + '" type="checkbox"' + (v ? ' checked' : '') + ' class="h-4 w-4"> ' + esc(c.l) + '</label>';
    if (c.t === 'textarea') el = '<textarea id="' + id + '" rows="3" class="' + base + '">' + esc(v) + '</textarea>';
    else if (c.t === 'list') el = '<textarea id="' + id + '" rows="4" class="' + base + '">' + esc((v || []).join('\n')) + '</textarea>';
    else if (c.t === 'select') el = '<select id="' + id + '" class="' + base + '">' + c.opts.map(function (o) { return '<option value="' + esc(o) + '"' + (o === v ? ' selected' : '') + '>' + esc(c.names ? c.names[o] : o) + '</option>'; }).join('') + '</select>';
    else if (c.t === 'ref') el = '<select id="' + id + '" class="' + base + '"><option value="">' + esc(c.empty || 'Choose') + '</option>' + (state.refs[c.ref] || []).map(function (r) { return '<option value="' + r.id + '"' + (r.id === v ? ' selected' : '') + '>' + esc(r.name || r.code) + '</option>'; }).join('') + '</select>';
    else el = '<input id="' + id + '" type="' + (c.t === 'number' ? 'number' : c.t === 'date' ? 'date' : 'text') + '"' + (c.t === 'number' ? ' step="any"' : '') + ' value="' + esc(v == null ? '' : v) + '" class="' + base + '">';
    return lab + el + hint;
  }
  function readForm(sec) {
    var out = {};
    sec.cols.forEach(function (c) {
      var el = document.getElementById('f_' + c.k); if (!el) return;
      var v;
      if (c.t === 'bool') v = el.checked;
      else if (c.t === 'list') v = el.value.split('\n').map(function (s) { return s.trim(); }).filter(Boolean);
      else if (c.t === 'number') v = el.value === '' ? null : Number(el.value);
      else v = el.value.trim() === '' ? null : el.value.trim();
      if (c.k === 'code' && v) v = v.toUpperCase();
      out[c.k] = v;
    });
    return out;
  }

  async function loadRefs() {
    var r = await Promise.all([
      db.from('programmes').select('id,code,name').order('sort_order'),
      db.from('departments').select('id,code,name').order('name'),
      db.from('academic_sessions').select('id,name').order('name', { ascending: false })
    ]);
    state.refs.programmes = r[0].data || []; state.refs.departments = r[1].data || []; state.refs.academic_sessions = r[2].data || [];
    return !r[0].error;
  }

  async function renderTable(sec) {
    var q = db.from(sec.table).select('*').order(sec.order, { ascending: !sec.desc });
    var res = await q;
    var body = document.getElementById('panel');
    if (res.error) { body.innerHTML = '<p class="text-sm text-red-700">' + esc(friendly(res.error)) + '</p>'; return; }
    var rows = res.data || [];
    var edit = can(sec.editor);
    var cols = sec.cols.filter(function (c) { return !c.hide; });
    var form = '';
    if (state.editing && edit) {
      var row = state.editing === 'new' ? {} : rows.find(function (x) { return x.id === state.editing; }) || {};
      form = '<form id="edit-form" class="mb-6 rounded border border-gray-200 bg-white p-5"><h3 class="font-semibold text-gray-900 mb-4">' + (state.editing === 'new' ? 'Add' : 'Edit') + '</h3>' +
        '<div class="grid gap-4 md:grid-cols-2">' + sec.cols.map(function (c) { return '<div class="' + (c.t === 'textarea' || c.t === 'list' ? 'md:col-span-2' : '') + '">' + input(c, row[c.k]) + '</div>'; }).join('') + '</div>' +
        (sec.noteOnSave && state.editing !== 'new' ? '<div class="mt-4"><label for="f_change_note" class="block text-sm font-medium text-gray-800 mb-1">Reason for the change</label><input id="f_change_note" required maxlength="300" class="w-full rounded border border-gray-300 px-3 py-2 text-sm" placeholder="For example: approved at the council meeting"><p class="text-xs text-gray-500 mt-1">Kept in the fee log with your name and the time.</p></div>' : '') +
        '<div class="mt-5 flex flex-wrap gap-3"><button class="rounded bg-green-700 px-4 py-2 text-sm font-semibold text-white hover:bg-green-800">Save</button><button type="button" id="cancel" class="rounded border border-gray-300 px-4 py-2 text-sm">Cancel</button>' +
        (state.editing !== 'new' && !sec.noDelete ? '<button type="button" id="del" class="ml-auto rounded border border-red-200 px-4 py-2 text-sm text-red-700 hover:bg-red-50">Delete</button>' : '') + '</div></form>';
    }
    body.innerHTML = form +
      (edit && !state.editing ? '<button id="add" class="mb-4 rounded bg-green-700 px-4 py-2 text-sm font-semibold text-white hover:bg-green-800">Add</button>' : '') +
      (!edit ? '<p class="mb-4 text-sm text-gray-600">You can look at this list. Changes are made by the ' + esc(ROLE_NAMES[sec.editor].toLowerCase()) + ' or an admin.</p>' : '') +
      '<div class="overflow-x-auto rounded border border-gray-200 bg-white"><table class="min-w-full text-sm"><thead class="bg-gray-50 text-left text-gray-600"><tr>' +
      cols.map(function (c) { return '<th class="px-3 py-2 font-medium">' + esc(c.l) + '</th>'; }).join('') + (edit ? '<th></th>' : '') + '</tr></thead><tbody>' +
      (rows.length ? rows.map(function (r) {
        return '<tr class="border-t border-gray-100 align-top">' + cols.map(function (c) { return '<td class="px-3 py-2">' + show(c, r[c.k]) + '</td>'; }).join('') +
          (edit ? '<td class="px-3 py-2 text-right"><button data-edit="' + r.id + '" class="text-green-700 font-medium hover:underline">Edit</button></td>' : '') + '</tr>';
      }).join('') : '<tr><td class="px-3 py-4 text-gray-500" colspan="' + (cols.length + 1) + '">Nothing here yet.</td></tr>') +
      '</tbody></table></div>' + (sec.table === 'fee_items' ? '<h3 class="mt-8 mb-3 font-semibold text-gray-900">Fee log</h3><div id="fee-log" class="text-sm text-gray-600">Loading\u2026</div>' : '');

    var add = document.getElementById('add'); if (add) add.onclick = function () { state.editing = 'new'; renderTable(sec); };
    body.querySelectorAll('[data-edit]').forEach(function (b) { b.onclick = function () { state.editing = b.getAttribute('data-edit'); renderTable(sec); window.scrollTo(0, 0); }; });
    var cancel = document.getElementById('cancel'); if (cancel) cancel.onclick = function () { state.editing = null; renderTable(sec); };
    var del = document.getElementById('del');
    if (del) del.onclick = async function () {
      if (!confirm('Delete this for good? It can\u2019t be undone.')) return;
      var r = await db.from(sec.table).delete().eq('id', state.editing).select();
      if (r.error || !r.data || !r.data.length) return flash(r.error ? friendly(r.error) : 'Your role can\u2019t delete this.', true);
      state.editing = null; flash('Deleted.'); await loadRefs(); renderTable(sec);
    };
    var f = document.getElementById('edit-form');
    if (f) f.onsubmit = async function (e) {
      e.preventDefault();
      var data = readForm(sec);
      var missing = sec.cols.filter(function (c) { return c.req && (data[c.k] == null || data[c.k] === ''); });
      if (missing.length) return flash('Please fill in: ' + missing.map(function (c) { return c.l; }).join(', ') + '.', true);
      if (sec.noteOnSave && state.editing !== 'new') {
        var note = document.getElementById('f_change_note').value.trim();
        if (!note) return flash('Please give a reason for the change.', true);
        data.change_note = note;
      } else if (sec.noteOnSave) data.change_note = 'Added';
      var r = state.editing === 'new' ? await db.from(sec.table).insert(data).select() : await db.from(sec.table).update(data).eq('id', state.editing).select();
      if (r.error || !r.data || !r.data.length) return flash(r.error ? friendly(r.error) : 'Your role can\u2019t make this change.', true);
      state.editing = null; flash('Saved.'); await loadRefs(); renderTable(sec);
    };
    if (sec.table === 'fee_items') renderFeeLog(rows);
    if (sec.table === 'grading_scale') gradingCheck(body);
  }

  // Warn when two grades overlap or some marks have no grade. Results can't
  // be graded fairly until this is fixed.
  async function gradingCheck(body) {
    var r = await db.rpc('grading_scale_problems');
    if (r.error || !r.data || !r.data.length) return;
    var p = r.data.map(function (x) { return x.problem; });
    var gaps = p.filter(function (t) { return /^No grade covers/.test(t); });
    var rest = p.filter(function (t) { return !/^No grade covers/.test(t); });
    if (gaps.length) rest.push(gaps.length + ' mark' + (gaps.length > 1 ? 's have' : ' has') + ' no grade (' + gaps.slice(0, 3).map(function (t) { return t.replace(/\D+/g, ''); }).join(', ') + (gaps.length > 3 ? ' and more' : '') + ')');
    var box = document.createElement('div');
    box.className = 'mb-4 rounded border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800';
    box.textContent = 'Please fix the scale before results are published: ' + rest.join('; ') + '.';
    body.insertBefore(box, body.firstChild);
  }

  async function renderFeeLog(fees) {
    var box = document.getElementById('fee-log');
    var r = await db.from('fee_item_changes').select('*').order('changed_at', { ascending: false }).limit(50);
    if (r.error) { box.textContent = state.roles.bursar || state.roles.admin ? friendly(r.error) : 'The fee log is open to the bursar and admins.'; return; }
    var names = await staffNames();
    var byId = {}; fees.forEach(function (f) { byId[f.id] = f.name; });
    box.innerHTML = r.data.length ? '<div class="overflow-x-auto rounded border border-gray-200 bg-white"><table class="min-w-full text-sm"><thead class="bg-gray-50 text-left text-gray-600"><tr><th class="px-3 py-2 font-medium">When</th><th class="px-3 py-2 font-medium">Fee</th><th class="px-3 py-2 font-medium">Change</th><th class="px-3 py-2 font-medium">Reason</th><th class="px-3 py-2 font-medium">By</th></tr></thead><tbody>' +
      r.data.map(function (x) {
        var change = x.action === 'insert' ? 'Added at ' + naira(x.new_amount) : (x.old_amount !== x.new_amount ? naira(x.old_amount) + ' to ' + naira(x.new_amount) : 'Details changed');
        return '<tr class="border-t border-gray-100"><td class="px-3 py-2 whitespace-nowrap">' + esc(when(x.changed_at)) + '</td><td class="px-3 py-2">' + esc(byId[x.fee_item_id] || (x.new_row && x.new_row.name) || '') + '</td><td class="px-3 py-2">' + esc(change) + '</td><td class="px-3 py-2">' + esc(x.note || '') + '</td><td class="px-3 py-2">' + esc(names[x.changed_by] || (x.changed_by ? 'Staff member' : 'Set up')) + '</td></tr>';
      }).join('') + '</tbody></table></div>' : 'No changes yet.';
  }

  async function staffNames() {
    var r = await db.from('staff').select('user_id,full_name');
    var out = {}; (r.data || []).forEach(function (s) { out[s.user_id] = s.full_name; }); return out;
  }

  async function renderStaff() {
    var body = document.getElementById('panel');
    var r = await Promise.all([db.from('staff').select('*').order('full_name'), db.from('staff_roles').select('*')]);
    if (r[0].error) { body.innerHTML = '<p class="text-sm text-red-700">' + esc(friendly(r[0].error)) + '</p>'; return; }
    var admin = !!state.roles.admin, hod = !!state.roles.hod;
    var roles = r[1].data || [];
    body.innerHTML = (admin ? '<form id="add-staff" class="mb-6 rounded border border-gray-200 bg-white p-5"><h3 class="font-semibold text-gray-900 mb-1">Add a staff member</h3><p class="text-sm text-gray-600 mb-4">They need an account first. Use the email they signed up with.</p><div class="grid gap-4 md:grid-cols-3"><input id="s_name" required maxlength="120" placeholder="Full name" class="rounded border border-gray-300 px-3 py-2 text-sm"><input id="s_email" type="email" required placeholder="Email" class="rounded border border-gray-300 px-3 py-2 text-sm"><button class="rounded bg-green-700 px-4 py-2 text-sm font-semibold text-white hover:bg-green-800">Add</button></div></form>' : '<p class="mb-4 text-sm text-gray-600">Admins add staff and give them roles.</p>') +
      '<div class="space-y-3">' + r[0].data.map(function (s) {
        var mine = roles.filter(function (x) { return x.user_id === s.user_id; });
        return '<div class="rounded border border-gray-200 bg-white p-4"><div class="flex flex-wrap items-baseline gap-x-3"><b class="text-gray-900">' + esc(s.full_name) + '</b><span class="text-sm text-gray-500">' + esc(s.email || '') + '</span>' + (s.active ? '' : '<span class="text-xs text-red-700">Switched off, no access</span>') +
          (admin && s.user_id !== (state.me && state.me.id) ? '<button data-active="' + s.user_id + '" data-on="' + (s.active ? '0' : '1') + '" class="ml-auto text-xs ' + (s.active ? 'text-red-700' : 'text-green-800') + ' underline">' + (s.active ? 'Switch off' : 'Switch back on') + '</button>' : '') + '</div>' +
          '<ul class="mt-2 flex flex-wrap gap-2">' + (mine.length ? mine.map(function (x) {
            var where = x.programme_id ? ' \u00b7 ' + label('programmes', x.programme_id) : x.department_id ? ' \u00b7 ' + label('departments', x.department_id) : '';
            return '<li class="rounded bg-green-50 px-2 py-1 text-xs text-green-900">' + esc(ROLE_NAMES[x.role] + where) + (admin ? ' <button data-drop="' + x.id + '" class="ml-1 text-red-700" aria-label="Remove role">\u00d7</button>' : '') + '</li>';
          }).join('') : '<li class="text-xs text-gray-500">No role yet</li>') + '</ul>' +
          (admin ? '<form data-role="' + s.user_id + '" class="mt-3 flex flex-wrap gap-2"><select class="rounded border border-gray-300 px-2 py-1 text-sm">' + ROLES.map(function (k) { return '<option value="' + k + '">' + ROLE_NAMES[k] + '</option>'; }).join('') + '</select><select class="rounded border border-gray-300 px-2 py-1 text-sm" aria-label="Where the role applies"><option value="">Whole college</option><optgroup label="Department">' + state.refs.departments.map(function (p) { return '<option value="d:' + p.id + '">' + esc(p.name) + '</option>'; }).join('') + '</optgroup><optgroup label="Programme">' + state.refs.programmes.map(function (p) { return '<option value="p:' + p.id + '">' + esc(p.name) + '</option>'; }).join('') + '</optgroup></select><button class="rounded border border-green-700 px-3 py-1 text-sm text-green-800">Give role</button></form>' : '') +
          '</div>';
      }).join('') + '</div>' + (hod && !admin ? '<p class="mt-4 text-sm text-gray-600">Heads of department assign lecturers to courses from the course list once lecturer pages are ready.</p>' : '');

    var add = document.getElementById('add-staff');
    if (add) add.onsubmit = async function (e) {
      e.preventDefault();
      var x = await db.rpc('add_staff', { staff_email: document.getElementById('s_email').value, name: document.getElementById('s_name').value });
      if (x.error) return flash(x.error.message.replace(/^.*?: /, ''), true);
      flash('Added.'); renderStaff();
    };
    body.querySelectorAll('form[data-role]').forEach(function (f) {
      f.onsubmit = async function (e) {
        e.preventDefault();
        var s = f.querySelectorAll('select'), where = s[1].value;
        if (s[0].value === 'hod' && where.indexOf('d:') !== 0) return flash('Pick the department this head of department runs.', true);
        if (s[0].value === 'admin' && where) return flash('The admin role is for the whole college. Pick Whole college, or give a narrower role.', true);
        var x = await db.from('staff_roles').insert({ user_id: f.getAttribute('data-role'), role: s[0].value,
          programme_id: where.indexOf('p:') === 0 ? where.slice(2) : null, department_id: where.indexOf('d:') === 0 ? where.slice(2) : null }).select();
        if (x.error) return flash(friendly(x.error), true);
        flash('Role given.'); renderStaff();
      };
    });
    body.querySelectorAll('[data-active]').forEach(function (b) {
      b.onclick = async function () {
        var on = b.getAttribute('data-on') === '1';
        if (!on && !confirm('Switch this staff member off? They keep their roles but can\u2019t use any of them until switched back on.')) return;
        var x = await db.from('staff').update({ active: on }).eq('user_id', b.getAttribute('data-active')).select();
        if (x.error || !x.data.length) return flash(x.error ? friendly(x.error) : 'Your role can\u2019t change this.', true);
        flash(on ? 'Switched back on.' : 'Switched off.'); renderStaff();
      };
    });
    body.querySelectorAll('[data-drop]').forEach(function (b) {
      b.onclick = async function () {
        if (!confirm('Remove this role?')) return;
        var x = await db.from('staff_roles').delete().eq('id', b.getAttribute('data-drop')).select();
        if (x.error || !x.data.length) return flash(x.error ? friendly(x.error) : 'Your role can\u2019t remove this.', true);
        flash('Role removed.'); renderStaff();
      };
    });
  }

  function render() {
    var tabs = Object.keys(SECTIONS);
    app.innerHTML = '<nav class="mb-6 flex flex-wrap gap-2" aria-label="Setup sections">' + tabs.map(function (t) {
      return '<button data-tab="' + t + '" class="rounded px-3 py-2 text-sm ' + (state.tab === t ? 'bg-green-800 text-white' : 'bg-white border border-gray-200 text-gray-800 hover:border-green-600') + '">' + esc(SECTIONS[t].title) + '</button>';
    }).join('') + '</nav><div id="flash" hidden></div><h2 class="font-serif text-2xl text-gray-900 mb-2">' + esc(SECTIONS[state.tab].title) + '</h2>' +
      (SECTIONS[state.tab].note ? '<p class="mb-5 max-w-3xl text-sm text-gray-600">' + esc(SECTIONS[state.tab].note) + '</p>' : '') + '<div id="panel">Loading\u2026</div>';
    app.querySelectorAll('[data-tab]').forEach(function (b) { b.onclick = function () { state.tab = b.getAttribute('data-tab'); state.editing = null; history.replaceState(null, '', '#' + state.tab); render(); }; });
    var sec = SECTIONS[state.tab];
    if (sec.custom) renderStaff(); else renderTable(sec);
  }

  async function start() {
    var s = await db.auth.getSession();
    var user = s.data && s.data.session && s.data.session.user;
    if (!user) { app.innerHTML = '<p class="text-gray-700">Please <a class="text-green-700 underline" href="admin_portal.html">sign in to the staff portal</a> first.</p>'; return; }
    // If another account signs in or out on this browser, start again as that account.
    if (db.auth.onAuthStateChange) db.auth.onAuthStateChange(function (e, ss) { var id = ss && ss.user ? ss.user.id : null; if (e !== 'INITIAL_SESSION' && id !== user.id) location.reload(); });
    state.me = user;
    var staff = await db.rpc('is_staff');
    if (staff.error) { app.innerHTML = '<p class="text-gray-700">The college setup tables aren\u2019t on the database yet. Once they are added, this page will work.</p>'; return; }
    if (!staff.data) { app.innerHTML = '<p class="text-gray-700">This page is for college staff.</p>'; return; }
    var checks = await Promise.all(ROLES.map(function (r) { return db.rpc('has_role', { want: r }); }));
    // has_role is also true for admins, so only trust the admin answer for "admin".
    var isAdmin = !!checks[0].data;
    ROLES.forEach(function (r, i) { state.roles[r] = r === 'admin' ? isAdmin : (!isAdmin && !!checks[i].data); });
    var mine = ROLES.filter(function (r) { return state.roles[r]; });
    document.getElementById('who').textContent = (user.email || '') + (mine.length ? ' \u00b7 ' + mine.map(function (r) { return ROLE_NAMES[r]; }).join(', ') : '');
    await loadRefs();
    var h = location.hash.replace('#', ''); if (SECTIONS[h]) state.tab = h;
    render();
  }
  start();
})();

// The Bursary page: who owes what, recording bank, POS and cash payments,
// the payment register with reversals and receipts, discounts and
// instalment plans for one student, the rules for what a balance holds back,
// and making a session's school-fees bills. Fee amounts themselves are set on
// the College setup page. Every action is checked again by the database, so
// a button here never grants more than the person's role.
(function () {
  var cfg = window.ARRIDA;
  var db = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);
  var app = document.getElementById('bursar-app');
  var state = { tab: 'balances', session: '', programme: '', owing: true, rows: [], sessions: [], programmes: [], open: null, from: '', to: '', method: '' };

  var input = 'rounded border border-gray-300 px-3 py-2 text-sm focus:border-green-600 focus:outline-none';
  var btn = 'rounded bg-green-700 px-4 py-2 text-sm font-semibold text-white hover:bg-green-800 disabled:opacity-50';
  var btn2 = 'rounded border border-gray-300 bg-white px-3 py-1.5 text-sm text-gray-800 hover:border-green-600';
  var KIND = { Application: 'Application form', Acceptance: 'Acceptance fee', Tuition: 'School fees' };
  var METHOD = { paystack: 'Paystack', bank: 'Bank teller', pos: 'POS', cash: 'Cash' };
  var RULES = { none: 'Not held back', first_instalment: 'Held until the first instalment is paid', full: 'Held until fully paid' };
  var ACTIONS = { matric: 'Matric number', exams: 'Exams (CBT)', course_registration: 'Course registration (from phase 4)' };

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function naira(n) { return '\u20a6' + Number(n || 0).toLocaleString('en-NG', { maximumFractionDigits: 2 }); }
  function when(t) { return t ? new Date(t).toLocaleString('en-NG', { dateStyle: 'medium', timeStyle: 'short' }) : ''; }
  function today() { return new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' }); }
  function msg(e) {
    var m = (e && e.message) || String(e);
    if (/row-level security|permission denied/i.test(m)) return 'Your role can\u2019t do this.';
    if (/does not exist|schema cache/i.test(m)) return 'The fees tables aren\u2019t on the database yet.';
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
  function csv(name, head, rows) {
    var q = function (v) { v = v == null ? '' : String(v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    var text = [head].concat(rows).map(function (r) { return r.map(q).join(','); }).join('\n');
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['\ufeff' + text], { type: 'text/csv' }));
    a.download = name; a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
  }
  function options(list, value, empty) {
    return (empty ? '<option value="">' + esc(empty) + '</option>' : '') + list.map(function (x) {
      return '<option value="' + esc(x.id) + '"' + (x.id === value ? ' selected' : '') + '>' + esc(x.name) + '</option>';
    }).join('');
  }

  // ------------------------------------------------------------- balances
  async function renderBalances() {
    var panel = document.getElementById('panel');
    panel.innerHTML = '<form id="filters" class="mb-5 flex flex-wrap items-end gap-3">' +
      '<label class="text-sm">Session<br><select name="session" class="' + input + '">' + options(state.sessions, state.session, 'Every session') + '</select></label>' +
      '<label class="text-sm">Programme<br><select name="programme" class="' + input + '">' + options(state.programmes, state.programme, 'Every programme') + '</select></label>' +
      '<label class="flex items-center gap-2 text-sm"><input type="checkbox" name="owing"' + (state.owing ? ' checked' : '') + ' class="h-4 w-4"> Only bills with a balance</label>' +
      '<button class="' + btn2 + '">Show</button><button type="button" id="export" class="' + btn2 + '">Download CSV</button></form><div id="list"><p class="text-sm text-gray-600">Loading\u2026</p></div>';
    var f = document.getElementById('filters');
    f.onsubmit = function (e) { e.preventDefault(); state.session = f.elements.session.value; state.programme = f.elements.programme.value; state.owing = f.elements.owing.checked; renderBalances(); };
    var r = await rpc('fee_overview', { p_session: state.session || null, p_programme: state.programme || null, p_owing: state.owing });
    if (!r) { document.getElementById('list').innerHTML = ''; return; }
    state.rows = r.data || [];
    var tot = state.rows.reduce(function (a, b) { a.t += Number(b.total); a.p += Number(b.paid); a.b += Math.max(0, Number(b.balance)); return a; }, { t: 0, p: 0, b: 0 });
    document.getElementById('export').onclick = function () {
      csv('arrida-balances-' + today() + '.csv', ['Application no', 'Matric no', 'Name', 'Programme', 'Year', 'Stage', 'Bill', 'Session', 'Total', 'Paid', 'Balance', 'First instalment paid', 'Plan'],
        state.rows.map(function (x) { return [x.admission_no, x.matric_no, x.full_name, x.programme, x.level, x.status, x.label, x.session, x.total, x.paid, x.balance, x.first_paid ? 'Yes' : 'No', x.plan_note]; }));
    };
    var list = document.getElementById('list');
    if (!state.rows.length) { list.innerHTML = '<p class="rounded border border-gray-200 bg-white p-4 text-sm text-gray-600">No bills match.</p>'; return; }
    list.innerHTML = '<div class="mb-4 grid gap-3 sm:grid-cols-3">' +
      [['Billed', tot.t], ['Paid', tot.p], ['Still owed', tot.b]].map(function (c) { return '<div class="rounded border border-gray-200 bg-white p-4"><p class="text-xs uppercase tracking-wide text-gray-500">' + c[0] + '</p><p class="text-xl font-semibold">' + naira(c[1]) + '</p></div>'; }).join('') + '</div>' +
      '<div class="overflow-x-auto rounded border border-gray-200 bg-white"><table class="w-full text-left text-sm"><thead class="bg-gray-50 text-xs uppercase text-gray-500"><tr>' +
      '<th class="p-3">Student</th><th class="p-3">Bill</th><th class="p-3 text-right">Total</th><th class="p-3 text-right">Paid</th><th class="p-3 text-right">Balance</th><th class="p-3"></th></tr></thead><tbody>' +
      state.rows.map(function (x) {
        return '<tr class="border-t border-gray-100 align-top"><td class="p-3"><b>' + esc(x.full_name) + '</b><br><span class="text-xs text-gray-500">' + esc(x.matric_no || x.admission_no) + ' \u00b7 ' + esc(x.programme || '') + '</span></td>' +
          '<td class="p-3">' + esc(x.label) + '<br><span class="text-xs text-gray-500">' + esc(x.session || '') + (x.plan_note ? ' \u00b7 plan: ' + esc(x.plan_note) : '') + '</span></td>' +
          '<td class="p-3 text-right">' + naira(x.total) + '</td><td class="p-3 text-right">' + naira(x.paid) + '</td>' +
          '<td class="p-3 text-right font-semibold">' + naira(x.balance) + (Number(x.balance) > 0 && !x.first_paid ? '<br><span class="text-xs font-normal text-amber-700">first instalment not paid</span>' : '') + '</td>' +
          '<td class="p-3 text-right"><button class="' + btn2 + '" data-open="' + esc(x.invoice_id) + '">Change</button></td></tr>' +
          (state.open === x.invoice_id ? '<tr><td colspan="6" class="bg-gray-50 p-4">' + changeForms(x) + '</td></tr>' : '');
      }).join('') + '</tbody></table></div>';
    list.querySelectorAll('[data-open]').forEach(function (b) { b.onclick = function () { var id = b.getAttribute('data-open'); state.open = state.open === id ? null : id; renderBalances(); }; });
    wireChange();
  }
  function changeForms(x) {
    return '<div class="grid gap-4 md:grid-cols-2">' +
      '<form id="adjust" data-id="' + esc(x.invoice_id) + '" class="rounded border border-gray-200 bg-white p-4"><h3 class="font-semibold">Discount, waiver or extra charge</h3>' +
      '<p class="mb-2 text-xs text-gray-600">Use a minus sign to lower the bill, for example -5000. It is added to the bill as its own line, with your name and reason.</p>' +
      '<input name="desc" placeholder="What it is, e.g. Scholarship" class="' + input + ' mb-2 w-full" required>' +
      '<input name="amount" type="number" step="1" placeholder="Amount, e.g. -5000" class="' + input + ' mb-2 w-full" required>' +
      '<input name="reason" placeholder="Why, and who approved it" class="' + input + ' mb-3 w-full" required><button class="' + btn + '">Add to the bill</button></form>' +
      '<form id="plan" data-id="' + esc(x.invoice_id) + '" class="rounded border border-gray-200 bg-white p-4"><h3 class="font-semibold">Instalment plan for this student</h3>' +
      '<p class="mb-2 text-xs text-gray-600">Lets this student start with a smaller first payment than the fee\u2019s own rule. Now: first payment of ' + naira(x.min_first) + '. Leave the amount empty to remove a plan.</p>' +
      '<input name="min" type="number" min="1" step="1" placeholder="Smallest first payment" class="' + input + ' mb-2 w-full">' +
      '<input name="note" placeholder="Why the plan was given" value="' + esc(x.plan_note || '') + '" class="' + input + ' mb-3 w-full"><button class="' + btn + '">Save plan</button></form></div>';
  }
  function wireChange() {
    var a = document.getElementById('adjust');
    if (a) a.onsubmit = async function (e) {
      e.preventDefault();
      if (!(await rpc('adjust_bill', { p_invoice: a.getAttribute('data-id'), p_description: a.elements.desc.value.trim(), p_amount: Number(a.elements.amount.value), p_reason: a.elements.reason.value.trim() }))) return;
      flash('Added to the bill.'); renderBalances();
    };
    var p = document.getElementById('plan');
    if (p) p.onsubmit = async function (e) {
      e.preventDefault();
      var v = p.elements.min.value.trim();
      if (!(await rpc('set_instalment_plan', { p_invoice: p.getAttribute('data-id'), p_min_first: v ? Number(v) : null, p_note: p.elements.note.value.trim() || null }))) return;
      flash(v ? 'Plan saved.' : 'Plan removed.'); renderBalances();
    };
  }

  // ------------------------------------------------------------- record a payment
  function renderRecord() {
    var panel = document.getElementById('panel');
    panel.innerHTML = '<p class="mb-5 max-w-3xl text-sm text-gray-600">For money paid at the bank, by POS or in cash at the Bursary. Check the teller or slip before you save: a teller number can only be entered once, and a mistake is reversed, never deleted. Paystack payments are recorded by themselves.</p>' +
      '<form id="find" class="mb-5 flex flex-wrap items-end gap-3"><label class="text-sm">Application or matric number<br><input name="q" class="' + input + ' w-64" required placeholder="ACHSTS0007"></label><button class="' + btn2 + '">Find student</button></form><div id="rec"></div>';
    var f = document.getElementById('find');
    f.onsubmit = async function (e) {
      e.preventDefault();
      var q = f.elements.q.value.trim().toUpperCase().replace(/[^A-Z0-9\/-]/g, '');
      var s = await db.from('students').select('admission_no,first_name,last_name,matric_no,status').or('admission_no.eq.' + q + ',matric_no.eq.' + q).limit(1);
      var rec = document.getElementById('rec');
      if (s.error) return flash(msg(s.error), true);
      if (!s.data.length) { rec.innerHTML = '<p class="text-sm text-gray-700">No student with that number.</p>'; return; }
      var st = s.data[0];
      var qs = await Promise.all([db.rpc('fee_quote', { p_adm: st.admission_no, p_kind: 'Acceptance' }), db.rpc('fee_quote', { p_adm: st.admission_no, p_kind: 'Tuition' })]);
      var quotes = qs.map(function (x) { return x.data; }).filter(Boolean);
      var payable = quotes.filter(function (x) { return x.allowed; });
      rec.innerHTML = '<div class="rounded border border-gray-200 bg-white p-5"><p class="font-semibold">' + esc(st.first_name + ' ' + (st.last_name || '')) + ' <span class="font-normal text-gray-500">' + esc(st.matric_no || st.admission_no) + '</span></p>' +
        '<ul class="mt-2 space-y-1 text-sm">' + quotes.map(function (x) {
          return '<li>' + esc(x.label || '') + (x.session ? ' (' + esc(x.session) + ')' : '') + ': ' + (x.balance != null ? 'balance <b>' + naira(x.balance) + '</b>' + (x.allowed && x.instalments && !x.first_paid ? ', first payment at least ' + naira(x.min_payment) : '') : esc(x.reason || '')) + '</li>';
        }).join('') + '</ul>' +
        (payable.length ? '<form id="pay" class="mt-4 grid max-w-xl gap-3 sm:grid-cols-2">' +
          '<label class="text-sm">Fee<br><select name="kind" class="' + input + ' w-full">' + payable.map(function (x) { return '<option value="' + esc(x.kind) + '">' + esc(KIND[x.kind] || x.kind) + '</option>'; }).join('') + '</select></label>' +
          '<label class="text-sm">Amount paid (\u20a6)<br><input name="amount" type="number" min="1" step="1" required class="' + input + ' w-full"></label>' +
          '<label class="text-sm">How it was paid<br><select name="method" class="' + input + ' w-full"><option value="bank">Bank teller</option><option value="pos">POS</option><option value="cash">Cash</option></select></label>' +
          '<label class="text-sm">Teller or POS slip number<br><input name="ref" class="' + input + ' w-full"></label>' +
          '<label class="text-sm">Date paid<br><input name="day" type="date" max="' + today() + '" value="' + today() + '" class="' + input + ' w-full"></label>' +
          '<label class="text-sm">Note (optional)<br><input name="note" class="' + input + ' w-full"></label>' +
          '<div class="sm:col-span-2"><button class="' + btn + '">Record payment</button></div></form>'
          : '<p class="mt-3 text-sm text-gray-600">Nothing for this student can be paid at the moment.</p>') + '</div>';
      var p = document.getElementById('pay');
      if (p) p.onsubmit = async function (e2) {
        e2.preventDefault();
        var amount = Number(p.elements.amount.value), kind = p.elements.kind.value;
        if (!confirm('Record ' + naira(amount) + ' ' + (METHOD[p.elements.method.value] || '') + ' for ' + st.first_name + ', ' + (KIND[kind] || kind) + '?')) return;
        p.querySelector('button').disabled = true;
        var r = await rpc('record_payment', { p_adm: st.admission_no, p_kind: kind, p_amount: amount, p_method: p.elements.method.value,
          p_bank_ref: p.elements.ref.value.trim() || null, p_paid_on: p.elements.day.value || null, p_note: p.elements.note.value.trim() || null });
        p.querySelector('button').disabled = false;
        if (!r) return;
        flash('Recorded. Receipt ' + r.data.receipt_no + '.');
        rec.insertAdjacentHTML('beforeend', '<p class="mt-3"><button id="rcpt" class="' + btn2 + '">Download receipt ' + esc(r.data.receipt_no) + '</button></p>');
        document.getElementById('rcpt').onclick = function () { window.ArridaReceipt.download(db, r.data.reference).catch(function (er) { flash(er.message, true); }); };
        p.remove();
      };
    };
  }

  // ------------------------------------------------------------- register
  async function renderRegister() {
    var panel = document.getElementById('panel');
    panel.innerHTML = '<form id="rf" class="mb-5 flex flex-wrap items-end gap-3">' +
      '<label class="text-sm">From<br><input type="date" name="from" value="' + esc(state.from) + '" class="' + input + '"></label>' +
      '<label class="text-sm">To<br><input type="date" name="to" value="' + esc(state.to) + '" class="' + input + '"></label>' +
      '<label class="text-sm">How paid<br><select name="method" class="' + input + '"><option value="">Every way</option>' + Object.keys(METHOD).map(function (k) { return '<option value="' + k + '"' + (state.method === k ? ' selected' : '') + '>' + METHOD[k] + '</option>'; }).join('') + '</select></label>' +
      '<button class="' + btn2 + '">Show</button><button type="button" id="export" class="' + btn2 + '">Download CSV</button></form><div id="list"><p class="text-sm text-gray-600">Loading\u2026</p></div>';
    var f = document.getElementById('rf');
    f.onsubmit = function (e) { e.preventDefault(); state.from = f.elements.from.value; state.to = f.elements.to.value; state.method = f.elements.method.value; renderRegister(); };
    var r = await rpc('payment_register', { p_from: state.from || null, p_to: state.to || null, p_method: state.method || null });
    if (!r) { document.getElementById('list').innerHTML = ''; return; }
    var rows = r.data || [];
    document.getElementById('export').onclick = function () {
      csv('arrida-payments-' + today() + '.csv', ['Date', 'Receipt no', 'Reference', 'Application no', 'Name', 'Fee', 'Amount', 'How paid', 'Teller or slip', 'Status', 'Recorded by', 'Note', 'Reversal reason'],
        rows.map(function (x) { return [when(x.date), x.receipt_no, x.reference, x.admission_no, x.full_name, KIND[x.fee_type] || x.fee_type, x.amount, METHOD[x.method] || x.method, x.bank_ref, x.status, x.recorded_by, x.note, x.reversal_reason]; }));
    };
    var good = rows.filter(function (x) { return x.status === 'Success'; }).reduce(function (t, x) { return t + Number(x.amount); }, 0);
    var list = document.getElementById('list');
    if (!rows.length) { list.innerHTML = '<p class="rounded border border-gray-200 bg-white p-4 text-sm text-gray-600">No payments in this range.</p>'; return; }
    list.innerHTML = '<p class="mb-3 text-sm text-gray-700">' + rows.length + ' payments, ' + naira(good) + ' received (reversed payments not counted).</p>' +
      '<div class="overflow-x-auto rounded border border-gray-200 bg-white"><table class="w-full text-left text-sm"><thead class="bg-gray-50 text-xs uppercase text-gray-500"><tr>' +
      '<th class="p-3">Date</th><th class="p-3">Student</th><th class="p-3">Fee</th><th class="p-3">How</th><th class="p-3 text-right">Amount</th><th class="p-3"></th></tr></thead><tbody>' +
      rows.map(function (x, i) {
        var rev = x.status === 'Reversed';
        return '<tr class="border-t border-gray-100 align-top' + (rev ? ' text-gray-400' : '') + '"><td class="p-3 whitespace-nowrap">' + esc(when(x.date)) + '<br><span class="text-xs">' + esc(x.receipt_no || x.reference) + '</span></td>' +
          '<td class="p-3">' + esc(x.full_name) + '<br><span class="text-xs text-gray-500">' + esc(x.admission_no) + '</span></td>' +
          '<td class="p-3">' + esc(KIND[x.fee_type] || x.fee_type) + '</td>' +
          '<td class="p-3">' + esc(METHOD[x.method] || x.method || '') + (x.bank_ref ? '<br><span class="text-xs">' + esc(x.bank_ref) + '</span>' : '') + '<br><span class="text-xs text-gray-500">by ' + esc(x.recorded_by) + '</span></td>' +
          '<td class="p-3 text-right' + (rev ? ' line-through' : '') + '">' + naira(x.amount) + '</td>' +
          '<td class="p-3 text-right whitespace-nowrap">' + (rev ? '<span class="text-xs text-red-700">Reversed: ' + esc(x.reversal_reason) + '</span>' :
            (x.receipt_no ? '<button class="' + btn2 + '" data-rcpt="' + i + '">Receipt</button> ' : '') + (x.status === 'Success' ? '<button class="' + btn2 + '" data-rev="' + i + '">Reverse</button>' : '')) + '</td></tr>';
      }).join('') + '</tbody></table></div>';
    list.querySelectorAll('[data-rcpt]').forEach(function (b) {
      b.onclick = function () { window.ArridaReceipt.download(db, rows[+b.getAttribute('data-rcpt')].reference).catch(function (e) { flash(e.message, true); }); };
    });
    list.querySelectorAll('[data-rev]').forEach(function (b) {
      b.onclick = async function () {
        var x = rows[+b.getAttribute('data-rev')];
        var why = prompt('Reverse ' + naira(x.amount) + ' for ' + x.full_name + '? The payment stays in the register marked reversed, and the balance goes back up. Write the reason:');
        if (why == null) return;
        if (!(await rpc('reverse_payment', { p_ref: x.reference, p_reason: why.trim() }))) return;
        flash('Reversed.'); renderRegister();
      };
    });
  }

  // ------------------------------------------------------------- rules
  async function renderRules() {
    var panel = document.getElementById('panel');
    var r = await db.from('college_settings').select('*').in('key', ['fee_rules', 'fee_min_instalment', 'receipt_note']);
    if (r.error) { panel.innerHTML = '<p class="text-sm text-red-700">' + esc(msg(r.error)) + '</p>'; return; }
    var s = {}; r.data.forEach(function (x) { s[x.key] = x.value; });
    var rules = s.fee_rules || {};
    panel.innerHTML = '<p class="mb-5 max-w-3xl text-sm text-gray-600">These are the school\u2019s own decisions, so please confirm them with the management. They decide what a student with an unpaid school-fees balance for the current session can\u2019t do yet. Every change is logged with your name.</p>' +
      '<form id="rules" class="max-w-2xl space-y-4 rounded border border-gray-200 bg-white p-5">' +
      Object.keys(ACTIONS).map(function (k) {
        return '<label class="block text-sm"><span class="font-medium text-gray-900">' + ACTIONS[k] + '</span><br><select name="' + k + '" class="' + input + ' mt-1 w-full max-w-md">' +
          Object.keys(RULES).map(function (v) { return '<option value="' + v + '"' + ((rules[k] || 'none') === v ? ' selected' : '') + '>' + RULES[v] + '</option>'; }).join('') + '</select></label>';
      }).join('') +
      '<label class="block text-sm"><span class="font-medium text-gray-900">Smallest later instalment (\u20a6)</span><br><span class="text-xs text-gray-600">After the first instalment, each further payment must be at least this much (or the whole balance, if less).</span><br><input name="step" type="number" min="1" step="1" value="' + esc(s.fee_min_instalment) + '" class="' + input + ' mt-1 w-40"></label>' +
      '<label class="block text-sm"><span class="font-medium text-gray-900">Note printed on receipts</span><br><textarea name="note" rows="2" class="' + input + ' mt-1 w-full">' + esc(s.receipt_note || '') + '</textarea></label>' +
      '<button class="' + btn + '">Save rules</button></form>';
    var f = document.getElementById('rules');
    f.onsubmit = async function (e) {
      e.preventDefault();
      var nr = {}; Object.keys(ACTIONS).forEach(function (k) { nr[k] = f.elements[k].value; });
      var step = Number(f.elements.step.value);
      if (!(step > 0)) return flash('Enter the smallest later instalment.', true);
      var ups = await Promise.all([
        db.from('college_settings').update({ value: nr }).eq('key', 'fee_rules').select(),
        db.from('college_settings').update({ value: step }).eq('key', 'fee_min_instalment').select(),
        db.from('college_settings').update({ value: f.elements.note.value.trim() }).eq('key', 'receipt_note').select()
      ]);
      var bad = ups.find(function (u) { return u.error || !u.data.length; });
      if (bad) return flash(bad.error ? msg(bad.error) : 'Your role can\u2019t change these rules.', true);
      flash('Rules saved.'); renderRules();
    };
  }

  // ------------------------------------------------------------- bill a session
  function renderBill() {
    var panel = document.getElementById('panel');
    var cur = state.sessions.find(function (x) { return x.is_current; });
    panel.innerHTML = '<p class="mb-5 max-w-3xl text-sm text-gray-600">Students get their bills by themselves when they reach each stage or open their Payments page. Use this at the start of a session so every student who pays school fees has a bill straight away, and the balances list is complete. Bills come from the fee items on the <a class="text-green-700 underline" href="staff_setup.html">College setup</a> page, so check those first. Students who already have a bill keep it.</p>' +
      '<form id="bill" class="flex flex-wrap items-end gap-3"><label class="text-sm">Session<br><select name="session" class="' + input + '">' + options(state.sessions, cur && cur.id) + '</select></label><button class="' + btn + '">Make the bills</button></form>';
    var f = document.getElementById('bill');
    f.onsubmit = async function (e) {
      e.preventDefault();
      var name = f.elements.session.options[f.elements.session.selectedIndex].text;
      if (!confirm('Make school-fees bills for ' + name + ' for every student who doesn\u2019t have one?')) return;
      var r = await rpc('bill_session', { p_session: f.elements.session.value });
      if (r) flash(r.data + ' new bills made for ' + name + '.');
    };
  }

  // ------------------------------------------------------------- page
  var TABS = { balances: 'Balances', record: 'Record a payment', register: 'Payment register', rules: 'Rules', bill: 'Bill a session' };
  function render() {
    app.innerHTML = '<nav class="mb-6 flex flex-wrap gap-2" aria-label="Bursary sections">' + Object.keys(TABS).map(function (t) {
      return '<button data-tab="' + t + '" class="rounded px-3 py-2 text-sm ' + (state.tab === t ? 'bg-green-800 text-white' : 'border border-gray-200 bg-white text-gray-800 hover:border-green-600') + '">' + TABS[t] + '</button>';
    }).join('') + '<a href="staff_setup.html#fees" class="rounded border border-gray-200 bg-white px-3 py-2 text-sm text-gray-800 hover:border-green-600">Fee items</a></nav>' +
      '<div id="flash" hidden></div><h2 class="mb-4 font-serif text-2xl text-gray-900">' + TABS[state.tab] + '</h2><div id="panel"></div>';
    app.querySelectorAll('[data-tab]').forEach(function (b) { b.onclick = function () { state.tab = b.getAttribute('data-tab'); state.open = null; history.replaceState(null, '', '#' + state.tab); render(); }; });
    ({ balances: renderBalances, record: renderRecord, register: renderRegister, rules: renderRules, bill: renderBill })[state.tab]();
  }

  async function start() {
    var s = await db.auth.getSession();
    var user = s.data && s.data.session && s.data.session.user;
    if (!user) { app.innerHTML = '<p class="text-gray-700">Please <a class="text-green-700 underline" href="admin_portal.html">sign in to the staff portal</a> first.</p>'; return; }
    // If another account signs in or out on this browser, start again as that account.
    if (db.auth.onAuthStateChange) db.auth.onAuthStateChange(function (e, ss) { var id = ss && ss.user ? ss.user.id : null; if (e !== 'INITIAL_SESSION' && id !== user.id) location.reload(); });
    var bur = await db.rpc('has_role', { want: 'bursar' });
    if (bur.error) { app.innerHTML = '<p class="text-gray-700">The college tables aren\u2019t on the database yet.</p>'; return; }
    if (!bur.data) { app.innerHTML = '<p class="text-gray-700">The Bursary page is for the bursar and admins.</p>'; return; }
    var t = await db.from('bill_balances').select('id').limit(1);
    if (t.error) { app.innerHTML = '<p class="text-gray-700">The fees tables aren\u2019t on the database yet. Once they are added, this page will work.</p>'; return; }
    document.getElementById('who').textContent = user.email || '';
    var r = await Promise.all([db.from('programmes').select('id,name').order('sort_order'), db.from('academic_sessions').select('id,name,is_current').order('name', { ascending: false })]);
    state.programmes = r[0].data || []; state.sessions = r[1].data || [];
    var h = location.hash.replace('#', ''); if (TABS[h]) state.tab = h;
    render();
  }
  start();
})();

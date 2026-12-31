// The student's Payments page: every bill with what it is made of, what has
// been paid and the balance, paying online in one go or in instalments where
// the bursar allows it, payment history with PDF receipts, and anything a
// balance is holding back (matric number, exams).
// If the fees tables aren't on the database yet, render() returns false and
// the dashboard shows its older payments page instead.
(function () {
  var box = 'bg-white rounded-xl border border-gray-200 p-6';
  var btn = 'rounded-lg bg-green-700 px-5 py-2.5 text-sm font-bold text-white hover:bg-green-800 disabled:opacity-50';
  var btn2 = 'rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-semibold text-gray-800 hover:border-green-600';
  var field = 'rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-green-600 focus:outline-none';
  var METHOD = { paystack: 'Paystack', bank: 'Bank', pos: 'POS', cash: 'Cash' };

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function naira(n) { return '\u20a6' + Number(n || 0).toLocaleString('en-NG', { maximumFractionDigits: 2 }); }
  function day(t) { return t ? new Date(t).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric' }) : ''; }
  function missing(err) { return err && /does not exist|Could not find|schema cache|PGRST202/i.test(err.message || err.code || ''); }

  // Opens a small box to choose how much to pay, then Paystack.
  async function pay(kind, ctx) {
    var db = ctx.db, st = ctx.student;
    var q = await db.rpc('fee_quote', { p_adm: st.admNo, p_kind: kind });
    if (q.error) return ctx.say('Payment not started', q.error.message, false);
    q = q.data;
    if (!q.allowed) return ctx.say('Nothing to pay right now', q.reason || 'This bill can\u2019t be paid now.', false);
    var lo = Number(q.min_payment), hi = Number(q.max_payment);
    var choose = q.instalments && lo < hi;

    var wrap = document.createElement('div');
    wrap.className = 'fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4';
    wrap.innerHTML = '<div class="w-full max-w-md rounded-xl bg-white p-6 shadow-xl" role="dialog" aria-modal="true" aria-labelledby="pay-title">' +
      '<h3 id="pay-title" class="text-lg font-bold text-gray-900">' + esc(q.label || kind) + (q.session ? ' <span class="font-normal text-gray-500">' + esc(q.session) + '</span>' : '') + '</h3>' +
      '<dl class="mt-3 grid grid-cols-3 gap-2 text-sm"><div><dt class="text-gray-500">Bill</dt><dd class="font-semibold">' + naira(q.total) + '</dd></div>' +
      '<div><dt class="text-gray-500">Paid</dt><dd class="font-semibold">' + naira(q.paid) + '</dd></div>' +
      '<div><dt class="text-gray-500">Balance</dt><dd class="font-semibold">' + naira(q.balance) + '</dd></div></dl>' +
      (choose
        ? '<label class="mt-4 block text-sm font-semibold text-gray-800" for="pay-amount">Amount to pay now</label>' +
          '<input id="pay-amount" type="number" inputmode="numeric" min="' + lo + '" max="' + hi + '" step="1" value="' + hi + '" class="mt-1 w-full ' + field + '">' +
          '<p class="mt-1 text-xs text-gray-500">' + (q.first_paid ? 'At least ' + naira(lo) + ', up to the balance.' : 'Your first payment must be at least ' + naira(lo) + '. You can pay the rest later.') + '</p>'
        : '<p class="mt-4 text-sm text-gray-700">You\u2019ll pay <b>' + naira(hi) + '</b>.</p>') +
      '<p id="pay-err" class="mt-2 hidden text-sm text-red-700"></p>' +
      '<div class="mt-5 flex justify-end gap-3"><button type="button" id="pay-cancel" class="' + btn2 + ' !text-sm !px-4 !py-2">Cancel</button>' +
      '<button type="button" id="pay-go" class="' + btn + '">Pay with Paystack</button></div></div>';
    document.body.appendChild(wrap);
    function close() { wrap.remove(); }
    wrap.querySelector('#pay-cancel').onclick = close;
    wrap.addEventListener('click', function (e) { if (e.target === wrap) close(); });
    wrap.querySelector('#pay-go').onclick = function () {
      var amount = choose ? Math.round(Number(wrap.querySelector('#pay-amount').value)) : hi;
      var err = wrap.querySelector('#pay-err');
      if (!(amount >= lo && amount <= hi)) {
        err.textContent = 'Enter an amount between ' + naira(lo) + ' and ' + naira(hi) + '.';
        err.classList.remove('hidden'); return;
      }
      if (!window.PaystackPop) {
        err.textContent = 'The payment window couldn\u2019t load. Check your internet connection, turn off any ad blocker for this site, then try again.';
        err.classList.remove('hidden'); return;
      }
      close();
      var handler = window.PaystackPop.setup({
        key: window.ARRIDA.PAYSTACK_PUBLIC_KEY,
        email: st.email,
        amount: amount * 100,
        currency: 'NGN',
        // The admission number and bill travel with the payment, so Paystack's
        // notice can record it even if this page closes.
        metadata: { fee_type: kind, admission_no: st.admNo, invoice_id: q.invoice_id },
        callback: function (res) {
          if (ctx.busy) ctx.busy(true, 'Confirming your payment...');
          db.functions.invoke('paystack-verify', { body: { reference: res.reference, feeType: kind } }).then(function (r) {
            if (ctx.busy) ctx.busy(false);
            if (r.error || (r.data && r.data.error)) {
              ctx.say('Payment not confirmed yet', 'Keep your Paystack receipt (reference ' + res.reference + '). If it doesn\u2019t show here within a few minutes, contact the Bursary with that reference.', false);
            } else {
              ctx.say('Payment confirmed', 'Thank you. ' + naira(amount) + ' is recorded' + (r.data && r.data.receipt_no ? ', receipt ' + r.data.receipt_no : '') + '.');
            }
            if (ctx.done) ctx.done();
          });
        }
      });
      handler.openIframe();
    };
  }

  function billCard(b, quote) {
    var lines = (b.lines || []).map(function (l) {
      return '<tr><td class="py-1.5 pr-4 text-gray-700">' + esc(l.description) + '</td><td class="py-1.5 text-right ' + (Number(l.amount) < 0 ? 'text-green-700' : 'text-gray-900') + '">' + naira(l.amount) + '</td></tr>';
    }).join('');
    var pct = Number(b.total) > 0 ? Math.min(100, Math.round(100 * Number(b.paid) / Number(b.total))) : 100;
    var owing = Number(b.balance) > 0;
    var canPay = owing && (b.kind === 'Acceptance' || b.kind === 'Tuition');
    var action = '';
    if (canPay && quote && quote.allowed && quote.invoice_id === b.id) {
      action = '<button class="' + btn + '" data-pay="' + esc(b.kind) + '">' + (quote.instalments && Number(quote.min_payment) < Number(quote.max_payment) ? 'Pay all or part' : 'Pay ' + naira(b.balance)) + '</button>';
    } else if (canPay && quote && !quote.allowed && (!quote.invoice_id || quote.invoice_id === b.id)) {
      action = '<p class="text-sm text-gray-600">' + esc(quote.reason || '') + '</p>';
    } else if (canPay) {
      action = '<p class="text-sm text-gray-600">To pay this bill, contact the Bursary.</p>';
    }
    var plan = b.instalments && owing
      ? '<p class="mt-3 text-sm text-gray-600">' + (Number(b.paid) >= Number(b.min_first) ? 'You can pay the rest in parts.' : 'You can pay in parts. The first payment is at least ' + naira(b.min_first) + '.') + (b.plan_note ? ' ' + esc(b.plan_note) : '') + '</p>'
      : '';
    return '<section class="' + box + '"><div class="flex flex-wrap items-start justify-between gap-3"><div>' +
      '<h3 class="text-base font-bold text-gray-900">' + esc(b.label) + '</h3><p class="text-sm text-gray-500">' + esc(b.session || '') + '</p></div>' +
      '<span class="rounded-full px-3 py-1 text-xs font-bold ' + (owing ? (Number(b.paid) > 0 ? 'bg-amber-100 text-amber-800' : 'bg-gray-100 text-gray-700') : 'bg-green-100 text-green-800') + '">' +
      (owing ? (Number(b.paid) > 0 ? 'Part paid' : 'Not paid') : 'Paid') + '</span></div>' +
      (lines ? '<table class="mt-4 w-full text-sm">' + lines + '</table>' : '') +
      '<div class="mt-4 h-2 overflow-hidden rounded-full bg-gray-100"><div class="h-full bg-green-700" style="width:' + pct + '%"></div></div>' +
      '<dl class="mt-3 grid grid-cols-3 gap-2 text-sm"><div><dt class="text-gray-500">Total</dt><dd class="font-semibold">' + naira(b.total) + '</dd></div>' +
      '<div><dt class="text-gray-500">Paid</dt><dd class="font-semibold">' + naira(b.paid) + '</dd></div>' +
      '<div><dt class="text-gray-500">Balance</dt><dd class="font-bold ' + (owing ? 'text-gray-900' : 'text-green-700') + '">' + naira(b.balance) + '</dd></div></dl>' +
      plan + (action ? '<div class="mt-4">' + action + '</div>' : '') + '</section>';
  }

  async function render(content, ctx) {
    var r = await ctx.db.rpc('my_fees');
    if (r.error) {
      if (missing(r.error)) return false;
      content.innerHTML = '<div class="' + box + ' text-sm text-red-700">We couldn\u2019t load your fees: ' + esc(r.error.message) + '</div>';
      return true;
    }
    var d = r.data || {};
    var bills = d.bills || [], pays = d.payments || [], blocks = d.blocks || {};
    var owing = bills.reduce(function (t, b) { return t + Math.max(0, Number(b.balance)); }, 0);
    var held = [];
    if (blocks.matric && blocks.matric.allowed === false) held.push(['Matric number', blocks.matric.reason]);
    if (blocks.exams && blocks.exams.allowed === false) held.push(['Exams', blocks.exams.reason]);

    var quoteFor = { Acceptance: d.acceptance, Tuition: d.tuition };
    var html = '<div class="mx-auto max-w-4xl space-y-6">' +
      '<div class="flex flex-wrap items-end justify-between gap-4"><div><h2 class="text-xl font-bold text-gray-900">Fees and payments</h2>' +
      '<p class="text-sm text-gray-500">Bills from the Bursary, what you\u2019ve paid, and your receipts.</p></div>' +
      '<div class="text-right"><p class="text-xs font-bold uppercase tracking-wide text-gray-500">You owe</p><p class="text-2xl font-bold ' + (owing > 0 ? 'text-gray-900' : 'text-green-700') + '">' + naira(owing) + '</p></div></div>';
    if (held.length) {
      html += '<section class="rounded-xl border border-amber-300 bg-amber-50 p-5"><h3 class="font-bold text-amber-900">Held until a payment is made</h3><ul class="mt-2 space-y-1 text-sm text-amber-900">' +
        held.map(function (h) { return '<li><b>' + esc(h[0]) + ':</b> ' + esc(h[1]) + '</li>'; }).join('') + '</ul></section>';
    }
    if (!bills.length) {
      html += '<section class="' + box + ' text-sm text-gray-600">You have no bills yet. Your acceptance fee bill appears here when you\u2019re offered admission.</section>';
    } else {
      html += '<div class="grid gap-6 md:grid-cols-2">' + bills.filter(function (b) { return Number(b.balance) > 0; }).concat(bills.filter(function (b) { return Number(b.balance) <= 0; }))
        .map(function (b) { return billCard(b, quoteFor[b.kind]); }).join('') + '</div>';
    }
    html += '<section class="' + box + '"><h3 class="text-base font-bold text-gray-900">Payment history</h3>';
    if (!pays.length) html += '<p class="mt-2 text-sm text-gray-600">No payments yet.</p>';
    else {
      html += '<div class="mt-3 overflow-x-auto"><table class="w-full text-left text-sm"><thead class="text-xs uppercase text-gray-500"><tr>' +
        '<th class="py-2 pr-3">Date</th><th class="py-2 pr-3">For</th><th class="py-2 pr-3">How</th><th class="py-2 pr-3 text-right">Amount</th><th class="py-2"></th></tr></thead><tbody>' +
        pays.map(function (p) {
          var rev = p.status === 'Reversed';
          return '<tr class="border-t border-gray-100' + (rev ? ' text-gray-400 line-through' : '') + '"><td class="py-2 pr-3 whitespace-nowrap">' + esc(day(p.date)) + '</td>' +
            '<td class="py-2 pr-3">' + esc(p.fee_type === 'Tuition' ? 'School fees' : p.fee_type === 'Acceptance' ? 'Acceptance fee' : p.fee_type === 'Application' ? 'Application form' : p.fee_type) + '</td>' +
            '<td class="py-2 pr-3">' + esc(METHOD[p.method] || p.method || '') + '</td><td class="py-2 pr-3 text-right">' + naira(p.amount) + '</td>' +
            '<td class="py-2 text-right no-underline">' + (rev ? '<span class="text-xs font-semibold text-red-700" style="text-decoration:none">Reversed</span>' :
              p.receipt_no ? '<button class="' + btn2 + '" data-receipt="' + esc(p.reference) + '">Receipt</button>' : '') + '</td></tr>';
        }).join('') + '</tbody></table></div>';
    }
    html += '</section></div>';
    content.innerHTML = html;

    content.querySelectorAll('[data-pay]').forEach(function (b) { b.onclick = function () { pay(b.getAttribute('data-pay'), ctx); }; });
    content.querySelectorAll('[data-receipt]').forEach(function (b) {
      b.onclick = function () {
        b.disabled = true; b.textContent = 'Preparing...';
        window.ArridaReceipt.download(ctx.db, b.getAttribute('data-receipt'))
          .catch(function (e) { ctx.say('Receipt not ready', e.message, false); })
          .then(function () { b.disabled = false; b.textContent = 'Receipt'; });
      };
    });
    return true;
  }

  window.ArridaFees = { render: render, pay: pay };
})();

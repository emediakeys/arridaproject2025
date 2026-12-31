// Public check for admission letters, ID cards and payment receipts. Shows
// only the name, programme, session and stage the college holds for that
// code, or for a receipt its number, fee, amount and whether it still stands.
// Receipt codes start with R; letter and ID codes never do.
(function () {
  var cfg = window.ARRIDA;
  var db = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);
  var form = document.getElementById('verify-form'), input = document.getElementById('code'), out = document.getElementById('verify-result');
  var STAGES = { admitted: 'Offered admission', accepted: 'Admitted (offer accepted)', cleared: 'Admitted and cleared', matriculated: 'Current student' };
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }

  async function check(code) {
    code = String(code || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (code.length < 6) { out.innerHTML = '<div class="verify-card bad"><p>Please type the full code printed under the QR code.</p></div>'; return; }
    out.innerHTML = '<p>Checking\u2026</p>';
    if (code.charAt(0) === 'R') return checkReceipt(code);
    var r = await db.rpc('verify_student', { p_code: code });
    if (r.error) { out.innerHTML = '<div class="verify-card bad"><p>The check isn\u2019t working right now. Please try again later, or contact the college.</p></div>'; return; }
    var d = r.data || {};
    if (!d.found) {
      out.innerHTML = '<div class="verify-card bad"><h2>No match</h2><p>The college has no admitted student with the code ' + esc(code) + '. Check the code and try again. If it still doesn\u2019t match, the document may not be genuine, so please contact the college.</p></div>';
      return;
    }
    out.innerHTML = '<div class="verify-card"><h2>This is a genuine ARRIDA record</h2><dl>' +
      '<dt>Name</dt><dd>' + esc(d.name) + '</dd>' +
      '<dt>Programme</dt><dd>' + esc(d.programme) + '</dd>' +
      (d.session ? '<dt>Session</dt><dd>' + esc(d.session) + '</dd>' : '') +
      '<dt>Status</dt><dd>' + esc(STAGES[d.status] || d.status) + '</dd>' +
      (d.matric_no ? '<dt>Matric number</dt><dd>' + esc(d.matric_no) + '</dd>' : '') +
      '</dl><p style="margin-top:12px">Make sure the name matches the person showing you the document.</p></div>';
  }

  async function checkReceipt(code) {
    var r = await db.rpc('verify_receipt', { p_code: code });
    if (r.error) { out.innerHTML = '<div class="verify-card bad"><p>The check isn\u2019t working right now. Please try again later, or contact the college.</p></div>'; return; }
    var d = r.data || {};
    if (!d.found) {
      out.innerHTML = '<div class="verify-card bad"><h2>No match</h2><p>The college has no receipt with the code ' + esc(code) + '. Check the code and try again. If it still doesn\u2019t match, the receipt may not be genuine, so please contact the Bursary.</p></div>';
      return;
    }
    var ok = d.status === 'valid';
    out.innerHTML = '<div class="verify-card' + (ok ? '' : ' bad') + '"><h2>' + (ok ? 'This is a genuine ARRIDA receipt' : 'This receipt is no longer valid') + '</h2><dl>' +
      '<dt>Receipt number</dt><dd>' + esc(d.receipt_no) + '</dd>' +
      '<dt>Paid by</dt><dd>' + esc(d.name) + '</dd>' +
      '<dt>For</dt><dd>' + esc(d.fee) + (d.session ? ', ' + esc(d.session) : '') + '</dd>' +
      '<dt>Amount</dt><dd>\u20a6' + esc(Number(d.amount || 0).toLocaleString('en-NG')) + '</dd>' +
      '<dt>Date</dt><dd>' + esc(d.date ? new Date(d.date).toLocaleDateString('en-NG', { day: 'numeric', month: 'long', year: 'numeric' }) : '') + '</dd>' +
      '</dl><p style="margin-top:12px">' + (ok ? 'Make sure the amount and name match the receipt you were shown.' : 'The Bursary reversed this payment, so the receipt doesn\u2019t count. Please contact the Bursary.') + '</p></div>';
  }

  form.addEventListener('submit', function (e) { e.preventDefault(); check(input.value); });
  var start = new URLSearchParams(location.search).get('code');
  if (start) { input.value = start.toUpperCase(); check(start); }
})();

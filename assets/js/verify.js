// Public check for admission letters, ID cards, payment receipts,
// certificates and transcripts. Shows only what the college holds for that
// code: for a letter the name, programme and stage; for a receipt its number,
// fee and amount; for a certificate the award and class; for a transcript
// the summary to match against the paper. Receipt codes start with R,
// transcript codes with T, and certificate codes are 12 characters starting
// with C; letter and ID codes are 10.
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
    if (code.charAt(0) === 'T') return checkTranscript(code);
    if (code.charAt(0) === 'C' && code.length === 12) return checkCertificate(code);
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

  function fail(what, office) { return '<div class="verify-card bad"><h2>No match</h2><p>The college issued no ' + what + ' with that code. Check the code and try again. If it still doesn\u2019t match, the document may not be genuine, so please contact the ' + office + '.</p></div>'; }
  function broken() { return '<div class="verify-card bad"><p>The check isn\u2019t working right now. Please try again later, or contact the college.</p></div>'; }
  function longDay(t) { return t ? new Date(t).toLocaleDateString('en-NG', { day: 'numeric', month: 'long', year: 'numeric' }) : ''; }

  async function checkCertificate(code) {
    var r = await db.rpc('verify_certificate', { p_code: code });
    if (r.error) { out.innerHTML = broken(); return; }
    var d = r.data || {};
    if (!d.found) { out.innerHTML = fail('certificate', 'Registry'); return; }
    var ok = d.status === 'valid';
    out.innerHTML = '<div class="verify-card' + (ok ? '' : ' bad') + '"><h2>' + (ok ? 'This is a genuine ARRIDA certificate' : 'This certificate has been revoked') + '</h2><dl>' +
      '<dt>Name</dt><dd>' + esc(d.name) + '</dd>' +
      '<dt>Certificate number</dt><dd>' + esc(d.certificate_no) + '</dd>' +
      '<dt>Award</dt><dd>' + esc(d.award || d.programme) + (d.award ? ', ' + esc(d.programme) : '') + '</dd>' +
      '<dt>Class</dt><dd>' + esc(d.final_class) + '</dd>' +
      '<dt>Graduated</dt><dd>' + esc(longDay(d.graduation_date)) + '</dd>' +
      '</dl><p style="margin-top:12px">' + (ok ? 'Make sure the name, number and class match the certificate you were shown.' : 'The college no longer recognises this certificate. Please contact the Registry.') + '</p></div>';
  }

  async function checkTranscript(code) {
    var r = await db.rpc('verify_transcript', { p_code: code });
    if (r.error) { out.innerHTML = broken(); return; }
    var d = r.data || {};
    if (!d.found) { out.innerHTML = fail('transcript', 'Registry'); return; }
    out.innerHTML = '<div class="verify-card"><h2>This is a genuine ARRIDA ' + (d.kind === 'statement' ? 'statement of result' : 'transcript') + '</h2><dl>' +
      '<dt>Name</dt><dd>' + esc(d.name) + '</dd>' +
      (d.matric_no ? '<dt>Matric number</dt><dd>' + esc(d.matric_no) + '</dd>' : '') +
      '<dt>Programme</dt><dd>' + esc(d.programme) + '</dd>' +
      '<dt>Issued</dt><dd>' + esc(longDay(d.issued_at)) + '</dd>' +
      '<dt>Issued to</dt><dd>' + esc(d.sent_to) + '</dd>' +
      '<dt>Semesters</dt><dd>' + esc(d.semesters) + '</dd>' +
      (d.cgpa ? '<dt>Cumulative GPA</dt><dd>' + esc(Number(d.cgpa).toFixed(2)) + '</dd>' : '') +
      (d.final_class ? '<dt>Class</dt><dd>' + esc(d.final_class) + '</dd>' : '') +
      '</dl><p style="margin-top:12px">Make sure the name, GPA and number of semesters match the paper you received.</p></div>';
  }

  form.addEventListener('submit', function (e) { e.preventDefault(); check(input.value); });
  var start = new URLSearchParams(location.search).get('code');
  if (start) { input.value = start.toUpperCase(); check(start); }
})();

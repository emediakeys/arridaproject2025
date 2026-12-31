// Public check for admission letters and ID cards. Shows only the name,
// programme, session and stage the college holds for that code.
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

  form.addEventListener('submit', function (e) { e.preventDefault(); check(input.value); });
  var start = new URLSearchParams(location.search).get('code');
  if (start) { input.value = start.toUpperCase(); check(start); }
})();

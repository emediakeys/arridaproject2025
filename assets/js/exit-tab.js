// Student portal: final clearance, transcripts, certificate, board exams and,
// for graduates, alumni details. Returns false when these tables aren't on
// the database yet, so the portal can show a simple note instead.
(function () {
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function day(t) { return t ? new Date(t).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric' }) : ''; }
  function missing(e) { return e && (/does not exist|schema cache|Could not find the function/i.test(e.message || '') || e.code === 'PGRST202' || e.code === '42883'); }
  function naira(n) { return '\u20a6' + Number(n || 0).toLocaleString('en-NG'); }
  var input = 'form-input w-full', btn = 'rounded bg-green-700 px-4 py-2 text-sm font-semibold text-white hover:bg-green-800 disabled:opacity-50';
  var btn2 = 'rounded border border-gray-300 bg-white px-3 py-1.5 text-sm text-gray-800 hover:border-green-600';
  var CST = { pending: ['Waiting', 'text-amber-800'], cleared: ['Cleared', 'text-green-800'], blocked: ['Held', 'text-red-700'] };
  var TST = { requested: 'Waiting for the Registry', issued: 'Issued', rejected: 'Turned down', cancelled: 'Cancelled' };
  var RES = { registered: 'Registered', passed: 'Passed', failed: 'Failed', absent: 'Absent' };

  async function graduation(content, ctx) {
    var c = await ctx.db.rpc('my_clearance');
    if (c.error && missing(c.error)) return false;
    if (c.error) { content.innerHTML = '<div class="card p-6 text-gray-700">' + esc(c.error.message) + '</div>'; return true; }
    var r = await Promise.all([ctx.db.rpc('my_certificate'), ctx.db.rpc('my_transcript_requests'), ctx.db.rpc('my_board_exams'), ctx.db.rpc('my_alumni_details')]);
    draw(content, ctx, c.data, r[0].data, r[1].data || [], r[2].data || [], r[3].data);
    return true;
  }

  function card(title, body) { return '<section class="mb-6 rounded-xl border border-gray-200 bg-white p-6"><h3 class="mb-3 font-serif text-lg text-gray-900">' + title + '</h3>' + body + '</section>'; }

  function draw(content, ctx, clr, cert, reqs, board, alum) {
    var grad = clr.status === 'graduated', html = '';
    if (cert) {
      html += card('Your certificate', '<dl class="grid grid-cols-2 gap-x-6 gap-y-2 text-sm md:grid-cols-4">' +
        '<div><dt class="text-gray-500">Certificate no.</dt><dd class="font-medium">' + esc(cert.certificate_no) + '</dd></div>' +
        '<div><dt class="text-gray-500">Class</dt><dd class="font-medium">' + esc(cert.final_class) + '</dd></div>' +
        '<div><dt class="text-gray-500">CGPA</dt><dd class="font-medium">' + esc(Number(cert.cgpa).toFixed(2)) + '</dd></div>' +
        '<div><dt class="text-gray-500">Graduated</dt><dd class="font-medium">' + esc(day(cert.graduation_date)) + '</dd></div></dl>' +
        '<p class="mt-3 text-sm text-gray-600">' + (cert.collected_at ? 'Collected on ' + esc(day(cert.collected_at)) + '.' : 'Collect it from the Registry with a photo ID.') +
        ' An employer can check it with the code <b>' + esc(cert.verify_code) + '</b> at <a class="text-green-800 underline" href="verify.html?code=' + esc(cert.verify_code) + '">the college check page</a>.</p>');
    }
    if (!grad) {
      var items = clr.items || [];
      var body = !clr.final_year_done ? '<p class="text-sm text-gray-600">Final clearance opens once the academic board confirms that you have finished your final year. Each office (your department, the library, the bursary, postings and the registry) then clears you.</p>'
        : !items.length ? '<p class="mb-3 text-sm text-gray-600">The academic board has confirmed that you finished your final year. Start clearance, and each office will clear you or tell you what to settle.</p><button id="open" class="' + btn + '">Start final clearance</button>'
        : '<ul class="divide-y divide-gray-100 text-sm">' + items.map(function (i) {
            return '<li class="flex flex-wrap justify-between gap-2 py-2"><span>' + esc(i.office) + '</span><span class="' + CST[i.status][1] + '">' + CST[i.status][0] + (i.signed_at ? ', ' + esc(day(i.signed_at)) : '') + '</span>' +
              (i.note ? '<span class="w-full text-xs text-red-700">' + esc(i.note) + '</span>' : '') + '</li>'; }).join('') + '</ul>' +
          (items.every(function (i) { return i.status === 'cleared'; }) ? '<p class="mt-3 text-sm text-green-800">Every office has cleared you. The Registry puts you on the graduation list for the academic board.</p>' : '');
      html += card('Final clearance', body);
    }
    html += card('Transcripts', (reqs.length ? '<ul class="mb-4 divide-y divide-gray-100 text-sm">' + reqs.map(function (q) {
        return '<li class="flex flex-wrap items-center justify-between gap-2 py-2"><span><b>' + (q.kind === 'statement' ? 'Statement of result' : 'Transcript') + '</b> for ' + esc(q.destination_name) + ', ' + esc(q.copies) + ' cop' + (q.copies > 1 ? 'ies' : 'y') +
          '<br><span class="text-xs text-gray-500">Asked ' + esc(day(q.created_at)) + (Number(q.fee_amount) ? ', fee ' + naira(q.fee_amount) + (q.paid ? ' paid' : q.status === 'requested' ? ', not paid yet. Pay at the Bursary and keep your receipt.' : ' not paid') : '') + '</span>' +
          (q.review_note ? '<br><span class="text-xs text-red-700">' + esc(q.review_note) + '</span>' : '') + '</span>' +
          '<span class="text-sm">' + esc(TST[q.status]) + (q.status === 'issued' ? ' <button class="' + btn2 + '" data-doc="' + esc(q.id) + '">Download</button>' : '') +
          (q.status === 'requested' && !(Number(q.fee_amount) && q.paid) ? ' <button class="text-xs text-red-700 underline" data-cancel="' + esc(q.id) + '">Cancel</button>' : '') + '</span></li>'; }).join('') + '</ul>' : '') +
      '<form id="tr" class="grid gap-3 md:grid-cols-2"><label class="text-sm">Send it to (name of the school, employer or body)<input name="destination_name" required class="' + input + '"></label>' +
      '<label class="text-sm">Their email (optional)<input name="destination_email" type="email" class="' + input + '"></label>' +
      '<label class="text-sm md:col-span-2">Their address (optional)<input name="destination_address" class="' + input + '"></label>' +
      '<label class="text-sm">Kind<select name="kind" class="' + input + '"><option value="transcript">Transcript</option><option value="statement">Statement of result</option></select></label>' +
      '<label class="text-sm">Copies<input name="copies" type="number" min="1" max="10" value="1" class="' + input + '"></label>' +
      '<label class="text-sm md:col-span-2">What is it for? (optional)<input name="purpose" class="' + input + '"></label>' +
      '<div class="md:col-span-2"><button class="' + btn + '">Ask for it</button> <span class="ml-2 text-xs text-gray-500">Shows only published results. The Registry issues it once any fee is paid.</span></div></form>');
    if (board.length) html += card('Board exams', '<ul class="divide-y divide-gray-100 text-sm">' + board.map(function (b) {
      return '<li class="flex justify-between py-2"><span>' + esc(b.body) + (b.reg_no ? ', ' + esc(b.reg_no) : '') + (b.exam_date ? ', ' + esc(day(b.exam_date)) : '') + '</span><span>' + esc(RES[b.result]) + '</span></li>'; }).join('') + '</ul>');
    if (grad) {
      var a = alum || {};
      html += card('Alumni details', '<p class="mb-3 text-sm text-gray-600">Keep these up to date so the college can reach you about reunions, references and jobs. Only the Registry sees them, and only if you join the alumni list.</p>' +
        '<form id="al" class="grid gap-3 md:grid-cols-2"><label class="text-sm">Phone<input name="phone" value="' + esc(a.phone || '') + '" class="' + input + '"></label>' +
        '<label class="text-sm">Email<input name="email" type="email" value="' + esc(a.email || '') + '" class="' + input + '"></label>' +
        '<label class="text-sm">Occupation<input name="occupation" value="' + esc(a.occupation || '') + '" class="' + input + '"></label>' +
        '<label class="text-sm">Employer<input name="employer" value="' + esc(a.employer || '') + '" class="' + input + '"></label>' +
        '<label class="text-sm md:col-span-2">Address<input name="address" value="' + esc(a.address || '') + '" class="' + input + '"></label>' +
        '<label class="flex items-center gap-2 text-sm md:col-span-2"><input type="checkbox" name="opt_in"' + (a.opt_in ? ' checked' : '') + '> Put me on the college\u2019s alumni list</label>' +
        '<div><button class="' + btn + '">Save</button></div></form>');
    }
    content.innerHTML = '<div class="mx-auto max-w-4xl">' + html + '</div>';

    var o = content.querySelector('#open'); if (o) o.onclick = async function () {
      var x = await ctx.db.rpc('open_final_clearance', {}); if (x.error) return ctx.say('Not done', x.error.message, true);
      ctx.say('Clearance started', 'Each office will clear you here, or tell you what to settle.', false); graduation(content, ctx); };
    content.querySelector('#tr').onsubmit = async function (e) { e.preventDefault();
      var p = {}; Array.prototype.forEach.call(e.target.elements, function (el) { if (el.name) p[el.name] = el.value.trim(); });
      var x = await ctx.db.rpc('request_transcript', { p: p }); if (x.error) return ctx.say('Not done', x.error.message, true);
      ctx.say('Request sent', 'The Registry has your request. If there is a fee, pay it at the Bursary.', false); graduation(content, ctx); };
    content.querySelectorAll('[data-cancel]').forEach(function (b) { b.onclick = async function () {
      if (!confirm('Cancel this request?')) return;
      var x = await ctx.db.rpc('cancel_transcript_request', { p_req: b.getAttribute('data-cancel') }); if (x.error) return ctx.say('Not done', x.error.message, true);
      graduation(content, ctx); }; });
    content.querySelectorAll('[data-doc]').forEach(function (b) { b.onclick = async function () {
      var x = await ctx.db.rpc('transcript_document', { p_req: b.getAttribute('data-doc') }); if (x.error) return ctx.say('Not done', x.error.message, true);
      window.ArridaExitPdf.transcript(x.data).catch(function (err) { ctx.say('Transcript', err.message, true); }); }; });
    var al = content.querySelector('#al'); if (al) al.onsubmit = async function (e) { e.preventDefault();
      var p = {}; Array.prototype.forEach.call(al.elements, function (el) { if (el.name) p[el.name] = el.type === 'checkbox' ? el.checked : el.value.trim(); });
      var x = await ctx.db.rpc('save_my_alumni_details', { p: p }); if (x.error) return ctx.say('Not done', x.error.message, true);
      ctx.say('Saved', 'Your alumni details are saved.', false); };
  }

  window.ArridaExit = { graduation: graduation };
})();

// The student's Admission page: where the application stands, O'Level
// results, the admission decision, the acceptance fee, the admission letter
// with its QR check, documents for clearance, the matric number and ID card.
// If the admissions tables aren't on the database yet, render() returns false
// and the dashboard shows its older letter page instead.
(function () {
  var STEPS = [
    ['applied', 'Application'], ['decision', 'Admission decision'], ['accepted', 'Acceptance fee'],
    ['cleared', 'Document clearance'], ['matriculated', 'Matric number']
  ];
  var ORDER = { started: 0, applied: 1, waiting_list: 1, not_admitted: 1, admitted: 2, offer_lapsed: 2, accepted: 3, cleared: 4, matriculated: 5, withdrawn: 0 };
  var DOCS = {
    passport: 'Passport photo', birth_certificate: 'Birth certificate', olevel_result: 'O\u2019Level result', lga_letter: 'LGA letter',
    medical_report: 'Medical report', jamb_result: 'JAMB result', guarantor_form: 'Guarantor form'
  };
  var GRADES = ['A1', 'B2', 'B3', 'C4', 'C5', 'C6', 'D7', 'E8', 'F9', 'AR', 'ABS'];
  var SUBJECTS = ['English Language', 'Mathematics', 'Biology', 'Chemistry', 'Physics', 'Agricultural Science', 'Economics', 'Geography',
    'Civic Education', 'Government', 'Literature in English', 'Further Mathematics', 'Health Science', 'Food and Nutrition',
    'Christian Religious Studies', 'Islamic Studies', 'Hausa', 'Yoruba', 'Igbo', 'Data Processing', 'Computer Studies', 'Commerce'];
  var box = 'bg-white rounded-xl border border-gray-200 p-6';
  var btn = 'rounded-lg bg-green-700 px-5 py-2.5 text-sm font-bold text-white hover:bg-green-800';
  var btn2 = 'rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-semibold text-gray-800 hover:border-green-600';
  var field = 'rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-green-600 focus:outline-none';

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function naira(n) { return '\u20a6' + Number(n || 0).toLocaleString('en-NG'); }
  function day(t) { return t ? new Date(t).toLocaleDateString('en-NG', { day: 'numeric', month: 'long', year: 'numeric' }) : ''; }
  function fill(tpl, vals) { return String(tpl || '').replace(/\{(\w+)\}/g, function (m, k) { return vals[k] != null ? vals[k] : m; }); }
  function verifyUrl(code) { return location.origin + '/verify.html?code=' + encodeURIComponent(code); }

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
  // Draws the QR code as small squares, so the PDF needs no image of it.
  function drawQr(doc, text, x, y, size) {
    var qr = window.qrcode(0, 'M'); qr.addData(text); qr.make();
    var n = qr.getModuleCount(), cell = size / n;
    doc.setFillColor(255, 255, 255); doc.rect(x - 1, y - 1, size + 2, size + 2, 'F');
    doc.setFillColor(0, 0, 0);
    for (var r = 0; r < n; r++) for (var c = 0; c < n; c++) if (qr.isDark(r, c)) doc.rect(x + c * cell, y + r * cell, cell + 0.02, cell + 0.02, 'F');
  }
  function imageData(url) {
    return new Promise(function (ok) {
      if (!url) return ok(null);
      var img = new Image(); img.crossOrigin = 'anonymous';
      img.onload = function () {
        try { var c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight; c.getContext('2d').drawImage(img, 0, 0); ok(c.toDataURL('image/jpeg', 0.9)); }
        catch (e) { ok(null); }
      };
      img.onerror = function () { ok(null); };
      img.src = url;
    });
  }

  async function load(ctx) {
    var db = ctx.db, st = ctx.student;
    var me = await db.from('students').select('admission_no,status,programme_id,entry_session_id,matric_no,verify_code,offer_expires_at,admitted_at,accepted_at,jamb_no,current_level,has_paid_acceptance,has_paid_tuition,user_id,passport_url').eq('user_id', st.user_id).maybeSingle();
    if (me.error || !me.data || me.data.status === undefined) return null;
    var s = me.data;
    var q = await Promise.all([
      db.from('college_settings').select('key,value'),
      s.programme_id ? db.from('programmes').select('id,name,code,award,duration_years,required_subjects,min_credits,max_sittings,jamb_required').eq('id', s.programme_id).maybeSingle() : Promise.resolve({ data: null }),
      s.entry_session_id ? db.from('academic_sessions').select('name').eq('id', s.entry_session_id).maybeSingle() : db.from('academic_sessions').select('name').eq('is_current', true).maybeSingle(),
      db.from('fee_items').select('amount,programme_id').eq('category', 'Acceptance').eq('active', true),
      db.from('olevel_results').select('*').eq('admission_no', s.admission_no).order('exam_year').order('subject'),
      db.from('current_documents').select('*').eq('admission_no', s.admission_no),
      db.rpc('entry_check', { p_adm: s.admission_no })
    ]);
    if (q[0].error) return null;
    var settings = {}; (q[0].data || []).forEach(function (x) { settings[x.key] = x.value; });
    var fees = q[3].data || [];
    var fee = fees.find(function (f) { return f.programme_id === s.programme_id; }) || fees.find(function (f) { return !f.programme_id; });
    return { s: s, settings: settings, programme: q[1].data, session: q[2].data && q[2].data.name, acceptanceFee: fee ? Number(fee.amount) : null,
      results: q[4].data || [], docs: q[5].data || [], check: q[6].data || null };
  }

  function stepper(status) {
    var at = ORDER[status] || 0;
    return '<ol class="grid gap-2 sm:grid-cols-5">' + STEPS.map(function (x, i) {
      var done = i < at, now = i === at;
      return '<li class="rounded-lg border px-3 py-2 text-sm ' + (done ? 'border-green-200 bg-green-50 text-green-900' : now ? 'border-amber-300 bg-amber-50 text-amber-900' : 'border-gray-200 bg-white text-gray-500') + '">' +
        '<span class="block text-xs uppercase tracking-wide">' + (done ? 'Done' : now ? 'Now' : 'Later') + '</span>' + esc(x[1]) + '</li>';
    }).join('') + '</ol>';
  }

  function checkLine(c) {
    if (!c || !c.has_results) return '<p class="text-sm text-gray-600">Enter your results below. The registrar uses them to check you meet the entry rules for your programme.</p>';
    if (c.meets) return '<p class="text-sm font-semibold text-green-800">Your results meet the entry rules for ' + esc(c.programme) + '.</p>';
    var bits = [];
    if (c.credits < c.min_credits) bits.push('you have ' + c.credits + ' credit' + (c.credits === 1 ? '' : 's') + ' (C6 or better), and ' + c.min_credits + ' are needed');
    if (c.missing_subjects && c.missing_subjects.length) bits.push('a credit is needed in ' + c.missing_subjects.join(', '));
    if (c.sittings > c.max_sittings) bits.push('results can come from at most ' + c.max_sittings + ' sittings');
    if (c.jamb_missing) bits.push('a JAMB number is needed');
    return '<p class="text-sm text-amber-800">Not yet: ' + esc(bits.join('; ')) + '. If a result is missing, add it below.</p>';
  }

  function resultsSection(d, editable) {
    var groups = {};
    d.results.forEach(function (x) { var k = x.exam_type + ' ' + x.exam_year + ' \u00b7 ' + x.exam_number; (groups[k] = groups[k] || []).push(x); });
    return '<section class="' + box + '"><h3 class="text-lg font-bold text-gray-900">O\u2019Level results</h3>' + checkLine(d.check) +
      (Object.keys(groups).length ? Object.keys(groups).map(function (k) {
        return '<div class="mt-4"><p class="text-sm font-semibold text-gray-800">' + esc(k) + '</p><ul class="mt-1 grid gap-1 sm:grid-cols-2">' + groups[k].map(function (x) {
          return '<li class="flex items-center justify-between rounded border border-gray-100 px-3 py-1.5 text-sm"><span>' + esc(x.subject) + '</span><span class="font-bold">' + esc(x.grade) +
            (editable ? ' <button data-del-result="' + x.id + '" class="ml-2 text-xs font-normal text-red-700 hover:underline">Remove</button>' : '') + '</span></li>';
        }).join('') + '</ul></div>';
      }).join('') : '') +
      (editable ? '<form id="add-result" class="mt-5 grid gap-3 md:grid-cols-6">' +
        '<select id="r-type" class="' + field + '"><option>WAEC</option><option>NECO</option><option>NABTEB</option><option>GCE</option></select>' +
        '<input id="r-year" type="number" min="1980" max="' + new Date().getFullYear() + '" required placeholder="Year" class="' + field + '">' +
        '<input id="r-num" required minlength="4" maxlength="30" placeholder="Exam number" class="' + field + '">' +
        '<input id="r-subj" list="subject-list" required maxlength="60" placeholder="Subject" class="' + field + ' md:col-span-2"><datalist id="subject-list">' + SUBJECTS.map(function (x) { return '<option value="' + esc(x) + '">'; }).join('') + '</datalist>' +
        '<select id="r-grade" class="' + field + '">' + GRADES.map(function (g) { return '<option>' + g + '</option>'; }).join('') + '</select>' +
        '<button class="' + btn + ' md:col-span-6 md:justify-self-start">Add subject</button></form>' +
        '<p class="mt-2 text-xs text-gray-500">Type each subject as it appears on your result. You can add up to two sittings.</p>' : '') +
      (editable && d.programme && d.programme.jamb_required ? '<form id="jamb" class="mt-5 flex flex-wrap items-end gap-2"><label class="text-sm">JAMB registration number<br><input id="jamb-no" value="' + esc(d.s.jamb_no || '') + '" maxlength="20" class="' + field + '"></label><button class="' + btn2 + '">Save</button></form>' : '') +
      '</section>';
  }

  function docsSection(d) {
    var need = Array.isArray(d.settings.required_documents) ? d.settings.required_documents : [];
    var have = {}; d.docs.forEach(function (x) { have[x.kind] = x; });
    var allOk = need.every(function (k) { return have[k] && have[k].status === 'approved'; });
    return '<section class="' + box + '"><h3 class="text-lg font-bold text-gray-900">Documents for clearance</h3>' +
      '<p class="text-sm text-gray-600">' + (allOk ? 'All your documents are approved.' : 'Upload a clear photo or PDF of each one. The registrar checks them, and you bring the originals on the day of physical clearance.') + '</p>' +
      '<ul class="mt-4 divide-y divide-gray-100 rounded-lg border border-gray-200">' + need.map(function (k) {
        var x = have[k];
        var state = !x ? '<span class="text-gray-500">Not uploaded</span>' : x.status === 'approved' ? '<span class="font-semibold text-green-800">Approved</span>' :
          x.status === 'rejected' ? '<span class="text-red-700">Not accepted' + (x.note ? ': ' + esc(x.note) : '') + '</span>' : '<span class="text-amber-800">Waiting for review</span>';
        var canUpload = !x || x.status === 'rejected';
        return '<li class="flex flex-wrap items-center gap-3 px-4 py-3 text-sm"><span class="w-44 font-medium text-gray-800">' + esc(DOCS[k] || k) + '</span>' + state +
          (canUpload ? '<label class="ml-auto ' + btn2 + ' cursor-pointer">Upload<input type="file" accept="image/jpeg,image/png,application/pdf" data-upload="' + esc(k) + '" class="sr-only"></label>' : '') + '</li>';
      }).join('') + '</ul></section>';
  }

  function letterVals(d, st) {
    var deadline = d.s.offer_expires_at ? day(d.s.offer_expires_at) : '';
    return {
      name: ((st.firstName || '') + ' ' + (st.lastName || '')).trim(), programme: d.programme ? d.programme.name : st.course,
      session: d.session || '', deadline: deadline, acceptance_fee: d.acceptanceFee != null ? 'N' + Number(d.acceptanceFee).toLocaleString('en-NG') : '',
      admission_no: d.s.admission_no
    };
  }

  async function downloadLetter(d, st) {
    try { await loadQr(); } catch (e) { return alert('The QR code could not load. Check your connection and try again.'); }
    var doc = new window.jspdf.jsPDF();
    var w = doc.internal.pageSize.getWidth(), h = doc.internal.pageSize.getHeight();
    var head = document.getElementById('schoolLetterhead');
    var top = 70;
    if (head && head.complete && head.naturalHeight) doc.addImage(head, 'JPEG', 0, 0, w, h);
    else {
      top = 45;
      doc.setFont('Helvetica', 'bold'); doc.setFontSize(15); doc.text('ARRIDA COLLEGE OF HEALTH SCIENCE TECHNOLOGY', w / 2, 22, { align: 'center' });
      doc.setFont('Helvetica', 'normal'); doc.setFontSize(10); doc.text('Suleja, Niger State', w / 2, 28, { align: 'center' });
      doc.setDrawColor(15, 58, 29); doc.setLineWidth(0.6); doc.line(20, 33, w - 20, 33);
    }
    var v = letterVals(d, st), L = 25;
    doc.setTextColor(0, 0, 0); doc.setFontSize(11); doc.setFont('Helvetica', 'normal');
    doc.text('Date: ' + day(d.s.admitted_at || new Date()), w - 25, top - 8, { align: 'right' });
    doc.setFont('Helvetica', 'bold');
    doc.text(v.name.toUpperCase(), L, top);
    doc.setFont('Helvetica', 'normal');
    doc.text('Application number: ' + d.s.admission_no, L, top + 6);
    if (d.s.matric_no) doc.text('Matric number: ' + d.s.matric_no, L, top + 12);
    var y = top + 24;
    doc.setFont('Helvetica', 'bold'); doc.setFontSize(13);
    var title = String(d.settings.letter_title || 'Offer of provisional admission').toUpperCase();
    doc.text(title, w / 2, y, { align: 'center' });
    var tw = doc.getTextWidth(title); doc.setLineWidth(0.2); doc.line(w / 2 - tw / 2, y + 1.5, w / 2 + tw / 2, y + 1.5);
    y += 12;
    doc.setFont('Helvetica', 'normal'); doc.setFontSize(11.5);
    var lines = doc.splitTextToSize(fill(d.settings.letter_body, v), w - 50);
    doc.text(lines, L, y, { lineHeightFactor: 1.45 });
    y += lines.length * 11.5 * 0.3528 * 1.45 + 18;
    doc.text(String(d.settings.letter_signatory || ''), L, y);
    doc.setFont('Helvetica', 'bold'); doc.text(String(d.settings.letter_signatory_title || 'Registrar'), L, y + 6);
    var qy = Math.min(Math.max(y - 12, 0), h - 50);
    drawQr(doc, verifyUrl(d.s.verify_code), w - 25 - 32, qy, 32);
    doc.setFont('Helvetica', 'normal'); doc.setFontSize(8);
    doc.text('Scan to check this letter', w - 25 - 16, qy + 37, { align: 'center' });
    doc.text('Code ' + d.s.verify_code, w - 25 - 16, qy + 41, { align: 'center' });
    doc.save('Admission_Letter_' + d.s.admission_no + '.pdf');
  }

  async function downloadIdCard(d, st, photoUrl) {
    try { await loadQr(); } catch (e) { return alert('The QR code could not load. Check your connection and try again.'); }
    var doc = new window.jspdf.jsPDF({ orientation: 'landscape', unit: 'mm', format: [85.6, 54] });
    var photo = await imageData(photoUrl);
    doc.setFillColor(15, 58, 29); doc.rect(0, 0, 85.6, 11, 'F');
    doc.setTextColor(255, 255, 255); doc.setFont('Helvetica', 'bold'); doc.setFontSize(7.5);
    doc.text('ARRIDA COLLEGE OF HEALTH SCIENCE TECHNOLOGY', 42.8, 5, { align: 'center' });
    doc.setFont('Helvetica', 'normal'); doc.setFontSize(5.5); doc.text('Suleja, Niger State \u00b7 Student identity card', 42.8, 8.6, { align: 'center' });
    doc.setDrawColor(195, 154, 34); doc.setLineWidth(0.6); doc.line(0, 11.3, 85.6, 11.3);
    if (photo) doc.addImage(photo, 'JPEG', 4, 15, 20, 24); else { doc.setDrawColor(180); doc.rect(4, 15, 20, 24); }
    doc.setTextColor(20, 20, 20);
    var name = ((st.firstName || '') + ' ' + (st.lastName || '')).trim().toUpperCase();
    doc.setFont('Helvetica', 'bold'); doc.setFontSize(8); doc.text(doc.splitTextToSize(name, 34), 27, 17.5);
    var rows = [['Matric no', d.s.matric_no], ['Programme', d.programme ? d.programme.name : st.course], ['Session', d.session || '']];
    var y = 26;
    rows.forEach(function (r) {
      doc.setFont('Helvetica', 'normal'); doc.setFontSize(5.5); doc.setTextColor(110); doc.text(r[0].toUpperCase(), 27, y);
      doc.setFont('Helvetica', 'bold'); doc.setFontSize(6.5); doc.setTextColor(20); doc.text(doc.splitTextToSize(String(r[1] || ''), 34)[0], 27, y + 3); y += 7;
    });
    drawQr(doc, verifyUrl(d.s.verify_code), 63, 16, 18.5);
    doc.setFont('Helvetica', 'normal'); doc.setFontSize(4.8); doc.setTextColor(90); doc.text('Scan to check', 72.25, 38.5, { align: 'center' });
    doc.setFillColor(242, 245, 242); doc.rect(0, 46, 85.6, 8, 'F');
    doc.setFontSize(5); doc.setTextColor(70);
    doc.text('If found, please return to ARRIDA College, Suleja. Code ' + d.s.verify_code, 42.8, 50.8, { align: 'center' });
    doc.save('ID_Card_' + String(d.s.matric_no).replace(/[^\w-]+/g, '-') + '.pdf');
  }

  async function render(content, ctx) {
    var d = await load(ctx);
    if (!d) return false;
    var st = ctx.student, s = d.s, status = s.status;
    var pname = d.programme ? d.programme.name : st.course;
    var main = '';

    if (status === 'started') {
      main = '<section class="' + box + '"><h3 class="text-lg font-bold text-gray-900">Your application isn\u2019t finished</h3><p class="mt-1 text-sm text-gray-600">Finish the form and pay the application fee to send it to the college.</p><a href="form.html" class="mt-4 inline-block ' + btn + '">Continue my application</a></section>';
    } else if (status === 'applied') {
      main = '<section class="' + box + '"><h3 class="text-lg font-bold text-gray-900">Your application for ' + esc(pname) + ' is in</h3><p class="mt-1 text-sm text-gray-600">The college screens applicants and publishes admission lists. Your result will show on this page as soon as the list with your name is published.</p></section>';
    } else if (status === 'waiting_list') {
      main = '<section class="' + box + '"><h3 class="text-lg font-bold text-gray-900">You\u2019re on the waiting list for ' + esc(pname) + '</h3><p class="mt-1 text-sm text-gray-600">If a place opens, you\u2019ll be offered admission on a later list, and it will show here.</p></section>';
    } else if (status === 'not_admitted') {
      main = '<section class="' + box + '"><h3 class="text-lg font-bold text-gray-900">You weren\u2019t offered admission this time</h3><p class="mt-1 text-sm text-gray-600">Thank you for applying to ' + esc(pname) + '. You can speak to the registrar\u2019s office about other programmes or the next intake.</p></section>';
    } else if (status === 'admitted') {
      main = '<section class="rounded-xl border-2 border-green-600 bg-white p-6"><p class="text-xs font-bold uppercase tracking-wide text-green-800">Congratulations</p><h3 class="mt-1 text-xl font-bold text-gray-900">You\u2019ve been offered admission into ' + esc(pname) + (d.session ? ' for ' + esc(d.session) : '') + '</h3>' +
        '<p class="mt-2 text-sm text-gray-700">To accept, pay the acceptance fee' + (s.offer_expires_at ? ' by <b>' + esc(day(s.offer_expires_at)) + '</b>' : '') + '. Your admission letter is ready once it\u2019s paid.</p>' +
        (d.acceptanceFee != null ? '<div class="mt-5 flex flex-wrap items-center gap-4"><p class="text-3xl font-bold text-gray-900">' + naira(d.acceptanceFee) + '</p><button id="pay-acceptance" class="' + btn + '">Pay acceptance fee</button></div>' : '<p class="mt-4 text-sm text-amber-800">The acceptance fee hasn\u2019t been set yet. Please check back soon.</p>') + '</section>';
    } else if (status === 'offer_lapsed') {
      main = '<section class="' + box + '"><h3 class="text-lg font-bold text-gray-900">The deadline to accept has passed</h3><p class="mt-1 text-sm text-gray-600">Your offer for ' + esc(pname) + ' needed the acceptance fee by ' + esc(day(s.offer_expires_at)) + '. If you still want the place, contact the registrar\u2019s office, who can give you more time.</p></section>';
    } else if (status === 'withdrawn') {
      main = '<section class="' + box + '"><h3 class="text-lg font-bold text-gray-900">This application was withdrawn</h3><p class="mt-1 text-sm text-gray-600">Contact the registrar\u2019s office if this is a mistake.</p></section>';
    } else {
      var next = status === 'accepted' ? 'Next, upload your documents for clearance below.' :
        status === 'cleared' ? (((d.settings.fee_rules || {}).matric || 'full') !== 'none' && !s.has_paid_tuition ? 'You\u2019re cleared. Pay your school fees on the Payments page, and the registrar will then give you a matric number.' : 'You\u2019re cleared. The registrar will give you a matric number soon.') :
        'Welcome to ARRIDA College. Your ID card is ready to download.';
      main = '<section class="' + box + '"><div class="flex flex-wrap items-start justify-between gap-4"><div><p class="text-xs font-bold uppercase tracking-wide text-green-800">Admitted</p><h3 class="mt-1 text-xl font-bold text-gray-900">' + esc(pname) + (d.session ? ' \u00b7 ' + esc(d.session) : '') + '</h3>' +
        (s.matric_no ? '<p class="mt-2 text-sm text-gray-700">Matric number <b class="text-lg text-gray-900">' + esc(s.matric_no) + '</b></p>' : '') +
        '<p class="mt-2 text-sm text-gray-700">' + esc(next) + '</p></div>' +
        '<div class="flex flex-wrap gap-2"><button id="get-letter" class="' + btn + '">Download admission letter</button>' + (s.matric_no ? '<button id="get-id" class="' + btn2 + '">Download ID card</button>' : '') + '</div></div>' +
        '<p class="mt-4 text-xs text-gray-500">Anyone can check your letter at ' + esc(location.host) + '/verify.html with the code ' + esc(s.verify_code) + ', or by scanning its QR code.</p></section>';
    }

    var editable = status === 'started' || status === 'applied';
    content.innerHTML = '<div class="mx-auto max-w-4xl space-y-6">' + stepper(status) + main +
      (status === 'accepted' || status === 'cleared' ? docsSection(d) : '') +
      (status !== 'withdrawn' && ORDER[status] <= 2 ? resultsSection(d, editable) : '') + '</div>';

    function again() { render(content, ctx); }
    var pay = document.getElementById('pay-acceptance'); if (pay) pay.onclick = function () { ctx.pay(d.acceptanceFee, 'Acceptance'); };
    var gl = document.getElementById('get-letter'); if (gl) gl.onclick = function () { downloadLetter(d, st); };
    var gi = document.getElementById('get-id'); if (gi) gi.onclick = function () { downloadIdCard(d, st, st.passport); };

    var add = document.getElementById('add-result');
    if (add) add.onsubmit = async function (e) {
      e.preventDefault();
      var row = { admission_no: s.admission_no, exam_type: document.getElementById('r-type').value, exam_year: Number(document.getElementById('r-year').value),
        exam_number: document.getElementById('r-num').value.trim().toUpperCase(), subject: document.getElementById('r-subj').value.trim(), grade: document.getElementById('r-grade').value };
      var r = await ctx.db.from('olevel_results').insert(row);
      if (r.error) return ctx.say('Not saved', /unique|duplicate/i.test(r.error.message) ? 'That subject is already on this result.' : 'Please check the year, exam number and subject, then try again.', false);
      again();
    };
    content.querySelectorAll('[data-del-result]').forEach(function (b) {
      b.onclick = async function () { await ctx.db.from('olevel_results').delete().eq('id', b.getAttribute('data-del-result')); again(); };
    });
    var jamb = document.getElementById('jamb');
    if (jamb) jamb.onsubmit = async function (e) {
      e.preventDefault();
      var r = await ctx.db.from('students').update({ jamb_no: document.getElementById('jamb-no').value.trim() || null }).eq('admission_no', s.admission_no);
      if (r.error) return ctx.say('Not saved', 'Please try again.', false);
      again();
    };
    content.querySelectorAll('[data-upload]').forEach(function (inp) {
      inp.onchange = async function () {
        var file = inp.files && inp.files[0]; if (!file) return;
        if (file.size > 2 * 1024 * 1024) return ctx.say('File too large', 'Please choose a file under 2 MB.', false);
        var kind = inp.getAttribute('data-upload');
        var ext = (file.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '');
        var path = 'applications/' + st.user_id + '/' + kind + '-' + Date.now() + '.' + ext;
        inp.closest('li').insertAdjacentHTML('beforeend', '<span class="text-xs text-gray-500">Uploading\u2026</span>');
        var up = await ctx.db.storage.from('documents').upload(path, file, { contentType: file.type || 'application/octet-stream', upsert: false });
        if (up.error) return ctx.say('Upload failed', 'Please try again. If it keeps failing, try a smaller photo.', false);
        var r = await ctx.db.from('student_documents').insert({ admission_no: s.admission_no, kind: kind, file_path: path });
        if (r.error) return ctx.say('Upload failed', 'The file uploaded but couldn\u2019t be recorded. Please try again.', false);
        again();
      };
    });
    return true;
  }

  window.ArridaAdmission = { render: render };
})();

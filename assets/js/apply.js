// ARRIDA online application.
//
// Order of work when the applicant presses "Pay and submit":
//  1. create (or sign in to) their portal account with Supabase Auth
//  2. upload their documents to the private documents bucket,
//     under applications/<their user id>/
//  3. take the form fee with Paystack
//  4. send the Paystack reference to the submit-application function, which
//     checks the payment with Paystack and only then saves the application.
// The browser never marks anyone as paid.
(function () {
  'use strict';
  var cfg = window.ARRIDA;
  var db = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);
  var MAX_BYTES = 1024 * 1024;
  var PENDING_KEY = 'arrida_pending_application';
  var DRAFT_KEY = 'arrida_application_draft';
  // Typed answers that are kept on this device (never passwords or files).
  var DRAFT_FIELDS = ['firstName', 'lastName', 'middleName', 'dob', 'gender', 'state', 'lga', 'phone',
    'address', 'email', 'course', 'prevSchool', 'nokName', 'nokRelationship', 'nokPhone'];

  var form = document.getElementById('apply');
  var parts = form.querySelectorAll('.part');
  var stepsBar = form.querySelectorAll('.apply-steps li');
  var btnNext = document.getElementById('next');
  var btnBack = document.getElementById('back');
  var btnPay = document.getElementById('pay');
  var status = document.getElementById('apply-status');
  var part = 1;
  var passportBlob = null;
  var lastStudent = null;
  // The form fee as the bursar has set it; the value in config.js is only a
  // fallback until the database answers.
  var FEE = Number(cfg.APPLICATION_FEE_NAIRA) || 7500;
  function payLabel() { return 'Pay \u20A6' + FEE.toLocaleString('en-NG') + ' and submit'; }
  db.rpc('application_fee').then(function (r) {
    var n = Number(r && r.data);
    if (n > 0) { FEE = n; if (!btnPay.disabled) btnPay.textContent = payLabel(); }
  });

  // Programme chosen on the programmes page
  var wanted = new URLSearchParams(location.search).get('course');
  if (wanted) {
    var sel = document.getElementById('course');
    Array.prototype.forEach.call(sel.options, function (o) { if (o.value === wanted) sel.value = wanted; });
  }

  // Keep typed answers on this device, so a reload or a dropped connection
  // does not wipe the form.
  var syncTimer = null;
  function saveDraft() {
    var d = { part: part, saved: Date.now() };
    DRAFT_FIELDS.forEach(function (id) { var el = document.getElementById(id); if (el) d[id] = el.value; });
    try { localStorage.setItem(DRAFT_KEY, JSON.stringify(d)); } catch (e) { /* storage full or off */ }
    // Once the applicant has an account (after part 2), also keep the draft
    // with their account, so they can carry on from another phone or computer.
    clearTimeout(syncTimer);
    syncTimer = setTimeout(function () {
      db.auth.getSession().then(function (s) {
        // Only into this applicant's own account: the browser may be signed in
        // as someone else (a staff member, or an earlier applicant).
        var u = s.data.session && s.data.session.user;
        if (u && u.email && u.email.toLowerCase() === String(d.email || '').trim().toLowerCase()) db.auth.updateUser({ data: { application_draft: d } });
      });
    }, 1500);
  }
  function applyDraft(d) {
    DRAFT_FIELDS.forEach(function (id) {
      var el = document.getElementById(id);
      if (el && typeof d[id] === 'string' && d[id] && !(id === 'course' && wanted)) el.value = d[id];
    });
  }
  function loadDraft() {
    var d = null;
    try { d = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null'); } catch (e) { d = null; }
    if (!d) return null;
    applyDraft(d);
    return d;
  }
  form.addEventListener('input', saveDraft);
  form.addEventListener('change', saveDraft);

  function say(msg, good) {
    status.className = 'form-status ' + (good ? 'ok' : 'bad');
    status.textContent = msg;
    if (!msg) status.className = 'form-status';
  }

  function show(n) {
    part = n;
    parts.forEach(function (p) { p.hidden = Number(p.dataset.part) !== n; });
    stepsBar.forEach(function (li, i) {
      li.className = i + 1 === n ? 'on' : (i + 1 < n ? 'done' : '');
    });
    btnBack.hidden = n === 1;
    btnNext.hidden = n === 4;
    btnPay.hidden = n !== 4;
    if (n === 4) buildReview();
    say('');
    saveDraft();
    form.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function mark(input, bad) {
    var f = input.closest('.field');
    if (f) f.classList.toggle('invalid', bad);
    return !bad;
  }

  function checkPart(n) {
    var ok = true;
    var p = form.querySelector('.part[data-part="' + n + '"]');
    p.querySelectorAll('input, select').forEach(function (input) {
      if (!input.required) return;
      var bad;
      if (input.type === 'file') {
        var file = input.files[0];
        bad = !file || (input.id !== 'passport' && file.size > MAX_BYTES);
        if (file && file.size > MAX_BYTES && input.id !== 'passport') {
          input.closest('.field').querySelector('.err').textContent = 'This file is over 1 MB. Take a smaller photo or compress the PDF.';
        }
      } else if (input.type === 'email') {
        bad = !/^\S+@\S+\.\S+$/.test(input.value.trim());
      } else if (input.id === 'password') {
        bad = input.value.length < 8;
      } else if (input.id === 'password2') {
        bad = input.value !== document.getElementById('password').value || !input.value;
      } else {
        bad = !input.value.trim();
      }
      if (!mark(input, bad)) ok = false;
    });
    if (!ok) say('Some answers need attention. They are marked in red.');
    return ok;
  }

  btnNext.addEventListener('click', async function () {
    if (!checkPart(part)) return;
    if (part === 2) {
      // Make the portal account now, so the application can be continued
      // later from any device by signing in.
      btnNext.disabled = true; btnNext.textContent = 'Saving...';
      try {
        await ensureAccount(val('email').toLowerCase(), document.getElementById('password').value);
      } catch (err) {
        btnNext.disabled = false; btnNext.textContent = 'Continue';
        return say((err.message || 'Could not create your account.') + ' If you started before, use "Continue your application" on this page.');
      }
      btnNext.disabled = false; btnNext.textContent = 'Continue';
    }
    show(part + 1);
  });
  btnBack.addEventListener('click', function () { show(part - 1); });

  // Passport: show a preview and shrink it, so phone photos fit the 1 MB limit
  document.getElementById('passport').addEventListener('change', function (e) {
    var file = e.target.files[0];
    if (!file) return;
    var img = new Image();
    img.onload = function () {
      var scale = Math.min(1, 600 / Math.max(img.width, img.height));
      var c = document.createElement('canvas');
      c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      c.toBlob(function (b) { passportBlob = b; }, 'image/jpeg', 0.85);
      var prev = document.getElementById('passport-preview');
      prev.src = c.toDataURL('image/jpeg', 0.7); prev.hidden = false;
      document.getElementById('passport-hint').hidden = true;
      mark(e.target, false);
    };
    img.src = URL.createObjectURL(file);
  });

  function val(id) { return (document.getElementById(id).value || '').trim(); }

  function fields() {
    return {
      firstName: val('firstName'), lastName: val('lastName'), middleName: val('middleName'),
      dob: val('dob'), gender: val('gender'), state: val('state'), lga: val('lga'),
      phone: val('phone'), address: val('address'),
      course: val('course'), prevSchool: val('prevSchool'),
      nokName: val('nokName'), nokRelationship: val('nokRelationship'), nokPhone: val('nokPhone')
    };
  }

  function buildReview() {
    var f = fields();
    var rows = [
      ['Name', [f.firstName, f.middleName, f.lastName].filter(Boolean).join(' ')],
      ['Date of birth', f.dob], ['Gender', f.gender], ['State and LGA', f.state + ', ' + f.lga],
      ['Phone', f.phone], ['Email', val('email')], ['Programme', f.course],
      ['Secondary school', f.prevSchool], ['Next of kin', f.nokName + ' (' + f.nokRelationship + '), ' + f.nokPhone]
    ];
    var dl = document.getElementById('review');
    dl.innerHTML = '';
    rows.forEach(function (r) {
      var dt = document.createElement('dt'); dt.textContent = r[0];
      var dd = document.createElement('dd'); dd.textContent = r[1];
      dl.appendChild(dt); dl.appendChild(dd);
    });
  }

  function busy(on, label) {
    btnPay.disabled = on; btnBack.disabled = on;
    btnPay.textContent = on ? (label || 'Please wait...') : payLabel();
  }

  async function ensureAccount(email, password) {
    var s = await db.auth.getSession();
    if (s.data.session && s.data.session.user.email === email.toLowerCase()) return s.data.session.user;
    if (s.data.session) await db.auth.signOut();

    var up = await db.auth.signUp({ email: email, password: password });
    if (!up.error && up.data.session) return up.data.user;
    // Already has an account (for example a second try): sign in instead.
    var inn = await db.auth.signInWithPassword({ email: email, password: password });
    if (inn.error) {
      throw new Error('This email already has a portal account with a different password. Use the same password as before, or use another email.');
    }
    return inn.data.user;
  }

  async function upload(uid, key, file) {
    var ext = file.type === 'application/pdf' ? 'pdf' : (file.type === 'image/png' ? 'png' : (file.type === 'image/webp' ? 'webp' : 'jpg'));
    var path = 'applications/' + uid + '/' + key + '-' + Date.now() + '.' + ext;
    var r = await db.storage.from('documents').upload(path, file, { contentType: file.type || 'image/jpeg', upsert: false });
    if (r.error) throw new Error('Could not upload your ' + key + '. ' + r.error.message);
    return path;
  }

  async function submit(pending) {
    busy(true, 'Saving your application...');
    var r = await db.functions.invoke('submit-application', {
      body: { reference: pending.reference, fields: pending.fields, documents: pending.documents }
    });
    var data = r.data || {};
    if (r.error && r.error.context && typeof r.error.context.json === 'function') {
      try { data = await r.error.context.json(); } catch (e) { /* keep data */ }
    }
    if (data.status === 'success' || data.status === 'already_submitted') {
      localStorage.removeItem(PENDING_KEY);
      localStorage.removeItem(DRAFT_KEY);
      var st = data.student || { admission_no: data.admission_no };
      finish(st, pending);
      return;
    }
    busy(false);
    if (pending.started && data.code === 'not_paid') {
      // The payment window was lost before paying: nothing was charged.
      localStorage.removeItem(PENDING_KEY);
      btnPay.textContent = payLabel();
      return say('Your last payment did not go through, so nothing was charged. Your answers are still here. Choose your documents again and press Pay when you are ready.');
    }
    btnPay.textContent = 'Try saving again';
    btnPay.onclick = function () { submit(pending); };
    say('Your payment went through, but the application was not saved yet: ' + (data.error || 'connection problem') +
        '. Your payment reference is ' + pending.reference + '. Press "Try saving again", or call the college with this reference.');
  }

  function finish(student, pending) {
    lastStudent = {
      admission_no: student.admission_no,
      name: [pending.fields.firstName, pending.fields.middleName, pending.fields.lastName].filter(Boolean).join(' '),
      course: pending.fields.course,
      email: pending.email,
      phone: pending.fields.phone,
      reference: pending.reference
    };
    form.closest('.section').hidden = true;
    var done = document.getElementById('done');
    done.hidden = false;
    document.getElementById('done-no').textContent = student.admission_no;
    done.scrollIntoView({ behavior: 'smooth' });
  }

  btnPay.addEventListener('click', async function () {
    if (btnPay.onclick) return; // retry mode
    var agree = document.getElementById('agree');
    if (!agree.checked) return say('Please confirm that your information is correct.');
    for (var n = 1; n <= 3; n++) { if (!checkPart(n)) { show(n); return; } }
    if (!passportBlob) { show(1); return say('Please choose your passport photograph again.'); }

    var email = val('email').toLowerCase();
    var password = document.getElementById('password').value;
    try {
      busy(true, 'Creating your account...');
      var user = await ensureAccount(email, password);

      var existing = await db.from('students').select('admission_no').eq('user_id', user.id).maybeSingle();
      if (existing.data) {
        busy(false);
        return say('You have already applied with this email. Your application number is ' + existing.data.admission_no + '. Sign in to the student portal to follow it.', true);
      }

      busy(true, 'Uploading documents...');
      var documents = {
        passport: await upload(user.id, 'passport', passportBlob),
        olevel: await upload(user.id, 'olevel', document.getElementById('olevel').files[0]),
        birthCert: await upload(user.id, 'birth-certificate', document.getElementById('birthCert').files[0])
      };

      busy(true, 'Opening Paystack...');
      var reference = 'APP-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8).toUpperCase();
      var pending = { reference: reference, fields: fields(), documents: documents, email: email, started: true };
      // Keep the reference before paying: if the page dies during payment,
      // reopening the form asks the server whether this reference was paid.
      localStorage.setItem(PENDING_KEY, JSON.stringify(pending));

      if (!window.PaystackPop) {
        localStorage.removeItem(PENDING_KEY);
        busy(false);
        return say('The payment window couldn\u2019t load. Check your internet connection, turn off any ad blocker for this site, then try again.');
      }
      var handler = PaystackPop.setup({
        key: cfg.PAYSTACK_PUBLIC_KEY,
        email: email,
        amount: FEE * 100,
        currency: 'NGN',
        ref: reference,
        // The details also travel with the payment, so the college can finish
        // the application from Paystack's own record if this page is lost.
        metadata: {
          purpose: 'Application form',
          programme: pending.fields.course,
          user_id: user.id,
          fields: pending.fields,
          documents: documents
        },
        callback: function (res) {
          pending.reference = res.reference;
          pending.started = false;
          localStorage.setItem(PENDING_KEY, JSON.stringify(pending));
          submit(pending);
        },
        onClose: function () {
          // Closed without paying: forget the reference, keep the typed answers.
          localStorage.removeItem(PENDING_KEY);
          busy(false);
          say('The payment window was closed before payment. Your documents are uploaded; press the button again when you are ready to pay.');
        }
      });
      handler.openIframe();
    } catch (err) {
      busy(false);
      say(err.message || 'Something went wrong. Please try again.');
    }
  });

  // A payment that went through but was not saved (for example the page closed)
  try {
    var saved = JSON.parse(localStorage.getItem(PENDING_KEY) || 'null');
    if (saved && saved.reference) {
      db.auth.getSession().then(function (s) {
        // Finish it only for the account that paid, never for whoever else is signed in here.
        var u = s.data.session && s.data.session.user;
        if (!u || !saved.email || String(u.email || '').toLowerCase() !== String(saved.email).toLowerCase()) return;
        show(4);
        say('We found a payment (' + saved.reference + ') that was not saved yet. Saving it now...', true);
        submit(saved);
      });
    }
  } catch (e) { /* ignore */ }

  // Restore typed answers from an earlier visit
  var draft = loadDraft();
  if (!draft) {
    db.auth.getSession().then(function (s) {
      var md = s.data.session && s.data.session.user.user_metadata;
      if (md && md.application_draft && !localStorage.getItem(PENDING_KEY)) {
        applyDraft(md.application_draft);
        say('Welcome back. Your answers from last time are filled in. Your documents need to be chosen again.', true);
      }
    });
  }
  if (draft && !localStorage.getItem(PENDING_KEY)) {
    var anyTyped = DRAFT_FIELDS.some(function (id) { return id !== 'course' && draft[id]; });
    if (anyTyped) say('Welcome back. Your answers from last time are filled in. Your documents need to be chosen again.', true);
  }

  // "Already paid?": sign in, then the server looks for a paid form fee from
  // this account and finishes the application from the payment record.
  var resumeForm = document.getElementById('resume-form');
  if (resumeForm) {
    var rStatus = document.getElementById('resume-status');
    var rBtn = document.getElementById('resume-btn');
    var rSay = function (msg, good) { rStatus.className = 'form-status ' + (good ? 'ok' : 'bad'); rStatus.textContent = msg; };
    resumeForm.addEventListener('submit', async function (e) {
      e.preventDefault();
      var em = document.getElementById('resume-email').value.trim().toLowerCase();
      var pw = document.getElementById('resume-password').value;
      if (!/^\S+@\S+\.\S+$/.test(em) || !pw) return rSay('Enter the email and password you applied with.');
      rBtn.disabled = true; rBtn.textContent = 'Checking...';
      try {
        var s0 = await db.auth.getSession();
        if (s0.data.session && s0.data.session.user.email !== em) await db.auth.signOut();
        var si = await db.auth.signInWithPassword({ email: em, password: pw });
        if (si.error) throw new Error('That email and password did not match an applicant account.');
        var r = await db.functions.invoke('submit-application', { body: { recover: true } });
        var data = r.data || {};
        if (r.error && r.error.context && typeof r.error.context.json === 'function') {
          try { data = await r.error.context.json(); } catch (x) { /* keep data */ }
        }
        if (data.status === 'success' || data.status === 'already_submitted') {
          localStorage.removeItem(PENDING_KEY); localStorage.removeItem(DRAFT_KEY);
          var st = data.student || { admission_no: data.admission_no };
          var f = data.fields || {};
          finish(st, { fields: { firstName: st.first_name || f.firstName, lastName: st.last_name || f.lastName, middleName: f.middleName,
            course: st.course_applied || f.course, phone: f.phone }, email: em, reference: data.reference || '' });
          return;
        }
        if (data.code === 'no_payment_found') {
          var who = (await db.auth.getUser()).data.user;
          var remote = who && who.user_metadata && who.user_metadata.application_draft;
          if (remote) {
            applyDraft(remote);
            document.getElementById('email').value = em;
            var go = Math.min(Math.max(Number(remote.part) || 1, 1), 4);
            show(go);
            rSay('Your application is open again where you stopped. Choose your passport photo and documents again before you pay.', true);
            return;
          }
          return rSay('You have an account but no saved application yet. Fill in the form on this page; you will not be charged twice.', true);
        }
        rSay(data.error || 'We could not finish your application. Please call the college.');
      } catch (err) {
        rSay(err.message || 'Something went wrong. Please try again.');
      } finally {
        rBtn.disabled = false; rBtn.textContent = 'Continue my application';
      }
    });
  }

  // Application slip
  document.getElementById('slip').addEventListener('click', function () {
    var s = lastStudent; if (!s) return;
    var doc = new window.jspdf.jsPDF();
    doc.setFillColor(15, 58, 29); doc.rect(0, 0, 210, 34, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont('times', 'bold'); doc.setFontSize(17);
    doc.text('ARRIDA College of Health Science Technology', 105, 15, { align: 'center' });
    doc.setFont('helvetica', 'normal'); doc.setFontSize(10);
    doc.text('Bakin Iku, Kaduna Road, Suleja, Niger State', 105, 23, { align: 'center' });
    doc.setTextColor(20, 20, 20); doc.setFontSize(14); doc.setFont('helvetica', 'bold');
    doc.text('Application slip', 20, 50);
    var y = 64;
    [['Application number', s.admission_no], ['Name', s.name], ['Programme', s.course], ['Email', s.email],
     ['Phone', s.phone], ['Payment reference', s.reference], ['Date', new Date().toLocaleDateString('en-NG')]]
      .forEach(function (r) {
        doc.setFont('helvetica', 'bold'); doc.setFontSize(11); doc.text(r[0], 20, y);
        doc.setFont('helvetica', 'normal'); doc.text(String(r[1] || ''), 75, y); y += 10;
      });
    doc.setFontSize(10); doc.setTextColor(90, 90, 90);
    doc.text('Bring this slip and your original documents to screening.', 20, y + 10);
    doc.save('ARRIDA-application-' + s.admission_no + '.pdf');
  });
})();

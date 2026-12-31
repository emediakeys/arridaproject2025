// Programmes, entry requirements and fees, read live from the college's own
// records, so a change in the staff portal shows here straight away.
// If the records can't be read (offline, or not set up yet), the page keeps
// the text it was built with.
(function () {
  var cfg = window.ARRIDA;
  if (!window.supabase || !cfg) return;
  var db = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function naira(n) { return '\u20a6' + Number(n).toLocaleString('en-NG', { maximumFractionDigits: 0 }); }
  function list(words) {
    if (words.length < 2) return words.join('');
    return words.slice(0, -1).join(', ') + ' and ' + words[words.length - 1];
  }
  function requirements(p) {
    var out = [];
    var subj = (p.required_subjects || []).filter(Boolean);
    var credits = p.min_credits || 5;
    var line = (['None', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine'][credits] || credits) +
      ' O\u2019Level credit' + (credits === 1 ? '' : 's') + ' (WAEC, NECO or NABTEB) in no more than ' +
      (p.max_sittings === 1 ? 'one sitting' : (p.max_sittings || 2) + ' sittings');
    if (subj.length) line += ', including ' + list(subj);
    out.push(line);
    if (p.jamb_required) out.push('A JAMB registration number');
    (p.other_requirements || []).forEach(function (r) { if (r) out.push(r); });
    return out;
  }
  function feesFor(fees, p) {
    return fees.filter(function (f) { return f.programme_id === p.id; });
  }
  function feeLabel(f) {
    var bits = [];
    if (f.level) bits.push('year ' + f.level);
    if (f.applies_to === 'new') bits.push('new students');
    if (f.applies_to === 'returning') bits.push('returning students');
    return esc(f.name) + (bits.length ? ' <span class="muted">(' + bits.join(', ') + ')</span>' : '') +
      (f.allow_instalments ? ' <span class="muted">, can be paid in instalments</span>' : '');
  }

  Promise.all([
    db.from('programmes').select('*').eq('active', true).order('sort_order'),
    db.from('fee_items').select('*').eq('active', true).order('amount')
  ]).then(function (r) {
    if (r[0].error || !r[0].data || !r[0].data.length) return;
    var progs = r[0].data;
    var fees = r[1].error ? [] : (r[1].data || []);

    // Programmes page
    var box = document.getElementById('programme-list');
    if (box) {
      var old = {};
      box.querySelectorAll('article.programme').forEach(function (a) {
        var h = a.querySelector('h2'); if (h) old[h.textContent.trim()] = a.querySelector('ul.tags');
      });
      box.innerHTML = progs.map(function (p, i) {
        var tags = old[p.name] ? old[p.name].outerHTML : '';
        var own = feesFor(fees, p);
        var years = p.duration_years ? '<p><b>Length:</b> ' + p.duration_years + ' year' + (p.duration_years > 1 ? 's' : '') +
          (p.award ? ', leading to a ' + esc(p.award) : '') + '</p>' : '';
        return '<article class="programme" id="p' + (i + 1) + '">' +
          '<div><span class="kicker">Programme ' + String(i + 1).padStart(2, '0') + '</span></div><div>' +
          '<h2>' + esc(p.name) + '</h2>' +
          (p.summary ? '<p class="lede">' + esc(p.summary) + '</p>' : '') +
          (p.description ? '<p>' + esc(p.description) + '</p>' : '') + years +
          (tags ? '<p><b>What you will learn</b></p>' + tags : '') +
          '<p class="req-head"><b>Entry requirements</b></p><ul class="req-list">' +
          requirements(p).map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul>' +
          (own.length ? '<p class="req-head"><b>Fees for this programme</b></p><table class="fee-table">' +
            own.map(function (f) { return '<tr><td>' + feeLabel(f) + '</td><td>' + naira(f.amount) + '</td></tr>'; }).join('') + '</table>' : '') +
          '<p style="margin-top:20px"><a class="btn" href="form.html?course=' + encodeURIComponent(p.name) + '">Apply for ' + esc(p.name) + '</a></p>' +
          '</div></article>';
      }).join('');
    }

    var table = document.getElementById('fee-table');
    var general = fees.filter(function (f) { return !f.programme_id; });
    if (table && general.length) {
      table.innerHTML = general.map(function (f) {
        return '<tr><td>' + feeLabel(f) + '</td><td>' + naira(f.amount) + '</td></tr>';
      }).join('');
    }

    // Home page list
    var home = document.getElementById('home-programmes');
    if (home) {
      home.innerHTML = progs.map(function (p, i) {
        return '<li><span class="num">' + String(i + 1).padStart(2, '0') + '</span><div><h3>' + esc(p.name) + '</h3><p>' +
          esc(p.summary || '') + '</p></div><a class="more" href="programmes.html#p' + (i + 1) + '">Details</a></li>';
      }).join('');
    }

    // Application form: programme choices
    var sel = document.getElementById('course');
    if (sel && sel.tagName === 'SELECT') {
      var keep = sel.value;
      sel.innerHTML = '<option value="">Choose a programme</option>' + progs.map(function (p) {
        return '<option>' + esc(p.name) + '</option>';
      }).join('');
      if (keep) sel.value = keep;
      sel.dispatchEvent(new Event('arrida:programmes'));
    }
  }).catch(function () { /* keep the built-in text */ });
})();

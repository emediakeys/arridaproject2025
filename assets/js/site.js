// ARRIDA public website: menu, college news (with sharing) and contact form.
(function () {
  'use strict';

  // Mobile menu
  var toggle = document.querySelector('.menu-toggle');
  var nav = document.getElementById('site-nav');
  if (toggle && nav) {
    toggle.addEventListener('click', function () {
      var open = nav.classList.toggle('open');
      toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
      toggle.textContent = open ? 'Close' : 'Menu';
    });
  }

  // Year in footer
  document.querySelectorAll('[data-year]').forEach(function (el) { el.textContent = new Date().getFullYear(); });

  var cfg = window.ARRIDA;
  var db = (window.supabase && cfg) ? window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY) : null;

  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  // Share a post: the phone's own share sheet where there is one, otherwise
  // copy the link (and offer WhatsApp, which most people here use).
  function share(n, btn) {
    var url = location.origin + location.pathname.replace(/[^\/]*$/, '') + 'news.html#news-' + n.id;
    var text = n.title + ' | ARRIDA College of Health Science Technology';
    if (navigator.share) { navigator.share({ title: n.title, text: text, url: url }).catch(function () {}); return; }
    var done = function (copied) {
      btn.insertAdjacentHTML('afterend', '<span class="news-shared">' + (copied ? 'Link copied. ' : '') +
        '<a href="https://wa.me/?text=' + encodeURIComponent(text + ' ' + url) + '" target="_blank" rel="noopener">Share on WhatsApp</a></span>');
      btn.remove();
    };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(url).then(function () { done(true); }, function () { done(false); });
    else done(false);
  }

  // News: the college's own posts, made by staff in the staff portal.
  var feed = document.querySelector('[data-news]');
  if (feed) {
    var limit = parseInt(feed.getAttribute('data-news'), 10) || 20;
    var empty = '<p class="news-empty">No news has been posted yet. Announcements from the college will appear here.</p>';
    if (!db) { feed.innerHTML = empty; }
    else {
      db.from('announcements').select('id, title, content, date')
        .eq('visibility', 'public').order('date', { ascending: false }).limit(limit)
        .then(function (res) {
          if (res.error || !res.data || !res.data.length) { feed.innerHTML = empty; return; }
          feed.innerHTML = res.data.map(function (n) {
            var d = new Date(n.date);
            var when = isNaN(d) ? '' : d.toLocaleDateString('en-NG', { day: 'numeric', month: 'long', year: 'numeric' });
            return '<article class="news-item" id="news-' + esc(n.id) + '"><time datetime="' + esc(n.date) + '">' + esc(when) + '</time>' +
                   '<h3>' + esc(n.title) + '</h3><p>' + esc(n.content) + '</p>' +
                   '<button type="button" class="news-share" data-share="' + esc(n.id) + '">Share</button></article>';
          }).join('');
          var posts = {}; res.data.forEach(function (n) { posts[n.id] = n; });
          feed.querySelectorAll('[data-share]').forEach(function (b) { b.addEventListener('click', function () { share(posts[b.getAttribute('data-share')], b); }); });
          // A shared link opens news.html at that post.
          var hit = location.hash && document.getElementById(location.hash.slice(1));
          if (hit) { hit.classList.add('news-target'); hit.scrollIntoView(); }
        }, function () { feed.innerHTML = empty; });
    }
  }

  // Contact form: saved to the contact_messages table, read in the admin portal
  var form = document.getElementById('contact-form');
  if (form) {
    var status = form.querySelector('.form-status');
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var ok = true;
      form.querySelectorAll('[required]').forEach(function (input) {
        var f = input.closest('.field');
        var bad = !input.value.trim() || (input.type === 'email' && !/^\S+@\S+\.\S+$/.test(input.value.trim()));
        if (f) f.classList.toggle('invalid', bad);
        if (bad) ok = false;
      });
      if (!ok) return;
      var btn = form.querySelector('button[type=submit]');
      btn.disabled = true; btn.textContent = 'Sending...';
      var data = {
        name: form.name.value.trim(),
        email: form.email.value.trim() || null,
        phone: form.phone.value.trim() || null,
        subject: form.subject.value.trim() || null,
        message: form.message.value.trim()
      };
      var done = function (good, msg) {
        status.className = 'form-status ' + (good ? 'ok' : 'bad');
        status.textContent = msg;
        btn.disabled = false; btn.textContent = 'Send message';
        if (good) form.reset();
      };
      if (!db) return done(false, 'The message could not be sent. Please call or email the college.');
      db.from('contact_messages').insert(data).then(function (res) {
        if (res.error) done(false, 'The message could not be sent. Please call or email the college.');
        else done(true, 'Thank you. Your message has reached the college office.');
      });
    });
  }
})();

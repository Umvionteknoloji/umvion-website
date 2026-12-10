/* Ziyaret istatistiği: çerezsiz, kişisel veri tutmadan sayfa görüntüleme ve olay sayar */
(function () {
  var API = 'https://umvion-istatistik.serdox.workers.dev/t';   // istatistik Worker adresi
  var live = /(^|\.)umvion\.com$/.test(location.hostname);
  window.umvTrack = function (e) {
    if (!live || e === '') return;
    var body = JSON.stringify(e ? { e: e, p: location.pathname } : { p: location.pathname, r: document.referrer, w: window.innerWidth });
    try { if (navigator.sendBeacon && navigator.sendBeacon(API, body)) return; } catch (x) {}
    try { fetch(API, { method: 'POST', body: body, keepalive: true, mode: 'no-cors' }); } catch (x) {}
  };
  window.umvTrack();
})();

/* Umvion – site betikleri */
(function () {
  // Mobil menü
  var btn = document.querySelector('.menu-toggle');
  var nav = document.getElementById('nav');
  if (btn && nav) {
    btn.addEventListener('click', function () {
      var open = nav.classList.toggle('is-open');
      btn.setAttribute('aria-expanded', open);
      btn.setAttribute('aria-label', open ? 'Menüyü kapat' : 'Menüyü aç');
    });
  }

  // Hizmetler sayfası: alt menüde bulunulan bölümü işaretle
  var links = document.querySelectorAll('.subnav a');
  if (links.length && 'IntersectionObserver' in window) {
    var map = {};
    links.forEach(function (a) { map[a.getAttribute('href').slice(1)] = a; });
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (!e.isIntersecting) return;
        links.forEach(function (a) { a.classList.remove('is-active'); });
        var a = map[e.target.id];
        if (a) { a.classList.add('is-active'); a.scrollIntoView({ block: 'nearest', inline: 'center' }); }
      });
    }, { rootMargin: '-45% 0px -50% 0px' });
    Object.keys(map).forEach(function (id) { var s = document.getElementById(id); if (s) io.observe(s); });
  }

  // Formlar: Cloudflare Worker + Resend ile doğrudan info@umvion.com'a gönderir
  document.querySelectorAll('form.js-form').forEach(function (form) {
    var msg = form.querySelector('.form-msg');
    var submit = form.querySelector('button[type="submit"]');
    var label = submit.textContent;
    var done = form.nextElementSibling && form.nextElementSibling.classList.contains('form-success') ? form.nextElementSibling : null;
    var showError = function (t) { msg.textContent = t; msg.classList.add('is-visible'); };

    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      msg.classList.remove('is-visible');
      var missing = [];
      ['name', 'email', 'message'].forEach(function (n) {
        var el = form.elements[n], field = el.closest('.field');
        var bad = !el.value.trim() || (n === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(el.value.trim()));
        field.classList.toggle('is-invalid', bad);
        if (bad) missing.push(el);
      });
      if (missing.length) { showError('Lütfen ad soyad, geçerli bir e-posta ve mesaj alanlarını doldurun.'); missing[0].focus(); return; }

      submit.disabled = true; submit.textContent = 'Gönderiliyor...';
      fetch(form.action, { method: 'POST', body: new FormData(form), headers: { Accept: 'application/json' } })
        .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { return r.ok && j.success !== false; }); })
        .then(function (ok) {
          if (!ok) throw new Error();
          if (window.umvTrack) umvTrack(form.closest('#demo-modal') && /UMİ/.test(document.querySelector('main') && document.querySelector('main').getAttribute('data-app') || '') ? 'umi-demo-gonder' : form.id === 'contact-form' ? 'iletisim-gonder' : '');
          form.reset(); form.hidden = true;
          if (done) { done.hidden = false; done.focus(); }
        })
        .catch(function () { showError('Mesaj gönderilemedi. Lütfen tekrar deneyin veya doğrudan info@umvion.com adresine yazın.'); })
        .then(function () { submit.disabled = false; submit.textContent = label; });
    });

    if (done) {
      var again = done.querySelector('[data-again]');
      if (again) again.addEventListener('click', function () { done.hidden = true; form.hidden = false; form.elements.name.focus(); });
    }
  });

  // Açılır pencereler (demo formu ve ekran görüntüsü büyütme)
  var modal = document.getElementById('demo-modal');
  var lightbox = document.getElementById('lightbox');
  var openDialog = function (d) { if (d.showModal) d.showModal(); else d.setAttribute('open', ''); };
  [modal, lightbox].forEach(function (d) {
    if (!d) return;
    d.addEventListener('click', function (e) {
      if (e.target === d || e.target.closest('[data-close]')) d.close();
    });
  });
  if (modal) {
    modal.addEventListener('close', function () {
      var f = modal.querySelector('form'), s = modal.querySelector('.form-success');
      if (s && !s.hidden) { s.hidden = true; f.hidden = false; }
    });
    document.querySelectorAll('[data-open-demo]').forEach(function (b) {
      b.addEventListener('click', function () { openDialog(modal); modal.querySelector('input[name="name"]').focus(); });
    });
  }
  if (lightbox) {
    var img = lightbox.querySelector('img');
    document.querySelectorAll('.shot').forEach(function (s) {
      s.addEventListener('click', function () {
        var i = s.querySelector('img');
        img.src = s.getAttribute('data-full'); img.alt = i.alt;
        openDialog(lightbox);
      });
    });
  }

  // Kaydırınca beliren "Demo isteyin" butonu
  var cta = document.getElementById('float-cta');
  var hero = document.getElementById('app-hero');
  if (cta && hero && 'IntersectionObserver' in window) {
    var dismissed = false;
    try { dismissed = sessionStorage.getItem('demo-cta-closed') === '1'; } catch (e) {}
    cta.hidden = false; cta.classList.add('is-hidden');
    new IntersectionObserver(function (entries) {
      if (dismissed) return;
      cta.classList.toggle('is-hidden', entries[0].isIntersecting);
    }, { threshold: 0.05 }).observe(hero);
    cta.querySelector('.float-close').addEventListener('click', function () {
      dismissed = true; cta.classList.add('is-hidden');
      try { sessionStorage.setItem('demo-cta-closed', '1'); } catch (e) {}
    });
  }
})();

/* UMİ tanıtım penceresi (ana sayfa) ve #demo ile demo formunu açma */
(function () {
  var open = function (d) { if (d.showModal) d.showModal(); else d.setAttribute('open', ''); };

  // umi.html#demo gibi bağlantılarla gelindiyse demo formunu aç
  var demo = document.getElementById('demo-modal');
  if (demo && location.hash === '#demo') {
    setTimeout(function () { open(demo); var n = demo.querySelector('input[name="name"]'); if (n) n.focus(); }, 300);
  }

  var promo = document.getElementById('umi-promo');
  if (!promo) return;
  var KEY = 'umi-promo-seen', DAYS = 3, seen = 0;
  try { seen = parseInt(localStorage.getItem(KEY) || '0', 10); } catch (e) {}
  if (seen && Date.now() - seen < DAYS * 864e5) return;

  promo.addEventListener('click', function (e) {
    if (e.target === promo || e.target.closest('[data-close]')) promo.close();
  });
  promo.addEventListener('close', function () {
    try { localStorage.setItem(KEY, String(Date.now())); } catch (e) {}
  });
  promo.querySelectorAll('a').forEach(function (a) {
    a.addEventListener('click', function () {
      if (window.umvTrack) umvTrack('umi-popup-tikla'); try { localStorage.setItem(KEY, String(Date.now())); } catch (e) {} });
  });
  setTimeout(function () { open(promo); if (window.umvTrack) umvTrack('umi-popup-acildi'); }, 1200);
})();

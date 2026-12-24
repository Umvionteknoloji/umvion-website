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

/* Dil: <html lang> 'en' ise İngilizce metinler kullanılır */
var UMV_EN = document.documentElement.lang === 'en';
var umvL = function (tr, en) { return UMV_EN ? en : tr; };

/* Dil seçici: tercih kaydedilir, otomatik yönlendirme bir daha bu tercihe göre yapılır */
document.querySelectorAll('[data-lang]').forEach(function (a) {
  a.addEventListener('click', function () { try { localStorage.setItem('umv-lang', a.getAttribute('data-lang')); } catch (e) {} });
});

/* Umvion – site betikleri */
(function () {
  // Mobil menü
  var btn = document.querySelector('.menu-toggle');
  var nav = document.getElementById('nav');
  if (btn && nav) {
    btn.addEventListener('click', function () {
      var open = nav.classList.toggle('is-open');
      btn.setAttribute('aria-expanded', open);
      btn.setAttribute('aria-label', open ? umvL('Menüyü kapat', 'Close menu') : umvL('Menüyü aç', 'Open menu'));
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
      if (missing.length) { showError(umvL('Lütfen ad soyad, geçerli bir e-posta ve mesaj alanlarını doldurun.', 'Please fill in your full name, a valid email address and your message.')); missing[0].focus(); return; }

      submit.disabled = true; submit.textContent = umvL('Gönderiliyor...', 'Sending...');
      fetch(form.action, { method: 'POST', body: new FormData(form), headers: { Accept: 'application/json' } })
        .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { return r.ok && j.success !== false; }); })
        .then(function (ok) {
          if (!ok) throw new Error();
          if (window.umvTrack) umvTrack(form.closest('#demo-modal') && /UMİ/.test(document.querySelector('main') && document.querySelector('main').getAttribute('data-app') || '') ? 'umi-demo-gonder' : form.id === 'contact-form' ? 'iletisim-gonder' : '');
          form.reset(); form.hidden = true;
          if (done) { done.hidden = false; done.focus(); }
        })
        .catch(function () { showError(umvL('Mesaj gönderilemedi. Lütfen tekrar deneyin veya doğrudan info@umvion.com adresine yazın.', 'Your message could not be sent. Please try again or write directly to info@umvion.com.')); })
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

/* UMİ tanıtım penceresi (tüm sayfalar), UMİ simgesi ve #demo ile demo formunu açma */
(function () {
  var open = function (d) { if (d.showModal) d.showModal(); else d.setAttribute('open', ''); };

  // umi.html#demo gibi bağlantılarla gelindiyse demo formunu aç
  var demo = document.getElementById('demo-modal');
  if (demo && location.hash === '#demo') {
    setTimeout(function () { open(demo); var n = demo.querySelector('input[name="name"]'); if (n) n.focus(); }, 300);
  }

  // UMİ tanıtım penceresi + sağ altta hareketli UMİ simgesi.
  // Her ziyarette (yeni sekme/oturum) pencere bir kez açılır; kapatılınca simge kalır.
  // Simge X ile kapatılırsa o ziyaret boyunca gösterilmez. Durum sessionStorage'da tutulur.
  if (document.querySelector('meta[name="robots"][content*="noindex"]') || document.querySelector('main[data-app]')) return;
  var KEY = 'umi-promo', state = '';
  try { state = sessionStorage.getItem(KEY) || ''; } catch (e) {}
  var save = function (v) { state = v; try { sessionStorage.setItem(KEY, v); } catch (e) {} };
  var track = function (e) { if (window.umvTrack) umvTrack(e); };
  var ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 14v-2a8 8 0 0 1 13.5-5.8"/><path d="M20 12v2"/><rect x="3" y="14" width="4" height="6" rx="1.5"/><rect x="17" y="14" width="4" height="6" rx="1.5"/><path d="M19 20a3 3 0 0 1-3 2h-2"/><path d="M19.5 2.5l.6 1.4 1.4.6-1.4.6-.6 1.4-.6-1.4-1.4-.6 1.4-.6z" fill="currentColor"/></svg>';

  var B = '';
  try { var sc = document.querySelector('script[src*="assets/js/main.js"]'); B = sc.getAttribute('src').split('assets/js/main.js')[0]; } catch (e) {}
  var U = B + (UMV_EN ? 'en/' : '') + 'umi.html';
  var promo = document.createElement('dialog');
  promo.className = 'promo'; promo.id = 'umi-promo'; promo.setAttribute('aria-labelledby', 'umi-promo-title');
  promo.innerHTML =
    '<button class="modal-close" type="button" data-close aria-label="' + umvL('Kapat', 'Close') + '">×</button>' +
    '<div class="promo-media"><img src="' + B + 'assets/img/apps/umi-tanitim.webp?v=3" alt="' + umvL('UMİ bir mağaza çağrısını karşılıyor ve çözüyor', 'UMİ answers and resolves a call from a store') + '" width="840" height="900"></div>' +
    '<div class="promo-body"><span class="new-badge">' + umvL('Yeni', 'New') + '</span>' +
    '<h2 id="umi-promo-title" tabindex="-1">' + umvL('Tanışın: UMİ, dijital helpdesk asistanınız', 'Meet UMİ, your digital helpdesk assistant') + '</h2>' +
    '<p>' + umvL('Helpdesk hattınıza gelen telefonları ilk çalışta karşılar, basit çağrıları adım adım çözer, gerisini özetiyle ekibinize aktarır.', 'It answers calls to your helpdesk line on the first ring, resolves simple calls step by step and hands the rest to your team with a summary.') + '</p>' +
    '<p class="promo-voice">' + umvL('Canlı insan sesine çok yakın, doğal bir sesle konuşur. Robot gibi değil, insan gibi.', 'It speaks in a natural voice very close to a live human. Like a person, not a robot.') + '</p>' +
    '<div class="promo-actions"><a class="btn btn--primary" href="' + U + '">' + umvL('UMİ’yi inceleyin', 'Explore UMİ') + '</a><a class="btn btn--ghost" href="' + U + '#demo">' + umvL('Demo isteyin', 'Request a demo') + '</a></div>' +
    '<button class="promo-later" type="button" data-close>' + umvL('Daha sonra', 'Maybe later') + '</button></div>';

  var bubble = document.createElement('div');
  bubble.className = 'umi-bubble'; bubble.hidden = true;
  bubble.innerHTML =
    '<span class="umi-bubble-tip" aria-hidden="true">' + umvL('Ben UMİ, tanışalım mı?', 'I’m UMİ, shall we meet?') + '</span>' +
    '<button class="umi-bubble-open" type="button" aria-label="' + umvL('UMİ tanıtımını aç', 'Open UMİ introduction') + '"><span class="umi-bubble-ring"></span><span class="umi-bubble-ring umi-bubble-ring--2"></span>' + ICON + '</button>' +
    '<button class="umi-bubble-x" type="button" aria-label="' + umvL('UMİ simgesini kapat', 'Close UMİ icon') + '">×</button>';
  document.body.appendChild(promo); document.body.appendChild(bubble);

  var showBubble = function () {
    bubble.hidden = false;
    requestAnimationFrame(function () { bubble.classList.add('is-in'); });
    setTimeout(function () { bubble.classList.add('tip-done'); }, 6000);
  };
  var openPromo = function () {
    bubble.classList.remove('is-in'); bubble.hidden = true;
    open(promo); var h = promo.querySelector('h2'); if (h) h.focus();
    track('umi-popup-acildi');
  };

  promo.addEventListener('click', function (e) {
    if (e.target === promo || e.target.closest('[data-close]')) promo.close();
  });
  promo.addEventListener('close', function () { if (state !== 'hidden') { save('bubble'); showBubble(); } });
  promo.querySelectorAll('a').forEach(function (a) {
    a.addEventListener('click', function () { track('umi-popup-tikla'); save('bubble'); });
  });
  bubble.querySelector('.umi-bubble-open').addEventListener('click', openPromo);
  bubble.querySelector('.umi-bubble-x').addEventListener('click', function () {
    save('hidden'); bubble.classList.remove('is-in');
    setTimeout(function () { bubble.hidden = true; }, 250);
  });

  if (state === 'hidden') return;
  if (state === 'bubble') { showBubble(); return; }
  save('bubble');
  setTimeout(openPromo, 1200);
})();

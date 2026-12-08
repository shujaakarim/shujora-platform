/* SHUJORA front-end behaviour. Progressive enhancement: every page works without JS. */
(function () {
  'use strict';
  var doc = document.documentElement;
  doc.classList.add('js');
  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // ---------- Header state & mobile menu ----------
  var header = document.querySelector('.site-header');
  if (header) {
    var onScroll = function () { header.classList.toggle('scrolled', window.scrollY > 24); };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
  }
  document.querySelectorAll('[data-menu-toggle]').forEach(function (btn) {
    var target = btn.getAttribute('data-menu-toggle') || 'menu-open';
    btn.addEventListener('click', function () {
      var open = !document.body.classList.contains(target);
      document.body.classList.toggle(target, open);
      btn.setAttribute('aria-expanded', String(open));
    });
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') {
      ['menu-open', 'sidebar-open'].forEach(function (c) { document.body.classList.remove(c); });
      document.querySelectorAll('[data-menu-toggle]').forEach(function (b) { b.setAttribute('aria-expanded', 'false'); });
    }
  });

  // ---------- Flash dismiss ----------
  document.querySelectorAll('[data-dismiss]').forEach(function (b) {
    b.addEventListener('click', function () { b.closest('.flash').remove(); });
  });
  var floating = document.querySelector('.flash-floating');
  if (floating) setTimeout(function () { floating.style.opacity = '0'; setTimeout(function () { floating.remove(); }, 400); }, 7000);

  // ---------- Confirmation dialogs for destructive actions ----------
  var dialog;
  function getDialog() {
    if (dialog) return dialog;
    dialog = document.createElement('dialog');
    dialog.className = 'confirm';
    dialog.setAttribute('aria-labelledby', 'confirm-title');
    dialog.innerHTML = '<h3 id="confirm-title">Please confirm</h3><p class="muted" id="confirm-msg"></p>' +
      '<div class="btn-row mt-1"><button type="button" class="btn btn-ghost" value="cancel">Cancel</button>' +
      '<button type="button" class="btn btn-danger" value="ok">Confirm</button></div>';
    document.body.appendChild(dialog);
    return dialog;
  }
  document.addEventListener('submit', function (e) {
    var form = e.target;
    var msg = form.getAttribute('data-confirm');
    if (!msg || form.dataset.confirmed === '1') return;
    if (typeof HTMLDialogElement === 'undefined') { if (!window.confirm(msg)) e.preventDefault(); return; }
    e.preventDefault();
    var d = getDialog();
    d.querySelector('#confirm-msg').textContent = msg;
    var ok = d.querySelector('[value=ok]');
    var cancel = d.querySelector('[value=cancel]');
    var submitter = e.submitter;
    var done = function (yes) {
      d.close();
      ok.onclick = cancel.onclick = null;
      if (yes) {
        form.dataset.confirmed = '1';
        if (form.requestSubmit) form.requestSubmit(submitter && submitter.form === form ? submitter : undefined); else form.submit();
      }
    };
    ok.onclick = function () { done(true); };
    cancel.onclick = function () { done(false); };
    d.showModal();
    cancel.focus();
  }, true);

  // ---------- Load bar on navigation / submit ----------
  var bar = document.createElement('div');
  bar.className = 'loadbar';
  document.body.appendChild(bar);
  var startBar = function () { bar.classList.add('go'); };
  document.addEventListener('submit', function (e) { if (!e.defaultPrevented) startBar(); });
  document.addEventListener('click', function (e) {
    var a = e.target.closest('a');
    if (a && a.href && a.origin === location.origin && !a.hasAttribute('download') && a.target !== '_blank' && !a.hash && !e.metaKey && !e.ctrlKey) startBar();
  });
  window.addEventListener('pageshow', function () { bar.classList.remove('go'); });

  // ---------- Reveal on scroll ----------
  var revealables = document.querySelectorAll('[data-reveal]');
  if ('IntersectionObserver' in window && !reduce) {
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (en.isIntersecting) {
          var el = en.target;
          var delay = parseInt(el.getAttribute('data-reveal') || '0', 10);
          setTimeout(function () { el.classList.add('in'); }, delay);
          io.unobserve(el);
        }
      });
    }, { rootMargin: '0px 0px -8% 0px' });
    revealables.forEach(function (el) { io.observe(el); });
  } else {
    revealables.forEach(function (el) { el.classList.add('in'); });
  }

  // ---------- GSAP enhancements (hero intro, subtle parallax) ----------
  if (window.gsap && !reduce) {
    var g = window.gsap;
    var heroTitle = document.querySelector('.hero h1');
    if (heroTitle) {
      g.from('.hero [data-intro]', { y: 28, opacity: 0, duration: 1.1, ease: 'expo.out', stagger: 0.09, delay: 0.1 });
      g.from('.hero-card', { y: 40, opacity: 0, duration: 1.2, ease: 'expo.out', delay: 0.35 });
    }
    if (window.ScrollTrigger) {
      g.registerPlugin(window.ScrollTrigger);
      document.querySelectorAll('[data-parallax]').forEach(function (el) {
        var amt = parseFloat(el.getAttribute('data-parallax')) || 40;
        g.to(el, { y: -amt, ease: 'none', scrollTrigger: { trigger: el, start: 'top bottom', end: 'bottom top', scrub: true } });
      });
      document.querySelectorAll('.pipeline').forEach(function (p) {
        g.from(p.children, { opacity: 0, x: -16, duration: .6, stagger: .08, ease: 'power3.out', scrollTrigger: { trigger: p, start: 'top 85%' } });
      });
    }
  }

  // ---------- Hero canvas: a ridgeline drawn as a living knowledge graph ----------
  var canvas = document.querySelector('.hero-canvas');
  if (canvas && canvas.getContext) {
    var ctx = canvas.getContext('2d');
    var onDark = !!canvas.closest('.auth-aside, .dark');
    var W, H, DPR, nodes = [], links = [], t0 = performance.now(), running = true;
    var mouse = { x: -9999, y: -9999 };
    function ridge(x, w, h, seed) {
      // layered sine "mountains"
      return h * (0.62 - 0.16 * Math.sin(x / w * 3.1 + seed) - 0.09 * Math.sin(x / w * 7.3 + seed * 2) - 0.05 * Math.sin(x / w * 13 + seed * 3));
    }
    function build() {
      DPR = Math.min(window.devicePixelRatio || 1, 2);
      W = canvas.clientWidth; H = canvas.clientHeight;
      canvas.width = W * DPR; canvas.height = H * DPR;
      ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
      nodes = []; links = [];
      var cols = Math.max(14, Math.round(W / 70));
      for (var layer = 0; layer < 3; layer++) {
        for (var i = 0; i <= cols; i++) {
          var x = (i / cols) * W + (layer % 2 ? W / cols / 2 : 0);
          var y = ridge(x, W, H, layer * 1.7) + layer * H * 0.09;
          nodes.push({ x: x, y: y, bx: x, by: y, layer: layer, ph: Math.random() * Math.PI * 2, hot: Math.random() < 0.08 });
        }
      }
      for (var a = 0; a < nodes.length; a++) {
        for (var b = a + 1; b < nodes.length; b++) {
          var dx = nodes[a].bx - nodes[b].bx, dy = nodes[a].by - nodes[b].by;
          var d = Math.sqrt(dx * dx + dy * dy);
          if (d < Math.max(90, W / cols * 1.35)) links.push([a, b, d]);
        }
      }
    }
    function frame(now) {
      if (!running) return;
      var t = (now - t0) / 1000;
      ctx.clearRect(0, 0, W, H);
      for (var i = 0; i < nodes.length; i++) {
        var n = nodes[i];
        var amp = reduce ? 0 : 3 + n.layer * 1.5;
        n.x = n.bx + Math.cos(t * 0.4 + n.ph) * amp;
        n.y = n.by + Math.sin(t * 0.6 + n.ph) * amp;
        var mx = n.x - mouse.x, my = n.y - mouse.y, md = Math.sqrt(mx * mx + my * my);
        if (md < 140 && !reduce) { n.x += mx / md * (140 - md) * 0.12; n.y += my / md * (140 - md) * 0.12; }
      }
      for (var k = 0; k < links.length; k++) {
        var L = links[k], A = nodes[L[0]], B = nodes[L[1]];
        var alpha = 0.10 + 0.08 * (2 - Math.min(A.layer, B.layer)) / 2;
        ctx.strokeStyle = (onDark ? 'rgba(134,239,172,' : 'rgba(21,128,61,') + (alpha * (onDark ? 1 : .9)).toFixed(3) + ')';
        ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(A.x, A.y); ctx.lineTo(B.x, B.y); ctx.stroke();
      }
      for (var j = 0; j < nodes.length; j++) {
        var N = nodes[j];
        var pulse = N.hot ? 1.5 + Math.sin(t * 2 + N.ph) * 0.8 : 0;
        ctx.fillStyle = N.hot ? 'rgba(34,197,94,0.95)' : (onDark ? 'rgba(253,251,247,' : 'rgba(38,38,38,') + (0.32 - N.layer * 0.08).toFixed(2) + ')';
        ctx.beginPath(); ctx.arc(N.x, N.y, (N.hot ? 2.6 : 1.5) + pulse * 0.4, 0, Math.PI * 2); ctx.fill();
        if (N.hot && !reduce) {
          ctx.strokeStyle = 'rgba(34,197,94,' + (0.3 - pulse * 0.08).toFixed(2) + ')';
          ctx.beginPath(); ctx.arc(N.x, N.y, 6 + pulse * 4, 0, Math.PI * 2); ctx.stroke();
        }
      }
      if (!reduce) requestAnimationFrame(frame);
    }
    build();
    requestAnimationFrame(frame);
    var rt;
    window.addEventListener('resize', function () { clearTimeout(rt); rt = setTimeout(function () { build(); if (reduce) requestAnimationFrame(frame); }, 150); });
    canvas.parentElement.addEventListener('pointermove', function (e) { var r = canvas.getBoundingClientRect(); mouse.x = e.clientX - r.left; mouse.y = e.clientY - r.top; });
    canvas.parentElement.addEventListener('pointerleave', function () { mouse.x = mouse.y = -9999; });
    document.addEventListener('visibilitychange', function () { running = !document.hidden; if (running && !reduce) requestAnimationFrame(frame); });
  }

  // ---------- Copy-to-clipboard (citations) ----------
  document.querySelectorAll('[data-copy]').forEach(function (b) {
    b.addEventListener('click', function () {
      var txt = b.getAttribute('data-copy');
      if (navigator.clipboard) navigator.clipboard.writeText(txt).then(function () { var o = b.textContent; b.textContent = 'Copied'; setTimeout(function () { b.textContent = o; }, 1500); });
    });
  });
})();

/*
 * The site's only behaviour script.
 *   - Quote form: the timing field, a double-submit guard and, when the build
 *     has a Turnstile site key, the Turnstile check. Turnstile's script is
 *     only fetched on the first interaction with the form, so pages load no
 *     third-party script. If it cannot load, the form shows the phone number.
 *   - Escape closes the desktop dropdowns; the mobile menu closes after a tap.
 *   - Before-and-after photos open larger in a light <dialog>.
 *   - The home slider (src/components/ServiceSlider.astro): tabs, arrows,
 *     swipe, pause / play and the timer (held only by keyboard focus inside).
 * Without JavaScript the menus and FAQs still work (CSS and <details>).
 */
(function () {
  'use strict';
  var doc = document;
  var TS_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
  var TS_TIMEOUT_MS = 12000;

  /* ---- Turnstile loader (shared by every form on the page) ---------- */
  var tsState = 'idle'; // idle | loading | ready | failed
  var tsWaiting = [];
  function loadTurnstile(cb) {
    if (tsState === 'ready') return cb(true);
    if (tsState === 'failed') return cb(false);
    tsWaiting.push(cb);
    if (tsState === 'loading') return;
    tsState = 'loading';
    var done = function (ok) {
      if (tsState !== 'loading') return;
      tsState = ok && window.turnstile ? 'ready' : 'failed';
      var list = tsWaiting;
      tsWaiting = [];
      for (var i = 0; i < list.length; i++) list[i](tsState === 'ready');
    };
    var s = doc.createElement('script');
    s.src = TS_SRC;
    s.async = true;
    s.onload = function () {
      done(true);
    };
    s.onerror = function () {
      done(false);
    };
    setTimeout(function () {
      done(false);
    }, TS_TIMEOUT_MS);
    doc.head.appendChild(s);
  }

  /* ---- Quote forms --------------------------------------------------- */
  var forms = doc.querySelectorAll('form.quote-form');
  for (var f = 0; f < forms.length; f++) setupForm(forms[f]);

  function setupForm(form) {
    var slot = form.querySelector('[data-turnstile]');
    var statusEl = form.querySelector('[data-ts-status]');
    var failEl = form.querySelector('[data-ts-fail]');
    var btn = form.querySelector('button[type="submit"]');
    var widget = null;
    var token = '';
    var waiting = false;

    function status(text) {
      if (statusEl) statusEl.textContent = text;
    }
    function fail() {
      waiting = false;
      status('');
      if (failEl) failEl.hidden = false;
      release();
    }
    function release() {
      if (btn) {
        btn.removeAttribute('data-busy');
        btn.removeAttribute('aria-disabled');
      }
    }
    function submitNow() {
      if (typeof form.requestSubmit === 'function') form.requestSubmit();
      else form.submit();
    }
    function ensureWidget() {
      if (!slot || widget !== null) return;
      loadTurnstile(function (ok) {
        if (!ok) return fail();
        try {
          widget = window.turnstile.render(slot, {
            sitekey: slot.getAttribute('data-sitekey'),
            action: 'enquiry',
            appearance: 'interaction-only',
            size: 'flexible',
            callback: function (t) {
              token = t;
              if (waiting) {
                waiting = false;
                status('');
                submitNow();
              }
            },
            'expired-callback': function () {
              token = '';
            },
            'error-callback': function () {
              fail();
            },
          });
        } catch (e) {
          fail();
        }
      });
    }

    if (slot) {
      form.addEventListener('focusin', ensureWidget, { once: true });
      form.addEventListener('pointerdown', ensureWidget, { once: true });
    }

    form.addEventListener('submit', function (e) {
      if (btn && btn.getAttribute('data-busy') === '1') {
        e.preventDefault();
        return;
      }
      if (slot && !token) {
        // Wait for the spam check, then send on its own.
        e.preventDefault();
        if (failEl && !failEl.hidden) return;
        waiting = true;
        status('Running a quick spam check…');
        ensureWidget();
        setTimeout(function () {
          if (waiting) fail();
        }, TS_TIMEOUT_MS + 3000);
        return;
      }
      var field = form.querySelector('[data-elapsed]');
      if (field) field.value = String(Math.round(performance.now()));
      if (btn) {
        btn.setAttribute('data-busy', '1');
        btn.setAttribute('aria-disabled', 'true');
      }
    });
  }

  /* Coming back with the Back button: let the form be sent again. */
  window.addEventListener('pageshow', function () {
    var busy = doc.querySelectorAll('button[data-busy]');
    for (var j = 0; j < busy.length; j++) {
      busy[j].removeAttribute('data-busy');
      busy[j].removeAttribute('aria-disabled');
    }
  });

  /* ---- Desktop dropdowns: Escape closes and returns focus ------------- */
  var subs = doc.querySelectorAll('.has-sub');
  for (var k = 0; k < subs.length; k++) {
    (function (item) {
      item.addEventListener('keydown', function (e) {
        if (e.key !== 'Escape') return;
        item.classList.add('is-closed');
        var top = item.querySelector('a');
        if (top) top.focus();
      });
      item.addEventListener('mouseleave', function () {
        item.classList.remove('is-closed');
      });
      item.addEventListener('focusout', function (e) {
        if (!item.contains(e.relatedTarget)) item.classList.remove('is-closed');
      });
    })(subs[k]);
  }

  /* ---- Mobile menu (<details>) ---------------------------------------- */
  var menu = doc.querySelector('details.m-menu');
  if (menu) {
    menu.addEventListener('click', function (e) {
      if (e.target.closest && e.target.closest('a')) menu.open = false;
    });
    doc.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && menu.open) {
        menu.open = false;
        var s = menu.querySelector('summary');
        if (s) s.focus();
      }
    });
  }

  /* ---- Home slider: one slide per service (ServiceSlider.astro) ------- */
  // The slides already share one grid cell and the controls are already in
  // place before this runs (CSS), so it only moves classes: no layout shift.
  // The interval is the page's data-interval, the same constant as the CSS
  // fill (--slide-interval). Starts as soon as the page has loaded and keeps
  // going wherever the pointer is (a pointer resting on the photo, or the tap a
  // phone turns into a mouse "enter", must not stop it). It holds only while
  // KEYBOARD focus is inside (:focus-visible): a mouse click or tap on a tab or
  // arrow focuses that button in most browsers, and that must not leave it held.
  // A hidden browser tab stops the timer; coming back starts a fresh interval.
  // Never advances on its own under prefers-reduced-motion (the play button
  // still starts it).
  var sliders = doc.querySelectorAll('[data-slider]');
  for (var si = 0; si < sliders.length; si++) setupSlider(sliders[si]);

  function setupSlider(root) {
    var slides = Array.prototype.slice.call(root.querySelectorAll('[data-slide]'));
    var tabs = Array.prototype.slice.call(root.querySelectorAll('[data-tab]'));
    var toggle = root.querySelector('[data-toggle]');
    var area = root.querySelector('.sl-slides');
    var tabRow = root.querySelector('.sl-tabs');
    if (slides.length < 2 || !toggle || !area) return;
    var interval = parseInt(root.getAttribute('data-interval'), 10) || 4000;
    var motion = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
    var index = 0;
    var playing = !(motion && motion.matches);
    var hold = false;
    var timer = 0;

    // The next slide's photo starts loading before it slides in.
    function warm(i) {
      var img = slides[(i + slides.length) % slides.length].querySelector('img[loading="lazy"]');
      if (img) img.loading = 'eager';
    }
    function show(i, dir) {
      var next = (i + slides.length) % slides.length;
      if (next === index) return;
      var incoming = slides[next];
      var outgoing = slides[index];
      // Put the incoming slide on the side it enters from, without animating that move.
      incoming.classList.add('sl-jump');
      incoming.classList.toggle('is-before', dir < 0);
      void incoming.offsetWidth;
      incoming.classList.remove('sl-jump');
      outgoing.classList.toggle('is-before', dir > 0);
      outgoing.classList.remove('is-active');
      incoming.classList.add('is-active');
      outgoing.setAttribute('inert', '');
      incoming.removeAttribute('inert');
      index = next;
      for (var t = 0; t < tabs.length; t++) tabs[t].setAttribute('aria-pressed', t === index ? 'true' : 'false');
      // Keep the active tab in view on a phone without scrolling the page.
      if (tabRow && tabRow.scrollWidth > tabRow.clientWidth) tabRow.scrollLeft = tabs[index].offsetLeft - 12;
      warm(index + 1);
    }
    function schedule() {
      window.clearTimeout(timer);
      var run = playing && !hold && !doc.hidden;
      root.classList.toggle('is-running', run);
      area.setAttribute('aria-live', playing ? 'off' : 'polite');
      if (run) {
        timer = window.setTimeout(function () {
          show(index + 1, 1);
          restart();
        }, interval);
      }
    }
    // Restart the tab's fill together with the timer.
    function restart() {
      root.classList.remove('is-running');
      void root.offsetWidth;
      schedule();
    }
    function setHold(v) {
      if (hold === v) return;
      hold = v;
      restart();
    }
    function label() {
      toggle.setAttribute('aria-label', (playing ? toggle.getAttribute('data-pause') : toggle.getAttribute('data-play')) || '');
      root.classList.toggle('is-paused', !playing);
    }

    tabs.forEach(function (tab, n) {
      tab.addEventListener('click', function () {
        show(n, n > index ? 1 : -1);
        restart();
      });
    });
    Array.prototype.forEach.call(root.querySelectorAll('[data-step]'), function (btn) {
      btn.addEventListener('click', function () {
        var step = Number(btn.getAttribute('data-step')) < 0 ? -1 : 1;
        show(index + step, step);
        restart();
      });
    });
    toggle.addEventListener('click', function () {
      playing = !playing;
      label();
      restart();
    });
    // Keyboard focus only: a clicked or tapped control does not match :focus-visible.
    function keyboardFocus(el) {
      try {
        return el.matches(':focus-visible');
      } catch (e) {
        return true; // a browser without :focus-visible: hold, as before
      }
    }
    root.addEventListener('focusin', function (e) { setHold(keyboardFocus(e.target)); });
    root.addEventListener('focusout', function (e) {
      if (!root.contains(e.relatedTarget)) setHold(false);
    });
    // A click or tap on the control that already has keyboard focus fires no focusin.
    root.addEventListener('pointerdown', function () { setHold(false); });
    doc.addEventListener('visibilitychange', restart);
    // Back to the page from the back / forward cache: a fresh interval.
    window.addEventListener('pageshow', function (e) { if (e.persisted) restart(); });
    // A short sideways swipe changes the slide; vertical scrolling is left alone.
    var x0 = null;
    var y0 = 0;
    area.addEventListener('touchstart', function (e) {
      x0 = e.touches.length === 1 ? e.touches[0].clientX : null;
      y0 = e.touches.length === 1 ? e.touches[0].clientY : 0;
    }, { passive: true });
    area.addEventListener('touchend', function (e) {
      if (x0 === null || !e.changedTouches.length) return;
      var dx = e.changedTouches[0].clientX - x0;
      var dy = e.changedTouches[0].clientY - y0;
      x0 = null;
      if (Math.abs(dx) < 50 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
      var step = dx < 0 ? 1 : -1;
      show(index + step, step);
      restart();
    }, { passive: true });
    for (var s = 1; s < slides.length; s++) slides[s].setAttribute('inert', '');
    root.classList.add('is-js');
    label();
    warm(1);
    schedule();
  }

  /* ---- Before-and-after photos: a light dialog for the large view ------ */
  // Each photo links to its large file; without JavaScript (or <dialog>) the
  // link just opens the image. Escape, the close button or a click outside
  // closes it; focus returns to the photo.
  var box = null;
  var opener = null;
  function lightbox() {
    if (box) return box;
    box = doc.createElement('dialog');
    box.className = 'lightbox';
    box.setAttribute('aria-label', 'Photo');
    var close = doc.createElement('button');
    close.type = 'button';
    close.className = 'lb-close';
    close.setAttribute('aria-label', 'Close');
    close.textContent = '×';
    var img = doc.createElement('img');
    img.alt = '';
    box.appendChild(close);
    box.appendChild(img);
    close.addEventListener('click', function () { box.close(); });
    box.addEventListener('click', function (e) { if (e.target === box) box.close(); });
    box.addEventListener('close', function () { if (opener) opener.focus(); });
    doc.body.appendChild(box);
    return box;
  }
  doc.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a[data-lightbox]');
    if (!a || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    if (typeof HTMLDialogElement !== 'function') return;
    e.preventDefault();
    var d = lightbox();
    var img = d.querySelector('img');
    var thumb = a.querySelector('img');
    img.src = a.href;
    img.alt = thumb ? thumb.alt : '';
    opener = a;
    d.showModal();
  });
})();

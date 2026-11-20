/* MKC Admin — single-file SPA. */
(function () {
  'use strict';

  var app = document.getElementById('app');
  var state = {
    me: null,
    route: 'dashboard',
    routeParams: {},
    loading: false,
    toast: null,
    // caches
    reps: null, appointments: null, settings: null, availability: null, // for the active rep
    inquiries: null, gcal: null, myProfile: null,
    changelog: null, _clKind: 'all'
  };

  function isSuper() { return state.me && state.me.role === 'super_admin'; }
  function isStaffAdmin() { return state.me && (state.me.role === 'super_admin' || state.me.role === 'admin'); }

  /* ---------- tiny DOM builder ---------- */
  function h(tag, attrs, kids) {
    var el = document.createElement(tag);
    attrs = attrs || {};
    for (var k in attrs) {
      var v = attrs[k];
      if (k === 'class') el.className = v;
      else if (k === 'html') el.innerHTML = v;
      else if (k.indexOf('on') === 0 && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
      else if (v === true) el.setAttribute(k, '');
      else if (v != null && v !== false) el.setAttribute(k, v);
    }
    (Array.isArray(kids) ? kids : (kids != null ? [kids] : [])).forEach(function (kid) {
      if (kid == null || kid === false) return;
      el.appendChild(typeof kid === 'string' ? document.createTextNode(kid) : kid);
    });
    return el;
  }
  function icon(name) {
    // Simple monogram icons using unicode + CSS classes; no icon library.
    var map = { dashboard: '\u25c6', reps: '\u2630', availability: '\u25d4', meetings: '\u25a4', bookings: '\u25b1', settings: '\u2699', requests: '\u2709', 'my-profile': '\u25c9', 'my-bookings': '\u25b1', 'my-availability': '\u25d4', changelog: '\u2726' };
    return h('span', { class: 'icon' }, map[name] || '•');
  }

  /* ---------- fetch wrapper ---------- */
  function api(path, opts) {
    opts = opts || {};
    opts.headers = Object.assign({ 'Content-Type': 'application/json' }, opts.headers || {});
    opts.credentials = 'same-origin';
    if (opts.body && typeof opts.body !== 'string') opts.body = JSON.stringify(opts.body);
    return fetch(path, opts).then(function (r) {
      return r.text().then(function (t) {
        var d = t ? JSON.parse(t) : null;
        if (!r.ok) throw Object.assign(new Error((d && d.error) || 'Request failed'), { status: r.status, data: d });
        return d;
      });
    });
  }

  function toast(msg, kind) {
    state.toast = { msg: msg, kind: kind || 'ok' };
    render();
    clearTimeout(toast.timer);
    toast.timer = setTimeout(function () { state.toast = null; render(); }, 4000);
  }

  /* ---------- router ---------- */
  function parseHash() {
    var raw = (location.hash || '').replace(/^#\/?/, '');
    var parts = raw.split('/');
    var route = parts[0] || 'dashboard';
    var params = {};
    if (parts[1]) params.id = parts[1];
    return { route: route, params: params };
  }
  function nav(to) { location.hash = '#/' + to; }
  window.addEventListener('hashchange', function () {
    var r = parseHash(); state.route = r.route; state.routeParams = r.params; loadForRoute();
  });

  /* ---------- auth boot ---------- */
  function boot() {
    // If the URL has an error query from the auth callback, show it.
    var qs = new URLSearchParams(location.search);

    // The Google callback redirects back here with its outcome.
    var gcalOk = qs.get('gcal'), gcalErr = qs.get('gcalerr');
    if (gcalOk || gcalErr) {
      history.replaceState({}, '', location.pathname + location.hash);
      setTimeout(function () { toast(gcalOk || gcalErr, gcalOk ? 'ok' : 'err'); }, 300);
    }

    var err = qs.get('e');
    if (err) {
      history.replaceState({}, '', location.pathname);
      var msgs = { bad: 'That link was malformed.', badlink: 'That sign-in link is invalid.',
        used: 'That link has already been used. Ask for a new one.',
        expired: 'That link expired. Ask for a new one.',
        notallowed: 'This email isn’t on the admin allowlist.',
        server: 'Something went wrong. Try again.' };
      state.pendingLoginErr = msgs[err] || 'Something went wrong.';
    }
    api('/api/auth-me').then(function (d) {
      state.me = d && d.authenticated ? d : null;
      if (state.me) {
        var isSA = isStaffAdmin();
        var r = parseHash();
        // Redirect rep away from admin routes at boot.
        var adminOnlyRoutes = ['dashboard','bookings','reps','availability','meetings','settings'];
        if (!isSA && adminOnlyRoutes.indexOf(r.route) >= 0) r.route = 'my-profile';
        // Redirect admin away from rep routes at boot.
        var repOnlyRoutes = ['my-profile','my-bookings','my-availability'];
        if (isSA && repOnlyRoutes.indexOf(r.route) >= 0) r.route = 'dashboard';
        state.route = r.route; state.routeParams = r.params;
        render(); loadForRoute();
        // Never let release notes get in the way of the app loading.
        setTimeout(checkWhatsNew, 350);
      } else {
        renderLogin();
      }
    }).catch(function () { renderLogin(); });
  }

  /* ---------- LOGIN ---------- */
  function renderLogin() {
    app.textContent = '';
    var emailInput = h('input', { type: 'email', id: 'em', placeholder: 'you@company.com', required: true, autofocus: true, autocomplete: 'email' });
    var submit = h('button', { class: 'btn btn-primary', type: 'button', style: 'width:100%;justify-content:center;padding:12px' }, 'Send sign-in link');
    var msg = h('div', { style: 'margin-top:14px;font-size:13px;text-align:center;color:var(--steel);min-height:20px' });
    if (state.pendingLoginErr) { msg.textContent = state.pendingLoginErr; msg.style.color = 'var(--danger)'; state.pendingLoginErr = null; }
    var busy = false;
    submit.addEventListener('click', function () {
      if (busy) return;
      var e = (emailInput.value || '').trim();
      if (!e || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e)) { msg.textContent = 'Please check that email address.'; msg.style.color = 'var(--danger)'; return; }
      busy = true; submit.disabled = true; submit.textContent = 'Sending…';
      api('/api/auth-request', { method: 'POST', body: { email: e } })
        .then(function (d) {
          msg.style.color = 'var(--steel)'; msg.textContent = d.message || 'If that email is authorised, a sign-in link is on the way.';
          submit.textContent = 'Link sent'; submit.style.background = 'var(--success)'; submit.style.borderColor = 'var(--success)';
        })
        .catch(function (e) {
          busy = false; submit.disabled = false; submit.textContent = 'Send sign-in link';
          msg.style.color = 'var(--danger)'; msg.textContent = e.message || 'Something went wrong.';
        });
    });
    emailInput.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') submit.click(); });

    var card = h('div', { class: 'login-card' }, [
      h('div', { class: 'brand' }, h('img', { src: 'assets/logo-dark.png', alt: 'MKC' })),
      h('h1', {}, 'Sign in'),
      h('p', {}, 'Enter your email. We’ll send you a one-time sign-in link, good for 15 minutes.'),
      h('div', { class: 'field', style: 'gap:10px' }, [
        h('label', { for: 'em' }, 'Work email'),
        emailInput,
        submit
      ]),
      msg
    ]);
    app.appendChild(h('div', { class: 'login-shell' }, card));
  }

  /* ---------- SHELL ---------- */
  function render() {
    if (!state.me) return renderLogin();
    app.textContent = '';
    app.appendChild(h('div', { class: 'app-shell' }, [ sidebar(), main() ]));
    if (state.toast) app.appendChild(h('div', { class: 'toast ' + state.toast.kind }, state.toast.msg));
  }

  function sidebar() {
    var isSA = isStaffAdmin();
    var repLinks = [['my-profile', 'My Profile'], ['my-bookings', 'My Bookings'], ['my-availability', 'My Availability'], ['requests', 'Requests'], ['changelog', 'Changelog']];
    var adminLinks = [['dashboard', 'Dashboard'], ['bookings', 'Bookings'], ['requests', 'Requests'], ['reps', 'Team'], ['availability', 'Availability'], ['meetings', 'Meeting types'], ['settings', 'Settings'], ['changelog', 'Changelog']];
    var links = isSA ? adminLinks : repLinks;
    return h('aside', { class: 'sidebar' }, [
      h('a', { class: 'brand', href: '#/' + (isStaffAdmin() ? 'dashboard' : 'my-profile'), 'aria-label': 'MKC Passport home' }, [
        h('img', { src: 'assets/logo-light.png', alt: 'MKC' }),
        h('span', { class: 'brand-tag' }, state.me.role === 'super_admin' ? 'Super' : (state.me.role === 'admin' ? 'Admin' : 'Passport'))
      ]),
      h('nav', {}, links.map(function (l) {
        return h('a', { href: '#/' + l[0], class: state.route === l[0] ? 'on' : '' }, [icon(l[0]), h('span', {}, l[1])]);
      })),
      h('div', { class: 'launch' }, [
        h('a', {
          href: (state.me && state.me.crmUrl) || 'https://c1jumpw.github.io/jtg-tools/mkc-crm/',
          target: '_blank', rel: 'noopener'
        }, [
          h('span', { class: 'launch-icon', 'aria-hidden': 'true' }, '\u2197'),
          h('span', {}, 'Open MKC CRM')
        ])
      ]),
      h('div', { class: 'foot' }, [
        h('div', { class: 'who' }, state.me.fullName || state.me.email),
        h('div', {}, state.me.email),
        h('button', {
          onclick: function () {
            api('/api/auth-me?action=logout', { method: 'POST' }).finally(function () { state.me = null; renderLogin(); });
          }
        }, 'Sign out')
      ])
    ]);
  }

  function main() {
    var wrap = h('div', {});
    // Mobile nav (route switcher)
    var isSA = isStaffAdmin();
    var navRoutes = isSA
      ? ['dashboard','bookings','requests','reps','availability','meetings','settings','changelog']
      : ['my-profile','my-bookings','my-availability','requests','changelog'];
    var navLabels = { dashboard:'Dashboard', bookings:'Bookings', requests:'Requests', reps:'Team', availability:'Availability', meetings:'Meeting types', settings:'Settings', 'my-profile':'My Profile', 'my-bookings':'My Bookings', 'my-availability':'My Availability', changelog:'Changelog' };
    var mn = h('div', { class: 'mobilenav' }, [
      h('span', { style: 'font:800 13px;letter-spacing:.14em;text-transform:uppercase' }, 'MKC'),
      h('select', { onchange: function (e) { nav(e.target.value); } },
        navRoutes.map(function (r) { var o = h('option', { value: r }, navLabels[r]||r); if (state.route === r) o.selected = true; return o; }))
    ]);
    wrap.appendChild(mn);

    var m = h('div', { class: 'main' });
    var isSA = isStaffAdmin();
    if (state.route === 'dashboard') m.appendChild(viewDashboard());
    else if (state.route === 'bookings') m.appendChild(viewBookings());
    else if (state.route === 'reps') m.appendChild(isSA ? viewReps() : h('div', { class: 'empty' }, 'Access restricted.'));
    else if (state.route === 'availability') m.appendChild(isSA ? viewAvailability() : h('div', { class: 'empty' }, 'Access restricted.'));
    else if (state.route === 'meetings') m.appendChild(isSA ? viewMeetingTypes() : h('div', { class: 'empty' }, 'Access restricted.'));
    else if (state.route === 'settings') m.appendChild(isSA ? viewSettings() : h('div', { class: 'empty' }, 'Access restricted.'));
    else if (state.route === 'requests') m.appendChild(viewRequests());
    else if (state.route === 'my-profile') m.appendChild(viewMyProfile());
    else if (state.route === 'my-bookings') m.appendChild(viewMyBookings());
    else if (state.route === 'my-availability') m.appendChild(viewMyAvailability());
    else if (state.route === 'changelog') m.appendChild(viewChangelog());
    else m.appendChild(h('div', { class: 'empty' }, 'Not found.'));
    wrap.appendChild(m);
    return wrap;
  }

  function loadForRoute() {
    if (!state.me) return;
    var isSA = isStaffAdmin();
    // Redirect reps away from admin-only routes.
    if (!isSA && ['dashboard','bookings','reps','availability','meetings','settings'].indexOf(state.route) >= 0) {
      nav('my-profile'); return;
    }
    if (state.route === 'dashboard') {
      state.loading = true; render();
      Promise.all([
        api('/api/appointments?filter=upcoming&limit=100').then(function (d) { state.appointments = d.appointments; }),
        state.reps ? Promise.resolve() : api('/api/reps').then(function (d) { state.reps = d.reps; })
      ]).then(function () { state.loading = false; render(); })
        .catch(function (e) { state.loading = false; toast(e.message, 'err'); });
      return;
    }
    if (state.route === 'bookings') return loadAppointments();
    if (state.route === 'reps' || state.route === 'availability') return loadReps();
    if (state.route === 'meetings' || state.route === 'settings') return loadSettings();
    if (state.route === 'requests') return loadRequests();
    if (state.route === 'my-profile' || state.route === 'my-availability') return loadMyProfile();
    if (state.route === 'my-bookings') return loadMyBookings();
    if (state.route === 'changelog') return loadChangelog();
  }

  function loadAppointments() {
    state.loading = true; render();
    var f = state.route === 'dashboard' ? 'upcoming' : (state._bookingFilter || 'upcoming');
    api('/api/appointments?filter=' + f + '&limit=100')
      .then(function (d) { state.appointments = d.appointments; state.loading = false; render(); })
      .catch(function (e) { state.loading = false; toast(e.message, 'err'); });
  }
  function loadReps() {
    state.loading = true; render();
    api('/api/reps').then(function (d) {
      state.reps = d.reps; state.loading = false;
      // Also need meeting types for the assignment picker in the rep modal.
      if (!state.settings) return api('/api/settings').then(function (s) { state.settings = s; render(); });
      render();
    }).catch(function (e) { state.loading = false; toast(e.message, 'err'); });
  }
  function loadSettings() {
    state.loading = true; render();
    api('/api/settings').then(function (d) { state.settings = d; state.loading = false; render(); })
      .catch(function (e) { state.loading = false; toast(e.message, 'err'); });
  }

  /* ---------- VIEWS ---------- */

  function viewDashboard() {
    var wrap = h('div', {});
    wrap.appendChild(h('div', { class: 'page-head' }, [
      h('div', {}, [h('h1', {}, 'Dashboard'), h('div', { class: 'sub' }, 'Overview of upcoming bookings and team.')])
    ]));
    var appts = state.appointments || [];
    var reps = state.reps || [];
    var now = Date.now();
    var upcoming = appts.filter(function (a) { return new Date(a.starts_at).getTime() >= now && a.status === 'confirmed'; });
    var this7 = upcoming.filter(function (a) { return new Date(a.starts_at).getTime() - now <= 7 * 86400000; });
    wrap.appendChild(h('div', { class: 'grid-cards', style: 'margin-bottom:24px' }, [
      h('div', { class: 'stat' }, [ h('div', { class: 'n' }, String(upcoming.length)), h('div', { class: 'l' }, 'Upcoming') ]),
      h('div', { class: 'stat' }, [ h('div', { class: 'n' }, String(this7.length)), h('div', { class: 'l' }, 'This week') ]),
      h('div', { class: 'stat' }, [ h('div', { class: 'n' }, String(reps.filter(function(r){return r.active;}).length)), h('div', { class: 'l' }, 'Active team') ])
    ]));

    wrap.appendChild(h('div', { class: 'card' }, [
      h('h2', {}, 'Next 5 bookings'),
      upcoming.length ? bookingTable(upcoming.slice(0, 5), false) : h('div', { class: 'empty' }, 'Nothing on the calendar yet.')
    ]));
    return wrap;
  }

  function viewBookings() {
    var wrap = h('div', {});
    var filter = state._bookingFilter || 'upcoming';
    wrap.appendChild(h('div', { class: 'page-head' }, [
      h('div', {}, [h('h1', {}, 'Bookings'), h('div', { class: 'sub' }, 'Every booking, filterable.')]),
      h('div', { class: 'pill-tabs' }, ['upcoming', 'past', 'cancelled', 'all'].map(function (f) {
        return h('button', {
          class: filter === f ? 'on' : '',
          onclick: function () { state._bookingFilter = f; loadAppointments(); }
        }, f[0].toUpperCase() + f.slice(1));
      }))
    ]));
    if (state.loading) wrap.appendChild(h('div', { class: 'loading' }, 'Loading…'));
    else if (!state.appointments || state.appointments.length === 0) wrap.appendChild(h('div', { class: 'empty' }, 'No bookings in this view.'));
    else wrap.appendChild(h('div', { class: 'card' }, bookingTable(state.appointments, true)));
    return wrap;
  }

  function bookingTable(rows, allowCancel) {
    var body = rows.map(function (r) {
      var d = new Date(r.starts_at);
      var when = d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }) + ' · ' +
                 d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
      var tzHint = ' ' + Intl.DateTimeFormat().resolvedOptions().timeZone;
      var statusBadge = r.status === 'confirmed'
        ? h('span', { class: 'badge on' }, r.mode === 'virtual' ? 'Virtual' : 'In person')
        : h('span', { class: 'badge off' }, r.status);
      var crm = r.crm_entry_id
        ? h('span', { class: 'badge blue', title: r.crm_entry_id }, 'CRM')
        : (r.crm_sync_error ? h('span', { class: 'badge warn', title: r.crm_sync_error }, 'CRM err') : null);
      return h('tr', {}, [
        h('td', {}, [ h('div', { style: 'font-weight:700' }, when), h('div', { style: 'font-size:12px;color:var(--steel)' }, tzHint) ]),
        h('td', {}, [
          h('div', { style: 'font-weight:600' }, r.guest_name),
          h('div', { style: 'font-size:13px;color:var(--steel)' }, [ h('a', { href: 'mailto:' + r.guest_email }, r.guest_email) ]),
          r.guest_company ? h('div', { style: 'font-size:12px;color:var(--dim)' }, r.guest_company) : null
        ]),
        h('td', {}, r.repName),
        h('td', {}, [ statusBadge, ' ', crm ]),
        allowCancel ? h('td', { class: 'row-actions' }, r.status === 'confirmed'
          ? h('button', { class: 'btn-link', onclick: cancelBooking.bind(null, r.id) }, 'Cancel')
          : null) : null
      ]);
    });
    return h('table', { class: 'data' }, [
      h('thead', {}, h('tr', {}, [
        h('th', {}, 'When'), h('th', {}, 'Guest'), h('th', {}, 'Rep'), h('th', {}, 'Status'),
        allowCancel ? h('th', { class: 'row-actions' }, '') : null
      ])),
      h('tbody', {}, body)
    ]);
  }

  function cancelBooking(id) {
    if (!confirm('Cancel this booking? The guest will not be notified from here.')) return;
    api('/api/appointments?action=cancel', { method: 'POST', body: { id: id } })
      .then(function () { toast('Booking cancelled.', 'ok'); loadAppointments(); })
      .catch(function (e) { toast(e.message, 'err'); });
  }

  function viewReps() {
    var wrap = h('div', {});
    wrap.appendChild(h('div', { class: 'page-head' }, [
      h('div', {}, [h('h1', {}, 'Team'), h('div', { class: 'sub' }, 'People who take bookings. Identity comes from the CRM Team Directory.')]),
      isSuper() ? h('div', { class: 'actions' }, [
        h('button', { class: 'btn btn-secondary', onclick: openBranchModal }, 'Branch mapping'),
        h('button', { class: 'btn btn-secondary', onclick: openSyncModal }, 'Sync from CRM'),
        h('button', { class: 'btn btn-primary', onclick: function () { openRepModal(null); } }, '+ Add manually')
      ]) : null
    ]));
    if (state.loading || !state.reps) return wrap.appendChild(h('div', { class: 'loading' }, 'Loading\u2026')), wrap;
    if (state.reps.length === 0) return wrap.appendChild(h('div', { class: 'empty' }, 'No team members yet. Try "Sync from CRM".')), wrap;
    var body = state.reps.map(function (r) {
      return h('tr', {}, [
        h('td', {}, [
          h('div', { style: 'font-weight:700' }, r.displayName),
          r.title ? h('div', { style: 'font-size:12px;color:var(--steel)' }, r.title) : null
        ]),
        h('td', {}, [
          h('a', { href: 'mailto:' + r.email }, r.email),
          r.phone ? h('div', { style: 'font-size:12px;color:var(--steel)' }, r.phone) : null
        ]),
        h('td', {}, r.branch ? h('span', { class: 'badge blue' }, r.branch) : h('span', { class: 'badge' }, '\u2014')),
        h('td', {}, r.timezone),
        h('td', {}, r.active ? h('span', { class: 'badge on' }, 'Active') : h('span', { class: 'badge off' }, 'Off')),
        h('td', {}, r.clickupTeamDirId ? h('span', { class: 'badge blue', title: r.clickupTeamDirId }, 'Linked') : h('span', { class: 'badge warn' }, 'Unlinked')),
        h('td', { class: 'row-actions' }, h('button', { class: 'btn-link', onclick: function () { openRepModal(r); } }, 'Edit'))
      ]);
    });
    wrap.appendChild(h('div', { class: 'card' }, h('table', { class: 'data' }, [
      h('thead', {}, h('tr', {}, [
        h('th', {}, 'Name'), h('th', {}, 'Contact'), h('th', {}, 'Branch'),
        h('th', {}, 'Timezone'), h('th', {}, 'Status'), h('th', {}, 'CRM'), h('th', {})
      ])),
      h('tbody', {}, body)
    ])));
    return wrap;
  }

  /* ---------- CRM roster sync ---------- */

  function openBranchModal() {
    var body = h('div', {}, h('div', { class: 'loading' }, 'Loading branch labels\u2026'));
    var back = h('div', { class: 'modal-back', onclick: function (e) { if (e.target === back) close(); } });
    function close() { back.remove(); }
    var modal = h('div', { class: 'modal', style: 'max-width:720px' }, [
      h('h2', {}, 'Branch mapping'),
      h('p', { class: 'sub' }, 'Every branch label the CRM has reported, and which booking page it maps to. Unmapped labels leave a rep undiscoverable until you pick a page.'),
      body,
      h('div', { class: 'modal-actions' }, h('button', { class: 'btn btn-secondary', onclick: close }, 'Done'))
    ]);
    back.appendChild(modal); document.body.appendChild(back);

    api('/api/team-sync?kind=branches').then(function (d) {
      body.textContent = '';
      var branches = d.branches || []; var pages = d.pages || [];
      if (branches.length === 0) {
        body.appendChild(h('div', { class: 'empty' }, 'No branch labels recorded yet. Run a CRM sync first.'));
        return;
      }
      body.appendChild(h('table', { class: 'data' }, [
        h('thead', {}, h('tr', {}, [ h('th', {}, 'CRM label'), h('th', {}, 'Maps to page'), h('th', {}, 'Seen') ])),
        h('tbody', {}, branches.map(function (b) {
          var sel = h('select', { onchange: function (e) {
            api('/api/team-sync?kind=branches', { method: 'PATCH', body: { crmLabel: b.crm_label, pageSlug: e.target.value || null } })
              .then(function () { toast('Mapping saved.', 'ok'); })
              .catch(function (err) { toast(err.message, 'err'); });
          }}, [h('option', { value: '' }, '\u2014 not mapped \u2014')].concat(pages.map(function (p) {
            var o = h('option', { value: p.slug }, p.slug + ' \u00b7 ' + (p.title || ''));
            if (p.slug === b.page_slug) o.selected = true; return o;
          })));
          return h('tr', {}, [
            h('td', {}, [
              h('div', { style: 'font-weight:600' }, b.crm_label),
              !b.page_slug ? h('div', { style: 'font-size:12px;color:var(--warn)' }, 'Unmapped') : null
            ]),
            h('td', {}, sel),
            h('td', { style: 'font-size:13px;color:var(--steel)' }, String(b.seen_count || 0))
          ]);
        }))
      ]));
    }).catch(function (e) {
      body.textContent = ''; body.appendChild(h('div', { class: 'err-box' }, e.message));
    });
  }

  function openSyncModal() {
    var body = h('div', {}, h('div', { class: 'loading' }, 'Fetching roster from the CRM\u2026'));
    var selected = new Set();
    var rows = [];

    var back = h('div', { class: 'modal-back', onclick: function (e) { if (e.target === back) close(); } });
    function close() { back.remove(); }
    var actionsBar = h('div', { class: 'modal-actions' }, [
      h('button', { class: 'btn btn-secondary', onclick: close }, 'Cancel')
    ]);
    var modal = h('div', { class: 'modal', style: 'max-width:820px' }, [
      h('h2', {}, 'Sync from CRM Team Directory'),
      h('p', { class: 'sub' }, 'The CRM is the source of truth for names, titles, branch and access level. Pick who to bring across.'),
      body, actionsBar
    ]);
    back.appendChild(modal);
    document.body.appendChild(back);

    api('/api/team-sync').then(function (d) {
      rows = d.members || [];
      body.textContent = '';
      if (rows.length === 0) { body.appendChild(h('div', { class: 'empty' }, 'The CRM returned no members.')); return; }

      // Pre-select everything that would create or update.
      rows.forEach(function (m) { if (m.importable && m.action !== 'unchanged') selected.add(m.clickupId); });

      body.appendChild(h('div', { style: 'display:flex;gap:14px;margin-bottom:14px;font-size:13px;color:var(--steel)' }, [
        h('span', {}, d.summary.create + ' new'),
        h('span', {}, d.summary.update + ' to update'),
        h('span', {}, d.summary.unchanged + ' unchanged'),
        d.summary.blocked ? h('span', { style: 'color:var(--warn)' }, d.summary.blocked + ' missing an email') : null
      ]));
      if ((d.unmappedBranches || []).length) {
        body.appendChild(h('div', { class: 'err-box', style: 'background:#FFF6E3;border-left-color:var(--warn);color:#6B4700' }, [
          h('div', {}, 'Unmapped branch ' + (d.unmappedBranches.length === 1 ? 'label' : 'labels') + ': ' + d.unmappedBranches.join(', ')),
          h('div', { style: 'font-weight:500;margin-top:4px' }, 'These reps will sync but won\u2019t appear on any booking page until you map the label. Close this and open "Branch mapping".')
        ]));
      }

      var tbody = h('tbody', {}, rows.map(function (m) {
        var cb = h('input', { type: 'checkbox', disabled: !m.importable, onchange: function (e) {
          if (e.target.checked) selected.add(m.clickupId); else selected.delete(m.clickupId);
        }});
        cb.checked = selected.has(m.clickupId);
        var actionBadge = m.action === 'create' ? h('span', { class: 'badge on' }, 'New')
          : m.action === 'update' ? h('span', { class: 'badge warn', title: m.changes.join(', ') }, 'Update')
          : h('span', { class: 'badge' }, 'Unchanged');
        return h('tr', {}, [
          h('td', {}, cb),
          h('td', {}, [
            h('div', { style: 'font-weight:600' }, m.fullName || '(no name)'),
            m.knownAs && m.knownAs !== m.fullName ? h('div', { style: 'font-size:12px;color:var(--steel)' }, '\u201c' + m.knownAs + '\u201d') : null,
            !m.importable ? h('div', { style: 'font-size:12px;color:var(--warn)' }, 'No email on the CRM record') : null
          ]),
          h('td', { style: 'font-size:13px' }, m.email || '\u2014'),
          h('td', {}, m.branch ? h('span', { class: 'badge blue' }, m.branch)
            : (m.branchUnmapped ? h('span', { class: 'badge warn', title: m.branchLabel }, 'unmapped') : h('span', { class: 'badge' }, '\u2014'))),
          h('td', { style: 'font-size:13px' }, m.accessLevel || '\u2014'),
          h('td', {}, actionBadge)
        ]);
      }));

      body.appendChild(h('div', { style: 'max-height:48vh;overflow-y:auto' },
        h('table', { class: 'data' }, [
          h('thead', {}, h('tr', {}, [
            h('th', {}, ''), h('th', {}, 'Name'), h('th', {}, 'Email'),
            h('th', {}, 'Branch'), h('th', {}, 'CRM access'), h('th', {}, 'Action')
          ])),
          tbody
        ])
      ));

      actionsBar.textContent = '';
      actionsBar.appendChild(h('button', { class: 'btn btn-secondary', onclick: close }, 'Cancel'));
      var go = h('button', { class: 'btn btn-primary' }, 'Sync selected');
      go.addEventListener('click', function () {
        if (selected.size === 0) { toast('Pick at least one person.', 'err'); return; }
        go.disabled = true; go.textContent = 'Syncing\u2026';
        api('/api/team-sync', { method: 'POST', body: { clickupIds: Array.from(selected) } })
          .then(function (res) {
            close();
            var msg = res.created + ' added, ' + res.updated + ' updated' + (res.skipped ? ', ' + res.skipped + ' skipped' : '') + '.';
            var linkErrs = (res.detail || []).filter(function (d) { return d.linkPushError; });
            if (linkErrs.length) {
              toast(msg + ' Booking links not written to the CRM: ' + linkErrs[0].linkPushError, 'err');
            } else {
              var pushed = (res.detail || []).filter(function (d) { return d.linkPushed; }).length;
              toast(msg + (pushed ? ' ' + pushed + ' booking link' + (pushed === 1 ? '' : 's') + ' written to the CRM.' : ''), 'ok');
            }
            loadReps();
          })
          .catch(function (e) { go.disabled = false; go.textContent = 'Sync selected'; toast(e.message, 'err'); });
      });
      actionsBar.appendChild(go);
    }).catch(function (e) {
      body.textContent = '';
      body.appendChild(h('div', { class: 'err-box' }, e.message));
      var diagWrap = h('div', { style: 'margin-top:14px' });
      var diagBtn = h('button', { class: 'btn btn-secondary' }, 'Run connection check');
      diagBtn.addEventListener('click', function () {
        diagBtn.disabled = true; diagBtn.textContent = 'Checking\u2026';
        api('/api/team-sync?kind=diagnose').then(function (d) {
          diagWrap.textContent = '';
          diagWrap.appendChild(h('div', { class: 'card', style: 'padding:16px' }, [
            h('div', { style: 'font-weight:700;margin-bottom:10px' }, d.verdict || 'Check complete'),
            h('table', { class: 'data' }, h('tbody', {}, [
              ['URL configured', d.urlConfigured ? (d.url || 'yes') : 'NO'],
              ['Secret configured', d.secretConfigured ? (d.secretLength + ' characters') : 'NO'],
              ['Status with our secret', d.statusWithSecret != null ? String(d.statusWithSecret) : '\u2014'],
              ['Status with no secret', d.statusWithoutSecret != null ? String(d.statusWithoutSecret) : '\u2014'],
              ['Response was JSON', d.looksLikeJson == null ? '\u2014' : (d.looksLikeJson ? 'yes' : 'no')],
              ['First 200 chars', d.bodyPreview || '\u2014']
            ].map(function (row) {
              return h('tr', {}, [
                h('td', { style: 'font-weight:600;white-space:nowrap' }, row[0]),
                h('td', { style: 'font-family:monospace;font-size:12px;word-break:break-all' }, row[1])
              ]);
            })))
          ]));
        }).catch(function (err) {
          diagWrap.textContent = '';
          diagWrap.appendChild(h('div', { class: 'err-box' }, err.message));
        });
      });
      diagWrap.appendChild(diagBtn);
      body.appendChild(diagWrap);
    });
  }

  function openRepModal(rep) {
    var isEdit = !!rep;
    var v = {
      displayName: rep ? rep.displayName : '',
      fullName: rep ? rep.fullName : '',
      email: rep ? rep.email : '',
      phone: rep ? rep.phone : '',
      title: rep ? rep.title : '',
      timezone: rep ? rep.timezone : 'America/New_York',
      active: rep ? rep.active : true,
      clickupTeamDirId: rep ? rep.clickupTeamDirId : '',
      branch: rep ? rep.branch : '',
      meetingTypeIds: rep ? rep.meetingTypeIds : ((state.settings && state.settings.meetingTypes) || []).map(function (m) { return m.id; })
    };
    var mts = (state.settings && state.settings.meetingTypes) || [];

    var body = h('div', { class: 'form-body' }, [
      inputField('Display name', v, 'displayName', { required: true }),
      inputField('Full name', v, 'fullName', { hint: 'Used internally, defaults to display name if blank' }),
      h('div', { class: 'row' }, [ inputField('Email', v, 'email', { type: 'email', required: true }), inputField('Phone', v, 'phone', { type: 'tel' }) ]),
      inputField('Title', v, 'title', { placeholder: 'e.g., Growth Strategist' }),
      h('div', { class: 'row' }, [ tzField(v), branchField(v) ]),
      inputField('CRM Team Directory ID', v, 'clickupTeamDirId', { hint: 'ClickUp task id \u2014 prefer "Sync from CRM" over typing this' }),
      mts.length ? h('div', { class: 'field' }, [
        h('label', {}, 'Meeting types they can take'),
        h('div', { style: 'display:grid;gap:6px' }, mts.map(function (m) {
          var cb = h('input', { type: 'checkbox', onchange: function (e) {
            var s = new Set(v.meetingTypeIds);
            if (e.target.checked) s.add(m.id); else s.delete(m.id);
            v.meetingTypeIds = [...s];
          } });
          cb.checked = v.meetingTypeIds.indexOf(m.id) >= 0;
          return h('label', { style: 'display:flex;align-items:center;gap:8px;font-weight:500' }, [cb, m.name]);
        }))
      ]) : null,
      isEdit ? h('div', { class: 'field' }, [
        h('label', {}, 'Status'),
        h('label', { style: 'display:flex;align-items:center;gap:8px;font-weight:500' }, [
          (function () { var cb = h('input', { type: 'checkbox', onchange: function (e) { v.active = e.target.checked; } }); cb.checked = v.active; return cb; })(),
          'Accepting bookings'
        ])
      ]) : null
    ]);

    openModal(isEdit ? 'Edit team member' : 'Add team member',
      isEdit ? 'Update contact info, timezone or CRM link.' : 'Add a new person who can be booked. They can be linked to a CRM Team Directory record.',
      body, function (close) {
        if (!v.displayName || !v.email) { toast('Name and email are required.', 'err'); return; }
        var req = isEdit
          ? api('/api/reps?id=' + rep.id, { method: 'PATCH', body: v })
          : api('/api/reps', { method: 'POST', body: v });
        req.then(function () { close(); toast(isEdit ? 'Saved.' : 'Added.', 'ok'); loadReps(); })
          .catch(function (e) { toast(e.message, 'err'); });
      });
  }

  /* ---------- Availability view ---------- */
  function viewAvailability() {
    var wrap = h('div', {});
    wrap.appendChild(h('div', { class: 'page-head' }, [
      h('div', {}, [h('h1', {}, 'Availability'), h('div', { class: 'sub' }, 'Weekly hours and per-day overrides for each rep.')])
    ]));

    if (state.loading || !state.reps) return wrap.appendChild(h('div', { class: 'loading' }, 'Loading…')), wrap;
    if (state.reps.length === 0) return wrap.appendChild(h('div', { class: 'empty' }, 'Add a team member first.')), wrap;

    var repId = state._availRepId || state.reps[0].id;
    state._availRepId = repId;
    var rep = state.reps.find(function (r) { return r.id === repId; });

    wrap.appendChild(h('div', { class: 'card' }, [
      h('div', { class: 'field', style: 'max-width:360px' }, [
        h('label', {}, 'Rep'),
        h('select', {
          onchange: function (e) { state._availRepId = e.target.value; state.availability = null; loadAvailabilityFor(e.target.value); }
        }, state.reps.map(function (r) { var o = h('option', { value: r.id }, r.displayName + ' (' + r.timezone + ')'); if (r.id === repId) o.selected = true; return o; }))
      ])
    ]));

    if (!state.availability || state.availability.repId !== repId) {
      wrap.appendChild(h('div', { class: 'loading' }, 'Loading schedule…'));
      loadAvailabilityFor(repId);
      return wrap;
    }

    wrap.appendChild(renderScheduleEditor(rep, state.availability));
    wrap.appendChild(renderOverridesEditor(rep, state.availability));
    return wrap;
  }

  function loadAvailabilityFor(repId) {
    api('/api/availability?rep=' + repId).then(function (d) {
      state.availability = { repId: repId, rules: d.rules, overrides: d.overrides };
      render();
    }).catch(function (e) { toast(e.message, 'err'); });
  }

  function renderScheduleEditor(rep, av) {
    // Group rules by weekday for editing.
    var byDay = [[],[],[],[],[],[],[]]; // Sun..Sat
    (av.rules || []).forEach(function (r) { byDay[r.weekday].push({ start_time: r.start_time.slice(0,5), end_time: r.end_time.slice(0,5) }); });

    var days = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
    var container = h('div', { class: 'sched-list' });
    days.forEach(function (day, i) {
      var dayEl = h('div', {});
      dayEl.appendChild(renderDayRow(day, i, byDay, container));
      container.appendChild(dayEl);
    });

    return h('div', { class: 'card' }, [
      h('h2', {}, 'Weekly hours'),
      h('div', { class: 'sub' }, 'Times are in ' + rep.timezone + '. Add multiple windows per day for split schedules.'),
      container,
      h('div', { style: 'margin-top:20px;display:flex;gap:8px;justify-content:flex-end' }, [
        h('button', { class: 'btn btn-primary', onclick: function () {
          var rules = [];
          for (var w = 0; w < 7; w++) byDay[w].forEach(function (r) { rules.push({ weekday: w, start_time: r.start_time, end_time: r.end_time }); });
          api('/api/availability?rep=' + rep.id + '&kind=rules', { method: 'PUT', body: { rules: rules } })
            .then(function () { toast('Schedule saved.', 'ok'); loadAvailabilityFor(rep.id); })
            .catch(function (e) { toast(e.message, 'err'); });
        }}, 'Save schedule')
      ])
    ]);
  }

  function renderDayRow(dayName, dayIdx, byDay, container) {
    var wrapper = h('div', { style: 'padding:14px 0;border-bottom:1px solid var(--line)' });
    var list = h('div', { class: 'sched-list' });
    function draw() {
      list.textContent = '';
      if (byDay[dayIdx].length === 0) {
        list.appendChild(h('div', { style: 'color:var(--steel);font-size:13px' }, 'Off'));
      } else {
        byDay[dayIdx].forEach(function (r, idx) {
          var st = h('input', { type: 'time', value: r.start_time, onchange: function (e) { r.start_time = e.target.value; } });
          var et = h('input', { type: 'time', value: r.end_time,   onchange: function (e) { r.end_time = e.target.value; } });
          var del = h('button', { class: 'btn btn-danger btn-icon', title: 'Remove window', onclick: function () { byDay[dayIdx].splice(idx, 1); draw(); } }, '✕');
          list.appendChild(h('div', { class: 'sched-row' }, [ h('div', { class: 'day sched-day' }, ''), st, et, del ]));
        });
      }
      list.appendChild(h('button', { class: 'btn-link', style: 'justify-self:start;font-size:13px', onclick: function () {
        byDay[dayIdx].push({ start_time: '09:00', end_time: '17:00' }); draw();
      }}, '+ Add hours'));
    }
    wrapper.appendChild(h('div', { class: 'sched-day', style: 'margin-bottom:6px' }, dayName));
    wrapper.appendChild(list);
    draw();
    return wrapper;
  }

  function renderOverridesEditor(rep, av) {
    var card = h('div', { class: 'card' });
    card.appendChild(h('h2', {}, 'Overrides'));
    card.appendChild(h('div', { class: 'sub' }, 'Override the weekly hours for a specific date. Leave times blank to mark the whole day off.'));

    var newOv = { on_date: '', start_time: '', end_time: '', note: '' };
    var newRow = h('div', { style: 'display:grid;grid-template-columns:1fr 1fr 1fr 1fr auto;gap:8px;align-items:center;margin-bottom:14px' }, [
      h('input', { type: 'date', oninput: function (e) { newOv.on_date = e.target.value; } }),
      h('input', { type: 'time', placeholder: 'Start', oninput: function (e) { newOv.start_time = e.target.value; } }),
      h('input', { type: 'time', placeholder: 'End',   oninput: function (e) { newOv.end_time = e.target.value; } }),
      h('input', { type: 'text', placeholder: 'Note (optional)', maxlength: '200', oninput: function (e) { newOv.note = e.target.value; } }),
      h('button', { class: 'btn btn-primary', onclick: function () {
        if (!newOv.on_date) { toast('Pick a date.', 'err'); return; }
        var body = { on_date: newOv.on_date, note: newOv.note };
        if (newOv.start_time || newOv.end_time) { body.start_time = newOv.start_time; body.end_time = newOv.end_time; }
        else { body.start_time = null; body.end_time = null; }
        api('/api/availability?rep=' + rep.id + '&kind=override', { method: 'POST', body: body })
          .then(function () { toast('Override added.', 'ok'); loadAvailabilityFor(rep.id); })
          .catch(function (e) { toast(e.message, 'err'); });
      }}, 'Add')
    ]);
    card.appendChild(newRow);

    if (!av.overrides || av.overrides.length === 0) {
      card.appendChild(h('div', { style: 'color:var(--steel);font-size:13px;padding:12px 0' }, 'No overrides.'));
    } else {
      var body = av.overrides.map(function (o) {
        return h('tr', {}, [
          h('td', {}, o.on_date),
          h('td', {}, o.start_time ? (o.start_time.slice(0,5) + ' – ' + o.end_time.slice(0,5)) : h('span', { class: 'badge off' }, 'Off')),
          h('td', {}, o.note || ''),
          h('td', { class: 'row-actions' }, h('button', { class: 'btn-link', onclick: function () {
            if (!confirm('Remove this override?')) return;
            api('/api/availability?override=' + o.id, { method: 'DELETE' })
              .then(function () { toast('Removed.', 'ok'); loadAvailabilityFor(rep.id); })
              .catch(function (e) { toast(e.message, 'err'); });
          } }, 'Remove'))
        ]);
      });
      card.appendChild(h('table', { class: 'data' }, [
        h('thead', {}, h('tr', {}, [ h('th', {}, 'Date'), h('th', {}, 'Hours'), h('th', {}, 'Note'), h('th', {}) ])),
        h('tbody', {}, body)
      ]));
    }
    return card;
  }

  /* ---------- Meeting types ---------- */
  function viewMeetingTypes() {
    var wrap = h('div', {});
    wrap.appendChild(h('div', { class: 'page-head' }, [
      h('div', {}, [h('h1', {}, 'Meeting types'), h('div', { class: 'sub' }, 'Configure the meeting options visitors see on each booking page.')])
    ]));
    if (state.loading || !state.settings) return wrap.appendChild(h('div', { class: 'loading' }, 'Loading…')), wrap;
    var mts = state.settings.meetingTypes || [];
    var pages = state.settings.pages || [];
    var locs = state.settings.locations || [];
    if (mts.length === 0) return wrap.appendChild(h('div', { class: 'empty' }, 'No meeting types configured.')), wrap;
    mts.forEach(function (m) {
      var page = pages.find(function (p) { return p.id === m.page_id; }) || {};
      var draft = Object.assign({}, m);
      wrap.appendChild(h('div', { class: 'card' }, [
        h('h2', {}, [ page.title || page.slug, ' · ', m.mode === 'virtual' ? 'Virtual' : 'In person', '  ',
          m.active ? h('span', { class: 'badge on' }, 'Active') : h('span', { class: 'badge off' }, 'Off') ]),
        h('div', { class: 'form-body' }, [
          h('div', { class: 'row' }, [
            inputField('Name', draft, 'name'),
            numField('Duration (minutes)', draft, 'duration_min', 10, 240)
          ]),
          inputField('Description', draft, 'description', { textarea: true }),
          h('div', { class: 'row' }, [
            numField('Buffer before (min)', draft, 'buffer_before_min', 0, 120),
            numField('Buffer after (min)', draft, 'buffer_after_min', 0, 120)
          ]),
          h('div', { class: 'row' }, [
            numField('Min notice (hours)', draft, 'min_notice_hours', 0, 720),
            numField('Max days ahead', draft, 'max_days_ahead', 1, 365)
          ]),
          h('div', { class: 'row' }, [
            numField('Slot step (min)', draft, 'slot_step_min', 5, 120),
            m.mode === 'in_person' ? h('div', { class: 'field' }, [
              h('label', {}, 'Location'),
              (function () {
                var sel = h('select', { onchange: function (e) { draft.location_id = e.target.value || null; } }, [
                  h('option', { value: '' }, 'None')
                ].concat(locs.map(function (l) { var o = h('option', { value: l.id }, l.name); if (l.id === draft.location_id) o.selected = true; return o; })));
                return sel;
              })()
            ]) : h('div', {})
          ]),
          h('label', { style: 'display:flex;align-items:center;gap:8px;font-weight:500' }, [
            (function () { var cb = h('input', { type: 'checkbox', onchange: function (e) { draft.active = e.target.checked; } }); cb.checked = draft.active; return cb; })(),
            'Active'
          ]),
          h('div', { style: 'display:flex;gap:8px;justify-content:flex-end' }, h('button', { class: 'btn btn-primary', onclick: function () {
            api('/api/settings?kind=meeting-type&id=' + m.id, { method: 'PATCH', body: draft })
              .then(function () { toast('Saved.', 'ok'); loadSettings(); })
              .catch(function (e) { toast(e.message, 'err'); });
          }}, 'Save changes'))
        ])
      ]));
    });
    return wrap;
  }

  function viewSettings() {
    var wrap = h('div', {});
    wrap.appendChild(h('div', { class: 'page-head' }, [
      h('div', {}, [h('h1', {}, 'Settings'), h('div', { class: 'sub' }, 'Pages and physical locations.')])
    ]));
    if (state.loading || !state.settings) return wrap.appendChild(h('div', { class: 'loading' }, 'Loading…')), wrap;
    var pages = state.settings.pages || [];
    var locs = state.settings.locations || [];

    // Pages (read-only for now — booking.pages is seeded via SQL for v1)
    wrap.appendChild(h('div', { class: 'card' }, [
      h('h2', {}, 'Booking pages'),
      h('div', { class: 'sub' }, 'Read-only in v1. Add a page in the database when you add a new brand.'),
      pages.length ? h('table', { class: 'data' }, [
        h('thead', {}, h('tr', {}, [ h('th', {}, 'Slug'), h('th', {}, 'Host'), h('th', {}, 'Title'), h('th', {}, 'Status') ])),
        h('tbody', {}, pages.map(function (p) { return h('tr', {}, [
          h('td', {}, p.slug), h('td', {}, p.host), h('td', {}, p.title),
          h('td', {}, p.active ? h('span', { class: 'badge on' }, 'Active') : h('span', { class: 'badge off' }, 'Off'))
        ]); }))
      ]) : h('div', { class: 'empty' }, 'No pages.')
    ]));

    // Locations
    var newLoc = { name: '', address: '', notes: '' };
    wrap.appendChild(h('div', { class: 'card' }, [
      h('h2', {}, 'Locations'),
      h('div', { class: 'sub' }, 'Add a physical location before enabling the in-person meeting type.'),
      locs.length ? h('table', { class: 'data', style: 'margin-bottom:16px' }, [
        h('thead', {}, h('tr', {}, [ h('th', {}, 'Name'), h('th', {}, 'Address'), h('th', {}, 'Notes') ])),
        h('tbody', {}, locs.map(function (l) { return h('tr', {}, [ h('td', {}, l.name), h('td', {}, l.address), h('td', {}, l.notes || '') ]); }))
      ]) : h('div', { class: 'empty', style: 'margin-bottom:16px' }, 'No locations yet.'),
      h('div', { style: 'padding-top:12px;border-top:1px solid var(--line)' }, [
        h('h2', { style: 'margin-top:0;font-size:14px' }, 'Add a location'),
        h('div', { class: 'form-body' }, [
          h('div', { class: 'row' }, [
            inputField('Name', newLoc, 'name', { placeholder: 'Atlanta HQ' }),
            inputField('Address', newLoc, 'address', { placeholder: '123 Peachtree St NE, Atlanta GA' })
          ]),
          inputField('Notes', newLoc, 'notes', { placeholder: 'Parking, floor, etc.', textarea: true }),
          h('div', { style: 'display:flex;justify-content:flex-end' }, h('button', { class: 'btn btn-primary', onclick: function () {
            api('/api/settings?kind=location', { method: 'POST', body: newLoc })
              .then(function () { toast('Location added.', 'ok'); loadSettings(); })
              .catch(function (e) { toast(e.message, 'err'); });
          }}, 'Add location'))
        ])
      ])
    ]));
    return wrap;
  }

  /* ---------- Reusable form fields ---------- */

  function inputField(label, obj, key, opts) {
    opts = opts || {};
    var el;
    if (opts.textarea) {
      el = h('textarea', { rows: '3', oninput: function (e) { obj[key] = e.target.value; } });
      el.value = obj[key] || '';
    } else {
      el = h('input', { type: opts.type || 'text', placeholder: opts.placeholder || '', oninput: function (e) { obj[key] = e.target.value; } });
      el.value = obj[key] || '';
      if (opts.required) el.required = true;
    }
    return h('div', { class: 'field' }, [
      h('label', {}, [label, ' ', opts.required ? h('span', { class: 'opt' }, '(required)') : (opts.hint ? h('span', { class: 'opt' }, '· ' + opts.hint) : null)]),
      el
    ]);
  }

  function numField(label, obj, key, min, max) {
    var el = h('input', { type: 'number', min: String(min), max: String(max), oninput: function (e) { obj[key] = parseInt(e.target.value, 10) || 0; } });
    el.value = obj[key];
    return h('div', { class: 'field' }, [ h('label', {}, label), el ]);
  }

  function branchField(obj) {
    // Branch decides which booking pages a rep is discoverable on by default.
    // Options come from the pages we actually have, plus whatever is already set.
    var pages = (state.settings && state.settings.pages) || [];
    var opts = pages.map(function (p) { return p.slug; });
    if (obj.branch && opts.indexOf(obj.branch) < 0) opts.unshift(obj.branch);
    var sel = h('select', { disabled: !isSuper(), onchange: function (e) { obj.branch = e.target.value || null; } },
      [h('option', { value: '' }, '\u2014 none \u2014')].concat(opts.map(function (b) {
        var o = h('option', { value: b }, b); if (b === obj.branch) o.selected = true; return o;
      })));
    return h('div', { class: 'field' }, [
      h('label', {}, ['Branch ', h('span', { class: 'opt' }, '\u00b7 sets default page visibility')]),
      sel
    ]);
  }

  function tzField(obj) {
    // Small curated list plus the current value if not in the list.
    var zones = ['America/New_York','America/Chicago','America/Denver','America/Los_Angeles','America/Phoenix','America/Anchorage','Pacific/Honolulu','Europe/London','Europe/Paris','Asia/Dubai','Asia/Kolkata','Asia/Singapore','Asia/Tokyo','Australia/Sydney'];
    if (obj.timezone && zones.indexOf(obj.timezone) < 0) zones.unshift(obj.timezone);
    var sel = h('select', { onchange: function (e) { obj.timezone = e.target.value; } }, zones.map(function (z) { var o = h('option', { value: z }, z); if (z === obj.timezone) o.selected = true; return o; }));
    return h('div', { class: 'field' }, [ h('label', {}, 'Timezone'), sel ]);
  }

  /* ---------- Modal ---------- */
  function openModal(title, sub, body, onSave) {
    var back = h('div', { class: 'modal-back', onclick: function (e) { if (e.target === back) close(); } });
    function close() { back.remove(); }
    var m = h('div', { class: 'modal' }, [
      h('h2', {}, title),
      sub ? h('p', { class: 'sub' }, sub) : null,
      body,
      h('div', { class: 'modal-actions' }, [
        h('button', { class: 'btn btn-secondary', onclick: close }, 'Cancel'),
        h('button', { class: 'btn btn-primary', onclick: function () { onSave(close); } }, 'Save')
      ])
    ]);
    back.appendChild(m);
    document.body.appendChild(back);
  }

  function loadMyProfile() {
    state.loading = true; render();
    var rep = state.me.repId || state.me.personId;
    Promise.all([
      api('/api/preferences?rep=' + rep).then(function (d) { state.myProfile = d; }),
      // A calendar failure must not stop the profile loading — it renders its
      // own error state instead.
      api('/api/google-calendar?action=status&rep=' + rep)
        .then(function (d) { state.gcal = d; })
        .catch(function (e) { state.gcal = { configured: true, connected: false, loadError: e.message }; })
    ]).then(function () { state.loading = false; render(); })
      .catch(function (e) { state.loading = false; toast(e.message, 'err'); });
  }

  /* Google Calendar connection panel. Two jobs it does for a rep: stops the
   * booking pages offering times they are already busy, and puts the meeting
   * in the calendar they actually look at. */
  function renderCalendarCard() {
    var g = state.gcal;
    var card = h('div', { class: 'card' });
    card.appendChild(h('h2', {}, 'Google Calendar'));

    if (!g) { card.appendChild(h('div', { class: 'loading' }, 'Checking\u2026')); return card; }

    if (g.configured === false) {
      card.appendChild(h('div', { class: 'sub' },
        'Calendar sync isn\u2019t set up on this install yet. Until it is, your availability here is the only thing protecting you from being double-booked.'));
      return card;
    }

    if (g.connected && g.calendar) {
      var stale = g.calendar.status === 'needs_reconnect';
      card.appendChild(h('div', { class: 'sub' },
        stale ? 'Google stopped accepting our access. Reconnect to restore protection.'
              : 'Busy times are read from this calendar, and new bookings are written to it.'));
      card.appendChild(h('div', { style: 'display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin:14px 0 18px' }, [
        stale ? h('span', { class: 'badge off' }, 'Needs reconnect') : h('span', { class: 'badge on' }, 'Connected'),
        h('span', { style: 'font-weight:600' }, g.calendar.accountEmail),
        g.calendar.connectedAt
          ? h('span', { style: 'font-size:12px;color:var(--dim)' },
              'since ' + new Date(g.calendar.connectedAt).toLocaleDateString())
          : null
      ]));
      if (g.calendar.lastError) {
        card.appendChild(h('div', { class: 'err-box', style: 'font-weight:500' }, g.calendar.lastError));
      }
      card.appendChild(h('div', { style: 'display:flex;gap:8px;flex-wrap:wrap' }, [
        h('button', { class: 'btn btn-secondary', onclick: verifyCalendar }, 'Test connection'),
        h('button', { class: 'btn btn-secondary', onclick: connectCalendar }, stale ? 'Reconnect' : 'Reconnect a different account'),
        h('button', { class: 'btn btn-danger', onclick: disconnectCalendar }, 'Disconnect')
      ]));
      return card;
    }

    card.appendChild(h('div', { class: 'sub' },
      'Connect your calendar so the booking pages stop offering times you\u2019re already busy, and new bookings land in your calendar with a Meet link.'));
    if (g.loadError) card.appendChild(h('div', { class: 'err-box', style: 'font-weight:500' }, g.loadError));
    card.appendChild(h('div', { style: 'margin-top:14px' },
      h('button', { class: 'btn btn-primary', onclick: connectCalendar }, 'Connect Google Calendar')));
    card.appendChild(h('div', { style: 'margin-top:12px;font-size:12.5px;color:var(--steel)' },
      'We ask for read access to your free/busy times and permission to create the meetings you accept. We never read event contents.'));
    return card;
  }

  function connectCalendar() {
    api('/api/google-calendar?action=start&rep=' + (state.me.repId || state.me.personId))
      .then(function (d) { if (d && d.url) location.href = d.url; else toast('Couldn\u2019t start the connection.', 'err'); })
      .catch(function (e) { toast(e.message, 'err'); });
  }
  function verifyCalendar() {
    api('/api/google-calendar?action=verify&rep=' + (state.me.repId || state.me.personId), { method: 'POST' })
      .then(function (d) {
        toast(d.ok ? 'Connection is healthy.' : ('Google refused: ' + d.error), d.ok ? 'ok' : 'err');
        loadMyProfile();
      })
      .catch(function (e) { toast(e.message, 'err'); });
  }
  function disconnectCalendar() {
    if (!confirm('Disconnect your Google Calendar? Booking pages will stop checking it for conflicts.')) return;
    api('/api/google-calendar?action=disconnect&rep=' + (state.me.repId || state.me.personId), { method: 'POST' })
      .then(function () { toast('Disconnected.', 'ok'); state.gcal = null; loadMyProfile(); })
      .catch(function (e) { toast(e.message, 'err'); });
  }
  function loadMyBookings() {
    state.loading = true; render();
    api('/api/appointments?filter=' + (state._bookingFilter || 'upcoming') + '&limit=100')
      .then(function (d) { state.appointments = d.appointments; state.loading = false; render(); })
      .catch(function (e) { state.loading = false; toast(e.message, 'err'); });
  }

  function loadRequests() {
    state.loading = true; render();
    var f = state._requestFilter || 'open';
    api('/api/inquiries?status=' + encodeURIComponent(f) + '&limit=200')
      .then(function (d) { state.inquiries = d.inquiries; state.loading = false; render(); })
      .catch(function (e) { state.loading = false; toast(e.message, 'err'); });
  }

  var REASON_LABEL = {
    no_reps: 'Nobody bookable',
    no_slots: 'No open times',
    rep_paused: 'Rep paused',
    none_suit: 'Times didn’t suit'
  };
  var PREF_LABEL = { morning: 'Morning', afternoon: 'Afternoon', evening: 'Evening', flexible: 'Flexible' };

  function fmtDay(d) {
    if (!d) return null;
    try {
      return new Date(d + 'T12:00:00Z').toLocaleDateString(undefined,
        { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' });
    } catch (_) { return d; }
  }
  function fmtRange(a, b) {
    if (a && b) return a === b ? fmtDay(a) : fmtDay(a) + ' – ' + fmtDay(b);
    if (a) return 'From ' + fmtDay(a);
    if (b) return 'Before ' + fmtDay(b);
    return 'No dates given';
  }

  function viewRequests() {
    var wrap = h('div', {});
    var filter = state._requestFilter || 'open';
    wrap.appendChild(h('div', { class: 'page-head' }, [
      h('div', {}, [
        h('h1', {}, 'Requests'),
        h('div', { class: 'sub' }, 'People the booking calendar couldn’t serve. Each one asked to be contacted.')
      ]),
      h('div', { class: 'pill-tabs' }, [['open', 'Open'], ['new', 'New'], ['contacted', 'Contacted'], ['booked', 'Booked'], ['closed', 'Closed']].map(function (f) {
        return h('button', { class: filter === f[0] ? 'on' : '', onclick: function () { state._requestFilter = f[0]; loadRequests(); } }, f[1]);
      }))
    ]));

    if (state.loading) return wrap.appendChild(h('div', { class: 'loading' }, 'Loading…')), wrap;
    if (!state.inquiries || state.inquiries.length === 0) {
      wrap.appendChild(h('div', { class: 'empty' }, filter === 'open'
        ? 'No open requests. Anyone the calendar can’t serve will appear here.'
        : 'Nothing in this view.'));
      return wrap;
    }

    state.inquiries.forEach(function (r) {
      var card = h('div', { class: 'card' });
      card.appendChild(h('div', { style: 'display:flex;justify-content:space-between;gap:16px;flex-wrap:wrap;align-items:flex-start' }, [
        h('div', {}, [
          h('div', { style: 'font-weight:700;font-size:17px' }, r.guest_name),
          h('div', { style: 'font-size:13px;margin-top:2px' }, [
            h('a', { href: 'mailto:' + r.guest_email }, r.guest_email),
            r.guest_phone ? h('span', { style: 'color:var(--steel)' }, ' · ' + r.guest_phone) : null,
            r.guest_company ? h('span', { style: 'color:var(--steel)' }, ' · ' + r.guest_company) : null
          ])
        ]),
        h('div', { style: 'display:flex;gap:6px;align-items:center;flex-wrap:wrap' }, [
          h('span', { class: 'badge blue' }, r.page_slug || '—'),
          h('span', { class: 'badge warn', title: 'Why the calendar could not serve them' }, REASON_LABEL[r.reason] || r.reason),
          r.status === 'new' ? h('span', { class: 'badge on' }, 'New')
            : h('span', { class: 'badge' }, r.status)
        ])
      ]));

      card.appendChild(h('div', { style: 'margin-top:14px;padding:14px 16px;background:var(--paper);border-radius:8px;border-left:4px solid var(--blue)' }, [
        h('div', { style: 'font:700 11px var(--font-body);letter-spacing:.12em;text-transform:uppercase;color:var(--blue-deep)' }, 'Wants'),
        h('div', { style: 'font-weight:700;margin-top:4px' }, fmtRange(r.earliest_date, r.latest_date)),
        h('div', { style: 'font-size:14px;color:var(--steel);margin-top:2px' },
          ((r.time_prefs || []).map(function (p) { return PREF_LABEL[p] || p; }).join(', ') || 'No time preference')
          + ' · ' + (r.guest_timezone || '')),
        r.repName ? h('div', { style: 'font-size:13px;color:var(--steel);margin-top:6px' }, 'Asked for ' + r.repName) : null
      ]));

      if (r.guest_notes) {
        card.appendChild(h('div', { style: 'margin-top:12px;font-size:14px;white-space:pre-wrap;color:var(--ink)' }, r.guest_notes));
      }

      card.appendChild(h('div', { style: 'display:flex;justify-content:space-between;align-items:center;margin-top:16px;gap:10px;flex-wrap:wrap' }, [
        h('div', { style: 'font-size:12px;color:var(--dim)' },
          'Received ' + new Date(r.created_at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })),
        h('div', { style: 'display:flex;gap:6px;flex-wrap:wrap' }, [
          h('a', { class: 'btn btn-secondary', href: 'mailto:' + r.guest_email + '?subject=' + encodeURIComponent('Finding you a time') }, 'Email'),
          r.status !== 'contacted' ? h('button', { class: 'btn btn-secondary', onclick: setStatus.bind(null, r.id, 'contacted') }, 'Mark contacted') : null,
          r.status !== 'booked' ? h('button', { class: 'btn btn-primary', onclick: setStatus.bind(null, r.id, 'booked') }, 'Mark booked') : null,
          r.status !== 'closed' ? h('button', { class: 'btn-link', onclick: setStatus.bind(null, r.id, 'closed') }, 'Close') : null
        ])
      ]));
      wrap.appendChild(card);
    });
    return wrap;
  }

  function setStatus(id, status) {
    api('/api/inquiries', { method: 'PATCH', body: { id: id, status: status } })
      .then(function () { toast('Updated.', 'ok'); loadRequests(); })
      .catch(function (e) { toast(e.message, 'err'); });
  }

  /* ---------- REP SELF-SERVICE VIEWS ---------- */

  function viewMyProfile() {
    var wrap = h('div', {});
    wrap.appendChild(h('div', { class: 'page-head' }, [
      h('div', {}, [h('h1', {}, 'My Profile'), h('div', { class: 'sub' }, 'Your booking details and preferences.')])
    ]));
    if (state.loading || !state.myProfile) return wrap.appendChild(h('div', { class: 'loading' }, 'Loading\u2026')), wrap;
    var pr = state.myProfile.preferences || {}; var rep = state.myProfile.rep || {};
    var draft = {
      displayName: rep.display_name || '', bio: rep.bio || '', timezone: rep.timezone || 'America/New_York',
      bookingActive: pr.booking_active !== false, bookingLinkSlug: pr.booking_link_slug || '',
      crmAutoSync: pr.crm_auto_sync !== false, crmDefaultType: pr.crm_default_type || 'Lead',
      notifyEmail: pr.notify_email !== false, notifySms: pr.notify_sms || false,
      bufferBeforeMin: pr.buffer_before_min || '', bufferAfterMin: pr.buffer_after_min || ''
    };
    wrap.appendChild(h('div', { class: 'card' }, [
      h('h2', {}, 'Booking settings'),
      h('div', { class: 'form-body' }, [
        h('div', { class: 'row' }, [inputField('Display name', draft, 'displayName'), tzField(draft)]),
        inputField('Bio', draft, 'bio', { textarea: true, hint: 'Shown to guests before they book' }),
        h('div', { class: 'row' }, [
          inputField('Booking link slug', draft, 'bookingLinkSlug', { hint: 'e.g. "bernard" \u2192 your personal link' }),
          h('div', { class: 'field' }, [
            h('label', {}, 'Accepting bookings'),
            h('label', { style: 'display:flex;align-items:center;gap:8px;font-weight:500;margin-top:8px' }, [
              (function () { var cb = h('input', { type: 'checkbox', onchange: function (e) { draft.bookingActive = e.target.checked; } }); cb.checked = draft.bookingActive; return cb; })(),
              'My booking page is active'
            ])
          ])
        ])
      ])
    ]));
    wrap.appendChild(renderCalendarCard());
    wrap.appendChild(h('div', { class: 'card' }, [
      h('h2', {}, 'Notification & CRM preferences'),
      h('div', { class: 'form-body' }, [
        h('div', { class: 'row' }, [
          h('div', { class: 'field' }, [
            h('label', {}, 'CRM sync'),
            h('label', { style: 'display:flex;align-items:center;gap:8px;font-weight:500;margin-top:8px' }, [
              (function () { var cb = h('input', { type: 'checkbox', onchange: function (e) { draft.crmAutoSync = e.target.checked; } }); cb.checked = draft.crmAutoSync; return cb; })(),
              'Auto-sync bookings to CRM'
            ])
          ]),
          h('div', { class: 'field' }, [
            h('label', {}, 'Default CRM entry type'),
            (function () {
              var sel = h('select', { onchange: function (e) { draft.crmDefaultType = e.target.value; } },
                ['Lead', 'Contact', 'Account'].map(function (t) {
                  var o = h('option', { value: t }, t); if (t === draft.crmDefaultType) o.selected = true; return o;
                }));
              return sel;
            })()
          ])
        ]),
        h('div', { class: 'row' }, [
          h('div', { class: 'field' }, [
            h('label', {}, 'Notifications'),
            h('label', { style: 'display:flex;align-items:center;gap:8px;font-weight:500;margin-top:8px' }, [
              (function () { var cb = h('input', { type: 'checkbox', onchange: function (e) { draft.notifyEmail = e.target.checked; } }); cb.checked = draft.notifyEmail; return cb; })(),
              'Email me on new bookings'
            ])
          ]),
          h('div', { class: 'row' }, [
            numField('Personal buffer before (min)', draft, 'bufferBeforeMin', 0, 120),
            numField('Personal buffer after (min)', draft, 'bufferAfterMin', 0, 120)
          ])
        ]),
        h('div', { style: 'display:flex;justify-content:flex-end' }, h('button', { class: 'btn btn-primary', onclick: function () {
          api('/api/preferences?rep=' + (state.me.repId || state.me.personId), { method: 'PATCH', body: draft })
            .then(function () { toast('Saved.', 'ok'); loadMyProfile(); })
            .catch(function (e) { toast(e.message, 'err'); });
        }}, 'Save preferences'))
      ])
    ]));
    return wrap;
  }

  function viewMyBookings() {
    var wrap = h('div', {});
    var filter = state._bookingFilter || 'upcoming';
    wrap.appendChild(h('div', { class: 'page-head' }, [
      h('div', {}, [h('h1', {}, 'My Bookings'), h('div', { class: 'sub' }, 'Your upcoming and past appointments.')]),
      h('div', { class: 'pill-tabs' }, ['upcoming', 'past', 'cancelled'].map(function (f) {
        return h('button', { class: filter === f ? 'on' : '', onclick: function () { state._bookingFilter = f; loadMyBookings(); } },
          f[0].toUpperCase() + f.slice(1));
      }))
    ]));
    if (state.loading) return wrap.appendChild(h('div', { class: 'loading' }, 'Loading\u2026')), wrap;
    var appts = (state.appointments || []);
    if (appts.length === 0) return wrap.appendChild(h('div', { class: 'empty' }, 'No bookings in this view.')), wrap;
    wrap.appendChild(h('div', { class: 'card' }, bookingTable(appts, filter === 'upcoming')));
    return wrap;
  }

  function viewMyAvailability() {
    // Delegates to the same availability view, pre-filtered to this rep.
    if (!state.reps) {
      state.reps = [{ id: state.me.repId || state.me.personId, displayName: state.me.fullName, timezone: 'America/New_York' }];
    }
    state._availRepId = state.me.repId || state.me.personId;
    var wrap = viewAvailability();
    // Swap the heading.
    var h1 = wrap.querySelector && wrap.querySelector ? null : null;
    return wrap;
  }

  /* ---------- CHANGELOG ----------
   * Every change to this tool, newest first, filtered to the reader's role.
   * The same entries feed the What's New popup shown after sign-in. */

  var KIND_LABEL = { 'new': 'New', improved: 'Improved', fixed: 'Fixed', security: 'Security', notice: 'Notice' };
  var ROLE_LABEL = { super_admin: 'Super admin', admin: 'Admin', rep: 'Rep' };

  function fmtDay(iso) {
    return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  }
  function fmtMonth(iso) {
    return new Date(iso).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  }
  function kindChip(kind) {
    return h('span', { class: 'cl-kind cl-kind-' + kind }, KIND_LABEL[kind] || kind);
  }
  function markChangelogSeen() {
    return api('/api/changelog?action=seen', { method: 'POST', body: {} }).catch(function () {});
  }

  function loadChangelog() {
    state.loading = true; render();
    api('/api/changelog').then(function (d) {
      state.changelog = d; state.loading = false; render();
      markChangelogSeen(); // reading the page counts as catching up
    }).catch(function (e) { state.loading = false; toast(e.message, 'err'); render(); });
  }

  function viewChangelog() {
    var wrap = h('div', { class: 'cl' });
    var d = state.changelog;
    var kinds = ['all', 'new', 'improved', 'fixed'];
    wrap.appendChild(h('div', { class: 'page-head' }, [
      h('div', {}, [
        h('h1', {}, 'Changelog'),
        h('div', { class: 'sub' }, isStaffAdmin()
          ? 'Every change to MKC Admin, newest first.'
          : 'Every change to your Passport, newest first.')
      ]),
      h('div', { class: 'actions' }, [
        h('div', { class: 'pill-tabs', role: 'tablist', 'aria-label': 'Filter by type' }, kinds.map(function (k) {
          return h('button', {
            class: state._clKind === k ? 'on' : '', role: 'tab', 'aria-selected': state._clKind === k ? 'true' : 'false',
            onclick: function () { state._clKind = k; render(); }
          }, k === 'all' ? 'All' : KIND_LABEL[k]);
        })),
        d && d.canEdit ? h('button', { class: 'btn btn-primary', onclick: function () { openEntryEditor(null); } }, '+ New entry') : null
      ])
    ]));

    if (state.loading || !d) return wrap.appendChild(h('div', { class: 'loading' }, 'Loading…')), wrap;

    if (d.canEdit && d.drafts && d.drafts.length) {
      wrap.appendChild(h('div', { class: 'card cl-drafts' }, [
        h('h2', {}, 'Drafts'),
        h('div', { class: 'sub' }, 'Only super admins can see these until they’re published.'),
        h('div', {}, d.drafts.map(function (e) { return entryRow(e, d, { draft: true }); }))
      ]));
    }

    var list = (d.entries || []).filter(function (e) { return state._clKind === 'all' || e.kind === state._clKind; });
    if (!list.length) return wrap.appendChild(h('div', { class: 'empty' }, 'Nothing here yet.')), wrap;

    // Group by month so a long history stays scannable.
    var groups = [], cur = null;
    list.forEach(function (e) {
      var m = fmtMonth(e.publishedAt);
      if (!cur || cur.month !== m) { cur = { month: m, items: [] }; groups.push(cur); }
      cur.items.push(e);
    });
    groups.forEach(function (g) {
      wrap.appendChild(h('section', { class: 'cl-month' }, [
        h('h2', { class: 'cl-month-h' }, g.month),
        h('ol', { class: 'cl-list' }, g.items.map(function (e) { return h('li', {}, entryRow(e, d, {})); }))
      ]));
    });
    return wrap;
  }

  function entryRow(e, d, opts) {
    var isNew = !opts.draft && d.lastSeenAt && new Date(e.publishedAt) > new Date(d.lastSeenAt);
    var scheduled = !opts.draft && new Date(e.publishedAt).getTime() > Date.now();
    return h('article', { class: 'cl-entry' + (isNew ? ' is-new' : '') }, [
      h('div', { class: 'cl-date' }, opts.draft ? 'Draft' : fmtDay(e.publishedAt)),
      h('div', { class: 'cl-body' }, [
        h('div', { class: 'cl-meta' }, [
          kindChip(e.kind),
          isNew ? h('span', { class: 'cl-fresh' }, 'New to you') : null,
          scheduled ? h('span', { class: 'badge warn' }, 'Scheduled') : null
        ]),
        h('h3', {}, e.title),
        e.body ? h('p', {}, e.body) : null,
        d.canEdit ? h('div', { class: 'cl-admin' }, [
          h('span', { class: 'cl-aud' }, 'Shown to: ' + (e.audience || []).map(function (r) { return ROLE_LABEL[r] || r; }).join(', ')),
          e.ref ? h('span', { class: 'cl-ref' }, e.ref) : null,
          h('button', { class: 'btn-link', onclick: function () { openEntryEditor(e); } }, 'Edit')
        ]) : null
      ])
    ]);
  }

  function toLocalInput(iso) {
    var t = iso ? new Date(iso) : new Date();
    var off = t.getTimezoneOffset() * 60000;
    return new Date(t.getTime() - off).toISOString().slice(0, 16);
  }

  function openEntryEditor(entry) {
    var isEdit = !!entry;
    var v = {
      kind: entry ? entry.kind : 'new',
      title: entry ? entry.title : '',
      body: entry ? entry.body : '',
      audience: entry ? entry.audience.slice() : ['super_admin', 'admin', 'rep'],
      draft: entry ? !entry.publishedAt : false,
      when: toLocalInput(entry && entry.publishedAt),
      ref: entry ? (entry.ref || '') : ''
    };
    var whenInput = h('input', { type: 'datetime-local', value: v.when, onchange: function (e) { v.when = e.target.value; } });
    whenInput.disabled = v.draft;

    var body = h('div', { class: 'form-body' }, [
      h('div', { class: 'row' }, [
        h('div', { class: 'field' }, [
          h('label', {}, 'Type'),
          h('select', { onchange: function (e) { v.kind = e.target.value; } },
            Object.keys(KIND_LABEL).map(function (k) { var o = h('option', { value: k }, KIND_LABEL[k]); if (k === v.kind) o.selected = true; return o; }))
        ]),
        h('div', { class: 'field' }, [
          h('label', {}, 'Commit or ticket (optional)'),
          h('input', { type: 'text', value: v.ref, maxlength: '200', oninput: function (e) { v.ref = e.target.value; } })
        ])
      ]),
      h('div', { class: 'field' }, [
        h('label', {}, 'Title'),
        h('input', { type: 'text', value: v.title, maxlength: '140', placeholder: 'What changed, in a few words', oninput: function (e) { v.title = e.target.value; } })
      ]),
      h('div', { class: 'field' }, [
        h('label', {}, 'What it means for them'),
        (function () {
          var ta = h('textarea', { rows: '5', maxlength: '4000', oninput: function (e) { v.body = e.target.value; } });
          ta.value = v.body; return ta;
        })()
      ]),
      h('div', { class: 'field' }, [
        h('label', {}, 'Who sees it'),
        h('div', { class: 'cl-roles' }, ['super_admin', 'admin', 'rep'].map(function (r) {
          var cb = h('input', { type: 'checkbox', onchange: function (e) {
            if (e.target.checked) { if (v.audience.indexOf(r) < 0) v.audience.push(r); }
            else v.audience = v.audience.filter(function (x) { return x !== r; });
          } });
          cb.checked = v.audience.indexOf(r) >= 0;
          return h('label', {}, [cb, ROLE_LABEL[r]]);
        }))
      ]),
      h('div', { class: 'row' }, [
        h('div', { class: 'field' }, [
          h('label', {}, 'Publish'),
          h('label', { class: 'cl-check' }, [
            (function () {
              var cb = h('input', { type: 'checkbox', onchange: function (e) { v.draft = e.target.checked; whenInput.disabled = v.draft; } });
              cb.checked = v.draft; return cb;
            })(),
            'Keep as a draft'
          ])
        ]),
        h('div', { class: 'field' }, [h('label', {}, 'Publish at'), whenInput])
      ]),
      isEdit ? h('div', { style: 'display:flex;justify-content:flex-start' }, h('button', {
        class: 'btn btn-danger', type: 'button', onclick: function () {
          if (!confirm('Delete this entry? This can’t be undone.')) return;
          api('/api/changelog?id=' + entry.id, { method: 'DELETE' })
            .then(function () { document.querySelectorAll('.modal-back').forEach(function (n) { n.remove(); }); toast('Entry deleted.', 'ok'); loadChangelog(); })
            .catch(function (e) { toast(e.message, 'err'); });
        }
      }, 'Delete entry')) : null
    ]);

    openModal(isEdit ? 'Edit entry' : 'New changelog entry',
      'People in the roles you choose will see this in What’s New the next time they sign in.',
      body, function (close) {
        var payload = {
          kind: v.kind, title: v.title, body: v.body, audience: v.audience, ref: v.ref,
          publishedAt: v.draft ? null : (v.when ? new Date(v.when).toISOString() : new Date().toISOString())
        };
        if (isEdit) payload.id = entry.id;
        api('/api/changelog', { method: isEdit ? 'PATCH' : 'POST', body: payload })
          .then(function () { close(); toast(isEdit ? 'Entry saved.' : 'Entry added.', 'ok'); loadChangelog(); })
          .catch(function (e) { toast(e.message, 'err'); });
      });
  }

  /* What's New: shown once after sign-in when something has changed for this person's role. */
  function checkWhatsNew() {
    if (!state.me || state.route === 'changelog' || document.querySelector('.whatsnew')) return;
    api('/api/changelog?view=new').then(function (d) {
      if (d && d.entries && d.entries.length && state.me) showWhatsNew(d);
    }).catch(function () { /* release notes are never worth an error */ });
  }

  function showWhatsNew(d) {
    var shown = d.entries.slice(0, 5);
    var more = d.total - shown.length;
    var back = h('div', { class: 'modal-back wn-back' });
    var gotIt;
    function close(goToLog) {
      document.removeEventListener('keydown', onKey);
      back.remove();
      markChangelogSeen();
      if (goToLog) nav('changelog');
    }
    function onKey(e) { if (e.key === 'Escape') close(false); }
    back.addEventListener('click', function (e) { if (e.target === back) close(false); });
    document.addEventListener('keydown', onKey);

    var first = (state.me.fullName || '').split(' ')[0];
    var box = h('div', { class: 'modal whatsnew', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'wn-title' }, [
      h('div', { class: 'wn-head' }, [
        h('div', { class: 'wn-eyebrow' }, [h('span', { 'aria-hidden': 'true' }, '✦'), ' What’s new']),
        h('h2', { id: 'wn-title' }, (first ? first + ', here’s' : 'Here’s') + ' what changed since your last visit'),
        h('div', { class: 'wn-count' }, d.total === 1 ? '1 update for you' : d.total + ' updates for you')
      ]),
      h('ol', { class: 'wn-list' }, shown.map(function (e, i) {
        return h('li', { class: 'wn-item', style: '--i:' + i }, [
          h('div', { class: 'wn-item-top' }, [kindChip(e.kind), h('span', { class: 'wn-date' }, fmtDay(e.publishedAt))]),
          h('h3', {}, e.title),
          e.body ? h('p', {}, e.body) : null
        ]);
      })),
      more > 0 ? h('div', { class: 'wn-more' }, '+ ' + more + ' more in the changelog') : null,
      h('div', { class: 'modal-actions' }, [
        h('button', { class: 'btn btn-secondary', onclick: function () { close(true); } }, 'See full changelog'),
        (gotIt = h('button', { class: 'btn btn-primary', onclick: function () { close(false); } }, 'Got it'))
      ])
    ]);
    back.appendChild(box);
    document.body.appendChild(back);
    gotIt.focus();
  }

  /* ---------- boot ---------- */
  boot();
})();

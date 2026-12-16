/* Tiny helpers shared by the admin and the viewer. Everything is built with DOM APIs (never
   innerHTML), so catalogue data can never be interpreted as markup. */
(function () {
    'use strict';

    // ---- language: English (default) or Hindi ---------------------------------------------------------
    // Interface text is written in English and passed through t(), keyed by the English text. The Hindi dictionary
    // (/assets/i18n-hi.js, loaded before this file) maps each English text to Hindi; anything missing
    // falls back to English. {0}, {1} … are filled in from t()'s extra arguments. Catalogue data (names
    // people type in) and the TMF APIs are never translated.
    const LANGUAGES = [
        { code: 'en', name: 'English', short: 'EN', locale: undefined },
        { code: 'hi', name: 'हिन्दी', short: 'हिं', locale: 'hi-IN-u-nu-latn' }, // Hindi words, Western digits
    ];
    const TRANSLATIONS = window.CatalogueTranslations || {};
    const lang = (() => {
        let saved = null;
        try {
            saved = localStorage.getItem('ui.lang');
        } catch {
            /* storage unavailable: English */
        }
        return saved && saved !== 'en' && TRANSLATIONS[saved] ? saved : 'en';
    })();
    const dictionary = lang === 'en' ? null : TRANSLATIONS[lang];
    const locale = LANGUAGES.find((l) => l.code === lang).locale;
    document.documentElement.lang = lang;

    /** Returns the text in the chosen language, with {0}, {1} … replaced by the extra arguments. */
    function t(key, ...args) {
        const text = (dictionary && dictionary.messages[key]) || key;
        return args.length ? text.replace(/\{(\d+)\}/g, (_, i) => (args[i] === undefined || args[i] === null ? '' : String(args[i]))) : text;
    }

    /** Messages written by the server: exact matches first, then the dictionary's patterns. */
    function serverText(message) {
        if (!dictionary || typeof message !== 'string') return message;
        if (dictionary.messages[message]) return dictionary.messages[message];
        for (const [pattern, replacement] of dictionary.patterns || []) {
            if (pattern.test(message)) return message.replace(pattern, replacement);
        }
        return message;
    }

    /** Translates the fixed text in the HTML pages: elements marked data-i18n, data-i18n-label (aria-label). */
    function translateStatic() {
        if (!dictionary) return;
        document.title = t(document.title);
        for (const el of document.querySelectorAll('[data-i18n]')) el.textContent = t(el.textContent.trim());
        for (const el of document.querySelectorAll('[data-i18n-label]')) el.setAttribute('aria-label', t(el.getAttribute('aria-label')));
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', translateStatic);
    else translateStatic();

    const SEED_TENANTS = [
        { id: '17000000-0000-4000-a000-000000000000', label: t('Africa Telecom (demo)') },
        { id: '37000000-0000-4000-a000-000000000000', label: t('India Telecom (demo)') },
        { id: '27000000-0000-4000-a000-000000000000', label: t('Northwind Mobile (demo)') },
    ];

    const store = {
        get(key, fallback) {
            try {
                const v = localStorage.getItem(key);
                return v === null ? fallback : v;
            } catch {
                return fallback;
            }
        },
        set(key, value) {
            try {
                if (value === null || value === undefined || value === '') localStorage.removeItem(key);
                else localStorage.setItem(key, value);
            } catch {
                /* storage unavailable: settings last for this page only */
            }
        },
    };

    /** h('div.card', {onclick}, child, ...) */
    function h(tag, attrs, ...children) {
        const [name, ...classes] = tag.split('.');
        const el = document.createElement(name || 'div');
        if (classes.length) el.className = classes.join(' ');
        if (attrs && (typeof attrs !== 'object' || attrs instanceof Node || Array.isArray(attrs))) {
            children.unshift(attrs);
            attrs = null;
        }
        for (const [k, v] of Object.entries(attrs || {})) {
            if (v === undefined || v === null || v === false) continue;
            if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
            else if (k === 'class') el.className += (el.className ? ' ' : '') + v;
            else if (k === 'dataset') Object.assign(el.dataset, v);
            else if (k === 'value') el.value = v;
            else if (v === true) el.setAttribute(k, '');
            else el.setAttribute(k, String(v));
        }
        append(el, children);
        return el;
    }

    function append(el, children) {
        for (const c of children.flat(Infinity)) {
            if (c === null || c === undefined || c === false) continue;
            el.appendChild(c instanceof Node ? c : document.createTextNode(String(c)));
        }
        return el;
    }

    function clear(el) {
        while (el.firstChild) el.removeChild(el.firstChild);
        return el;
    }

    function toast(message, kind = 'success') {
        let host = document.getElementById('toasts');
        if (!host) {
            host = h('div', { id: 'toasts', role: 'status', 'aria-live': 'polite' });
            document.body.appendChild(host);
        }
        const t = h(`div.toast.${kind}`, message);
        host.appendChild(t);
        setTimeout(() => t.remove(), kind === 'error' ? 8000 : 3500);
    }

    class ApiError extends Error {
        constructor(status, message, details) {
            super(message);
            this.status = status;
            this.details = details;
        }
    }

    /** Session: which tenant (dev mode) or API key the UI calls with. */
    const session = {
        tenantId: () => store.get('catalogue.tenantId', SEED_TENANTS[0].id),
        apiKey: () => store.get('catalogue.apiKey', ''),
        setTenantId: (v) => store.set('catalogue.tenantId', v),
        setApiKey: (v) => store.set('catalogue.apiKey', v),
    };

    /** Whether the server requires API keys. Learned once from the public /api/auth-mode endpoint. */
    let authMode = null;
    async function loadAuthMode() {
        if (authMode) return authMode;
        try {
            const res = await fetch('/api/auth-mode', { headers: { Accept: 'application/json' } });
            authMode = res.ok ? await res.json() : { apiKeysRequired: false };
        } catch {
            authMode = { apiKeysRequired: false };
        }
        return authMode;
    }

    async function request(method, url, body, extraHeaders) {
        const mode = await loadAuthMode();
        const headers = { Accept: 'application/json', ...(extraHeaders || {}) };
        // With keys required, the key alone identifies the tenant. Without keys, the tenant header does
        // (a stored key would only be ignored by the server, so it is not sent).
        if (mode.apiKeysRequired) {
            const key = session.apiKey();
            if (key) headers['x-api-key'] = key;
        } else {
            headers['x-tenant-id'] = session.tenantId();
        }
        // Signed-in sessions use a cookie; this header proves the request comes from the app (CSRF guard).
        if (mode.signIn) headers['x-requested-with'] = 'catalogue';
        if (body !== undefined) headers['Content-Type'] = 'application/json';
        let res;
        try {
            busy(+1);
            try {
                res = await fetch(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
            } finally {
                busy(-1);
            }
        } catch {
            throw new ApiError(0, t('The API is not reachable. Is the server running?'));
        }
        if (res.status === 204) return { data: null, headers: res.headers };
        const text = await res.text();
        let data;
        try {
            data = text ? JSON.parse(text) : null;
        } catch {
            data = text;
        }
        if (!res.ok) {
            // The session ended (expired, signed out elsewhere, or disabled): back to the sign-in page.
            if (res.status === 401 && mode.signIn && !url.startsWith('/auth/')) showSignIn('expired');
            // internal API: {error:{message,details}}; TMF620: {reason,message}
            const message = (data && data.error && data.error.message) || (data && data.reason) || t('HTTP {0}', res.status);
            const details = (data && data.error && data.error.details) || (data && data.message) || undefined;
            throw new ApiError(res.status, message, details);
        }
        return { data, headers: res.headers };
    }

    function errorText(err) {
        if (!(err instanceof ApiError)) return serverText(String(err && err.message ? err.message : err));
        let detail = '';
        if (Array.isArray(err.details)) {
            detail = err.details.map((d) => (typeof d === 'string' ? d : d.field ? `${d.field}: ${serverText(d.message)}` : JSON.stringify(d))).join('; ');
        } else if (err.details && typeof err.details === 'object' && err.details.allowed) {
            detail = t('allowed: {0}', err.details.allowed.join(', ') || 'none');
        }
        const message = serverText(err.message);
        return detail ? `${message} (${detail})` : message;
    }

    function money(value, currency) {
        if (value === null || value === undefined) return '—';
        const n = Number(value);
        // Two decimals for display; tiny unit prices (e.g. 0.0015 per MB) keep the precision they need.
        // The engine itself always works with the full NUMERIC(16,6) value.
        const small = Number.isFinite(n) && n !== 0 && Math.abs(n) < 1;
        const formatted = Number.isFinite(n) ? n.toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: small ? 6 : 2 }) : String(value);
        return currency ? `${formatted} ${currency}` : formatted;
    }

    function date(value) {
        if (!value) return '—';
        const d = new Date(value);
        return Number.isNaN(d.getTime()) ? String(value) : d.toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' });
    }

    // ---- plain-language vocabulary -------------------------------------------------------------------
    // The engine stores machine values (RECURRING, ONE_TIME …). People should never have to read them.

    const LABELS = {
        status: { DRAFT: t('Draft'), APPROVED: t('Approved'), RELEASED: t('Released'), RETIRED: t('Retired'), ACTIVE: t('Active'), OBSOLETE: t('Obsolete') },
        offeringType: { BASE: t('Base plan'), ADDON: t('Add-on'), BUNDLE: t('Bundle'), STANDALONE: t('Standalone') },
        serviceType: { PREPAID: t('Prepaid'), POSTPAID: t('Postpaid'), BOTH: t('Prepaid & postpaid') },
        chargeType: { RECURRING: t('Recurring'), ONE_TIME: t('One-time'), USAGE: t('Usage-based') },
        period: { DAY: t('Daily'), WEEK: t('Weekly'), MONTH: t('Monthly'), QUARTER: t('Quarterly'), YEAR: t('Yearly') },
        perPeriod: { DAY: 'day', WEEK: 'week', MONTH: 'month', QUARTER: 'quarter', YEAR: 'year' },
        calc: { FLAT: t('Fixed amount'), PERCENTAGE: t('Percentage of earlier charges') },
        stacking: { ADDITIVE: t('Adds to other charges'), OVERRIDE: t('Replaces lower-priority charges') },
        relationship: { REQUIRES: t('Requires'), EXCLUDES: t('Cannot be combined with'), UPGRADE: t('Upgrades to') },
        restriction: { EXCLUDE: t('Not sold here'), INCLUDE: t('Sold here (exception)') },
        scope: { SUBSCRIBER: t('Subscriber'), ACCOUNT: t('Account'), MARKET: t('Market') },
        source: { SUBSCRIBER: t('Subscriber price'), ACCOUNT: t('Account price'), MARKET: t('Market price'), CATALOGUE_RATE: t('List price') },
        marketType: { GROUP: t('Group'), COUNTRY: t('Country'), REGION: t('Region'), CITY: t('City'), ZONE: t('Zone') },
        taxLevel: { SPECIFIC_MARKET: t('this market'), PARENT_MARKET: t('parent market'), GENERIC: t('all markets') },
        role: {
            viewer: t('Viewer'),
            product_manager: t('Product manager'),
            pricing_manager: t('Pricing manager'),
            approver: t('Approver'),
            release_manager: t('Release manager'),
            finance: t('Finance'),
            operator_admin: t('Operator admin'),
        },
        // TMF620 vocabulary, for the viewer
        tmfRelationship: { requires: t('Requires'), excludes: t('Cannot be combined with'), upgradeTo: t('Upgrades to') },
    };

    const titleCase = (v) =>
        String(v ?? '')
            .toLowerCase()
            .replace(/_/g, ' ')
            .replace(/(^|\s)\S/g, (c) => c.toUpperCase());

    /** label('chargeType', 'ONE_TIME') → 'One-time' */
    function label(group, value) {
        if (value === null || value === undefined || value === '') return '—';
        return (LABELS[group] && LABELS[group][value]) || titleCase(value);
    }

    /** Select options for a vocabulary group, in the order given (or the group's own order). */
    function options(group, values) {
        return (values || Object.keys(LABELS[group])).map((v) => ({ value: v, label: label(group, v) }));
    }

    /** 'Recurring · monthly', 'One-time', 'Usage-based' */
    function chargeKind(c) {
        return c.charge_type === 'RECURRING' && c.charge_period
            ? `${label('chargeType', c.charge_type)} · ${label('period', c.charge_period).toLowerCase()}`
            : label('chargeType', c.charge_type);
    }

    /** Abbreviations that must stay in capitals when codes are turned into words. */
    const ACRONYMS = {
        kyc: 'KYC',
        gst: 'GST',
        vat: 'VAT',
        sim: 'SIM',
        sms: 'SMS',
        ip: 'IP',
        id: 'ID',
        apn: 'APN',
        b2b: 'B2B',
        b2c: 'B2C',
        iot: 'IoT',
        m2m: 'M2M',
        sme: 'SME',
        '5g': '5G',
        '4g': '4G',
        lte: 'LTE',
        volte: 'VoLTE',
    };
    const fixAcronyms = (text) => text.replace(/\b[a-z0-9]+\b/gi, (w) => ACRONYMS[w.toLowerCase()] || w);

    /** account_category / accountCategory → 'Account category' (sentence case). */
    const humanKey = (k) => {
        const s = String(k)
            .replace(/([a-z])([A-Z])/g, '$1 $2')
            .replace(/_/g, ' ')
            .toLowerCase();
        return fixAcronyms(s.charAt(0).toUpperCase() + s.slice(1));
    };

    /** B2B_ELIGIBILITY → 'B2B eligibility'; ordinary names are left as they are. */
    function prettyName(name) {
        const s = String(name ?? '');
        if (!/^[A-Z0-9_]+$/.test(s)) return s;
        return s
            .split('_')
            .filter(Boolean)
            .map((w, i) => (/\d/.test(w) ? w : ACRONYMS[w.toLowerCase()] || (i === 0 ? w.charAt(0) + w.slice(1).toLowerCase() : w.toLowerCase())))
            .join(' ');
    }
    const humanValue = (v) =>
        typeof v === 'string' && /^[A-Z]{2,3}$/.test(v)
            ? v
            : typeof v === 'string' && /^[A-Z0-9_]+$/.test(v)
              ? titleCase(v)
              : Array.isArray(v)
                ? v.map(humanValue).join(', ')
                : typeof v === 'object' && v !== null
                  ? Object.entries(v)
                        .map(([k, x]) => `${humanKey(k)} ${humanValue(x)}`)
                        .join(', ')
                  : String(v);

    /** {"account_category":"CORPORATE"} → 'Account category is Corporate' */
    function describeRule(rule) {
        if (!rule || typeof rule !== 'object') return String(rule ?? '—');
        const parts = Object.entries(rule).map(([k, v]) => {
            if (k === 'time_window' && v && typeof v === 'object') return t('Between {0} and {1} (market local time)', v.start, v.end);
            return t('{0} is {1}', humanKey(k), humanValue(v));
        });
        return parts.length ? parts.join('; ') : t('No conditions');
    }

    /** JSON Schema → short list of the fields it allows. */
    function describeSchema(schema) {
        const props = (schema && schema.properties) || {};
        const required = new Set((schema && schema.required) || []);
        const fields = Object.entries(props).map(([k, p]) => {
            const kind = p.enum ? t('one of {0}', p.enum.map(humanValue).join(', ')) : p.type || t('any value');
            return `${humanKey(k)}: ${kind}${required.has(k) ? ' (required)' : ''}`;
        });
        return fields.length ? fields : [t('Any fields')];
    }

    function statusBadge(status) {
        const raw = String(status || '');
        const s = raw.toLowerCase();
        const cls =
            {
                draft: 'draft',
                approved: 'approved',
                released: 'released',
                retired: 'retired',
                active: 'ok',
                'in design': 'draft',
                'in test': 'approved',
                launched: 'released',
            }[s] || '';
        const text = LABELS.status[raw] || (s === 'launched' ? t('Available') : s === 'in design' ? t('In design') : titleCase(raw));
        return h(`span.badge${cls ? '.' + cls : ''}`, text);
    }

    /** Reads a <form> into an object; empty strings become undefined; data-type="number|bool|json" coerces. */
    function formValues(form) {
        const out = {};
        for (const el of form.elements) {
            if (!el.name) continue;
            const type = el.dataset.type;
            if (el.type === 'checkbox') {
                out[el.name] = el.checked;
                continue;
            }
            const raw = el.value.trim();
            if (raw === '') continue;
            if (type === 'number') out[el.name] = Number(raw);
            else if (type === 'json') out[el.name] = JSON.parse(raw);
            else if (type === 'datetime') out[el.name] = new Date(raw).toISOString();
            else out[el.name] = raw;
        }
        return out;
    }

    let fieldSeq = 0;
    /** A labelled form field; the label is tied to the control so screen readers announce it. */
    function field(labelText, control, opts = {}) {
        const isControl = control instanceof HTMLElement && /^(INPUT|SELECT|TEXTAREA)$/.test(control.tagName);
        if (isControl && !control.id) control.id = `f${++fieldSeq}`;
        const label = isControl ? h('label', { for: control.id }, labelText) : h('label', labelText);
        return h(`div.field${opts.wide ? '.wide' : ''}`, labelText ? label : null, control);
    }

    function select(name, options, opts = {}) {
        const el = h('select', { name, required: opts.required });
        if (opts.placeholder !== undefined) el.appendChild(h('option', { value: '' }, opts.placeholder));
        for (const o of options) {
            const opt = h('option', { value: o.value }, o.label);
            if (opts.value !== undefined && String(opts.value) === String(o.value)) opt.selected = true;
            el.appendChild(opt);
        }
        return el;
    }

    // ---- in-page dialogs (browser prompt/confirm popups are blocked in embedded browsers) ----------

    /**
     * Opens a modal <dialog>. `actions` are buttons; resolves with the clicked action's value,
     * or null when dismissed (Esc / Cancel).
     */
    function openDialog({ title, body, actions }) {
        return new Promise((resolve) => {
            const dlg = h('dialog.modal', { 'aria-label': title });
            const footer = h('div.modal-actions');
            let settled = false;
            const finish = (value) => {
                if (settled) return;
                settled = true;
                dlg.close();
                dlg.remove();
                resolve(value);
            };
            for (const a of actions) {
                const btn = h(
                    `button.btn${a.primary ? '.primary' : ''}${a.danger ? '.danger' : ''}${a.solid ? '.solid' : ''}`,
                    { type: a.submit ? 'submit' : 'button' },
                    a.label
                );
                if (!a.submit)
                    btn.addEventListener('click', async () => finish(a.value === undefined ? null : typeof a.value === 'function' ? await a.value() : a.value));
                footer.appendChild(btn);
            }
            const formEl = h('form.modal-body', { method: 'dialog' }, h('h3', title), body, footer);
            formEl.addEventListener('submit', async (e) => {
                e.preventDefault();
                const submit = actions.find((a) => a.submit);
                if (!submit) return;
                const value = typeof submit.value === 'function' ? await submit.value() : submit.value;
                if (value !== undefined) finish(value); // undefined keeps the dialog open (e.g. validation failed)
            });
            dlg.appendChild(formEl);
            dlg.addEventListener('cancel', (e) => {
                e.preventDefault();
                finish(null);
            });
            document.body.appendChild(dlg);
            dlg.showModal();
            // Focus the first field, or else Cancel, so Enter never confirms a destructive action by accident.
            const first = dlg.querySelector('input, select, textarea') || footer.firstChild;
            if (first) first.focus();
        });
    }

    function confirmDialog(message, { title = t('Please confirm'), confirmLabel = t('Confirm'), danger = false } = {}) {
        return openDialog({
            title,
            body: h('p', message),
            actions: [
                { label: t('Cancel'), value: false },
                { label: confirmLabel, primary: !danger, danger, solid: danger, value: true, submit: true },
            ],
        }).then((v) => v === true);
    }

    const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const tenantLabel = (id) => (SEED_TENANTS.find((t) => t.id === id) || { label: `${id.slice(0, 8)}…` }).label;

    /**
     * The "connection" control in the top bar: one compact button showing who the UI acts as, opening
     * a dialog to change tenant (development mode) or API key (when the server requires keys).
     * `validate()` is called after a change and should throw if the new connection does not work.
     */
    async function mountConnection(host, { onChange, validate }) {
        const mode = await loadAuthMode();
        if (mode.signIn) return mountSession(host, onChange);
        const render = () => {
            clear(host);
            const label = mode.apiKeysRequired
                ? session.apiKey()
                    ? t('API key ••••{0}', session.apiKey().slice(-4))
                    : t('Sign in with API key')
                : tenantLabel(session.tenantId());
            const btn = h(
                'button.btn.connection',
                { type: 'button', title: t('Change tenant or API key'), 'aria-label': t('Connection: {0}', label) },
                h('span.dot', { class: mode.apiKeysRequired && !session.apiKey() ? 'off' : 'on' }),
                h('span.label', label),
                h('span.caret', { 'aria-hidden': 'true' }, '▾')
            );
            btn.addEventListener('click', open);
            host.appendChild(btn);
        };

        async function open() {
            const error = h('div.callout.danger.hidden', { role: 'alert' });
            const showError = (msg) => {
                error.textContent = msg;
                error.classList.remove('hidden');
            };
            let body;
            let readValue;
            if (mode.apiKeysRequired) {
                const keyInput = h('input', {
                    type: 'password',
                    name: 'apiKey',
                    autocomplete: 'off',
                    value: session.apiKey(),
                    placeholder: t('Paste your API key'),
                });
                body = h(
                    'div.stack',
                    h('p.muted', t('This server requires an API key. The key decides which tenant you see and whether you can make changes.')),
                    field(t('API key'), keyInput),
                    error
                );
                readValue = () => ({ apiKey: keyInput.value.trim() });
            } else {
                const known = [...SEED_TENANTS];
                if (!known.some((t) => t.id === session.tenantId())) known.push({ id: session.tenantId(), label: session.tenantId() });
                const sel = select(
                    'tenant',
                    [...known.map((t) => ({ value: t.id, label: t.label })), { value: '__custom', label: t('Other tenant (enter UUID)…') }],
                    { value: session.tenantId() }
                );
                const custom = h('input', { name: 'customTenant', placeholder: '00000000-0000-4000-a000-000000000000', autocomplete: 'off' });
                const customField = h('div.hidden', field(t('Tenant UUID'), custom));
                sel.addEventListener('change', () => {
                    customField.classList.toggle('hidden', sel.value !== '__custom');
                    if (sel.value === '__custom') custom.focus();
                });
                body = h(
                    'div.stack',
                    h(
                        'p.muted',
                        mode.readOnly
                            ? t(
                                  'This is a public read-only demo. Choose one of the demo operators; you can look at everything and run quotes, but not make changes.'
                              )
                            : t(
                                  'This server runs in development mode without API keys, so you choose the tenant here. Configure API_KEYS on the server before sharing it.'
                              )
                    ),
                    field(t('Tenant'), sel),
                    customField,
                    error
                );
                readValue = () => ({ tenantId: sel.value === '__custom' ? custom.value.trim() : sel.value });
            }

            const result = await openDialog({
                title: t('Connection'),
                body,
                actions: [
                    { label: t('Cancel'), value: null },
                    ...(mode.apiKeysRequired && session.apiKey() ? [{ label: t('Sign out'), danger: true, value: () => ({ apiKey: '' }) }] : []),
                    {
                        label: t('Save'),
                        primary: true,
                        submit: true,
                        value: async () => {
                            const v = readValue();
                            if (v.tenantId !== undefined && !UUID_RE.test(v.tenantId)) {
                                showError(t('Enter a tenant UUID such as 17000000-0000-4000-a000-000000000000.'));
                                return undefined;
                            }
                            if (v.apiKey !== undefined && v.apiKey === '') {
                                showError(t('Paste an API key.'));
                                return undefined;
                            }
                            const previous = { tenantId: session.tenantId(), apiKey: session.apiKey() };
                            if (v.tenantId) session.setTenantId(v.tenantId);
                            if (v.apiKey !== undefined) session.setApiKey(v.apiKey);
                            try {
                                if (validate) await validate();
                            } catch (err) {
                                session.setTenantId(previous.tenantId);
                                session.setApiKey(previous.apiKey);
                                showError(err.status === 401 ? t('That API key was not accepted.') : errorText(err));
                                return undefined;
                            }
                            return v;
                        },
                    },
                ],
            });
            if (result && result.apiKey === '') session.setApiKey('');
            if (result) {
                render();
                onChange();
            }
        }

        render();
        return true;
    }

    // ---- signed-in sessions (Microsoft Entra ID or demo users) --------------------------------------------

    const SIGNIN_MESSAGES = {
        no_access: t('Your account has no access to the catalogue yet. Ask an operator admin to give you a role.'),
        disabled: t('Your access has been disabled. Contact an operator admin.'),
        no_email: t('Your account has no email address, so it cannot be matched to a role. Contact your IT team.'),
        cancelled: t('Sign-in was cancelled.'),
        expired: t('Your session has ended. Please sign in again.'),
        invalid_token: t('Sign-in could not be verified. Please try again.'),
        provider_error: t('The sign-in service reported a problem. Please try again, or contact your IT team.'),
    };

    let signInShown = false;

    /** Full-page sign-in. `reason` explains why the person is here (from a failed sign-in or an ended session). */
    async function showSignIn(reason) {
        if (signInShown) return;
        signInShown = true;
        const mode = await loadAuthMode();
        const params = new URLSearchParams(location.search);
        const why = reason || params.get('signin');
        if (params.has('signin')) history.replaceState(null, '', location.pathname + location.hash);

        const choices = h('div.stack.tight');
        const page = h(
            'div.signin-page',
            { role: 'main' },
            h(
                'section.card.signin-card',
                h(
                    'div.card-body.stack',
                    h(
                        'div.signin-head',
                        h(
                            'div.brand',
                            h('div.brand-mark', { 'aria-hidden': 'true' }, 'PC'),
                            h('div.brand-text', h('h1', t('Product Catalogue')), h('div.small.muted', t('Sign in to continue')))
                        ),
                        languageSwitch()
                    ),
                    why && SIGNIN_MESSAGES[why]
                        ? h(`div.callout${why === 'cancelled' || why === 'expired' ? '' : '.danger'}`, { role: 'alert' }, h('div', SIGNIN_MESSAGES[why]))
                        : null,
                    choices
                )
            )
        );
        document.body.appendChild(page);
        document.body.classList.add('signed-out');

        if (mode.mode === 'oidc') {
            const returnTo = location.pathname + location.hash;
            choices.append(
                h(
                    'a.btn.primary.signin-button',
                    { href: `/auth/login?returnTo=${encodeURIComponent(returnTo)}` },
                    t('Sign in with {0}', mode.providerName || t('Microsoft'))
                ),
                h('p.small.muted', t('Use your work account. Access is managed by your operator admin.'))
            );
        } else {
            choices.append(
                h(
                    'p.small.muted',
                    t(
                        'Development mode: choose a demo person. Each has different roles, so the console shows what they may do. A real deployment signs in with Microsoft Entra ID.'
                    )
                )
            );
            try {
                const res = await fetch('/auth/dev-users', { headers: { Accept: 'application/json' } });
                const users = res.ok ? await res.json() : [];
                if (!users.length)
                    choices.append(h('div.callout.warn', h('div', t('No demo people found. Load them with: npm run db:seed -- --file 018_demo_users.sql'))));
                const list = h('div.user-list');
                for (const u of users) {
                    const btn = h(
                        'button.user-choice',
                        { type: 'button' },
                        h(
                            'span.avatar',
                            { 'aria-hidden': 'true' },
                            (u.name || u.email)
                                .split(/\s+/)
                                .map((w) => w[0])
                                .slice(0, 2)
                                .join('')
                                .toUpperCase()
                        ),
                        h('span.text', h('span.cell-title', u.name || u.email), h('span.cell-sub', `${u.email} · ${serverText(u.summary)}`))
                    );
                    btn.addEventListener('click', async () => {
                        btn.disabled = true;
                        const r = await fetch('/auth/dev-login', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json', 'x-requested-with': 'catalogue' },
                            body: JSON.stringify({ email: u.email }),
                        });
                        if (r.ok) location.reload();
                        else {
                            btn.disabled = false;
                            toast(t('Sign-in failed for this person'), 'error');
                        }
                    });
                    list.appendChild(btn);
                }
                choices.append(list);
            } catch {
                choices.append(h('div.callout.danger', h('div', t('The server is not reachable.'))));
            }
        }
        const first = page.querySelector('a, button');
        if (first) first.focus();
    }

    /** Connection control for signed-in people: who they are, which operator they work in, sign out. */
    async function mountSession(host, onChange) {
        let me;
        try {
            me = (await request('GET', '/auth/me')).data;
        } catch (err) {
            showSignIn(err.status === 401 ? null : 'provider_error');
            return false;
        }
        if (!me.operators.length) {
            showSignIn('no_access');
            return false;
        }
        if (!me.operators.some((o) => o.tenantId === session.tenantId())) session.setTenantId(me.operators[0].tenantId);
        const current = () => me.operators.find((o) => o.tenantId === session.tenantId()) || me.operators[0];
        const displayName = me.user.name || me.user.email;

        const render = () => {
            clear(host);
            const btn = h(
                'button.btn.connection',
                { type: 'button', title: t('Your account and operator'), 'aria-label': t('Signed in as {0}, operator {1}', displayName, current().label) },
                h(
                    'span.avatar.small',
                    { 'aria-hidden': 'true' },
                    displayName
                        .split(/\s+/)
                        .map((w) => w[0])
                        .slice(0, 2)
                        .join('')
                        .toUpperCase()
                ),
                h('span.label', current().label),
                h('span.caret', { 'aria-hidden': 'true' }, '▾')
            );
            btn.addEventListener('click', open);
            host.appendChild(btn);
        };

        async function open() {
            const sel = select(
                'operator',
                me.operators.map((o) => ({ value: o.tenantId, label: o.label })),
                { value: current().tenantId }
            );
            const rolesHost = h('div.chips');
            const showRoles = () => {
                const op = me.operators.find((o) => o.tenantId === sel.value);
                clear(rolesHost).append(...op.roles.map((r) => h('span.tag', label('role', r))));
            };
            sel.addEventListener('change', showRoles);
            showRoles();
            const body = h(
                'div.stack',
                h('div', h('div.cell-title', displayName), h('div.cell-sub', me.user.email)),
                me.operators.length > 1 ? field(t('Operator'), sel) : h('div', h('label', t('Operator')), h('div', current().label)),
                h('div', h('label', t('Your roles here')), rolesHost)
            );
            const result = await openDialog({
                title: t('Your account'),
                body,
                actions: [
                    { label: t('Sign out'), danger: true, value: 'signout' },
                    { label: t('Close'), value: null },
                    ...(me.operators.length > 1 ? [{ label: t('Switch'), primary: true, submit: true, value: () => sel.value }] : []),
                ],
            });
            if (result === 'signout') {
                try {
                    await request('POST', '/auth/logout');
                } finally {
                    location.reload();
                }
                return;
            }
            if (result && result !== current().tenantId) {
                session.setTenantId(result);
                render();
                onChange();
            }
        }

        render();
        return true;
    }

    // ---- icons (inline SVG, stroke style, no external assets) -------------------------------------------

    const ICONS = {
        search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
        plus: '<path d="M12 5v14M5 12h14"/>',
        chevron: '<path d="m6 9 6 6 6-6"/>',
        copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/>',
        check: '<path d="m5 12 5 5L20 7"/>',
        sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
        moon: '<path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5Z"/>',
        monitor: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
        keyboard: '<rect x="2" y="6" width="20" height="12" rx="2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10"/>',
        catalogue: '<path d="M4 4h12a4 4 0 0 1 4 4v12H8a4 4 0 0 1-4-4Z"/><path d="M8 4v16"/>',
        tag: '<path d="M3 12V4h8l9 9-8 8Z"/><circle cx="7.5" cy="7.5" r="1"/>',
        globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
        calc: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M8 7h8M8 12h.01M12 12h.01M16 12h.01M8 16h.01M12 16h.01M16 16h.01"/>',
        layers: '<path d="m12 3 9 5-9 5-9-5Z"/><path d="m3 13 9 5 9-5"/>',
        arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
        box: '<path d="M21 8 12 3 3 8v8l9 5 9-5Z"/><path d="m3 8 9 5 9-5M12 13v8"/>',
    };
    function icon(name, extraClass) {
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.setAttribute('viewBox', '0 0 24 24');
        svg.setAttribute('class', `icon${extraClass ? ' ' + extraClass : ''}`);
        svg.setAttribute('aria-hidden', 'true');
        svg.innerHTML = ICONS[name] || ''; // trusted, static markup only
        return svg;
    }

    // ---- global progress for slow requests --------------------------------------------------------------

    let inflight = 0;
    let busyTimer = null;
    function busy(delta) {
        inflight = Math.max(0, inflight + delta);
        if (!document.getElementById('progress') && document.body) document.body.appendChild(h('div', { id: 'progress', 'aria-hidden': 'true' }));
        if (inflight > 0 && !busyTimer) {
            // Only show for requests slower than 250 ms, so fast pages never flicker.
            busyTimer = setTimeout(() => document.documentElement.classList.toggle('busy', inflight > 0), 250);
        } else if (inflight === 0) {
            clearTimeout(busyTimer);
            busyTimer = null;
            document.documentElement.classList.remove('busy');
        }
    }

    // ---- theme: system (default), light or dark ---------------------------------------------------------

    const THEMES = ['system', 'light', 'dark'];
    const theme = {
        get: () => (THEMES.includes(store.get('ui.theme', 'system')) ? store.get('ui.theme', 'system') : 'system'),
        apply() {
            const t = theme.get();
            if (t === 'system') document.documentElement.removeAttribute('data-theme');
            else document.documentElement.setAttribute('data-theme', t);
        },
        set(t) {
            store.set('ui.theme', t === 'system' ? null : t);
            theme.apply();
        },
    };
    theme.apply(); // runs from <head>, before the page paints

    function themeButton() {
        const meta = { system: ['monitor', t('Theme: system')], light: ['sun', t('Theme: light')], dark: ['moon', t('Theme: dark')] };
        const btn = h('button.btn.ghost.icon-only', { type: 'button' });
        const paint = () => {
            const [ic, text] = meta[theme.get()];
            clear(btn).appendChild(icon(ic));
            btn.title = t('{0} (click to change)', text);
            btn.setAttribute('aria-label', text);
        };
        btn.addEventListener('click', () => {
            theme.set(THEMES[(THEMES.indexOf(theme.get()) + 1) % THEMES.length]);
            paint();
            toast(meta[theme.get()][1]);
        });
        paint();
        return btn;
    }

    /** EN | हिं switch for the top bar. Changing language reloads the page (you stay where you are). */
    function languageSwitch() {
        const group = h('div.lang-switch', { role: 'group', 'aria-label': t('Language') });
        for (const l of LANGUAGES) {
            const active = l.code === lang;
            const btn = h(
                'button.lang-option',
                { type: 'button', lang: l.code, 'aria-pressed': String(active), title: l.name, class: active ? 'active' : null },
                l.short
            );
            btn.addEventListener('click', () => {
                if (active) return;
                store.set('ui.lang', l.code === 'en' ? null : l.code);
                location.reload();
            });
            group.appendChild(btn);
        }
        return group;
    }

    // ---- keyboard shortcuts ---------------------------------------------------------------------------

    const shortcutList = [];
    const isTyping = (e) => {
        const t = e.target;
        return t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
    };
    /** shortcut('/', 'Search this page', fn) or shortcut('mod+k', …). Ignored while typing (except mod+…). */
    function shortcut(combo, description, fn, display) {
        shortcutList.push({ combo, description, display: display || combo });
        document.addEventListener('keydown', (e) => {
            const mod = e.ctrlKey || e.metaKey;
            const [needMod, key] = combo.startsWith('mod+') ? [true, combo.slice(4)] : [false, combo];
            if (needMod !== mod || e.altKey) return;
            if (!needMod && isTyping(e)) return;
            if (e.key.toLowerCase() !== key.toLowerCase()) return;
            if (document.querySelector('dialog[open]') && !needMod) return;
            e.preventDefault();
            fn(e);
        });
    }
    const isMac = /Mac|iPhone|iPad/.test(navigator.platform || '');
    const keyLabel = (combo) => combo.split('+').map((k) => (k === 'mod' ? (isMac ? '⌘' : t('Ctrl')) : k.length === 1 ? k.toUpperCase() : k));
    function showShortcuts() {
        openDialog({
            title: t('Keyboard shortcuts'),
            body: h(
                'dl.shortcut-list',
                shortcutList.flatMap((s) => [
                    h('dt', s.description),
                    h(
                        'dd',
                        keyLabel(s.display).map((k) => h('kbd', k))
                    ),
                ])
            ),
            actions: [{ label: t('Close'), primary: true, value: null }],
        });
    }
    shortcut('?', t('Show keyboard shortcuts'), showShortcuts);

    // ---- clipboard ---------------------------------------------------------------------------------------

    async function copyText(text) {
        try {
            await navigator.clipboard.writeText(text);
            return true;
        } catch {
            const ta = h('textarea', { 'aria-hidden': 'true' }, text);
            ta.style.position = 'fixed';
            ta.style.opacity = '0';
            document.body.appendChild(ta);
            ta.select();
            const ok = document.execCommand('copy');
            ta.remove();
            return ok;
        }
    }
    function copyButton(text, labelText = t('Copy ID')) {
        const btn = h('button.btn.small', { type: 'button', title: text }, icon('copy'), labelText);
        btn.addEventListener('click', async () => {
            const ok = await copyText(text);
            clear(btn).append(icon(ok ? 'check' : 'copy'), ok ? t('Copied') : t('Copy failed'));
            btn.classList.toggle('copied', ok);
            setTimeout(() => {
                clear(btn).append(icon('copy'), labelText);
                btn.classList.remove('copied');
            }, 1600);
        });
        return btn;
    }

    /** A search input with an icon; calls onInput(value) as the user types. */
    function filterBox(placeholder, onInput, attrs = {}) {
        const input = h('input', { type: 'search', placeholder, 'aria-label': placeholder, autocomplete: 'off', ...attrs });
        input.addEventListener('input', () => onInput(input.value.trim().toLowerCase()));
        input.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && input.value) {
                e.stopPropagation();
                input.value = '';
                onInput('');
            }
        });
        return h('div.filter-box', icon('search'), input);
    }

    window.Catalogue = {
        SEED_TENANTS,
        store,
        h,
        append,
        clear,
        toast,
        request,
        ApiError,
        errorText,
        money,
        date,
        statusBadge,
        formValues,
        field,
        select,
        session,
        openDialog,
        confirmDialog,
        mountConnection,
        loadAuthMode,
        label,
        options,
        chargeKind,
        describeRule,
        describeSchema,
        titleCase,
        prettyName,
        icon,
        theme,
        themeButton,
        shortcut,
        showShortcuts,
        copyText,
        copyButton,
        filterBox,
        t,
        lang,
        LANGUAGES,
        languageSwitch,
        serverText,
    };
})();

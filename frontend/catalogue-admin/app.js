/* Catalogue administration console. Talks only to /api/internal. */
(function () {
    'use strict';
    const {
        h, clear, toast, request, errorText, money, date, statusBadge, formValues, field, select, confirmDialog, mountConnection, openDialog,
        label, options, chargeKind, describeRule, describeSchema, prettyName,
        icon, themeButton, shortcut, showShortcuts, copyButton, filterBox,
    } = window.Catalogue;
    const API = '/api/internal';
    const view = document.getElementById('view');

    const api = {
        get: (p) => request('GET', API + p).then((r) => r.data),
        post: (p, b) => request('POST', API + p, b || {}).then((r) => r.data),
        put: (p, b) => request('PUT', API + p, b).then((r) => r.data),
        patch: (p, b) => request('PATCH', API + p, b).then((r) => r.data),
        del: (p) => request('DELETE', API + p).then((r) => r.data),
    };

    /**
     * What the caller may do in the current operator (from /api/internal/me, refreshed on every page).
     * Controls for anything else are not shown. The server enforces the same rules; hiding is only so
     * people are not offered actions that would be refused.
     */
    let permissions = new Set();
    const can = (permission) => permissions.has(permission);
    let me = {}; // the caller (from /me): user, roles and server rules such as four-eyes

    // ---- building blocks ---------------------------------------------------------------------------

    /**
     * card(title, body, { id, meta, actions, foot, addLabel, footOpen })
     *
     * A footer form (usually "add something") stays hidden behind a button in the card header until
     * it is needed, so lists stay readable. `footOpen` shows it immediately (e.g. the list is empty).
     */
    function card(title, body, opts = {}) {
        // opts.perm: the permission the footer form needs; without it the form is left out.
        if (opts.perm && !can(opts.perm)) opts = { ...opts, foot: null };
        let foot = null;
        let toggle = null;
        if (opts.foot) {
            const footId = `foot-${Math.random().toString(36).slice(2, 9)}`;
            foot = h('div.card-foot', { id: footId }, opts.foot);
            const labelText = opts.addLabel || (opts.foot.dataset && opts.foot.dataset.formTitle) || 'Add';
            const isEdit = /^edit/i.test(labelText);
            // "N" (add new) targets add toggles only, never edit toggles.
            toggle = h('button.btn.small', { type: 'button', 'aria-controls': footId, 'data-add-toggle': isEdit ? undefined : '' }, icon(isEdit ? 'tag' : 'plus'), labelText);
            const setOpen = (open) => {
                foot.hidden = !open;
                toggle.setAttribute('aria-expanded', String(open));
                toggle.classList.toggle('ghost', open);
            };
            toggle.addEventListener('click', () => {
                const open = foot.hidden;
                setOpen(open);
                if (open) {
                    foot.classList.add('reveal');
                    const first = foot.querySelector('input:not([type=hidden]), select, textarea');
                    if (first) first.focus();
                }
            });
            // Escape inside the form closes it again.
            foot.addEventListener('keydown', (e) => {
                if (e.key === 'Escape' && !e.defaultPrevented) {
                    setOpen(false);
                    toggle.focus();
                }
            });
            setOpen(Boolean(opts.footOpen));
        }
        return h('section.card', { id: opts.id },
            h('div.card-head', h('h3', title), opts.meta ? h('span.meta', opts.meta) : null, opts.actions || null, toggle),
            body,
            foot);
    }

    const cellText = (td) => (td.textContent || '').trim();
    const sortKey = (text) => {
        const n = Number(text.replace(/[^0-9.\-]/g, ''));
        return text !== '' && /\d/.test(text) && Number.isFinite(n) && /^[\s\d.,\-%A-Z]*$/.test(text) ? n : text.toLowerCase();
    };

    /**
     * Data table. Every column with a label is sortable (click or Enter on the header); long tables
     * (or opts.filter) get a quick filter. Sorting and filtering work on what the user sees.
     */
    function table(columns, rows, opts = {}) {
        if (!rows.length) return h('div.empty', opts.empty || 'Nothing here yet.');
        const cellTag = (c) => (c.num ? 'td.num' : c.actions ? 'td.actions' : 'td');
        const trs = rows.map((r) =>
            h(opts.onRow ? 'tr.clickable' : 'tr', { onclick: opts.onRow ? (e) => { if (!e.target.closest('a, button, input')) opts.onRow(r); } : undefined },
                columns.map((c) => h(cellTag(c), c.render ? c.render(r) : r[c.key] ?? '—'))));
        const tbody = h('tbody', trs);
        const headers = columns.map((c, i) => {
            const th = h(c.num ? 'th.num' : 'th', { scope: 'col' });
            if (!c.label || c.actions || c.sortable === false) {
                th.textContent = c.label || '';
                return th;
            }
            const btn = h('button.sort', { type: 'button' }, c.label);
            btn.addEventListener('click', () => {
                const dir = th.getAttribute('aria-sort') === 'ascending' ? 'descending' : 'ascending';
                headers.forEach((other) => other.removeAttribute('aria-sort'));
                th.setAttribute('aria-sort', dir);
                const sorted = [...tbody.rows].sort((a, b) => {
                    const ka = sortKey(cellText(a.cells[i]));
                    const kb = sortKey(cellText(b.cells[i]));
                    const cmp = typeof ka === 'number' && typeof kb === 'number' ? ka - kb : String(ka).localeCompare(String(kb), undefined, { numeric: true });
                    return dir === 'ascending' ? cmp : -cmp;
                });
                tbody.append(...sorted);
            });
            th.appendChild(btn);
            return th;
        });
        const tbl = h('table', h('thead', h('tr', headers)), tbody);
        if (!(opts.filter ?? rows.length > 8)) return h('div.table-wrap', tbl);

        const count = h('span.count', `${rows.length} items`);
        const tools = h('div.table-tools',
            filterBox(opts.filterPlaceholder || 'Filter this list', (q) => {
                let shown = 0;
                for (const tr of trs) {
                    const match = !q || tr.textContent.toLowerCase().includes(q);
                    tr.classList.toggle('no-match', !match);
                    if (match) shown++;
                }
                count.textContent = q ? `${shown} of ${rows.length}` : `${rows.length} items`;
            }, { 'data-page-filter': '' }),
            count);
        return h('div', tools, h('div.table-wrap', tbl));
    }

    /** Title with a muted second line underneath. */
    const titled = (title, sub, href) => h('div', href ? h('a.cell-title', { href }, title) : h('div.cell-title', title), sub ? h('div.cell-sub', sub) : null);

    /** A form whose submit runs `action(values)`, reports the outcome and re-renders the page. */
    function form(controls, submitLabel, action, opts = {}) {
        const btn = h('button.btn.primary', { type: 'submit' }, submitLabel);
        const f = h('form.form-grid', { novalidate: true }, controls, h('div.field.submit', btn));
        f.addEventListener('submit', async (e) => {
            e.preventDefault();
            btn.disabled = true;
            try {
                await action(formValues(f), f);
                if (opts.success) toast(opts.success);
                if (opts.reset !== false) f.reset();
                await render();
            } catch (err) {
                toast(errorText(err), 'error');
            } finally {
                btn.disabled = false;
            }
        });
        if (!opts.title) return f;
        // The title becomes the label of the card's "add" button, so it is not repeated inside.
        const wrap = h('div', f);
        wrap.dataset.formTitle = opts.title;
        return wrap;
    }

    async function act(fn, success) {
        try {
            await fn();
            if (success) toast(success);
            await render();
        } catch (err) {
            toast(errorText(err), 'error');
        }
    }

    /** Confirms in an in-page dialog (browser confirm() popups are blocked in embedded browsers). */
    async function confirmAct(message, fn, success, { confirmLabel = 'Confirm', danger = false, title } = {}) {
        if (await confirmDialog(message, { confirmLabel, danger, title })) return act(fn, success);
    }

    /**
     * Opens an edit dialog with the given fields. `save(values)` runs on Save; errors (e.g. a locked
     * definition or a duplicate) are shown inside the dialog, which then stays open.
     */
    async function editDialog(title, controls, save, success = 'Changes saved') {
        const error = h('div.callout.danger.wide.hidden', { role: 'alert' });
        const body = h('div.form-grid', controls, error);
        const saved = await openDialog({
            title,
            body,
            actions: [
                { label: 'Cancel', value: null },
                {
                    label: 'Save',
                    primary: true,
                    submit: true,
                    value: async () => {
                        try {
                            await save(formValues(body.closest('form')));
                            return true;
                        } catch (err) {
                            error.textContent = err instanceof SyntaxError ? 'Please enter valid JSON.' : errorText(err);
                            error.classList.remove('hidden');
                            return undefined;
                        }
                    },
                },
            ],
        });
        if (saved) {
            toast(success);
            await render();
        }
    }

    /**
     * Edit + Delete buttons for a row, shown only with `permission`. Delete is refused by the server
     * while the row is in use.
     */
    function rowActions(onEdit, del, permission) {
        if (!can(permission)) return null;
        return h('div.row-actions',
            onEdit ? h('button.btn.small.ghost', { type: 'button', onclick: onEdit }, 'Edit') : null,
            del ? h('button.btn.small.ghost.danger', {
                type: 'button',
                onclick: () => confirmAct(
                    del.message || 'This cannot be undone. If anything still uses it, the delete is refused and nothing changes.',
                    () => api.del(del.path),
                    `${del.name} deleted`,
                    { title: `Delete ${del.name}?`, confirmLabel: 'Delete', danger: true }
                ),
            }, 'Delete') : null);
    }

    const input = (name, attrs = {}) => h('input', { name, ...attrs });
    const lockedNote = (status) =>
        h('div.callout.warn', h('div', `This version is ${label('status', status).toLowerCase()}, so its content can no longer be changed. To make changes, create a new version from it.`));

    function pageHead(title, opts = {}) {
        return h('div.page-head',
            h('div.grow',
                opts.crumbs ? h('nav.crumbs', { 'aria-label': 'Breadcrumb' }, opts.crumbs) : null,
                h('h2', title),
                opts.sub ? h('div.sub', opts.sub) : null),
            opts.actions ? h('div.row', opts.actions) : null);
    }

    const crumbs = (...parts) => parts.flatMap((p, i) => (i ? [h('span.muted', '  /  '), p] : [p]));
    const marketName = (m) => (m.market_code.toUpperCase() === m.market_name.toUpperCase() ? m.market_name : `${m.market_name} (${m.market_code})`);
    const isPercent = (calc) => calc === 'PERCENTAGE';
    const amountText = (amount, currency, calc) => (isPercent(calc) ? `${Number(amount)}%` : money(amount, currency));

    // ---- audit log -------------------------------------------------------------------------------------

    const ENTITY_NAMES = {
        catalogue: 'catalogue', version: 'version', offering: 'offering', offeringCharge: 'charge on offering',
        offeringPrice: 'price', offeringService: 'network service on offering', offeringAvailability: 'market rule',
        offeringRelationship: 'combination rule', offeringEligibility: 'eligibility rule on offering', offeringCategory: 'category on offering',
        specialPrice: 'special price', productSpec: 'product', chargeSpec: 'charge', serviceSpec: 'network service', market: 'market',
        currency: 'currency', category: 'category', policySchema: 'eligibility template', policyRule: 'eligibility rule', tax: 'tax',
        chargeTax: 'tax link', glAccount: 'GL account', chargeGlAccount: 'GL account link',
    };
    const VERBS = { create: 'Added', update: 'Changed', delete: 'Removed', approve: 'Approved', release: 'Released', retire: 'Retired' };
    const ACTOR_KIND = { API_CLIENT: 'Connected system', SYSTEM: 'System' };
    const NAME_FIELDS = ['offering_name', 'spec_name', 'charge_name', 'market_name', 'name', 'tax_name', 'gl_code', 'schema_name', 'currency_name', 'version'];

    function describeEvent(e) {
        const [entity, op] = e.action.split('.');
        const r = e.record || {};
        if (entity === 'version' && ['approve', 'release', 'retire'].includes(op)) return `${VERBS[op]} version ${r.version || ''}`.trim();
        const nameField = NAME_FIELDS.find((k) => r[k]);
        return `${VERBS[op] || op} ${ENTITY_NAMES[entity] || entity}${nameField ? ` “${r[nameField]}”` : ''}`;
    }

    const fieldName = (f) => f.replace(/_id$/, '').replace(/_/g, ' ');
    const shown = (v) => (v === null || v === undefined || v === '' ? 'none' : typeof v === 'object' ? JSON.stringify(v) : String(v));

    function eventDetails(e) {
        const r = e.record || {};
        if (e.changes.length) {
            return h('div.small', e.changes.map((c) => h('div', /_id$/.test(c.field)
                ? `${fieldName(c.field)} changed`
                : `${fieldName(c.field)}: ${shown(c.before)} → ${shown(c.after)}`)));
        }
        if (e.entity_type === 'offeringPrice') return h('div.small', `${Number(r.amount)} ${r.currency_code || ''}`.trim());
        if (e.entity_type === 'specialPrice') return h('div.small', `${Number(r.override_amount)} for ${label('scope', r.scope_type).toLowerCase()} ${r.scope_type === 'MARKET' ? '' : r.scope_reference_id}`.trim());
        if (e.entity_type === 'tax') return h('div.small', `${Number(r.tax_rate)}%`);
        return null;
    }

    function auditTable(items, empty) {
        return table([
            { label: 'When', render: (e) => date(e.occurred_at) },
            { label: 'Who', render: (e) => titled(e.actor_label, ACTOR_KIND[e.actor_type] || null) },
            { label: 'What', render: (e) => describeEvent(e) },
            { label: 'Details', sortable: false, render: (e) => eventDetails(e) || h('span.muted', '—') },
        ], items, { empty: empty || 'No changes recorded yet.', filter: false });
    }

    /** A "History" card for a version or offering, newest first, loading older entries on demand. */
    function historyCard(query) {
        if (!can('audit.read')) return null;
        const body = h('div', h('div.empty', 'Loading history…'));
        const more = h('button.btn.small.ghost', { type: 'button' }, 'Show older changes');
        more.hidden = true;
        let items = [];
        let next = null;
        const load = async () => {
            more.disabled = true;
            try {
                const res = await api.get(`/audit?${query}&limit=20${next ? `&before=${next}` : ''}`);
                items = items.concat(res.items);
                next = res.next;
                clear(body).appendChild(auditTable(items));
                more.hidden = !next;
            } catch (err) {
                clear(body).appendChild(h('div.empty', errorText(err)));
            } finally {
                more.disabled = false;
            }
        };
        more.addEventListener('click', load);
        load();
        return card('History', h('div', h('div.card-body.flush', body), h('div.card-body', more)), { id: 'history', meta: 'Every change, newest first' });
    }

    /**
     * Four-eyes note on a draft or approved version: who changed it, and what that means for the
     * next step. People who changed a version cannot approve it (nor release it, if the rule is on).
     */
    function fourEyesNote(version, contributors) {
        const step = version.status === 'DRAFT' ? 'approve' : version.status === 'APPROVED' && me.rules && me.rules.fourEyesOnRelease ? 'release' : null;
        if (!step || !contributors.length) return null;
        const mine = me.user && contributors.some((c) => c.actor_id === me.user.id);
        const names = contributors.map((c) => c.actor_label).join(', ');
        return h(`div.callout${mine ? '.warn' : ''}`, h('div',
            h('strong', mine ? `You changed this version, so someone else must ${step} it. ` : 'Four-eyes rule: '),
            `Changed by ${names}. ${mine ? '' : `They cannot ${step} it; another person must.`}`));
    }

    async function activityView(params) {
        const filters = new URLSearchParams();
        for (const k of ['actor', 'action', 'from', 'to']) if (params.get(k)) filters.set(k, params.get(k));
        const toIso = (day, endOfDay) => {
            const d = new Date(`${day}T00:00`);
            if (endOfDay) d.setDate(d.getDate() + 1);
            return d.toISOString();
        };
        const query = new URLSearchParams();
        if (filters.get('actor')) query.set('actor', filters.get('actor'));
        if (filters.get('action')) query.set('action', filters.get('action'));
        if (filters.get('from')) query.set('from', toIso(filters.get('from')));
        if (filters.get('to')) query.set('to', toIso(filters.get('to'), true));

        const areas = [
            ['', 'Everything'], ['version', 'Versions and approvals'], ['offering', 'Offerings'], ['offeringPrice', 'Prices'],
            ['specialPrice', 'Special prices'], ['productSpec', 'Products'], ['chargeSpec', 'Charges'], ['market', 'Markets'],
            ['policyRule', 'Eligibility rules'], ['tax', 'Taxes'], ['glAccount', 'GL accounts'], ['category', 'Categories'],
        ];
        const f = h('form.form-grid', { novalidate: true },
            field('Person', input('actor', { value: filters.get('actor') || '', placeholder: 'Name or email' })),
            field('Area', select('action', areas.map(([value, text]) => ({ value, label: text })), { value: filters.get('action') || '' })),
            field('From', input('from', { type: 'date', value: filters.get('from') || '' })),
            field('To', input('to', { type: 'date', value: filters.get('to') || '' })),
            h('div.field.submit', h('div.row',
                h('button.btn.primary', { type: 'submit' }, 'Show'),
                filters.toString() ? h('a.btn.ghost', { href: '#/activity' }, 'Clear') : null)));
        f.addEventListener('submit', (e) => {
            e.preventDefault();
            const next = new URLSearchParams();
            for (const el of f.elements) if (el.name && el.value) next.set(el.name, el.value);
            location.hash = `#/activity${next.toString() ? `?${next}` : ''}`;
        });

        const holder = h('div');
        const more = h('button.btn.small.ghost', { type: 'button' }, 'Show older changes');
        more.hidden = true;
        let items = [];
        let next = null;
        const load = async () => {
            more.disabled = true;
            try {
                const res = await api.get(`/audit?${query}&limit=50${next ? `&before=${next}` : ''}`);
                items = items.concat(res.items);
                next = res.next;
                clear(holder).appendChild(auditTable(items, filters.toString() ? 'No changes match these filters.' : 'No changes recorded yet.'));
                more.hidden = !next;
            } finally {
                more.disabled = false;
            }
        };
        await load();
        more.addEventListener('click', load);

        return [
            pageHead('Activity', { sub: 'Every change to this operator\'s catalogue: who made it, when, and what changed. The log cannot be edited or deleted.' }),
            h('div.stack',
                card('Filter', h('div.card-body', f)),
                card('Changes', h('div', h('div.card-body.flush', holder), h('div.card-body', more)), { meta: 'Newest first' })),
        ];
    }

    // ---- connection ----------------------------------------------------------------------------------

    function renderSessionBar() {
        return mountConnection(document.getElementById('session-bar'), {
            onChange: () => render(),
            validate: () => api.get('/me'),
        });
    }

    // ---- catalogues ----------------------------------------------------------------------------------

    async function cataloguesView() {
        const [catalogues, versions] = await Promise.all([api.get('/catalogues'), api.get('/versions')]);
        const blocks = catalogues.map((c) => {
            const vs = versions.filter((v) => v.catalogue_id === c.id);
            const latest = vs[vs.length - 1];
            const newVersion = form(
                [
                    field('Version name', input('version', { placeholder: 'e.g. 2026.2', required: true })),
                    field('Start from', select('clone_from_version_id', vs.map((v) => ({ value: v.id, label: `A copy of ${v.version} (${label('status', v.status)})` })), { placeholder: 'An empty version', value: latest ? latest.id : undefined })),
                ],
                'Create draft',
                (v) => api.post('/versions', { catalogue_id: c.id, ...v }),
                { success: 'Draft version created', title: 'New version' }
            );
            return card(c.name,
                h('div.card-body.flush', table([
                    { label: 'Version', render: (v) => titled(v.version, v.id === c.released_version_id ? 'Currently published' : null, `#/versions/${v.id}`) },
                    { label: 'Status', render: (v) => statusBadge(v.status) },
                    { label: 'Offerings', key: 'offering_count', num: true },
                    { label: 'Effective from', render: (v) => date(v.valid_from) },
                    { label: 'Effective to', render: (v) => (v.valid_to ? date(v.valid_to) : h('span.muted', 'Open-ended')) },
                ], vs, { onRow: (v) => (location.hash = `#/versions/${v.id}`), empty: 'No versions yet.' })),
                { meta: c.description || `${c.version_count} version${c.version_count === 1 ? '' : 's'}`, foot: newVersion, perm: 'catalogue.manage' });
        });

        const newCatalogue = form(
            [field('Name', input('name', { required: true })), field('Description', input('description'))],
            'Create catalogue',
            (v) => api.post('/catalogues', v),
            { success: 'Catalogue created' }
        );
        return [
            pageHead('Catalogues', { sub: 'Each change is prepared in a draft version, approved, then released. Released versions cannot be edited.' }),
            h('div.stack',
                blocks.length ? blocks : h('div.card', h('div.empty', can('catalogue.manage') ? 'No catalogues yet. Create the first one below.' : 'No catalogues yet.')),
                can('catalogue.manage') ? card('New catalogue', h('div.card-body', newCatalogue)) : null),
        ];
    }

    async function versionView(id) {
        const [version, offerings, specs, contributors] = await Promise.all([
            api.get(`/versions/${id}`),
            api.get(`/versions/${id}/offerings`),
            api.get('/product-specifications'),
            api.get(`/versions/${id}/contributors`),
        ]);
        const draft = version.status === 'DRAFT';
        const transitions = { DRAFT: ['APPROVED', 'RETIRED'], APPROVED: ['RELEASED', 'RETIRED'], RELEASED: ['RETIRED'], RETIRED: [] }[version.status];
        const verbs = {
            APPROVED: ['Approve', 'Approving freezes this version so it can be reviewed and released. It can no longer be edited.', 'Version approved'],
            RELEASED: ['Release', 'Releasing publishes this version to every connected system. It replaces the version currently published.', 'Version released'],
            RETIRED: ['Retire', 'Retiring withdraws this version permanently. This cannot be undone.', 'Version retired'],
        };
        const needs = { APPROVED: 'version.approve', RELEASED: 'version.release', RETIRED: 'version.retire' };
        // Four-eyes: someone who changed this version is not offered approve (or release, when that rule is on).
        const changedByMe = Boolean(me.user) && contributors.some((c) => c.actor_id === me.user.id);
        const blocked = (s) => changedByMe && (s === 'APPROVED' || (s === 'RELEASED' && me.rules && me.rules.fourEyesOnRelease));
        const actions = transitions.filter((s) => can(needs[s]) && !blocked(s)).map((s) => {
            const [verb, message, done] = verbs[s];
            return h(`button.btn${s === 'RETIRED' ? '.danger' : '.primary'}`, {
                onclick: () => confirmAct(message, () => api.post(`/versions/${id}/transition`, { status: s }), done, { title: `${verb} ${version.version}?`, confirmLabel: verb, danger: s === 'RETIRED' }),
            }, verb);
        });
        if (draft && can('catalogue.manage')) {
            actions.unshift(h('button.btn.ghost.danger', {
                onclick: () => confirmAct(`This deletes the draft and all ${offerings.length} of its offerings. This cannot be undone.`, async () => {
                    await api.del(`/versions/${id}`);
                    location.hash = '#/catalogues';
                }, 'Draft deleted', { title: `Delete draft ${version.version}?`, confirmLabel: 'Delete', danger: true }),
            }, 'Delete draft'));
        }

        const list = table([
            { label: 'Offering', render: (o) => titled(o.offering_name, o.spec_name, `#/offerings/${o.id}`) },
            { label: 'Type', render: (o) => label('offeringType', o.offering_type) },
            { label: 'Payment', render: (o) => label('serviceType', o.service_type) },
            { label: 'Charges', render: (o) => o.charges.length, num: true },
            { label: 'Prices', render: (o) => o.rates.length, num: true },
            { label: 'Availability', render: (o) => (o.markets.length ? o.markets.map((m) => `${m.restriction === 'EXCLUDE' ? 'Not in' : 'Also in'} ${m.market_name}`).join(', ') : h('span.muted', 'All markets')) },
        ], offerings, { onRow: (o) => (location.hash = `#/offerings/${o.id}`), empty: 'This version has no offerings yet.' });

        const addOffering = draft && can('offering.edit')
            ? form(
                  [
                      field('Name', input('offering_name', { required: true })),
                      field('Product', select('product_specification_id', specs.map((s) => ({ value: s.id, label: s.spec_name })), { required: true })),
                      field('Type', select('offering_type', options('offeringType'))),
                      field('Payment', select('service_type', options('serviceType', ['BOTH', 'PREPAID', 'POSTPAID']))),
                  ],
                  'Add offering',
                  async (v) => {
                      const created = await api.post('/offerings', { catalogue_version_id: id, ...v });
                      location.hash = `#/offerings/${created.id}`;
                  },
                  { success: 'Offering created', title: 'New offering' }
              )
            : null;

        const validity = `Effective ${version.valid_from ? date(version.valid_from) : 'on release'}${version.valid_to ? ` until ${date(version.valid_to)}` : ''}`;
        return [
            pageHead(`${version.catalogue_name} · ${version.version}`, {
                crumbs: crumbs(h('a', { href: '#/catalogues' }, 'Catalogues'), version.catalogue_name),
                actions,
                sub: [statusBadge(version.status), h('span', validity)],
            }),
            h('div.stack',
                lifecycle(version.status),
                fourEyesNote(version, contributors),
                draft
                    ? h('div.callout', h('div', 'Before approval, every offering needs at least one charge, and every charge needs a price in at least one market.'))
                    : lockedNote(version.status),
                card('Offerings', h('div.card-body.flush', list), { meta: `${offerings.length} total`, foot: addOffering }),
                historyCard(`versionId=${id}`)),
        ];
    }

    /**
     * Sticky in-page navigation for long pages. Buttons (not #links, which the router owns) scroll to
     * each section; the section in view is highlighted.
     */
    function sectionNav(sections) {
        const buttons = new Map();
        const nav = h('nav.section-nav', { 'aria-label': 'On this page' }, sections.map(([id, text]) => {
            const b = h('button', {
                type: 'button',
                onclick: () => {
                    const el = document.getElementById(id);
                    if (!el) return;
                    el.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
                    const focusable = el.querySelector('button, a, input, select');
                    if (focusable) focusable.focus({ preventScroll: true });
                },
            }, text);
            buttons.set(id, b);
            return b;
        }));
        // Highlight the section nearest the top of the viewport.
        const observer = new IntersectionObserver((entries) => {
            const visible = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
            if (!visible) return;
            for (const [id, b] of buttons) b.classList.toggle('active', id === visible.target.id);
        }, { rootMargin: '-120px 0px -60% 0px' });
        requestAnimationFrame(() => sections.forEach(([id]) => { const el = document.getElementById(id); if (el) observer.observe(el); }));
        return nav;
    }

    /** Adds a filter and expand/collapse-all to a market tree. Matches keep their ancestors visible. */
    function marketTree(root) {
        const items = [...root.querySelectorAll('li')];
        const setAll = (collapsed) => {
            for (const li of items) {
                const tw = li.querySelector(':scope > .node > .twisty');
                if (!tw) continue;
                li.classList.toggle('collapsed', collapsed);
                tw.setAttribute('aria-expanded', String(!collapsed));
            }
        };
        const filter = filterBox('Find a market', (q) => {
            if (!q) {
                items.forEach((li) => li.classList.remove('filtered-out'));
                return;
            }
            setAll(false);
            // Walk bottom-up: a node is shown if it matches or any child is shown.
            for (const li of [...items].reverse()) {
                const self = li.dataset.name.includes(q);
                const child = [...li.querySelectorAll(':scope > ul > li')].some((c) => !c.classList.contains('filtered-out'));
                li.classList.toggle('filtered-out', !(self || child));
            }
        }, { 'data-page-filter': '' });
        return h('div',
            h('div.tree-tools', filter,
                h('button.btn.small.ghost', { type: 'button', onclick: () => setAll(false) }, 'Expand all'),
                h('button.btn.small.ghost', { type: 'button', onclick: () => setAll(true) }, 'Collapse all')),
            root);
    }

    /** Draft → Approved → Released → Retired, with where this version is and what comes next. */
    function lifecycle(status) {
        const steps = ['DRAFT', 'APPROVED', 'RELEASED', 'RETIRED'];
        const at = steps.indexOf(status);
        const next = {
            DRAFT: 'Next: approve once every offering is priced',
            APPROVED: 'Next: release to publish it',
            RELEASED: 'Live for all connected systems',
            RETIRED: 'Withdrawn',
        }[status];
        return h('section.card', { 'aria-label': 'Version lifecycle' }, h('ol.stepper',
            steps.map((s, i) => h(`li${i < at ? '.done' : i === at ? '.current' : ''}`, { 'aria-current': i === at ? 'step' : undefined },
                h('span.dotnum', i < at ? '✓' : String(i + 1)), label('status', s))),
            h('li.note', next)));
    }

    // ---- offering --------------------------------------------------------------------------------------

    async function offeringView(id) {
        const o = await api.get(`/offerings/${id}`);
        const [charges, services, markets, rules, schemas, categories, siblings, currencies] = await Promise.all([
            api.get('/charge-specifications'),
            api.get('/service-specifications'),
            api.get('/markets'),
            api.get('/policy-rules'),
            api.get('/policy-schemas'),
            api.get('/categories'),
            api.get(`/versions/${o.catalogue_version_id}/offerings`),
            api.get('/currencies'),
        ]);
        const draft = o.version_status === 'DRAFT';
        const calcOf = (chargeSpecId) => (o.charges.find((c) => c.charge_spec_id === chargeSpecId) || {}).calculation_type;
        const chargeName = (chargeSpecId) => (o.charges.find((c) => c.charge_spec_id === chargeSpecId) || {}).charge_name || '—';
        const marketOpts = markets.map((m) => ({ value: m.id, label: m.is_pricing_market ? marketName(m) : `${marketName(m)}, and all markets within it` }));
        const pricingMarkets = markets.filter((m) => m.is_pricing_market).map((m) => ({ value: m.id, label: marketName(m) }));
        // What this person may change here: offerings and prices only in drafts; categories on any version.
        const canEdit = draft && can('offering.edit');
        const canPrice = draft && can('price.edit');
        const canSpecial = can('specialPrice.manage');
        const removeBtn = (what, fn, allowed = canEdit) => (allowed
            ? h('button.btn.small.ghost.danger', { onclick: () => confirmAct(`Remove ${what} from this offering?`, fn, 'Removed', { title: 'Remove?', confirmLabel: 'Remove', danger: true }) }, 'Remove')
            : null);

        // Overview
        const overview = h('div.card-body',
            h('dl.kv',
                h('dt', 'Product'), h('dd', o.spec_name),
                h('dt', 'Type'), h('dd', label('offeringType', o.offering_type)),
                h('dt', 'Payment'), h('dd', label('serviceType', o.service_type)),
                h('dt', 'Version'), h('dd', h('a', { href: `#/versions/${o.catalogue_version_id}` }, `${o.catalogue_name} · ${o.version}`)),
                h('dt', 'Reference'), h('dd.mono.muted', o.offering_code),
                h('dt', 'API ID'), h('dd.row', h('span.mono.muted', `${o.id.slice(0, 8)}…`), copyButton(o.id, 'Copy ID'))));
        const editForm = canEdit
            ? form(
                  [
                      field('Name', input('offering_name', { value: o.offering_name })),
                      field('Type', select('offering_type', options('offeringType'), { value: o.offering_type })),
                      field('Payment', select('service_type', options('serviceType', ['BOTH', 'PREPAID', 'POSTPAID']), { value: o.service_type })),
                  ],
                  'Save changes',
                  (v) => api.patch(`/offerings/${id}`, v),
                  { success: 'Offering saved', reset: false }
              )
            : null;

        // Eligibility
        const schemaName = (schemaId) => (schemas.find((s) => s.id === schemaId) || {}).schema_name;
        const polTable = table([
            { label: 'Condition', render: (p) => titled(describeRule(p.rule_json), `${prettyName(p.schema_name)} · v${p.schema_version}`) },
            { actions: true, render: (p) => removeBtn('this eligibility rule', () => api.del(`/offerings/${id}/policies/${p.policy_rule_id}`)) },
        ], o.policies, { empty: 'Anyone can buy this offering.' });
        const attachedRules = new Set(o.policies.map((p) => p.policy_rule_id));
        const addPol = canEdit
            ? form(
                  [field('Rule', select('policy_rule_id', rules.filter((r) => !attachedRules.has(r.id)).map((r) => ({ value: r.id, label: `${describeRule(r.rule_json)} (${prettyName(schemaName(r.schema_id) || 'rule')})` })), { required: true }))],
                  'Add rule',
                  (v) => api.post(`/offerings/${id}/policies`, v),
                  { success: 'Eligibility rule added' }
              )
            : null;

        // Charges
        const attached = new Set(o.charges.map((c) => c.charge_spec_id));
        const chargeTable = table([
            { label: 'Order', key: 'charge_priority', num: true },
            { label: 'Charge', render: (c) => titled(c.charge_name, chargeKind(c)) },
            { label: 'Calculation', render: (c) => titled(label('calc', c.calculation_type), label('stacking', c.stacking_rule)) },
            { actions: true, render: (c) => removeBtn(`the charge “${c.charge_name}”`, () => api.del(`/offerings/${id}/charges/${c.charge_spec_id}`)) },
        ], o.charges, { empty: 'No charges yet.' });
        const addCharge = canEdit
            ? h('div.stack.tight',
                  form(
                      [field('Charge', select('charge_spec_id', charges.filter((c) => !attached.has(c.id)).map((c) => ({ value: c.id, label: `${c.charge_name} · ${chargeKind(c)}` })), { required: true }))],
                      'Add charge',
                      (v) => api.post(`/offerings/${id}/charges`, v),
                      { success: 'Charge added. Now set its price under Prices.' }
                  ),
                  h('p.section-note', 'Need a charge that is not listed? Create it under ', h('a', { href: '#/specifications' }, 'Products & charges'), ', then come back and add it here.'))
            : null;

        // Prices
        const overridesHost = h('div');
        const rateTable = table([
            { label: 'Charge', render: (r) => chargeName(r.charge_spec_id) },
            { label: 'Market', render: (r) => r.market_name },
            { label: 'Price', render: (r) => amountText(r.amount, r.currency_code, calcOf(r.charge_spec_id)), num: true },
            { label: 'Special prices', render: (r) => (canSpecial || r.override_count
                ? h('button.btn.small', { onclick: () => showOverrides(r, overridesHost, chargeName(r.charge_spec_id), calcOf(r.charge_spec_id)) }, r.override_count ? `${r.override_count} · ${canSpecial ? 'Manage' : 'View'}` : 'Add')
                : h('span.muted', 'None')) },
            { actions: true, render: (r) => removeBtn(`the ${r.market_name} price`, () => api.del(`/offerings/${id}/rates/${r.id}`), canPrice) },
        ], o.rates, { empty: 'No prices yet. A market without its own price uses the price of the market it belongs to.' });
        const addRate = canPrice && o.charges.length
            ? form(
                  [
                      field('Charge', select('charge_spec_id', o.charges.map((c) => ({ value: c.charge_spec_id, label: c.charge_name })), { required: true })),
                      field('Market', select('market_id', pricingMarkets, { required: true })),
                      field('Amount', input('amount', { required: true, inputmode: 'decimal', placeholder: 'e.g. 1299.00 (or -10 for a 10% discount)' })),
                      field('Currency', select('currency_code', currencies.map((c) => ({ value: c.currency_code, label: `${c.currency_code} · ${c.currency_name}` })), { placeholder: 'Market default' })),
                  ],
                  'Save price',
                  (v) => api.put(`/offerings/${id}/rates`, v),
                  { success: 'Price saved', title: 'Set a price' }
              )
            : null;

        // Availability
        const mktTable = table([
            { label: 'Market', render: (m) => m.market_name },
            { label: 'Rule', render: (m) => h(`span.badge${m.restriction === 'EXCLUDE' ? '.danger' : '.ok'}`, label('restriction', m.restriction)) },
            { actions: true, render: (m) => removeBtn(`the ${m.market_name} rule`, () => api.del(`/offerings/${id}/markets/${m.market_id}`)) },
        ], o.markets, { empty: 'Sold in every market.' });
        const addMkt = canEdit
            ? form(
                  [
                      field('Market', select('market_id', marketOpts, { required: true })),
                      field('Rule', select('restriction', [
                          { value: 'EXCLUDE', label: 'Not sold here (or in markets within it)' },
                          { value: 'INCLUDE', label: 'Sold here, even if a parent market is excluded' },
                      ])),
                  ],
                  'Add rule',
                  (v) => api.put(`/offerings/${id}/markets`, v),
                  { success: 'Availability updated' }
              )
            : null;

        // Relationships
        const relTable = table([
            { label: 'Rule', render: (r) => label('relationship', r.relationship_type) },
            { label: 'Offering', render: (r) => h('a', { href: `#/offerings/${r.target_offering_id}` }, r.target_name) },
            { actions: true, render: (r) => removeBtn('this rule', () => api.del(`/offerings/${id}/relationships/${r.id}`)) },
        ], o.relationships, { empty: 'No combination rules.' });
        const addRel = canEdit
            ? form(
                  [
                      field('Rule', select('relationship_type', options('relationship'))),
                      field('Offering', select('target_offering_id', siblings.filter((s) => s.id !== id).map((s) => ({ value: s.id, label: s.offering_name })), { required: true })),
                  ],
                  'Add rule',
                  (v) => api.post(`/offerings/${id}/relationships`, v),
                  { success: 'Rule added' }
              )
            : null;

        // Provisioning
        const svcTable = table([
            { label: 'Service', render: (s) => s.spec_name },
            { label: 'Required', render: (s) => (s.mandatory_flag ? 'Yes' : 'Optional') },
            { label: 'Quantity', render: (s) => (s.min_qty === s.max_qty ? String(s.min_qty) : `${s.min_qty} to ${s.max_qty}`), num: true },
            { actions: true, render: (s) => removeBtn(`the service “${s.spec_name}”`, () => api.del(`/offerings/${id}/services/${s.service_spec_id}`)) },
        ], o.services, { empty: 'No network services.' });
        const addSvc = canEdit
            ? form(
                  [
                      field('Service', select('service_spec_id', services.map((s) => ({ value: s.id, label: s.spec_name })), { required: true })),
                      field('Minimum', input('min_qty', { type: 'number', min: 0, value: 1, dataset: { type: 'number' } })),
                      field('Maximum', input('max_qty', { type: 'number', min: 0, value: 1, dataset: { type: 'number' } })),
                      h('div.field', h('label.check', input('mandatory_flag', { type: 'checkbox', checked: true }), 'Required')),
                  ],
                  'Add service',
                  (v) => api.put(`/offerings/${id}/services`, v),
                  { success: 'Service saved' }
              )
            : null;

        // Categories (presentation only, editable on any version)
        const canCategorise = can('offering.edit');
        const catList = o.categories.length
            ? h('div.chips', o.categories.map((c) => h('span.badge.plain', c.name,
                  canCategorise && h('button.btn.link.small', { type: 'button', 'aria-label': `Remove ${c.name}`, onclick: () => act(() => api.del(`/offerings/${id}/categories/${c.category_id}`), 'Category removed') }, '✕'))))
            : h('span.muted', 'Not in any category');
        const shownCats = new Set(o.categories.map((c) => c.category_id));
        const addCat = canCategorise && form(
            [field('Category', select('category_id', categories.filter((c) => !shownCats.has(c.id)).map((c) => ({ value: c.id, label: c.name })), { required: true }))],
            'Add',
            (v) => api.post(`/offerings/${id}/categories`, v),
            { success: 'Category added' }
        );

        return [
            pageHead(o.offering_name, {
                crumbs: crumbs(h('a', { href: '#/catalogues' }, 'Catalogues'), h('a', { href: `#/versions/${o.catalogue_version_id}` }, `${o.catalogue_name} · ${o.version}`)),
                actions: [
                    canEdit ? h('button.btn.ghost.danger', { onclick: () => confirmAct('This removes the offering and all of its prices and rules from the draft.', async () => { await api.del(`/offerings/${id}`); location.hash = `#/versions/${o.catalogue_version_id}`; }, 'Offering deleted', { title: `Delete ${o.offering_name}?`, confirmLabel: 'Delete', danger: true }) }, 'Delete') : null,
                    h('a.btn', { href: `#/simulator?offering=${id}` }, 'Simulate price'),
                ],
                sub: [statusBadge(o.version_status), h('span', `${label('offeringType', o.offering_type)} · ${label('serviceType', o.service_type)}`)],
            }),
            h('div.stack',
                sectionNav([
                    ['overview', 'Overview'], ['eligibility', 'Who can buy it'], ['charges', `Charges (${o.charges.length})`],
                    ['prices', `Prices (${o.rates.length})`], ['availability', 'Where it is sold'], ['rules', 'Combination rules'],
                    ['services', 'Network services'], ['categories', 'Categories'],
                    ...(can('audit.read') ? [['history', 'History']] : []),
                ]),
                draft ? null : lockedNote(o.version_status),
                h('div.grid-2',
                    card('Overview', overview, { id: 'overview', foot: editForm, addLabel: 'Edit details' }),
                    card('Who can buy it', h('div.card-body.flush', polTable), { id: 'eligibility', foot: addPol, addLabel: 'Add rule' })),
                card('Charges', h('div.card-body.flush', chargeTable), { id: 'charges', meta: 'Applied in this order', foot: addCharge, addLabel: 'Add charge', footOpen: canEdit && !o.charges.length }),
                card('Prices', h('div', h('div.card-body.flush', rateTable), overridesHost), { id: 'prices', meta: 'Per market', foot: addRate, footOpen: canPrice && o.charges.length > 0 && !o.rates.length }),
                h('div.grid-2',
                    card('Where it is sold', h('div.card-body.flush', mktTable), { id: 'availability', foot: addMkt, addLabel: 'Add market rule' }),
                    card('Combination rules', h('div.card-body.flush', relTable), { id: 'rules', foot: addRel, addLabel: 'Add rule' })),
                h('div.grid-2',
                    card('Network services', h('div.card-body.flush', svcTable), { id: 'services', foot: addSvc, addLabel: 'Add service' }),
                    card('Categories', h('div.card-body', catList), { id: 'categories', meta: 'Display only', foot: addCat, addLabel: 'Add category' })),
                historyCard(`offeringId=${id}`)),
        ];
    }

    async function showOverrides(rate, host, chargeTitle, calc) {
        const [list, markets] = await Promise.all([api.get(`/rates/${rate.id}/overrides`), api.get('/markets')]);
        const now = Date.now();
        const marketById = new Map(markets.map((m) => [m.id, m]));
        const who = (o) => (o.scope_type === 'MARKET' && marketById.has(o.scope_reference_id) ? marketById.get(o.scope_reference_id).market_name : o.scope_reference_id);
        const state = (o) => {
            const from = new Date(o.effective_from).getTime();
            const to = o.effective_to ? new Date(o.effective_to).getTime() : Infinity;
            return from > now ? h('span.badge.approved', 'Scheduled') : to <= now ? h('span.badge.retired', 'Ended') : h('span.badge.ok', 'Active');
        };
        const tbl = table([
            { label: 'Applies to', render: (o) => titled(who(o), label('scope', o.scope_type)) },
            { label: 'Price', render: (o) => amountText(o.override_amount, rate.currency_code, calc), num: true },
            { label: 'From', render: (o) => date(o.effective_from) },
            { label: 'Until', render: (o) => (o.effective_to ? date(o.effective_to) : h('span.muted', 'No end date')) },
            { label: 'Status', render: state },
            { actions: true, render: (o) => (!can('specialPrice.manage') || (o.effective_to && new Date(o.effective_to).getTime() <= now) ? null : h('button.btn.small', {
                onclick: () => confirmAct('The special price stops applying now. Its history is kept.', async () => { await api.post(`/overrides/${o.id}/end`, {}); }, 'Special price ended', { title: 'End this special price?', confirmLabel: 'End now' }),
            }, 'End')) },
        ], list, { empty: 'No special prices yet.' });
        const pricingMarkets = markets.filter((m) => m.is_pricing_market);
        const refInput = input('scope_reference_id', { required: true, placeholder: 'Subscriber or account ID' });
        const scopeSel = select('scope_type', options('scope'));
        const marketSel = select('_market', pricingMarkets.map((m) => ({ value: m.id, label: marketName(m) })));
        const marketField = h('div.hidden', field('Market', marketSel));
        const refField = field('Subscriber or account ID', refInput);
        scopeSel.addEventListener('change', () => {
            const isMarket = scopeSel.value === 'MARKET';
            marketField.classList.toggle('hidden', !isMarket);
            refField.classList.toggle('hidden', isMarket);
        });
        const addForm = form(
            [
                field('Applies to', scopeSel),
                refField,
                marketField,
                field('Price', input('override_amount', { required: true, inputmode: 'decimal' })),
                field('From', input('effective_from', { type: 'datetime-local', required: true, dataset: { type: 'datetime' } })),
                field('Until (optional)', input('effective_to', { type: 'datetime-local', dataset: { type: 'datetime' } })),
            ],
            'Add special price',
            async (v) => {
                const body = { ...v };
                if (body.scope_type === 'MARKET') body.scope_reference_id = body._market;
                delete body._market;
                await api.post(`/rates/${rate.id}/overrides`, body);
            },
            { success: 'Special price added', title: 'New special price' }
        );
        clear(host).appendChild(h('div.card-foot.stack',
            h('div.row',
                h('h3', `Special prices · ${chargeTitle} in ${rate.market_name}`),
                h('span.spacer'),
                h('button.btn.small.ghost', { type: 'button', onclick: () => clear(host) }, 'Close')),
            h('p.section-note', `The list price of ${amountText(rate.amount, rate.currency_code, calc)} stays unchanged. A subscriber price wins over an account price, which wins over a market price.`),
            h('div.card', tbl),
            can('specialPrice.manage') ? h('div', h('div.form-title', 'New special price'), addForm) : null));
        host.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }

    // ---- simulator ---------------------------------------------------------------------------------------

    async function simulatorView(params) {
        const [versions, markets] = await Promise.all([api.get('/versions'), api.get('/markets')]);
        const lists = await Promise.all(versions.map((v) => api.get(`/versions/${v.id}/offerings`).then((os) => ({ v, os }))));
        const wanted = params.get('offering');
        const offeringSel = h('select', { name: 'offering_id', required: true },
            lists.filter((l) => l.os.length).map(({ v, os }) => h('optgroup', { label: `${v.catalogue_name} · ${v.version} (${label('status', v.status)})` },
                os.map((o) => {
                    const opt = h('option', { value: o.id }, o.offering_name);
                    if (o.id === wanted) opt.selected = true;
                    return opt;
                }))));
        const out = h('div');

        const f = h('form.form-grid',
            field('Offering', offeringSel),
            field('Market', select('market_id', markets.map((m) => ({ value: m.id, label: marketName(m) })), { required: true })),
            field('Subscriber ID', input('subscriber_id', { placeholder: 'Optional' })),
            field('Account ID', input('account_id', { placeholder: 'Optional' })),
            field('Price date', input('effective_at', { type: 'datetime-local', dataset: { type: 'datetime' } })),
            field('Customer attributes (JSON)', h('textarea', { name: 'context', dataset: { type: 'json' }, rows: 3 }, '{"account_category": "CORPORATE"}'), { wide: true }),
            h('div.field.submit', h('button.btn.primary', { type: 'submit' }, 'Calculate price')));
        f.addEventListener('submit', async (e) => {
            e.preventDefault();
            try {
                const q = await api.post('/quote', formValues(f));
                clear(out).appendChild(renderQuote(q));
                out.scrollIntoView({ behavior: 'smooth', block: 'start' });
            } catch (err) {
                toast(err instanceof SyntaxError ? 'Customer attributes must be valid JSON.' : errorText(err), 'error');
            }
        });

        return [
            pageHead('Price simulator', { sub: 'See exactly what a customer would pay, and why: availability, eligibility, charges, special prices, tax and accounting.' }),
            h('div.stack', card('Customer and offering', h('div.card-body', f)), out),
        ];
    }

    function renderQuote(q) {
        const reasons = [];
        if (!q.eligibility.allowed) reasons.push(`it is not sold in ${q.market.name}`);
        if (!q.policy.passed) reasons.push('the customer does not meet the eligibility rules');
        if (q.lines.some((l) => l.status !== 'PRICED')) reasons.push('some charges have no price in this market');
        const verdict = q.sellable
            ? h('div.callout.ok', h('div', h('strong', 'Can be sold. '), `${q.offering.name} is available to this customer in ${q.market.name}.`))
            : h('div.callout.danger', h('div', h('strong', 'Cannot be sold: '), reasons.join('; ') + '.'));

        const lines = table([
            { label: 'Charge', render: (l) => titled(l.charge_name, chargeKind(l)) },
            { label: 'List price', render: (l) => (l.catalogue_amount === null ? '—' : amountText(l.catalogue_amount, l.currency_code, l.calculation_type)), num: true },
            { label: 'Price basis', render: (l) => (l.resolution_source ? h(`span.badge${l.resolution_source === 'CATALOGUE_RATE' ? '.plain' : '.approved'}`, label('source', l.resolution_source)) : h('span.badge.danger', 'No price')) },
            { label: 'Net', render: (l) => money(l.net_amount, l.currency_code), num: true },
            { label: 'Tax', render: (l) => titled(money(l.tax_amount, l.currency_code), l.taxes.map((t) => `${t.tax_name} ${t.tax_rate}%`).join(', ') || null), num: true },
            { label: 'Total', render: (l) => h('strong', money(l.gross_amount, l.currency_code)), num: true },
            { label: 'GL account', render: (l) => (l.journals.length ? h('span.mono', l.journals.map((j) => j.gl_code).join(', ')) : '—') },
        ], q.lines, { empty: 'This offering has no charges.' });

        const totals = table([
            { label: 'Billing', render: (t) => (t.charge_type === 'RECURRING' && t.charge_period ? label('period', t.charge_period) : label('chargeType', t.charge_type)) },
            { label: 'Net', render: (t) => money(t.net, t.currency_code), num: true },
            { label: 'Tax', render: (t) => money(t.tax, t.currency_code), num: true },
            { label: 'Total', render: (t) => h('strong', money(t.gross, t.currency_code)), num: true },
        ], q.totals, { empty: 'Nothing to total.' });

        const checks = q.policy.evaluated_rules.length
            ? h('ul.plain-list', q.policy.evaluated_rules.flatMap((r) => r.checks.map((c) =>
                  h('li.row',
                      h(c.passed ? 'span.check-ok' : 'span.check-fail', { 'aria-hidden': 'true' }, c.passed ? '✓' : '✕'),
                      h('span', describeRule({ [c.key]: c.expected ?? c.localTime })),
                      c.passed ? null : h('span.muted.small', c.actual === undefined ? '(not provided)' : `(customer has ${describeRule({ v: c.actual }).replace(/^V is /, '')})`)))))
            : h('p.muted', 'No eligibility rules apply to this offering.');

        return h('div.stack',
            verdict,
            q.warnings.length ? h('div.callout.warn', h('div', h('strong', 'Please note'), h('ul', q.warnings.map((w) => h('li', w))))) : null,
            card(`${q.offering.name} in ${q.market.name}`, h('div.card-body.flush', lines), { meta: `Prices as of ${date(q.effective_at)}` }),
            h('div.grid-2',
                card('Totals', h('div.card-body.flush', totals)),
                card('Eligibility', h('div.card-body', checks))),
            q.relationships.length
                ? card('Order rules', h('div.card-body', h('ul.plain-list', q.relationships.map((r) => h('li', `${label('relationship', r.type)} ${r.target_name}`)))))
                : null);
    }

    // ---- reference data ------------------------------------------------------------------------------------

    async function specificationsView() {
        const [products, charges, services, financials, versions] = await Promise.all([
            api.get('/product-specifications'),
            api.get('/charge-specifications'),
            api.get('/service-specifications'),
            api.get('/charge-financials'),
            api.get('/versions'),
        ]);
        const describeObject = (obj) => (obj ? Object.entries(obj).map(([k, v]) => `${k}: ${v}`).join(' · ') : null);
        const drafts = versions.filter((v) => v.status === 'DRAFT');
        const json = (obj) => (obj ? JSON.stringify(obj, null, 2) : '');

        const editProduct = (s) => editDialog(`Edit ${s.spec_name}`, [
            field('Name', input('spec_name', { value: s.spec_name, required: true })),
            field('Status', select('status', options('status', ['DRAFT', 'ACTIVE', 'RETIRED', 'OBSOLETE']), { value: s.status })),
        ], (v) => api.patch(`/product-specifications/${s.id}`, v), 'Product saved');

        const chargeFields = (c = {}) => [
            field('Name', input('charge_name', { value: c.charge_name, required: true })),
            field('Order', input('charge_priority', { type: 'number', value: c.charge_priority ?? 100, dataset: { type: 'number' } })),
            field('Billing', select('charge_type', options('chargeType'), { value: c.charge_type })),
            field('Billing period', select('charge_period', options('period', ['MONTH', 'DAY', 'WEEK', 'QUARTER', 'YEAR']), { placeholder: 'Not recurring', value: c.charge_period || undefined })),
            field('Calculation', select('calculation_type', options('calc'), { value: c.calculation_type })),
            field('Combining', select('stacking_rule', options('stacking'), { value: c.stacking_rule })),
        ];
        // A period only belongs on a recurring charge.
        const normaliseCharge = (v) => ({ ...v, charge_period: v.charge_type === 'RECURRING' ? v.charge_period || 'MONTH' : null });
        const editCharge = (c) => editDialog(`Edit ${c.charge_name}`, chargeFields(c),
            (v) => api.patch(`/charge-specifications/${c.id}`, normaliseCharge(v)), 'Charge saved');

        const editService = (s) => editDialog(`Edit ${s.spec_name}`, [
            field('Name', input('spec_name', { value: s.spec_name, required: true })),
            field('Settings (JSON)', h('textarea', { name: 'characteristics', dataset: { type: 'json' }, rows: 4 }, json(s.characteristics)), { wide: true }),
        ], (v) => api.patch(`/service-specifications/${s.id}`, { spec_name: v.spec_name, characteristics: v.characteristics ?? null }), 'Service saved');

        const howTo = h('div.callout', h('div',
            h('strong', 'Charges and prices are set on offerings, not on products. '),
            'To sell a product: open a draft version, add an offering for the product, then add its charges and set a price per market. ',
            drafts.length
                ? ['Open draft: ', ...drafts.map((d, i) => [i ? ', ' : '', h('a', { href: `#/versions/${d.id}` }, `${d.catalogue_name} · ${d.version}`)])]
                : h('a', { href: '#/catalogues' }, 'Create a draft version first.')));

        return [
            pageHead('Products & charges', { sub: 'Shared building blocks for offerings. Once a released version uses one, its definition is locked.' }),
            h('div.stack',
                howTo,
                card('Products', h('div.card-body.flush', table([
                    { label: 'Product', render: (s) => titled(s.spec_name, s.spec_code) },
                    { label: 'Status', render: (s) => statusBadge(s.status) },
                    { label: 'Available from', render: (s) => date(s.effective_from) },
                    { actions: true, render: (s) => rowActions(() => editProduct(s), { path: `/product-specifications/${s.id}`, name: s.spec_name, message: undefined }, 'productSpec.manage') },
                ], products)), {
                    perm: 'productSpec.manage',
                    foot: form([
                        field('Name', input('spec_name', { required: true })),
                        field('Reference code', input('spec_code', { required: true, placeholder: 'e.g. M2M_CONNECTIVITY' })),
                    ], 'Add product', (v) => api.post('/product-specifications', v), { success: 'Product created. Next, add an offering for it in a draft version.', title: 'New product' }),
                }),
                card('Charges', h('div.card-body.flush', table([
                    { label: 'Order', key: 'charge_priority', num: true },
                    { label: 'Charge', render: (c) => titled(c.charge_name, c.charge_code) },
                    { label: 'Billing', render: (c) => chargeKind(c) },
                    { label: 'Calculation', render: (c) => titled(label('calc', c.calculation_type), label('stacking', c.stacking_rule)) },
                    { label: 'Tax', render: (c) => financials.taxes.filter((t) => t.charge_specification_id === c.id).map((t) => t.tax_name).join(', ') || h('span.muted', 'None') },
                    { label: 'GL account', render: (c) => financials.journals.filter((j) => j.charge_specification_id === c.id).map((j) => j.gl_code).join(', ') || h('span.muted', 'None') },
                    { actions: true, render: (c) => rowActions(() => editCharge(c), { path: `/charge-specifications/${c.id}`, name: c.charge_name, message: undefined }, 'productSpec.manage') },
                ], charges)), {
                    meta: 'Reusable across offerings',
                    perm: 'productSpec.manage',
                    foot: form([
                        field('Name', input('charge_name', { required: true })),
                        field('Reference code', input('charge_code', { required: true, placeholder: 'e.g. RC_MONTHLY' })),
                        ...chargeFields().slice(1),
                    ], 'Add charge', (v) => api.post('/charge-specifications', normaliseCharge(v)), { success: 'Charge created', title: 'New charge' }),
                }),
                card('Network services', h('div.card-body.flush', table([
                    { label: 'Service', render: (s) => titled(s.spec_name, s.spec_code) },
                    { label: 'Settings', render: (s) => describeObject(s.characteristics) || h('span.muted', 'None') },
                    { actions: true, render: (s) => rowActions(() => editService(s), { path: `/service-specifications/${s.id}`, name: s.spec_name, message: undefined }, 'productSpec.manage') },
                ], services)), {
                    meta: 'Used for provisioning',
                    perm: 'productSpec.manage',
                    foot: form([
                        field('Name', input('spec_name', { required: true })),
                        field('Reference code', input('spec_code', { required: true })),
                        field('Settings (JSON, optional)', h('textarea', { name: 'characteristics', dataset: { type: 'json' }, rows: 3, placeholder: '{"apn": "iot.example"}' }), { wide: true }),
                    ], 'Add service', (v) => api.post('/service-specifications', v), { success: 'Service created', title: 'New network service' }),
                })),
        ];
    }

    async function marketsView() {
        const [markets, currencies] = await Promise.all([api.get('/markets'), api.get('/currencies')]);
        const byParent = new Map();
        for (const m of markets) {
            const k = m.parent_market_id || 'root';
            if (!byParent.has(k)) byParent.set(k, []);
            byParent.get(k).push(m);
        }
        const opts = markets.map((m) => ({ value: m.id, label: marketName(m) }));
        const currencyOpts = currencies.map((c) => ({ value: c.currency_code, label: `${c.currency_code} · ${c.currency_name}` }));
        const editMarket = (m) => editDialog(`Edit ${m.market_name}`, [
            field('Name', input('market_name', { value: m.market_name, required: true })),
            field('Part of', select('parent_market_id', opts.filter((o) => o.value !== m.id), { placeholder: 'Top level', value: m.parent_market_id || undefined })),
            field('Type', select('market_type', options('marketType', ['COUNTRY', 'GROUP', 'REGION', 'CITY', 'ZONE']), { value: m.market_type })),
            field('Time zone', input('timezone', { value: m.timezone || '', placeholder: 'e.g. Africa/Lagos' })),
            field('Currency', select('default_currency_code', currencyOpts, { placeholder: 'None', value: m.default_currency_code || undefined })),
            h('div.field', h('label.check', input('is_pricing_market', { type: 'checkbox', checked: m.is_pricing_market }), 'Can have its own prices')),
        ], (v) => api.patch(`/markets/${m.id}`, {
            ...v,
            parent_market_id: v.parent_market_id || null,
            timezone: v.timezone || null,
            default_currency_code: v.default_currency_code || null,
        }), 'Market saved');

        const tree = (parent) =>
            h('ul.tree', (byParent.get(parent) || []).map((m) =>
                h('li', { 'data-name': `${m.market_name} ${m.market_code}`.toLowerCase() },
                    h('div.node',
                        byParent.has(m.id)
                            ? h('button.twisty', {
                                  type: 'button',
                                  'aria-expanded': 'true',
                                  'aria-label': `Collapse ${m.market_name}`,
                                  onclick: (e) => {
                                      const li = e.currentTarget.closest('li');
                                      const collapsed = li.classList.toggle('collapsed');
                                      e.currentTarget.setAttribute('aria-expanded', String(!collapsed));
                                      e.currentTarget.setAttribute('aria-label', `${collapsed ? 'Expand' : 'Collapse'} ${m.market_name}`);
                                  },
                              }, icon('chevron'))
                            : h('span.twisty-spacer'),
                        h('span.cell-title', m.market_name),
                        h('span.tag', label('marketType', m.market_type)),
                        m.is_pricing_market ? null : h('span.tag', 'Grouping only'),
                        h('span.small.muted', [m.default_currency_code, m.timezone].filter(Boolean).join(' · ')),
                        h('span.spacer'),
                        rowActions(() => editMarket(m), { path: `/markets/${m.id}`, name: m.market_name, message: undefined }, 'market.manage')),
                    byParent.has(m.id) ? tree(m.id) : null)));
        return [
            pageHead('Markets', { sub: 'Markets can be nested to any depth. A market without its own price, special price or tax uses the one from the market it belongs to.' }),
            h('div.grid-2',
                card('Market structure', h('div.card-body', markets.length ? marketTree(tree('root')) : h('div.empty', 'No markets yet.')), { meta: `${markets.length} markets` }),
                h('div.stack',
                    can('market.manage') && card('New market', h('div.card-body', form([
                        field('Name', input('market_name', { required: true })),
                        field('Code', input('market_code', { required: true, placeholder: 'e.g. NGA' })),
                        field('Part of', select('parent_market_id', opts, { placeholder: 'Top level' })),
                        field('Type', select('market_type', options('marketType', ['COUNTRY', 'GROUP', 'REGION', 'CITY', 'ZONE']))),
                        field('Time zone', input('timezone', { placeholder: 'e.g. Africa/Lagos' })),
                        field('Currency', select('default_currency_code', currencyOpts, { placeholder: 'None' })),
                        h('div.field', h('label.check', input('is_pricing_market', { type: 'checkbox', checked: true }), 'Can have its own prices')),
                    ], 'Create market', (v) => api.post('/markets', v), { success: 'Market created' }))),
                    card('Currencies in use', h('div.card-body', (() => {
                        const used = new Set(markets.map((m) => m.default_currency_code).filter(Boolean));
                        const list = currencies.filter((c) => used.has(c.currency_code));
                        return list.length ? h('div.chips', list.map((c) => h('span.tag', `${c.currency_code} · ${c.currency_name}`))) : h('span.muted', 'No market has a currency yet.');
                    })()), {
                        meta: 'ISO 4217 codes are shared by all operators',
                        addLabel: 'Add currency',
                        perm: 'market.manage',
                    foot: form([
                            field('Code', input('code', { required: true, maxlength: 3, placeholder: 'e.g. EUR' })),
                            field('Name', input('currency_name', { required: true })),
                        ], 'Add or rename currency', (v) => api.put(`/currencies/${v.code.toUpperCase()}`, { currency_name: v.currency_name }), { success: 'Currency saved' }),
                    }))),
        ];
    }

    async function policiesView() {
        const [schemas, rules] = await Promise.all([api.get('/policy-schemas'), api.get('/policy-rules')]);
        const schemaOf = (id) => schemas.find((x) => x.id === id);
        const editRule = (r) => editDialog('Edit rule', [
            field('Condition (JSON)', h('textarea', { name: 'rule_json', dataset: { type: 'json' }, required: true, rows: 4 }, JSON.stringify(r.rule_json, null, 2)), { wide: true }),
        ], (v) => api.patch(`/policy-rules/${r.id}`, { rule_json: v.rule_json }), 'Rule saved');
        return [
            pageHead('Eligibility rules', { sub: 'Rules decide who can buy an offering. Each rule follows a template that defines which customer attributes it may check.' }),
            h('div.grid-2',
                card('Templates', h('div.card-body.flush', table([
                    { label: 'Template', render: (s) => titled(prettyName(s.schema_name), `Version ${s.version}`) },
                    { label: 'Checks', render: (s) => h('div', describeSchema(s.schema_json).map((t) => h('div.small', t))) },
                ], schemas, { empty: 'No templates yet.' })), {
                    meta: 'Templates in use are locked; add a new version instead',
                    perm: 'policy.manage',
                    foot: form([
                        field('Name', input('schema_name', { required: true })),
                        field('Version', input('version', { required: true, placeholder: '1.0' })),
                        field('Definition (JSON Schema)', h('textarea', { name: 'schema_json', dataset: { type: 'json' }, required: true, rows: 4 }, '{"type": "object", "properties": {}}'), { wide: true }),
                    ], 'Add template', (v) => api.post('/policy-schemas', v), { success: 'Template created', title: 'New template' }),
                }),
                card('Rules', h('div.card-body.flush', table([
                    { label: 'Condition', render: (r) => titled(describeRule(r.rule_json), schemaOf(r.schema_id) ? `${prettyName(schemaOf(r.schema_id).schema_name)} · v${schemaOf(r.schema_id).version}` : null) },
                    { actions: true, render: (r) => rowActions(() => editRule(r), { path: `/policy-rules/${r.id}`, name: 'rule', message: undefined }, 'policy.manage') },
                ], rules, { empty: 'No rules yet.' })), {
                    perm: 'policy.manage',
                    foot: form([
                        field('Template', select('schema_id', schemas.map((s) => ({ value: s.id, label: `${prettyName(s.schema_name)} · v${s.version}` })), { required: true })),
                        field('Condition (JSON)', h('textarea', { name: 'rule_json', dataset: { type: 'json' }, required: true, rows: 3, placeholder: '{"account_category": "CORPORATE"}' }), { wide: true }),
                    ], 'Add rule', (v) => api.post('/policy-rules', v), { success: 'Rule created', title: 'New rule' }),
                })),
        ];
    }

    async function financeView() {
        const [taxes, journals, charges, markets, fin] = await Promise.all([
            api.get('/tax-configurations'),
            api.get('/journal-configurations'),
            api.get('/charge-specifications'),
            api.get('/markets'),
            api.get('/charge-financials'),
        ]);
        const mname = (id) => (id ? (markets.find((m) => m.id === id) || {}).market_name || '—' : 'All markets');
        const marketOpts = markets.map((m) => ({ value: m.id, label: marketName(m) }));
        const chargeOpts = charges.map((c) => ({ value: c.id, label: c.charge_name }));
        const cname = (id) => (charges.find((c) => c.id === id) || {}).charge_name || '—';
        const unlink = (what, path) => can('finance.manage') && h('button.btn.small.ghost.danger', { onclick: () => confirmAct(`The charge will no longer use this ${what}.`, () => api.del(path), 'Link removed', { title: `Remove ${what} link?`, confirmLabel: 'Remove', danger: true }) }, 'Remove');
        const editTax = (t) => editDialog(`Edit ${t.tax_name}`, [
            field('Name', input('tax_name', { value: t.tax_name, required: true })),
            field('Rate (%)', input('tax_rate', { value: String(Number(t.tax_rate)), required: true, inputmode: 'decimal' })),
            field('Market', select('market_master_id', marketOpts, { placeholder: 'All markets', value: t.market_master_id || undefined })),
        ], (v) => api.patch(`/tax-configurations/${t.id}`, { ...v, market_master_id: v.market_master_id || null }), 'Tax saved');
        const editAccount = (j) => editDialog(`Edit ${j.gl_code}`, [
            field('Account code', input('gl_code', { value: j.gl_code, required: true })),
            field('Description', input('gl_description', { value: j.gl_description || '' })),
        ], (v) => api.patch(`/journal-configurations/${j.id}`, { gl_code: v.gl_code, gl_description: v.gl_description ?? null }), 'GL account saved');
        return [
            pageHead('Tax & accounting', { sub: 'A tax set on a market also applies to every market within it. A tax without a market applies everywhere.' }),
            h('div.grid-2',
                card('Taxes', h('div.card-body.flush', table([
                    { label: 'Tax', key: 'tax_name' },
                    { label: 'Market', render: (t) => mname(t.market_master_id) },
                    { label: 'Rate', render: (t) => `${Number(t.tax_rate)}%`, num: true },
                    { actions: true, render: (t) => rowActions(() => editTax(t), { path: `/tax-configurations/${t.id}`, name: t.tax_name, message: 'The tax is removed from every charge that uses it. This cannot be undone.' }, 'finance.manage') },
                ], taxes)), {
                    perm: 'finance.manage',
                    foot: form([
                        field('Name', input('tax_name', { required: true })),
                        field('Rate (%)', input('tax_rate', { required: true, inputmode: 'decimal' })),
                        field('Market', select('market_master_id', marketOpts, { placeholder: 'All markets' })),
                    ], 'Add tax', (v) => api.post('/tax-configurations', v), { success: 'Tax created', title: 'New tax' }),
                }),
                card('GL accounts', h('div.card-body.flush', table([
                    { label: 'Account', render: (j) => h('span.mono', j.gl_code) },
                    { label: 'Description', key: 'gl_description' },
                    { actions: true, render: (j) => rowActions(() => editAccount(j), { path: `/journal-configurations/${j.id}`, name: j.gl_code, message: 'The account is unlinked from every charge that uses it. This cannot be undone.' }, 'finance.manage') },
                ], journals)), {
                    perm: 'finance.manage',
                    foot: form([
                        field('Account code', input('gl_code', { required: true })),
                        field('Description', input('gl_description')),
                    ], 'Add account', (v) => api.post('/journal-configurations', v), { success: 'GL account created', title: 'New GL account' }),
                }),
                card('Taxes by charge', h('div.card-body.flush', table([
                    { label: 'Charge', render: (m) => cname(m.charge_specification_id) },
                    { label: 'Tax', key: 'tax_name' },
                    { actions: true, render: (m) => unlink('tax', `/charge-specifications/${m.charge_specification_id}/taxes/${m.tax_configuration_id}`) },
                ], fin.taxes)), {
                    addLabel: 'Link a tax',
                    perm: 'finance.manage',
                    foot: form([
                        field('Charge', select('_charge', chargeOpts, { required: true })),
                        field('Tax', select('tax_configuration_id', taxes.map((t) => ({ value: t.id, label: t.tax_name })), { required: true })),
                    ], 'Link', (v) => api.post(`/charge-specifications/${v._charge}/taxes`, { tax_configuration_id: v.tax_configuration_id }), { success: 'Tax linked' }),
                }),
                card('Accounts by charge', h('div.card-body.flush', table([
                    { label: 'Charge', render: (m) => cname(m.charge_specification_id) },
                    { label: 'Account', render: (m) => h('span.mono', m.gl_code) },
                    { actions: true, render: (m) => unlink('account', `/charge-specifications/${m.charge_specification_id}/journals/${m.journal_configuration_id}`) },
                ], fin.journals)), {
                    addLabel: 'Link an account',
                    perm: 'finance.manage',
                    foot: form([
                        field('Charge', select('_charge', chargeOpts, { required: true })),
                        field('GL account', select('journal_configuration_id', journals.map((j) => ({ value: j.id, label: `${j.gl_code}${j.gl_description ? ' · ' + j.gl_description : ''}` })), { required: true })),
                    ], 'Link', (v) => api.post(`/charge-specifications/${v._charge}/journals`, { journal_configuration_id: v.journal_configuration_id }), { success: 'Account linked' }),
                })),
        ];
    }

    async function categoriesView() {
        const cats = await api.get('/categories');
        const name = (id) => (cats.find((c) => c.id === id) || {}).name;
        const editCategory = (c) => editDialog(`Edit ${c.name}`, [
            field('Name', input('name', { value: c.name, required: true })),
            field('Part of', select('parent_category_id', cats.filter((x) => x.id !== c.id).map((x) => ({ value: x.id, label: x.name })), { placeholder: 'Top level', value: c.parent_category_id || undefined })),
        ], (v) => api.patch(`/categories/${c.id}`, { name: v.name, parent_category_id: v.parent_category_id || null }), 'Category saved');
        return [
            pageHead('Categories', { sub: 'Categories only organise how offerings are displayed. They never change price, availability or eligibility.' }),
            card('Categories', h('div.card-body.flush', table([
                { label: 'Category', key: 'name' },
                { label: 'Part of', render: (c) => name(c.parent_category_id) || h('span.muted', 'Top level') },
                { actions: true, render: (c) => rowActions(() => editCategory(c), { path: `/categories/${c.id}`, name: c.name, message: 'Offerings in this category are kept; they are only removed from it. A category that still contains other categories cannot be deleted.' }, 'category.manage') },
            ], cats)), {
                perm: 'category.manage',
                foot: form([
                    field('Name', input('name', { required: true })),
                    field('Part of', select('parent_category_id', cats.map((c) => ({ value: c.id, label: c.name })), { placeholder: 'Top level' })),
                ], 'Add category', (v) => api.post('/categories', v), { success: 'Category created', title: 'New category' }),
            }),
        ];
    }

    // ---- overview (home) ---------------------------------------------------------------------------------

    async function overviewView() {
        const [catalogues, versions, markets, products, charges] = await Promise.all([
            api.get('/catalogues'),
            api.get('/versions'),
            api.get('/markets'),
            api.get('/product-specifications'),
            api.get('/charge-specifications'),
        ]);
        const published = versions.filter((v) => catalogues.some((c) => c.released_version_id === v.id));
        const liveOfferings = published.reduce((n, v) => n + v.offering_count, 0);
        const drafts = versions.filter((v) => v.status === 'DRAFT');
        const approved = versions.filter((v) => v.status === 'APPROVED');
        const pricing = markets.filter((m) => m.is_pricing_market).length;

        const kpi = (labelText, value, hint, href) =>
            h(href ? 'a.card.kpi' : 'div.card.kpi', { href }, h('span.label', labelText), h('span.value', String(value)), hint ? h('span.hint', hint) : null);

        const tasks = [
            ...approved.map((v) => ({ v, text: 'Approved and ready to release', action: 'Release' })),
            ...drafts.map((v) => ({ v, text: `Draft with ${v.offering_count} offering${v.offering_count === 1 ? '' : 's'}`, action: 'Continue' })),
        ];
        const taskList = tasks.length
            ? h('div', tasks.map(({ v, text, action }) =>
                  h('div.task',
                      statusBadge(v.status),
                      h('div.grow', h('div.cell-title', `${v.catalogue_name} · ${v.version}`), h('div.cell-sub', text)),
                      h('a.btn.small', { href: `#/versions/${v.id}` }, action, icon('arrow')))))
            : h('div.empty', 'All caught up: no drafts or approvals waiting.');

        const liveList = published.length
            ? h('div', published.map((v) =>
                  h('div.task',
                      icon('catalogue'),
                      h('div.grow', h('a.cell-title', { href: `#/versions/${v.id}` }, v.catalogue_name), h('div.cell-sub', `Version ${v.version} · since ${date(v.valid_from)}`)),
                      h('span.muted.small', `${v.offering_count} offerings`))))
            : h('div.empty', 'Nothing is published yet. Approve and release a version to publish it.');

        const quick = (ic, text, href) => h('a', { href }, icon(ic), text);
        return [
            pageHead('Overview', { sub: 'What is live, what needs attention, and where to go next.' }),
            h('div.stack',
                h('div.kpis',
                    kpi('Live offerings', liveOfferings, `${published.length} published catalogue${published.length === 1 ? '' : 's'}`, '#/catalogues'),
                    kpi('Drafts in progress', drafts.length, drafts.length ? 'Being prepared' : 'None open', '#/catalogues'),
                    kpi('Awaiting release', approved.length, approved.length ? 'Approved' : 'Nothing waiting', '#/catalogues'),
                    kpi('Markets', markets.length, `${pricing} with their own prices`, '#/markets'),
                    kpi('Products', products.length, `${charges.length} charges`, '#/specifications')),
                h('div.grid-2',
                    card('Needs attention', h('div.card-body.flush', taskList), { meta: tasks.length ? `${tasks.length} open` : null }),
                    card('Published now', h('div.card-body.flush', liveList))),
                card('Quick actions', h('div.card-body', h('div.quick',
                    quick('layers', 'Start a new version', '#/catalogues'),
                    quick('calc', 'Simulate a price', '#/simulator'),
                    quick('box', 'Add a product or charge', '#/specifications'),
                    quick('globe', 'Manage markets', '#/markets'),
                    h('a', { href: '#/', onclick: (e) => { e.preventDefault(); openPalette(); } }, icon('search'), 'Search everything (Ctrl K)')))),
                h('p.small.muted', 'Tip: press ', h('kbd', 'Ctrl'), ' ', h('kbd', 'K'), ' to jump anywhere, ', h('kbd', '/'), ' to filter the list on a page, ', h('kbd', 'N'), ' to add a new item, and ', h('kbd', '?'), ' for all shortcuts.')),
        ];
    }

    // ---- command palette ------------------------------------------------------------------------------

    const PAGES = [
        { kind: 'Page', title: 'Overview', href: '#/', ic: 'layers' },
        { kind: 'Page', title: 'Catalogues', href: '#/catalogues', ic: 'catalogue' },
        { kind: 'Page', title: 'Price simulator', href: '#/simulator', ic: 'calc' },
        { kind: 'Page', title: 'Products & charges', href: '#/specifications', ic: 'box' },
        { kind: 'Page', title: 'Markets', href: '#/markets', ic: 'globe' },
        { kind: 'Page', title: 'Eligibility rules', href: '#/policies', ic: 'tag' },
        { kind: 'Page', title: 'Tax & accounting', href: '#/finance', ic: 'tag' },
        { kind: 'Page', title: 'Categories', href: '#/categories', ic: 'tag' },
    ];
    let paletteIndex = null;
    let paletteIndexAt = 0;

    async function buildIndex() {
        if (paletteIndex && Date.now() - paletteIndexAt < 30_000) return paletteIndex;
        const [catalogues, versions, products, charges, markets, categories] = await Promise.all([
            api.get('/catalogues'), api.get('/versions'), api.get('/product-specifications'),
            api.get('/charge-specifications'), api.get('/markets'), api.get('/categories'),
        ]);
        const offeringLists = await Promise.all(versions.map((v) => api.get(`/versions/${v.id}/offerings`).then((os) => ({ v, os }))));
        paletteIndex = [
            ...catalogues.map((c) => ({ kind: 'Catalogue', title: c.name, sub: c.released_version ? `Published: ${c.released_version}` : 'Not published', href: '#/catalogues', ic: 'catalogue' })),
            ...versions.map((v) => ({ kind: 'Version', title: `${v.catalogue_name} · ${v.version}`, sub: `${label('status', v.status)} · ${v.offering_count} offerings`, href: `#/versions/${v.id}`, ic: 'layers' })),
            ...offeringLists.flatMap(({ v, os }) => os.map((o) => ({
                kind: 'Offering', title: o.offering_name, sub: `${v.catalogue_name} · ${v.version} (${label('status', v.status)}) · ${o.spec_name}`,
                href: `#/offerings/${o.id}`, ic: 'tag', extra: o.offering_code,
            }))),
            ...products.map((p) => ({ kind: 'Product', title: p.spec_name, sub: p.spec_code, href: '#/specifications', ic: 'box' })),
            ...charges.map((c) => ({ kind: 'Charge', title: c.charge_name, sub: `${chargeKind(c)} · ${c.charge_code}`, href: '#/specifications', ic: 'calc' })),
            ...markets.map((m) => ({ kind: 'Market', title: m.market_name, sub: `${label('marketType', m.market_type)} · ${m.market_code}`, href: '#/markets', ic: 'globe' })),
            ...categories.map((c) => ({ kind: 'Category', title: c.name, href: '#/categories', ic: 'tag' })),
        ];
        paletteIndexAt = Date.now();
        return paletteIndex;
    }

    function search(items, q) {
        if (!q) return items;
        const tokens = q.toLowerCase().split(/\s+/).filter(Boolean);
        return items
            .map((it) => {
                const hay = `${it.title} ${it.sub || ''} ${it.kind} ${it.extra || ''}`.toLowerCase();
                if (!tokens.every((t) => hay.includes(t))) return null;
                const title = it.title.toLowerCase();
                const score = title.startsWith(q) ? 0 : title.includes(q) ? 1 : tokens.every((t) => title.includes(t)) ? 2 : 3;
                return { it, score };
            })
            .filter(Boolean)
            .sort((a, b) => a.score - b.score)
            .map((x) => x.it);
    }

    function openPalette() {
        if (document.querySelector('dialog.palette')) return;
        const input = h('input', { type: 'text', placeholder: 'Search offerings, versions, markets, charges…', 'aria-label': 'Search', role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'palette-list', autocomplete: 'off' });
        const list = h('ul.palette-list', { id: 'palette-list', role: 'listbox' });
        const status = h('span', 'Loading…');
        const dlg = h('dialog.palette', { 'aria-label': 'Search' },
            h('div.palette-input', icon('search'), input),
            list,
            h('div.palette-foot', h('span', h('kbd', '↑'), h('kbd', '↓'), ' move'), h('span', h('kbd', 'Enter'), ' open'), h('span', h('kbd', 'Esc'), ' close'), h('span.spacer'), status));
        let items = PAGES;
        let results = PAGES;
        let selected = 0;

        const close = () => { dlg.close(); dlg.remove(); };
        const go = (it) => { close(); if (location.hash === it.href) render(); else location.hash = it.href; };
        const paint = () => {
            clear(list);
            if (!results.length) {
                list.appendChild(h('li.palette-empty', 'No matches. Try another word.'));
                input.removeAttribute('aria-activedescendant');
                return;
            }
            results.slice(0, 60).forEach((it, i) => {
                const li = h('li.palette-item', { role: 'option', id: `pal-${i}`, 'aria-selected': String(i === selected) },
                    icon(it.ic || 'arrow'),
                    h('div.text', h('div.cell-title', it.title), it.sub ? h('div.cell-sub', it.sub) : null),
                    h('span.palette-kind', it.kind));
                li.addEventListener('mousemove', () => { if (selected !== i) { selected = i; paint(); } });
                li.addEventListener('click', () => go(it));
                list.appendChild(li);
            });
            input.setAttribute('aria-activedescendant', `pal-${selected}`);
            const el = document.getElementById(`pal-${selected}`);
            if (el) el.scrollIntoView({ block: 'nearest' });
        };
        const update = () => {
            results = search(items, input.value.trim().toLowerCase());
            selected = 0;
            paint();
        };
        input.addEventListener('input', update);
        input.addEventListener('keydown', (e) => {
            const max = Math.min(results.length, 60) - 1;
            if (e.key === 'ArrowDown') { e.preventDefault(); selected = selected >= max ? 0 : selected + 1; paint(); }
            else if (e.key === 'ArrowUp') { e.preventDefault(); selected = selected <= 0 ? max : selected - 1; paint(); }
            else if (e.key === 'Enter' && results[selected]) { e.preventDefault(); go(results[selected]); }
        });
        dlg.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
        dlg.addEventListener('click', (e) => { if (e.target === dlg) close(); });
        document.body.appendChild(dlg);
        dlg.showModal();
        input.focus();
        paint();
        buildIndex()
            .then((idx) => {
                items = [...PAGES, ...idx];
                status.textContent = `${idx.length} items`;
                if (dlg.isConnected) update();
            })
            .catch((err) => { status.textContent = errorText(err); });
    }

    // ---- top bar tools & shortcuts ---------------------------------------------------------------------

    function mountTopbarTools() {
        const host = document.getElementById('topbar-tools');
        const searchBtn = h('button.btn.search-trigger', { type: 'button', 'aria-label': 'Search (Ctrl K)' },
            icon('search'), h('span.grow', 'Search…'), h('kbd', /Mac|iPhone|iPad/.test(navigator.platform || '') ? '⌘K' : 'Ctrl K'));
        searchBtn.addEventListener('click', openPalette);
        const keysBtn = h('button.btn.ghost.icon-only', { type: 'button', title: 'Keyboard shortcuts (?)', 'aria-label': 'Keyboard shortcuts' }, icon('keyboard'));
        keysBtn.addEventListener('click', showShortcuts);
        host.append(searchBtn, themeButton(), keysBtn);
    }

    shortcut('mod+k', 'Search everything', openPalette);
    shortcut('/', 'Filter the list on this page', () => {
        const f = document.querySelector('[data-page-filter]');
        if (f) f.focus();
        else openPalette();
    });
    shortcut('n', 'Add a new item on this page', () => {
        const t = [...document.querySelectorAll('[data-add-toggle]')].find((b) => b.getAttribute('aria-expanded') !== 'true');
        if (t) { t.scrollIntoView({ block: 'center' }); t.click(); }
    });
    shortcut('g', 'Go to the overview', () => { location.hash = '#/'; });

    // ---- router ----------------------------------------------------------------------------------------

    const routes = [
        [/^#\/?$/, () => overviewView(), 'overview'],
        [/^#\/catalogues$/, () => cataloguesView(), 'catalogues'],
        [/^#\/versions\/([\w-]+)$/, (m) => versionView(m[1]), 'catalogues'],
        [/^#\/offerings\/([\w-]+)$/, (m) => offeringView(m[1]), 'catalogues'],
        [/^#\/simulator(?:\?(.*))?$/, (m) => simulatorView(new URLSearchParams(m[1] || '')), 'simulator'],
        [/^#\/specifications$/, () => specificationsView(), 'specifications'],
        [/^#\/markets$/, () => marketsView(), 'markets'],
        [/^#\/policies$/, () => policiesView(), 'policies'],
        [/^#\/finance$/, () => financeView(), 'finance'],
        [/^#\/categories$/, () => categoriesView(), 'categories'],
        [/^#\/activity(?:\?(.*))?$/, (m) => activityView(new URLSearchParams(m[1] || '')), 'activity'],
    ];

    const skeleton = () => h('div.skel-page', { 'aria-busy': 'true', 'aria-label': 'Loading' },
        h('div.skel-line.h'), h('div.skel-line.s'), h('div.skel-line.block'), h('div.skel-line.block'));

    let renderSeq = 0;
    let lastRoute = null;
    async function render() {
        const seq = ++renderSeq;
        const hash = location.hash || '#/';
        const route = routes.find(([re]) => re.test(hash));
        if (!route) {
            location.hash = '#/';
            return;
        }
        for (const a of document.querySelectorAll('#nav a')) {
            const active = a.dataset.route === route[2];
            a.classList.toggle('active', active);
            if (active) a.setAttribute('aria-current', 'page');
            else a.removeAttribute('aria-current');
        }
        // A new page shows a skeleton if it takes a moment; re-rendering the same page keeps the old
        // content (and scroll position) until the new one is ready, so edits never flash.
        const samePage = lastRoute === hash;
        lastRoute = hash;
        const skelTimer = samePage ? null : setTimeout(() => { if (seq === renderSeq) clear(view).appendChild(skeleton()); }, 150);
        const scrollY = window.scrollY;
        paletteIndex = null; // data may have changed
        try {
            // Permissions can change (operator switch, role granted or revoked), so they are re-read per page.
            me = await api.get('/me');
            permissions = new Set(me.permissions || []);
            for (const el of document.querySelectorAll('[data-needs="audit.read"]')) el.hidden = !can('audit.read');
            const content = await route[1](hash.match(route[0]));
            if (seq !== renderSeq) return;
            clear(view).append(...[].concat(content));
            if (samePage) window.scrollTo(0, scrollY);
            document.title = `${(view.querySelector('h2') || {}).textContent || 'Admin'} · Product Catalogue`;
        } catch (err) {
            if (seq !== renderSeq) return;
            const auth = err.status === 400 || err.status === 401 || err.status === 403;
            clear(view).append(h('div.callout.danger', h('div',
                h('strong', 'This page could not be loaded. '), errorText(err),
                auth ? h('div.small', 'Check the connection settings in the top bar.') : null)));
        } finally {
            clearTimeout(skelTimer);
        }
    }

    let lastHash = location.hash;
    window.addEventListener('hashchange', () => {
        if (location.hash.split('?')[0] !== lastHash.split('?')[0]) window.scrollTo(0, 0);
        lastHash = location.hash;
        render();
    });
    mountTopbarTools();
    // Wait for the connection (or sign-in) before loading data, so no request uses a stale operator.
    renderSessionBar().then((ok) => { if (ok !== false) render(); });
})();

/* Catalogue administration console. Talks only to /api/internal. */
(function () {
    'use strict';
    const {
        h,
        clear,
        toast,
        request,
        errorText,
        money,
        date,
        statusBadge,
        formValues,
        field,
        select,
        confirmDialog,
        mountConnection,
        openDialog,
        label,
        options,
        chargeKind,
        describeRule,
        describeSchema,
        prettyName,
        icon,
        themeButton,
        shortcut,
        showShortcuts,
        copyButton,
        filterBox,
        t,
        languageSwitch,
        serverText,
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
            const labelText = opts.addLabel || (opts.foot.dataset && opts.foot.dataset.formTitle) || t('Add');
            const isEdit = /^edit/i.test(labelText);
            // "N" (add new) targets add toggles only, never edit toggles.
            toggle = h(
                'button.btn.small',
                { type: 'button', 'aria-controls': footId, 'data-add-toggle': isEdit ? undefined : '' },
                icon(isEdit ? 'tag' : 'plus'),
                labelText
            );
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
        return h(
            'section.card',
            { id: opts.id },
            h('div.card-head', h('h3', title), opts.meta ? h('span.meta', opts.meta) : null, opts.actions || null, toggle),
            body,
            foot
        );
    }

    const cellText = (td) => (td.textContent || '').trim();
    const sortKey = (text) => {
        const n = Number(text.replace(/[^0-9.-]/g, ''));
        return text !== '' && /\d/.test(text) && Number.isFinite(n) && /^[\s\d.,\-%A-Z]*$/.test(text) ? n : text.toLowerCase();
    };

    /**
     * Data table. Every column with a label is sortable (click or Enter on the header); long tables
     * (or opts.filter) get a quick filter. Sorting and filtering work on what the user sees.
     */
    function table(columns, rows, opts = {}) {
        if (!rows.length) return h('div.empty', opts.empty || t('Nothing here yet.'));
        const cellTag = (c) => (c.num ? 'td.num' : c.actions ? 'td.actions' : 'td');
        const trs = rows.map((r) =>
            h(
                opts.onRow ? 'tr.clickable' : 'tr',
                {
                    onclick: opts.onRow
                        ? (e) => {
                              if (!e.target.closest('a, button, input')) opts.onRow(r);
                          }
                        : undefined,
                },
                columns.map((c) => h(cellTag(c), c.render ? c.render(r) : (r[c.key] ?? '—')))
            )
        );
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

        const count = h('span.count', t('{0} items', rows.length));
        const tools = h(
            'div.table-tools',
            filterBox(
                opts.filterPlaceholder || t('Filter this list'),
                (q) => {
                    let shown = 0;
                    for (const tr of trs) {
                        const match = !q || tr.textContent.toLowerCase().includes(q);
                        tr.classList.toggle('no-match', !match);
                        if (match) shown++;
                    }
                    count.textContent = q ? t('{0} of {1}', shown, rows.length) : t('{0} items', rows.length);
                },
                { 'data-page-filter': '' }
            ),
            count
        );
        return h('div', tools, h('div.table-wrap', tbl));
    }

    /** Title with a muted second line underneath. */
    const titled = (title, sub, href) => h('div', href ? h('a.cell-title', { href }, title) : h('div.cell-title', title), sub ? h('div.cell-sub', sub) : null);

    /**
     * The first required field left empty (or only spaces), or null. formValues() leaves empty fields out,
     * so without this check an emptied required field would be silently ignored and the save reported.
     */
    function missingRequired(f) {
        return [...f.querySelectorAll('[required]')].find((el) => !el.disabled && el.type !== 'checkbox' && !String(el.value).trim()) || null;
    }

    /** A form whose submit runs `action(values)`, reports the outcome and re-renders the page. */
    function form(controls, submitLabel, action, opts = {}) {
        const btn = h('button.btn.primary', { type: 'submit' }, submitLabel);
        const f = h('form.form-grid', { novalidate: true }, controls, h('div.field.submit', btn));
        f.addEventListener('input', (e) => e.target.removeAttribute?.('aria-invalid'));
        f.addEventListener('submit', async (e) => {
            e.preventDefault();
            const missing = missingRequired(f);
            if (missing) {
                missing.setAttribute('aria-invalid', 'true');
                missing.focus();
                toast(t('{0} is required', (missing.labels?.[0]?.textContent || missing.name).trim()), 'error');
                return;
            }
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
    async function confirmAct(message, fn, success, { confirmLabel = t('Confirm'), danger = false, title } = {}) {
        if (await confirmDialog(message, { confirmLabel, danger, title })) return act(fn, success);
    }

    /**
     * Opens an edit dialog with the given fields. `save(values)` runs on Save; errors (e.g. a locked
     * definition or a duplicate) are shown inside the dialog, which then stays open.
     */
    async function editDialog(title, controls, save, success = t('Changes saved')) {
        const error = h('div.callout.danger.wide.hidden', { role: 'alert' });
        const body = h('div.form-grid', controls, error);
        const saved = await openDialog({
            title,
            body,
            actions: [
                { label: t('Cancel'), value: null },
                {
                    label: t('Save'),
                    primary: true,
                    submit: true,
                    value: async () => {
                        try {
                            await save(formValues(body.closest('form')));
                            return true;
                        } catch (err) {
                            error.textContent = err instanceof SyntaxError ? t('Please enter valid JSON.') : errorText(err);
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
        return h(
            'div.row-actions',
            onEdit ? h('button.btn.small.ghost', { type: 'button', onclick: onEdit }, t('Edit')) : null,
            del
                ? h(
                      'button.btn.small.ghost.danger',
                      {
                          type: 'button',
                          onclick: () =>
                              confirmAct(
                                  del.message || t('This cannot be undone. If anything still uses it, the delete is refused and nothing changes.'),
                                  () => api.del(del.path),
                                  t('{0} deleted', del.name),
                                  { title: t('Delete {0}?', del.name), confirmLabel: t('Delete'), danger: true }
                              ),
                      },
                      t('Delete')
                  )
                : null
        );
    }

    const input = (name, attrs = {}) => h('input', { name, ...attrs });
    const lockedNote = (status) =>
        h(
            'div.callout.warn',
            h(
                'div',
                t(
                    'This version is {0}, so its content can no longer be changed. To make changes, create a new version from it.',
                    label('status', status).toLowerCase()
                )
            )
        );

    function pageHead(title, opts = {}) {
        return h(
            'div.page-head',
            h(
                'div.grow',
                opts.crumbs ? h('nav.crumbs', { 'aria-label': t('Breadcrumb') }, opts.crumbs) : null,
                h('h2', title),
                opts.sub ? h('div.sub', opts.sub) : null
            ),
            opts.actions ? h('div.row', opts.actions) : null
        );
    }

    const crumbs = (...parts) => parts.flatMap((p, i) => (i ? [h('span.muted', '  /  '), p] : [p]));
    const marketName = (m) => (m.market_code.toUpperCase() === m.market_name.toUpperCase() ? m.market_name : `${m.market_name} (${m.market_code})`);
    const isPercent = (calc) => calc === 'PERCENTAGE';
    const amountText = (amount, currency, calc) => (isPercent(calc) ? `${Number(amount)}%` : money(amount, currency));

    // ---- audit log -------------------------------------------------------------------------------------

    const ENTITY_NAMES = {
        catalogue: 'catalogue',
        version: 'version',
        offering: 'offering',
        offeringCharge: t('charge on offering'),
        offeringPrice: 'price',
        offeringService: t('network service on offering'),
        offeringAvailability: t('market rule'),
        offeringRelationship: t('combination rule'),
        offeringEligibility: t('eligibility rule on offering'),
        offeringCategory: t('category on offering'),
        specialPrice: t('special price'),
        productSpec: 'product',
        chargeSpec: 'charge',
        serviceSpec: t('network service'),
        market: 'market',
        currency: 'currency',
        category: 'category',
        policySchema: t('eligibility template'),
        policyRule: t('eligibility rule'),
        tax: 'tax',
        chargeTax: t('tax link'),
        glAccount: t('GL account'),
        chargeGlAccount: t('GL account link'),
    };
    const VERBS = { create: t('Added'), update: t('Changed'), delete: t('Removed'), approve: t('Approved'), release: t('Released'), retire: t('Retired') };
    const ACTOR_KIND = { API_CLIENT: t('Connected system'), SYSTEM: t('System') };
    const NAME_FIELDS = ['offering_name', 'spec_name', 'charge_name', 'market_name', 'name', 'tax_name', 'gl_code', 'schema_name', 'currency_name', 'version'];

    function describeEvent(e) {
        const [entity, op] = e.action.split('.');
        const r = e.record || {};
        if (entity === 'version' && ['approve', 'release', 'retire'].includes(op)) return t('{0} version {1}', VERBS[op], r.version || '').trim();
        const nameField = NAME_FIELDS.find((k) => r[k]);
        return `${VERBS[op] || op} ${ENTITY_NAMES[entity] || entity}${nameField ? ` “${r[nameField]}”` : ''}`;
    }

    const fieldName = (f) => f.replace(/_id$/, '').replace(/_/g, ' ');
    const shown = (v) => (v === null || v === undefined || v === '' ? 'none' : typeof v === 'object' ? JSON.stringify(v) : String(v));

    function eventDetails(e) {
        const r = e.record || {};
        if (e.changes.length) {
            return h(
                'div.small',
                e.changes.map((c) =>
                    h('div', /_id$/.test(c.field) ? t('{0} changed', fieldName(c.field)) : `${fieldName(c.field)}: ${shown(c.before)} → ${shown(c.after)}`)
                )
            );
        }
        if (e.entity_type === 'offeringPrice') return h('div.small', `${Number(r.amount)} ${r.currency_code || ''}`.trim());
        if (e.entity_type === 'specialPrice')
            return h(
                'div.small',
                t(
                    '{0} for {1} {2}',
                    Number(r.override_amount),
                    label('scope', r.scope_type).toLowerCase(),
                    r.scope_type === 'MARKET' ? '' : r.scope_reference_id
                ).trim()
            );
        if (e.entity_type === 'tax') return h('div.small', `${Number(r.tax_rate)}%`);
        return null;
    }

    function auditTable(items, empty) {
        return table(
            [
                { label: t('When'), render: (e) => date(e.occurred_at) },
                { label: t('Who'), render: (e) => titled(e.actor_label, ACTOR_KIND[e.actor_type] || null) },
                { label: t('What'), render: (e) => describeEvent(e) },
                { label: t('Details'), sortable: false, render: (e) => eventDetails(e) || h('span.muted', '—') },
            ],
            items,
            { empty: empty || t('No changes recorded yet.'), filter: false }
        );
    }

    /** A "History" card for a version or offering, newest first, loading older entries on demand. */
    function historyCard(query) {
        if (!can('audit.read')) return null;
        const body = h('div', h('div.empty', t('Loading history…')));
        const more = h('button.btn.small.ghost', { type: 'button' }, t('Show older changes'));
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
        return card(t('History'), h('div', h('div.card-body.flush', body), h('div.card-body', more)), { id: 'history', meta: t('Every change, newest first') });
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
        const stepWord = step === 'approve' ? t('approve') : t('release');
        return h(
            `div.callout${mine ? '.warn' : ''}`,
            h(
                'div',
                h('strong', mine ? t('You changed this version, so someone else must {0} it. ', stepWord) : t('Four-eyes rule: ')),
                t('Changed by {0}. {1}', names, mine ? '' : t('They cannot {0} it; another person must.', stepWord))
            )
        );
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
            ['', t('Everything')],
            ['version', t('Versions and approvals')],
            ['offering', t('Offerings')],
            ['offeringPrice', t('Prices')],
            ['specialPrice', t('Special prices')],
            ['productSpec', t('Products')],
            ['chargeSpec', t('Charges')],
            ['market', t('Markets')],
            ['policyRule', t('Eligibility rules')],
            ['tax', t('Taxes')],
            ['glAccount', t('GL accounts')],
            ['category', t('Categories')],
        ];
        const f = h(
            'form.form-grid',
            { novalidate: true },
            field(t('Person'), input('actor', { value: filters.get('actor') || '', placeholder: t('Name or email') })),
            field(
                t('Area'),
                select(
                    'action',
                    areas.map(([value, text]) => ({ value, label: text })),
                    { value: filters.get('action') || '' }
                )
            ),
            field(t('From'), input('from', { type: 'date', value: filters.get('from') || '' })),
            field(t('To'), input('to', { type: 'date', value: filters.get('to') || '' })),
            h(
                'div.field.submit',
                h(
                    'div.row',
                    h('button.btn.primary', { type: 'submit' }, t('Show')),
                    filters.toString() ? h('a.btn.ghost', { href: '#/activity' }, t('Clear')) : null
                )
            )
        );
        f.addEventListener('submit', (e) => {
            e.preventDefault();
            const next = new URLSearchParams();
            for (const el of f.elements) if (el.name && el.value) next.set(el.name, el.value);
            location.hash = `#/activity${next.toString() ? `?${next}` : ''}`;
        });

        const holder = h('div');
        const more = h('button.btn.small.ghost', { type: 'button' }, t('Show older changes'));
        more.hidden = true;
        let items = [];
        let next = null;
        const load = async () => {
            more.disabled = true;
            try {
                const res = await api.get(`/audit?${query}&limit=50${next ? `&before=${next}` : ''}`);
                items = items.concat(res.items);
                next = res.next;
                clear(holder).appendChild(auditTable(items, filters.toString() ? t('No changes match these filters.') : t('No changes recorded yet.')));
                more.hidden = !next;
            } finally {
                more.disabled = false;
            }
        };
        await load();
        more.addEventListener('click', load);

        return [
            pageHead(t('Activity'), {
                sub: t("Every change to this operator's catalogue: who made it, when, and what changed. The log cannot be edited or deleted."),
            }),
            h(
                'div.stack',
                card(t('Filter'), h('div.card-body', f)),
                card(t('Changes'), h('div', h('div.card-body.flush', holder), h('div.card-body', more)), { meta: t('Newest first') })
            ),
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
                    field(t('Version name'), input('version', { placeholder: 'e.g. 2026.2', required: true })),
                    field(
                        t('Start from'),
                        select(
                            'clone_from_version_id',
                            vs.map((v) => ({ value: v.id, label: t('A copy of {0} ({1})', v.version, label('status', v.status)) })),
                            { placeholder: t('An empty version'), value: latest ? latest.id : undefined }
                        )
                    ),
                ],
                t('Create draft'),
                (v) => api.post('/versions', { catalogue_id: c.id, ...v }),
                { success: t('Draft version created'), title: t('New version') }
            );
            return card(
                c.name,
                h(
                    'div.card-body.flush',
                    table(
                        [
                            {
                                label: t('Version'),
                                render: (v) => titled(v.version, v.id === c.released_version_id ? t('Currently published') : null, `#/versions/${v.id}`),
                            },
                            { label: t('Status'), render: (v) => statusBadge(v.status) },
                            { label: t('Offerings'), key: 'offering_count', num: true },
                            { label: t('Effective from'), render: (v) => date(v.valid_from) },
                            { label: t('Effective to'), render: (v) => (v.valid_to ? date(v.valid_to) : h('span.muted', t('Open-ended'))) },
                        ],
                        vs,
                        { onRow: (v) => (location.hash = `#/versions/${v.id}`), empty: t('No versions yet.') }
                    )
                ),
                { meta: c.description || t('{0} version{1}', c.version_count, c.version_count === 1 ? '' : 's'), foot: newVersion, perm: 'catalogue.manage' }
            );
        });

        const newCatalogue = form(
            [field(t('Name'), input('name', { required: true })), field(t('Description'), input('description'))],
            t('Create catalogue'),
            (v) => api.post('/catalogues', v),
            { success: t('Catalogue created') }
        );
        return [
            pageHead(t('Catalogues'), { sub: t('Each change is prepared in a draft version, approved, then released. Released versions cannot be edited.') }),
            h(
                'div.stack',
                blocks.length
                    ? blocks
                    : h('div.card', h('div.empty', can('catalogue.manage') ? t('No catalogues yet. Create the first one below.') : t('No catalogues yet.'))),
                can('catalogue.manage') ? card(t('New catalogue'), h('div.card-body', newCatalogue)) : null
            ),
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
            APPROVED: [
                t('Approve'),
                t('Approving freezes this version so it can be reviewed and released. It can no longer be edited.'),
                t('Version approved'),
            ],
            RELEASED: [
                t('Release'),
                t('Releasing publishes this version to every connected system. It replaces the version currently published.'),
                t('Version released'),
            ],
            RETIRED: [t('Retire'), t('Retiring withdraws this version permanently. This cannot be undone.'), t('Version retired')],
        };
        const needs = { APPROVED: 'version.approve', RELEASED: 'version.release', RETIRED: 'version.retire' };
        // Four-eyes: someone who changed this version is not offered approve (or release, when that rule is on).
        const changedByMe = Boolean(me.user) && contributors.some((c) => c.actor_id === me.user.id);
        const blocked = (s) => changedByMe && (s === 'APPROVED' || (s === 'RELEASED' && me.rules && me.rules.fourEyesOnRelease));
        const actions = transitions
            .filter((s) => can(needs[s]) && !blocked(s))
            .map((s) => {
                const [verb, message, done] = verbs[s];
                return h(
                    `button.btn${s === 'RETIRED' ? '.danger' : '.primary'}`,
                    {
                        onclick: () =>
                            confirmAct(message, () => api.post(`/versions/${id}/transition`, { status: s }), done, {
                                title: `${verb} ${version.version}?`,
                                confirmLabel: verb,
                                danger: s === 'RETIRED',
                            }),
                    },
                    verb
                );
            });
        if (draft && can('catalogue.manage')) {
            actions.unshift(
                h(
                    'button.btn.ghost.danger',
                    {
                        onclick: () =>
                            confirmAct(
                                t('This deletes the draft and all {0} of its offerings. This cannot be undone.', offerings.length),
                                async () => {
                                    await api.del(`/versions/${id}`);
                                    location.hash = '#/catalogues';
                                },
                                t('Draft deleted'),
                                { title: t('Delete draft {0}?', version.version), confirmLabel: t('Delete'), danger: true }
                            ),
                    },
                    t('Delete draft')
                )
            );
        }

        const list = table(
            [
                { label: t('Offering'), render: (o) => titled(o.offering_name, o.spec_name, `#/offerings/${o.id}`) },
                { label: t('Type'), render: (o) => label('offeringType', o.offering_type) },
                { label: t('Payment'), render: (o) => label('serviceType', o.service_type) },
                { label: t('Charges'), render: (o) => o.charges.length, num: true },
                { label: t('Prices'), render: (o) => o.rates.length, num: true },
                {
                    label: t('Availability'),
                    render: (o) =>
                        o.markets.length
                            ? o.markets.map((m) => `${m.restriction === 'EXCLUDE' ? t('Not in') : t('Also in')} ${m.market_name}`).join(', ')
                            : h('span.muted', t('All markets')),
                },
            ],
            offerings,
            { onRow: (o) => (location.hash = `#/offerings/${o.id}`), empty: t('This version has no offerings yet.') }
        );

        const addOffering =
            draft && can('offering.edit')
                ? form(
                      [
                          field(t('Name'), input('offering_name', { required: true })),
                          field(
                              t('Product'),
                              select(
                                  'product_specification_id',
                                  specs.map((s) => ({ value: s.id, label: s.spec_name })),
                                  { required: true }
                              )
                          ),
                          field(t('Type'), select('offering_type', options('offeringType'))),
                          field(t('Payment'), select('service_type', options('serviceType', ['BOTH', 'PREPAID', 'POSTPAID']))),
                      ],
                      t('Add offering'),
                      async (v) => {
                          const created = await api.post('/offerings', { catalogue_version_id: id, ...v });
                          location.hash = `#/offerings/${created.id}`;
                      },
                      { success: t('Offering created'), title: t('New offering') }
                  )
                : null;

        const validity = t(
            'Effective {0}{1}',
            version.valid_from ? date(version.valid_from) : t('on release'),
            version.valid_to ? t(' until {0}', date(version.valid_to)) : ''
        );
        return [
            pageHead(`${version.catalogue_name} · ${version.version}`, {
                crumbs: crumbs(h('a', { href: '#/catalogues' }, t('Catalogues')), version.catalogue_name),
                actions,
                sub: [statusBadge(version.status), h('span', validity)],
            }),
            h(
                'div.stack',
                lifecycle(version.status),
                fourEyesNote(version, contributors),
                draft
                    ? h(
                          'div.callout',
                          h('div', t('Before approval, every offering needs at least one charge, and every charge needs a price in at least one market.'))
                      )
                    : lockedNote(version.status),
                card(t('Offerings'), h('div.card-body.flush', list), { meta: t('{0} total', offerings.length), foot: addOffering }),
                historyCard(`versionId=${id}`)
            ),
        ];
    }

    /**
     * Sticky in-page navigation for long pages. Buttons (not #links, which the router owns) scroll to
     * each section; the section in view is highlighted.
     */
    function sectionNav(sections) {
        const buttons = new Map();
        const nav = h(
            'nav.section-nav',
            { 'aria-label': t('On this page') },
            sections.map(([id, text]) => {
                const b = h(
                    'button',
                    {
                        type: 'button',
                        onclick: () => {
                            const el = document.getElementById(id);
                            if (!el) return;
                            el.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
                            const focusable = el.querySelector('button, a, input, select');
                            if (focusable) focusable.focus({ preventScroll: true });
                        },
                    },
                    text
                );
                buttons.set(id, b);
                return b;
            })
        );
        // Highlight the section nearest the top of the viewport.
        const observer = new IntersectionObserver(
            (entries) => {
                const visible = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
                if (!visible) return;
                for (const [id, b] of buttons) b.classList.toggle('active', id === visible.target.id);
            },
            { rootMargin: '-120px 0px -60% 0px' }
        );
        requestAnimationFrame(() =>
            sections.forEach(([id]) => {
                const el = document.getElementById(id);
                if (el) observer.observe(el);
            })
        );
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
        const filter = filterBox(
            t('Find a market'),
            (q) => {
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
            },
            { 'data-page-filter': '' }
        );
        return h(
            'div',
            h(
                'div.tree-tools',
                filter,
                h('button.btn.small.ghost', { type: 'button', onclick: () => setAll(false) }, t('Expand all')),
                h('button.btn.small.ghost', { type: 'button', onclick: () => setAll(true) }, t('Collapse all'))
            ),
            root
        );
    }

    /** Draft → Approved → Released → Retired, with where this version is and what comes next. */
    function lifecycle(status) {
        const steps = ['DRAFT', 'APPROVED', 'RELEASED', 'RETIRED'];
        const at = steps.indexOf(status);
        const next = {
            DRAFT: t('Next: approve once every offering is priced'),
            APPROVED: t('Next: release to publish it'),
            RELEASED: t('Live for all connected systems'),
            RETIRED: t('Withdrawn'),
        }[status];
        return h(
            'section.card',
            { 'aria-label': t('Version lifecycle') },
            h(
                'ol.stepper',
                steps.map((s, i) =>
                    h(
                        `li${i < at ? '.done' : i === at ? '.current' : ''}`,
                        { 'aria-current': i === at ? 'step' : undefined },
                        h('span.dotnum', i < at ? '✓' : String(i + 1)),
                        label('status', s)
                    )
                ),
                h('li.note', next)
            )
        );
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
        const marketOpts = markets.map((m) => ({
            value: m.id,
            label: m.is_pricing_market ? marketName(m) : t('{0}, and all markets within it', marketName(m)),
        }));
        const pricingMarkets = markets.filter((m) => m.is_pricing_market).map((m) => ({ value: m.id, label: marketName(m) }));
        // What this person may change here: offerings and prices only in drafts; categories on any version.
        const canEdit = draft && can('offering.edit');
        const canPrice = draft && can('price.edit');
        const canSpecial = can('specialPrice.manage');
        const removeBtn = (what, fn, allowed = canEdit) =>
            allowed
                ? h(
                      'button.btn.small.ghost.danger',
                      {
                          onclick: () =>
                              confirmAct(t('Remove {0} from this offering?', what), fn, t('Removed'), {
                                  title: t('Remove?'),
                                  confirmLabel: t('Remove'),
                                  danger: true,
                              }),
                      },
                      t('Remove')
                  )
                : null;

        // Overview
        const overview = h(
            'div.card-body',
            h(
                'dl.kv',
                h('dt', t('Product')),
                h('dd', o.spec_name),
                h('dt', t('Type')),
                h('dd', label('offeringType', o.offering_type)),
                h('dt', t('Payment')),
                h('dd', label('serviceType', o.service_type)),
                h('dt', t('Version')),
                h('dd', h('a', { href: `#/versions/${o.catalogue_version_id}` }, `${o.catalogue_name} · ${o.version}`)),
                h('dt', t('Reference')),
                h('dd.mono.muted', o.offering_code),
                h('dt', t('API ID')),
                h('dd.row', h('span.mono.muted', `${o.id.slice(0, 8)}…`), copyButton(o.id, t('Copy ID')))
            )
        );
        const editForm = canEdit
            ? form(
                  [
                      field(t('Name'), input('offering_name', { value: o.offering_name, required: true })),
                      field(t('Type'), select('offering_type', options('offeringType'), { value: o.offering_type })),
                      field(t('Payment'), select('service_type', options('serviceType', ['BOTH', 'PREPAID', 'POSTPAID']), { value: o.service_type })),
                  ],
                  t('Save changes'),
                  (v) => api.patch(`/offerings/${id}`, v),
                  { success: t('Offering saved'), reset: false }
              )
            : null;

        // Eligibility
        const schemaName = (schemaId) => (schemas.find((s) => s.id === schemaId) || {}).schema_name;
        const polTable = table(
            [
                { label: t('Condition'), render: (p) => titled(describeRule(p.rule_json), `${prettyName(p.schema_name)} · v${p.schema_version}`) },
                { actions: true, render: (p) => removeBtn(t('this eligibility rule'), () => api.del(`/offerings/${id}/policies/${p.policy_rule_id}`)) },
            ],
            o.policies,
            { empty: t('Anyone can buy this offering.') }
        );
        const attachedRules = new Set(o.policies.map((p) => p.policy_rule_id));
        const addPol = canEdit
            ? form(
                  [
                      field(
                          t('Rule'),
                          select(
                              'policy_rule_id',
                              rules
                                  .filter((r) => !attachedRules.has(r.id))
                                  .map((r) => ({ value: r.id, label: `${describeRule(r.rule_json)} (${prettyName(schemaName(r.schema_id) || 'rule')})` })),
                              { required: true }
                          )
                      ),
                  ],
                  t('Add rule'),
                  (v) => api.post(`/offerings/${id}/policies`, v),
                  { success: t('Eligibility rule added') }
              )
            : null;

        // Charges
        const attached = new Set(o.charges.map((c) => c.charge_spec_id));
        const chargeTable = table(
            [
                { label: t('Order'), key: 'charge_priority', num: true },
                { label: t('Charge'), render: (c) => titled(c.charge_name, chargeKind(c)) },
                { label: t('Calculation'), render: (c) => titled(label('calc', c.calculation_type), label('stacking', c.stacking_rule)) },
                {
                    actions: true,
                    render: (c) => removeBtn(t('the charge “{0}”', c.charge_name), () => api.del(`/offerings/${id}/charges/${c.charge_spec_id}`)),
                },
            ],
            o.charges,
            { empty: t('No charges yet.') }
        );
        const addCharge = canEdit
            ? h(
                  'div.stack.tight',
                  form(
                      [
                          field(
                              t('Charge'),
                              select(
                                  'charge_spec_id',
                                  charges.filter((c) => !attached.has(c.id)).map((c) => ({ value: c.id, label: `${c.charge_name} · ${chargeKind(c)}` })),
                                  { required: true }
                              )
                          ),
                      ],
                      t('Add charge'),
                      (v) => api.post(`/offerings/${id}/charges`, v),
                      { success: t('Charge added. Now set its price under Prices.') }
                  ),
                  h(
                      'p.section-note',
                      t('Need a charge that is not listed? Create it under '),
                      h('a', { href: '#/specifications' }, t('Products & charges')),
                      t(', then come back and add it here.')
                  )
              )
            : null;

        // Prices
        const overridesHost = h('div');
        const rateTable = table(
            [
                { label: t('Charge'), render: (r) => chargeName(r.charge_spec_id) },
                { label: t('Market'), render: (r) => r.market_name },
                { label: t('Price'), render: (r) => amountText(r.amount, r.currency_code, calcOf(r.charge_spec_id)), num: true },
                {
                    label: t('Special prices'),
                    render: (r) =>
                        canSpecial || r.override_count
                            ? h(
                                  'button.btn.small',
                                  { onclick: () => showOverrides(r, overridesHost, chargeName(r.charge_spec_id), calcOf(r.charge_spec_id)) },
                                  r.override_count ? `${r.override_count} · ${canSpecial ? t('Manage') : t('View')}` : t('Add')
                              )
                            : h('span.muted', t('None')),
                },
                { actions: true, render: (r) => removeBtn(t('the {0} price', r.market_name), () => api.del(`/offerings/${id}/rates/${r.id}`), canPrice) },
            ],
            o.rates,
            { empty: t('No prices yet. A market without its own price uses the price of the market it belongs to.') }
        );
        const addRate =
            canPrice && o.charges.length
                ? form(
                      [
                          field(
                              t('Charge'),
                              select(
                                  'charge_spec_id',
                                  o.charges.map((c) => ({ value: c.charge_spec_id, label: c.charge_name })),
                                  { required: true }
                              )
                          ),
                          field(t('Market'), select('market_id', pricingMarkets, { required: true })),
                          field(
                              t('Amount'),
                              input('amount', { required: true, inputmode: 'decimal', placeholder: 'e.g. 1299.00 (or -10 for a 10% discount)' })
                          ),
                          field(
                              t('Currency'),
                              select(
                                  'currency_code',
                                  currencies.map((c) => ({ value: c.currency_code, label: `${c.currency_code} · ${c.currency_name}` })),
                                  { placeholder: t('Market default') }
                              )
                          ),
                      ],
                      t('Save price'),
                      (v) => api.put(`/offerings/${id}/rates`, v),
                      { success: t('Price saved'), title: t('Set a price') }
                  )
                : null;

        // Availability
        const mktTable = table(
            [
                { label: t('Market'), render: (m) => m.market_name },
                { label: t('Rule'), render: (m) => h(`span.badge${m.restriction === 'EXCLUDE' ? '.danger' : '.ok'}`, label('restriction', m.restriction)) },
                { actions: true, render: (m) => removeBtn(t('the {0} rule', m.market_name), () => api.del(`/offerings/${id}/markets/${m.market_id}`)) },
            ],
            o.markets,
            { empty: t('Sold in every market.') }
        );
        const addMkt = canEdit
            ? form(
                  [
                      field(t('Market'), select('market_id', marketOpts, { required: true })),
                      field(
                          t('Rule'),
                          select('restriction', [
                              { value: 'EXCLUDE', label: t('Not sold here (or in markets within it)') },
                              { value: 'INCLUDE', label: t('Sold here, even if a parent market is excluded') },
                          ])
                      ),
                  ],
                  t('Add rule'),
                  (v) => api.put(`/offerings/${id}/markets`, v),
                  { success: t('Availability updated') }
              )
            : null;

        // Relationships
        const relTable = table(
            [
                { label: t('Rule'), render: (r) => label('relationship', r.relationship_type) },
                { label: t('Offering'), render: (r) => h('a', { href: `#/offerings/${r.target_offering_id}` }, r.target_name) },
                { actions: true, render: (r) => removeBtn(t('this rule'), () => api.del(`/offerings/${id}/relationships/${r.id}`)) },
            ],
            o.relationships,
            { empty: t('No combination rules.') }
        );
        const addRel = canEdit
            ? form(
                  [
                      field(t('Rule'), select('relationship_type', options('relationship'))),
                      field(
                          t('Offering'),
                          select(
                              'target_offering_id',
                              siblings.filter((s) => s.id !== id).map((s) => ({ value: s.id, label: s.offering_name })),
                              { required: true }
                          )
                      ),
                  ],
                  t('Add rule'),
                  (v) => api.post(`/offerings/${id}/relationships`, v),
                  { success: t('Rule added') }
              )
            : null;

        // Provisioning
        const svcTable = table(
            [
                { label: t('Service'), render: (s) => s.spec_name },
                { label: t('Required'), render: (s) => (s.mandatory_flag ? t('Yes') : t('Optional')) },
                { label: t('Quantity'), render: (s) => (s.min_qty === s.max_qty ? String(s.min_qty) : t('{0} to {1}', s.min_qty, s.max_qty)), num: true },
                {
                    actions: true,
                    render: (s) => removeBtn(t('the service “{0}”', s.spec_name), () => api.del(`/offerings/${id}/services/${s.service_spec_id}`)),
                },
            ],
            o.services,
            { empty: t('No network services.') }
        );
        const addSvc = canEdit
            ? form(
                  [
                      field(
                          t('Service'),
                          select(
                              'service_spec_id',
                              services.map((s) => ({ value: s.id, label: s.spec_name })),
                              { required: true }
                          )
                      ),
                      field(t('Minimum'), input('min_qty', { type: 'number', min: 0, value: 1, dataset: { type: 'number' } })),
                      field(t('Maximum'), input('max_qty', { type: 'number', min: 0, value: 1, dataset: { type: 'number' } })),
                      h('div.field', h('label.check', input('mandatory_flag', { type: 'checkbox', checked: true }), t('Required'))),
                  ],
                  t('Add service'),
                  (v) => api.put(`/offerings/${id}/services`, v),
                  { success: t('Service saved') }
              )
            : null;

        // Categories (presentation only, editable on any version)
        const canCategorise = can('offering.edit');
        const catList = o.categories.length
            ? h(
                  'div.chips',
                  o.categories.map((c) =>
                      h(
                          'span.badge.plain',
                          c.name,
                          canCategorise &&
                              h(
                                  'button.btn.link.small',
                                  {
                                      type: 'button',
                                      'aria-label': t('Remove {0}', c.name),
                                      onclick: () => act(() => api.del(`/offerings/${id}/categories/${c.category_id}`), t('Category removed')),
                                  },
                                  '✕'
                              )
                      )
                  )
              )
            : h('span.muted', t('Not in any category'));
        const shownCats = new Set(o.categories.map((c) => c.category_id));
        const addCat =
            canCategorise &&
            form(
                [
                    field(
                        t('Category'),
                        select(
                            'category_id',
                            categories.filter((c) => !shownCats.has(c.id)).map((c) => ({ value: c.id, label: c.name })),
                            { required: true }
                        )
                    ),
                ],
                t('Add'),
                (v) => api.post(`/offerings/${id}/categories`, v),
                { success: t('Category added') }
            );

        return [
            pageHead(o.offering_name, {
                crumbs: crumbs(
                    h('a', { href: '#/catalogues' }, t('Catalogues')),
                    h('a', { href: `#/versions/${o.catalogue_version_id}` }, `${o.catalogue_name} · ${o.version}`)
                ),
                actions: [
                    canEdit
                        ? h(
                              'button.btn.ghost.danger',
                              {
                                  onclick: () =>
                                      confirmAct(
                                          t('This removes the offering and all of its prices and rules from the draft.'),
                                          async () => {
                                              await api.del(`/offerings/${id}`);
                                              location.hash = `#/versions/${o.catalogue_version_id}`;
                                          },
                                          t('Offering deleted'),
                                          { title: t('Delete {0}?', o.offering_name), confirmLabel: t('Delete'), danger: true }
                                      ),
                              },
                              t('Delete')
                          )
                        : null,
                    h('a.btn', { href: `#/simulator?offering=${id}` }, t('Simulate price')),
                ],
                sub: [statusBadge(o.version_status), h('span', `${label('offeringType', o.offering_type)} · ${label('serviceType', o.service_type)}`)],
            }),
            h(
                'div.stack',
                sectionNav([
                    ['overview', t('Overview')],
                    ['eligibility', t('Who can buy it')],
                    ['charges', t('Charges ({0})', o.charges.length)],
                    ['prices', t('Prices ({0})', o.rates.length)],
                    ['availability', t('Where it is sold')],
                    ['rules', t('Combination rules')],
                    ['services', t('Network services')],
                    ['categories', t('Categories')],
                    ...(can('audit.read') ? [['history', t('History')]] : []),
                ]),
                draft ? null : lockedNote(o.version_status),
                h(
                    'div.grid-2',
                    card(t('Overview'), overview, { id: 'overview', foot: editForm, addLabel: t('Edit details') }),
                    card(t('Who can buy it'), h('div.card-body.flush', polTable), { id: 'eligibility', foot: addPol, addLabel: t('Add rule') })
                ),
                card(t('Charges'), h('div.card-body.flush', chargeTable), {
                    id: 'charges',
                    meta: t('Applied in this order'),
                    foot: addCharge,
                    addLabel: t('Add charge'),
                    footOpen: canEdit && !o.charges.length,
                }),
                card(t('Prices'), h('div', h('div.card-body.flush', rateTable), overridesHost), {
                    id: 'prices',
                    meta: t('Per market'),
                    foot: addRate,
                    footOpen: canPrice && o.charges.length > 0 && !o.rates.length,
                }),
                h(
                    'div.grid-2',
                    card(t('Where it is sold'), h('div.card-body.flush', mktTable), { id: 'availability', foot: addMkt, addLabel: t('Add market rule') }),
                    card(t('Combination rules'), h('div.card-body.flush', relTable), { id: 'rules', foot: addRel, addLabel: t('Add rule') })
                ),
                h(
                    'div.grid-2',
                    card(t('Network services'), h('div.card-body.flush', svcTable), { id: 'services', foot: addSvc, addLabel: t('Add service') }),
                    card(t('Categories'), h('div.card-body', catList), { id: 'categories', meta: t('Display only'), foot: addCat, addLabel: t('Add category') })
                ),
                historyCard(`offeringId=${id}`)
            ),
        ];
    }

    async function showOverrides(rate, host, chargeTitle, calc) {
        const [list, markets] = await Promise.all([api.get(`/rates/${rate.id}/overrides`), api.get('/markets')]);
        const now = Date.now();
        const marketById = new Map(markets.map((m) => [m.id, m]));
        const who = (o) =>
            o.scope_type === 'MARKET' && marketById.has(o.scope_reference_id) ? marketById.get(o.scope_reference_id).market_name : o.scope_reference_id;
        const state = (o) => {
            const from = new Date(o.effective_from).getTime();
            const to = o.effective_to ? new Date(o.effective_to).getTime() : Infinity;
            return from > now ? h('span.badge.approved', t('Scheduled')) : to <= now ? h('span.badge.retired', t('Ended')) : h('span.badge.ok', t('Active'));
        };
        const tbl = table(
            [
                { label: t('Applies to'), render: (o) => titled(who(o), label('scope', o.scope_type)) },
                { label: t('Price'), render: (o) => amountText(o.override_amount, rate.currency_code, calc), num: true },
                { label: t('From'), render: (o) => date(o.effective_from) },
                { label: t('Until'), render: (o) => (o.effective_to ? date(o.effective_to) : h('span.muted', t('No end date'))) },
                { label: t('Status'), render: state },
                {
                    actions: true,
                    render: (o) =>
                        !can('specialPrice.manage') || (o.effective_to && new Date(o.effective_to).getTime() <= now)
                            ? null
                            : h(
                                  'button.btn.small',
                                  {
                                      onclick: () =>
                                          confirmAct(
                                              t('The special price stops applying now. Its history is kept.'),
                                              async () => {
                                                  await api.post(`/overrides/${o.id}/end`, {});
                                              },
                                              t('Special price ended'),
                                              { title: t('End this special price?'), confirmLabel: t('End now') }
                                          ),
                                  },
                                  t('End')
                              ),
                },
            ],
            list,
            { empty: t('No special prices yet.') }
        );
        const pricingMarkets = markets.filter((m) => m.is_pricing_market);
        const refInput = input('scope_reference_id', { required: true, placeholder: t('Subscriber or account ID') });
        const scopeSel = select('scope_type', options('scope'));
        const marketSel = select(
            '_market',
            pricingMarkets.map((m) => ({ value: m.id, label: marketName(m) }))
        );
        const marketField = h('div.hidden', field(t('Market'), marketSel));
        const refField = field(t('Subscriber or account ID'), refInput);
        scopeSel.addEventListener('change', () => {
            const isMarket = scopeSel.value === 'MARKET';
            marketField.classList.toggle('hidden', !isMarket);
            refField.classList.toggle('hidden', isMarket);
        });
        const addForm = form(
            [
                field(t('Applies to'), scopeSel),
                refField,
                marketField,
                field(t('Price'), input('override_amount', { required: true, inputmode: 'decimal' })),
                field(t('From'), input('effective_from', { type: 'datetime-local', required: true, dataset: { type: 'datetime' } })),
                field(t('Until (optional)'), input('effective_to', { type: 'datetime-local', dataset: { type: 'datetime' } })),
            ],
            t('Add special price'),
            async (v) => {
                const body = { ...v };
                if (body.scope_type === 'MARKET') body.scope_reference_id = body._market;
                delete body._market;
                await api.post(`/rates/${rate.id}/overrides`, body);
            },
            { success: t('Special price added'), title: t('New special price') }
        );
        clear(host).appendChild(
            h(
                'div.card-foot.stack',
                h(
                    'div.row',
                    h('h3', t('Special prices · {0} in {1}', chargeTitle, rate.market_name)),
                    h('span.spacer'),
                    h('button.btn.small.ghost', { type: 'button', onclick: () => clear(host) }, t('Close'))
                ),
                h(
                    'p.section-note',
                    t(
                        'The list price of {0} stays unchanged. A subscriber price wins over an account price, which wins over a market price.',
                        amountText(rate.amount, rate.currency_code, calc)
                    )
                ),
                h('div.card', tbl),
                can('specialPrice.manage') ? h('div', h('div.form-title', t('New special price')), addForm) : null
            )
        );
        host.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }

    // ---- simulator ---------------------------------------------------------------------------------------

    async function simulatorView(params) {
        const [versions, markets] = await Promise.all([api.get('/versions'), api.get('/markets')]);
        const lists = await Promise.all(versions.map((v) => api.get(`/versions/${v.id}/offerings`).then((os) => ({ v, os }))));
        const wanted = params.get('offering');
        const offeringSel = h(
            'select',
            { name: 'offering_id', required: true },
            lists
                .filter((l) => l.os.length)
                .map(({ v, os }) =>
                    h(
                        'optgroup',
                        { label: `${v.catalogue_name} · ${v.version} (${label('status', v.status)})` },
                        os.map((o) => {
                            const opt = h('option', { value: o.id }, o.offering_name);
                            if (o.id === wanted) opt.selected = true;
                            return opt;
                        })
                    )
                )
        );
        const out = h('div');

        const f = h(
            'form.form-grid',
            field(t('Offering'), offeringSel),
            field(
                t('Market'),
                select(
                    'market_id',
                    markets.map((m) => ({ value: m.id, label: marketName(m) })),
                    { required: true }
                )
            ),
            field(t('Subscriber ID'), input('subscriber_id', { placeholder: t('Optional') })),
            field(t('Account ID'), input('account_id', { placeholder: t('Optional') })),
            field(t('Price date'), input('effective_at', { type: 'datetime-local', dataset: { type: 'datetime' } })),
            field(
                t('Customer attributes (JSON)'),
                h('textarea', { name: 'context', dataset: { type: 'json' }, rows: 3 }, '{"account_category": "CORPORATE"}'),
                { wide: true }
            ),
            h('div.field.submit', h('button.btn.primary', { type: 'submit' }, t('Calculate price')))
        );
        f.addEventListener('submit', async (e) => {
            e.preventDefault();
            try {
                const q = await api.post('/quote', formValues(f));
                clear(out).appendChild(renderQuote(q));
                out.scrollIntoView({ behavior: 'smooth', block: 'start' });
            } catch (err) {
                toast(err instanceof SyntaxError ? t('Customer attributes must be valid JSON.') : errorText(err), 'error');
            }
        });

        return [
            pageHead(t('Price simulator'), {
                sub: t('See exactly what a customer would pay, and why: availability, eligibility, charges, special prices, tax and accounting.'),
            }),
            h('div.stack', card(t('Customer and offering'), h('div.card-body', f)), out),
        ];
    }

    function renderQuote(q) {
        const reasons = [];
        if (!q.eligibility.allowed) reasons.push(t('it is not sold in {0}', q.market.name));
        if (!q.policy.passed) reasons.push(t('the customer does not meet the eligibility rules'));
        if (q.lines.some((l) => l.status !== 'PRICED')) reasons.push(t('some charges have no price in this market'));
        const verdict = q.sellable
            ? h('div.callout.ok', h('div', h('strong', t('Can be sold. ')), t('{0} is available to this customer in {1}.', q.offering.name, q.market.name)))
            : h('div.callout.danger', h('div', h('strong', t('Cannot be sold: ')), reasons.join('; ') + '.'));

        const lines = table(
            [
                { label: t('Charge'), render: (l) => titled(l.charge_name, chargeKind(l)) },
                {
                    label: t('List price'),
                    render: (l) => (l.catalogue_amount === null ? '—' : amountText(l.catalogue_amount, l.currency_code, l.calculation_type)),
                    num: true,
                },
                {
                    label: t('Price basis'),
                    render: (l) =>
                        l.resolution_source
                            ? h(`span.badge${l.resolution_source === 'CATALOGUE_RATE' ? '.plain' : '.approved'}`, label('source', l.resolution_source))
                            : h('span.badge.danger', t('No price')),
                },
                { label: t('Net'), render: (l) => money(l.net_amount, l.currency_code), num: true },
                {
                    label: t('Tax'),
                    render: (l) => titled(money(l.tax_amount, l.currency_code), l.taxes.map((row) => `${row.tax_name} ${row.tax_rate}%`).join(', ') || null),
                    num: true,
                },
                { label: t('Total'), render: (l) => h('strong', money(l.gross_amount, l.currency_code)), num: true },
                { label: t('GL account'), render: (l) => (l.journals.length ? h('span.mono', l.journals.map((j) => j.gl_code).join(', ')) : '—') },
            ],
            q.lines,
            { empty: t('This offering has no charges.') }
        );

        const totals = table(
            [
                {
                    label: t('Billing'),
                    render: (row) =>
                        row.charge_type === 'RECURRING' && row.charge_period ? label('period', row.charge_period) : label('chargeType', row.charge_type),
                },
                { label: t('Net'), render: (row) => money(row.net, row.currency_code), num: true },
                { label: t('Tax'), render: (row) => money(row.tax, row.currency_code), num: true },
                { label: t('Total'), render: (row) => h('strong', money(row.gross, row.currency_code)), num: true },
            ],
            q.totals,
            { empty: t('Nothing to total.') }
        );

        const checks = q.policy.evaluated_rules.length
            ? h(
                  'ul.plain-list',
                  q.policy.evaluated_rules.flatMap((r) =>
                      r.checks.map((c) =>
                          h(
                              'li.row',
                              h(c.passed ? 'span.check-ok' : 'span.check-fail', { 'aria-hidden': 'true' }, c.passed ? '✓' : '✕'),
                              h('span', describeRule({ [c.key]: c.expected ?? c.localTime })),
                              c.passed
                                  ? null
                                  : h(
                                        'span.muted.small',
                                        c.actual === undefined
                                            ? t('(not provided)')
                                            : t('(customer has {0})', describeRule({ v: c.actual }).replace(/^V is /, ''))
                                    )
                          )
                      )
                  )
              )
            : h('p.muted', t('No eligibility rules apply to this offering.'));

        return h(
            'div.stack',
            verdict,
            q.warnings.length
                ? h(
                      'div.callout.warn',
                      h(
                          'div',
                          h('strong', t('Please note')),
                          h(
                              'ul',
                              q.warnings.map((w) => h('li', serverText(w)))
                          )
                      )
                  )
                : null,
            card(t('{0} in {1}', q.offering.name, q.market.name), h('div.card-body.flush', lines), { meta: t('Prices as of {0}', date(q.effective_at)) }),
            h('div.grid-2', card(t('Totals'), h('div.card-body.flush', totals)), card(t('Eligibility'), h('div.card-body', checks))),
            q.relationships.length
                ? card(
                      t('Order rules'),
                      h(
                          'div.card-body',
                          h(
                              'ul.plain-list',
                              q.relationships.map((r) => h('li', `${label('relationship', r.type)} ${r.target_name}`))
                          )
                      )
                  )
                : null
        );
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
        const describeObject = (obj) =>
            obj
                ? Object.entries(obj)
                      .map(([k, v]) => `${k}: ${v}`)
                      .join(' · ')
                : null;
        const drafts = versions.filter((v) => v.status === 'DRAFT');
        const json = (obj) => (obj ? JSON.stringify(obj, null, 2) : '');

        const editProduct = (s) =>
            editDialog(
                t('Edit {0}', s.spec_name),
                [
                    field(t('Name'), input('spec_name', { value: s.spec_name, required: true })),
                    field(t('Status'), select('status', options('status', ['DRAFT', 'ACTIVE', 'RETIRED', 'OBSOLETE']), { value: s.status })),
                ],
                (v) => api.patch(`/product-specifications/${s.id}`, v),
                t('Product saved')
            );

        const chargeFields = (c = {}) => [
            field(t('Name'), input('charge_name', { value: c.charge_name, required: true })),
            field(t('Order'), input('charge_priority', { type: 'number', value: c.charge_priority ?? 100, required: true, dataset: { type: 'number' } })),
            field(t('Billing'), select('charge_type', options('chargeType'), { value: c.charge_type })),
            field(
                t('Billing period'),
                select('charge_period', options('period', ['MONTH', 'DAY', 'WEEK', 'QUARTER', 'YEAR']), {
                    placeholder: t('Not recurring'),
                    value: c.charge_period || undefined,
                })
            ),
            field(t('Calculation'), select('calculation_type', options('calc'), { value: c.calculation_type })),
            field(t('Combining'), select('stacking_rule', options('stacking'), { value: c.stacking_rule })),
        ];
        // A period only belongs on a recurring charge.
        const normaliseCharge = (v) => ({ ...v, charge_period: v.charge_type === 'RECURRING' ? v.charge_period || 'MONTH' : null });
        const editCharge = (c) =>
            editDialog(
                t('Edit {0}', c.charge_name),
                chargeFields(c),
                (v) => api.patch(`/charge-specifications/${c.id}`, normaliseCharge(v)),
                t('Charge saved')
            );

        const editService = (s) =>
            editDialog(
                t('Edit {0}', s.spec_name),
                [
                    field(t('Name'), input('spec_name', { value: s.spec_name, required: true })),
                    field(t('Settings (JSON)'), h('textarea', { name: 'characteristics', dataset: { type: 'json' }, rows: 4 }, json(s.characteristics)), {
                        wide: true,
                    }),
                ],
                (v) => api.patch(`/service-specifications/${s.id}`, { spec_name: v.spec_name, characteristics: v.characteristics ?? null }),
                t('Service saved')
            );

        const howTo = h(
            'div.callout',
            h(
                'div',
                h('strong', t('Charges and prices are set on offerings, not on products. ')),
                t('To sell a product: open a draft version, add an offering for the product, then add its charges and set a price per market. '),
                drafts.length
                    ? [
                          t('Open draft: '),
                          ...drafts.map((d, i) => [i ? ', ' : '', h('a', { href: `#/versions/${d.id}` }, `${d.catalogue_name} · ${d.version}`)]),
                      ]
                    : h('a', { href: '#/catalogues' }, t('Create a draft version first.'))
            )
        );

        return [
            pageHead(t('Products & charges'), { sub: t('Shared building blocks for offerings. Once a released version uses one, its definition is locked.') }),
            h(
                'div.stack',
                howTo,
                card(
                    t('Products'),
                    h(
                        'div.card-body.flush',
                        table(
                            [
                                { label: t('Product'), render: (s) => titled(s.spec_name, s.spec_code) },
                                { label: t('Status'), render: (s) => statusBadge(s.status) },
                                { label: t('Available from'), render: (s) => date(s.effective_from) },
                                {
                                    actions: true,
                                    render: (s) =>
                                        rowActions(
                                            () => editProduct(s),
                                            { path: `/product-specifications/${s.id}`, name: s.spec_name, message: undefined },
                                            'productSpec.manage'
                                        ),
                                },
                            ],
                            products
                        )
                    ),
                    {
                        perm: 'productSpec.manage',
                        foot: form(
                            [
                                field(t('Name'), input('spec_name', { required: true })),
                                field(t('Reference code'), input('spec_code', { required: true, placeholder: 'e.g. M2M_CONNECTIVITY' })),
                            ],
                            t('Add product'),
                            (v) => api.post('/product-specifications', v),
                            { success: t('Product created. Next, add an offering for it in a draft version.'), title: t('New product') }
                        ),
                    }
                ),
                card(
                    t('Charges'),
                    h(
                        'div.card-body.flush',
                        table(
                            [
                                { label: t('Order'), key: 'charge_priority', num: true },
                                { label: t('Charge'), render: (c) => titled(c.charge_name, c.charge_code) },
                                { label: t('Billing'), render: (c) => chargeKind(c) },
                                { label: t('Calculation'), render: (c) => titled(label('calc', c.calculation_type), label('stacking', c.stacking_rule)) },
                                {
                                    label: t('Tax'),
                                    render: (c) =>
                                        financials.taxes
                                            .filter((row) => row.charge_specification_id === c.id)
                                            .map((row) => row.tax_name)
                                            .join(', ') || h('span.muted', t('None')),
                                },
                                {
                                    label: t('GL account'),
                                    render: (c) =>
                                        financials.journals
                                            .filter((j) => j.charge_specification_id === c.id)
                                            .map((j) => j.gl_code)
                                            .join(', ') || h('span.muted', t('None')),
                                },
                                {
                                    actions: true,
                                    render: (c) =>
                                        rowActions(
                                            () => editCharge(c),
                                            { path: `/charge-specifications/${c.id}`, name: c.charge_name, message: undefined },
                                            'productSpec.manage'
                                        ),
                                },
                            ],
                            charges
                        )
                    ),
                    {
                        meta: t('Reusable across offerings'),
                        perm: 'productSpec.manage',
                        foot: form(
                            [
                                field(t('Name'), input('charge_name', { required: true })),
                                field(t('Reference code'), input('charge_code', { required: true, placeholder: 'e.g. RC_MONTHLY' })),
                                ...chargeFields().slice(1),
                            ],
                            t('Add charge'),
                            (v) => api.post('/charge-specifications', normaliseCharge(v)),
                            { success: t('Charge created'), title: t('New charge') }
                        ),
                    }
                ),
                card(
                    t('Network services'),
                    h(
                        'div.card-body.flush',
                        table(
                            [
                                { label: t('Service'), render: (s) => titled(s.spec_name, s.spec_code) },
                                { label: t('Settings'), render: (s) => describeObject(s.characteristics) || h('span.muted', t('None')) },
                                {
                                    actions: true,
                                    render: (s) =>
                                        rowActions(
                                            () => editService(s),
                                            { path: `/service-specifications/${s.id}`, name: s.spec_name, message: undefined },
                                            'productSpec.manage'
                                        ),
                                },
                            ],
                            services
                        )
                    ),
                    {
                        meta: t('Used for provisioning'),
                        perm: 'productSpec.manage',
                        foot: form(
                            [
                                field(t('Name'), input('spec_name', { required: true })),
                                field(t('Reference code'), input('spec_code', { required: true })),
                                field(
                                    t('Settings (JSON, optional)'),
                                    h('textarea', { name: 'characteristics', dataset: { type: 'json' }, rows: 3, placeholder: '{"apn": "iot.example"}' }),
                                    { wide: true }
                                ),
                            ],
                            t('Add service'),
                            (v) => api.post('/service-specifications', v),
                            { success: t('Service created'), title: t('New network service') }
                        ),
                    }
                )
            ),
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
        const editMarket = (m) =>
            editDialog(
                t('Edit {0}', m.market_name),
                [
                    field(t('Name'), input('market_name', { value: m.market_name, required: true })),
                    field(
                        t('Part of'),
                        select(
                            'parent_market_id',
                            opts.filter((o) => o.value !== m.id),
                            { placeholder: t('Top level'), value: m.parent_market_id || undefined }
                        )
                    ),
                    field(t('Type'), select('market_type', options('marketType', ['COUNTRY', 'GROUP', 'REGION', 'CITY', 'ZONE']), { value: m.market_type })),
                    field(t('Time zone'), input('timezone', { value: m.timezone || '', placeholder: 'e.g. Africa/Lagos' })),
                    field(
                        t('Currency'),
                        select('default_currency_code', currencyOpts, { placeholder: t('None'), value: m.default_currency_code || undefined })
                    ),
                    h(
                        'div.field',
                        h('label.check', input('is_pricing_market', { type: 'checkbox', checked: m.is_pricing_market }), t('Can have its own prices'))
                    ),
                ],
                (v) =>
                    api.patch(`/markets/${m.id}`, {
                        ...v,
                        parent_market_id: v.parent_market_id || null,
                        timezone: v.timezone || null,
                        default_currency_code: v.default_currency_code || null,
                    }),
                t('Market saved')
            );

        const tree = (parent) =>
            h(
                'ul.tree',
                (byParent.get(parent) || []).map((m) =>
                    h(
                        'li',
                        { 'data-name': `${m.market_name} ${m.market_code}`.toLowerCase() },
                        h(
                            'div.node',
                            byParent.has(m.id)
                                ? h(
                                      'button.twisty',
                                      {
                                          type: 'button',
                                          'aria-expanded': 'true',
                                          'aria-label': t('Collapse {0}', m.market_name),
                                          onclick: (e) => {
                                              const li = e.currentTarget.closest('li');
                                              const collapsed = li.classList.toggle('collapsed');
                                              e.currentTarget.setAttribute('aria-expanded', String(!collapsed));
                                              e.currentTarget.setAttribute('aria-label', `${collapsed ? t('Expand') : t('Collapse')} ${m.market_name}`);
                                          },
                                      },
                                      icon('chevron')
                                  )
                                : h('span.twisty-spacer'),
                            h('span.cell-title', m.market_name),
                            h('span.tag', label('marketType', m.market_type)),
                            m.is_pricing_market ? null : h('span.tag', t('Grouping only')),
                            h('span.small.muted', [m.default_currency_code, m.timezone].filter(Boolean).join(' · ')),
                            h('span.spacer'),
                            rowActions(() => editMarket(m), { path: `/markets/${m.id}`, name: m.market_name, message: undefined }, 'market.manage')
                        ),
                        byParent.has(m.id) ? tree(m.id) : null
                    )
                )
            );
        return [
            pageHead(t('Markets'), {
                sub: t('Markets can be nested to any depth. A market without its own price, special price or tax uses the one from the market it belongs to.'),
            }),
            h(
                'div.grid-2',
                card(t('Market structure'), h('div.card-body', markets.length ? marketTree(tree('root')) : h('div.empty', t('No markets yet.'))), {
                    meta: t('{0} markets', markets.length),
                }),
                h(
                    'div.stack',
                    can('market.manage') &&
                        card(
                            t('New market'),
                            h(
                                'div.card-body',
                                form(
                                    [
                                        field(t('Name'), input('market_name', { required: true })),
                                        field(t('Code'), input('market_code', { required: true, placeholder: 'e.g. NGA' })),
                                        field(t('Part of'), select('parent_market_id', opts, { placeholder: t('Top level') })),
                                        field(t('Type'), select('market_type', options('marketType', ['COUNTRY', 'GROUP', 'REGION', 'CITY', 'ZONE']))),
                                        field(t('Time zone'), input('timezone', { placeholder: 'e.g. Africa/Lagos' })),
                                        field(t('Currency'), select('default_currency_code', currencyOpts, { placeholder: t('None') })),
                                        h(
                                            'div.field',
                                            h('label.check', input('is_pricing_market', { type: 'checkbox', checked: true }), t('Can have its own prices'))
                                        ),
                                    ],
                                    t('Create market'),
                                    (v) => api.post('/markets', v),
                                    { success: t('Market created') }
                                )
                            )
                        ),
                    card(
                        t('Currencies in use'),
                        h(
                            'div.card-body',
                            (() => {
                                const used = new Set(markets.map((m) => m.default_currency_code).filter(Boolean));
                                const list = currencies.filter((c) => used.has(c.currency_code));
                                return list.length
                                    ? h(
                                          'div.chips',
                                          list.map((c) => h('span.tag', `${c.currency_code} · ${c.currency_name}`))
                                      )
                                    : h('span.muted', t('No market has a currency yet.'));
                            })()
                        ),
                        {
                            meta: t('ISO 4217 codes are shared by all operators'),
                            addLabel: t('Add currency'),
                            perm: 'market.manage',
                            foot: form(
                                [
                                    field(t('Code'), input('code', { required: true, maxlength: 3, placeholder: 'e.g. EUR' })),
                                    field(t('Name'), input('currency_name', { required: true })),
                                ],
                                t('Add or rename currency'),
                                (v) => api.put(`/currencies/${v.code.toUpperCase()}`, { currency_name: v.currency_name }),
                                { success: t('Currency saved') }
                            ),
                        }
                    )
                )
            ),
        ];
    }

    async function policiesView() {
        const [schemas, rules] = await Promise.all([api.get('/policy-schemas'), api.get('/policy-rules')]);
        const schemaOf = (id) => schemas.find((x) => x.id === id);
        const editRule = (r) =>
            editDialog(
                t('Edit rule'),
                [
                    field(
                        t('Condition (JSON)'),
                        h('textarea', { name: 'rule_json', dataset: { type: 'json' }, required: true, rows: 4 }, JSON.stringify(r.rule_json, null, 2)),
                        { wide: true }
                    ),
                ],
                (v) => api.patch(`/policy-rules/${r.id}`, { rule_json: v.rule_json }),
                t('Rule saved')
            );
        return [
            pageHead(t('Eligibility rules'), {
                sub: t('Rules decide who can buy an offering. Each rule follows a template that defines which customer attributes it may check.'),
            }),
            h(
                'div.grid-2',
                card(
                    t('Templates'),
                    h(
                        'div.card-body.flush',
                        table(
                            [
                                { label: t('Template'), render: (s) => titled(prettyName(s.schema_name), t('Version {0}', s.version)) },
                                {
                                    label: t('Checks'),
                                    render: (s) =>
                                        h(
                                            'div',
                                            describeSchema(s.schema_json).map((line) => h('div.small', line))
                                        ),
                                },
                            ],
                            schemas,
                            { empty: t('No templates yet.') }
                        )
                    ),
                    {
                        meta: t('Templates in use are locked; add a new version instead'),
                        perm: 'policy.manage',
                        foot: form(
                            [
                                field(t('Name'), input('schema_name', { required: true })),
                                field(t('Version'), input('version', { required: true, placeholder: '1.0' })),
                                field(
                                    t('Definition (JSON Schema)'),
                                    h(
                                        'textarea',
                                        { name: 'schema_json', dataset: { type: 'json' }, required: true, rows: 4 },
                                        '{"type": "object", "properties": {}}'
                                    ),
                                    { wide: true }
                                ),
                            ],
                            t('Add template'),
                            (v) => api.post('/policy-schemas', v),
                            { success: t('Template created'), title: t('New template') }
                        ),
                    }
                ),
                card(
                    t('Rules'),
                    h(
                        'div.card-body.flush',
                        table(
                            [
                                {
                                    label: t('Condition'),
                                    render: (r) =>
                                        titled(
                                            describeRule(r.rule_json),
                                            schemaOf(r.schema_id)
                                                ? `${prettyName(schemaOf(r.schema_id).schema_name)} · v${schemaOf(r.schema_id).version}`
                                                : null
                                        ),
                                },
                                {
                                    actions: true,
                                    render: (r) =>
                                        rowActions(() => editRule(r), { path: `/policy-rules/${r.id}`, name: 'rule', message: undefined }, 'policy.manage'),
                                },
                            ],
                            rules,
                            { empty: t('No rules yet.') }
                        )
                    ),
                    {
                        perm: 'policy.manage',
                        foot: form(
                            [
                                field(
                                    t('Template'),
                                    select(
                                        'schema_id',
                                        schemas.map((s) => ({ value: s.id, label: `${prettyName(s.schema_name)} · v${s.version}` })),
                                        { required: true }
                                    )
                                ),
                                field(
                                    t('Condition (JSON)'),
                                    h('textarea', {
                                        name: 'rule_json',
                                        dataset: { type: 'json' },
                                        required: true,
                                        rows: 3,
                                        placeholder: '{"account_category": "CORPORATE"}',
                                    }),
                                    { wide: true }
                                ),
                            ],
                            t('Add rule'),
                            (v) => api.post('/policy-rules', v),
                            { success: t('Rule created'), title: t('New rule') }
                        ),
                    }
                )
            ),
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
        const mname = (id) => (id ? (markets.find((m) => m.id === id) || {}).market_name || '—' : t('All markets'));
        const marketOpts = markets.map((m) => ({ value: m.id, label: marketName(m) }));
        const chargeOpts = charges.map((c) => ({ value: c.id, label: c.charge_name }));
        const cname = (id) => (charges.find((c) => c.id === id) || {}).charge_name || '—';
        const unlink = (what, path) =>
            can('finance.manage') &&
            h(
                'button.btn.small.ghost.danger',
                {
                    onclick: () =>
                        confirmAct(t('The charge will no longer use this {0}.', what), () => api.del(path), t('Link removed'), {
                            title: t('Remove {0} link?', what),
                            confirmLabel: t('Remove'),
                            danger: true,
                        }),
                },
                t('Remove')
            );
        const editTax = (tax) =>
            editDialog(
                t('Edit {0}', tax.tax_name),
                [
                    field(t('Name'), input('tax_name', { value: tax.tax_name, required: true })),
                    field(t('Rate (%)'), input('tax_rate', { value: String(Number(tax.tax_rate)), required: true, inputmode: 'decimal' })),
                    field(t('Market'), select('market_master_id', marketOpts, { placeholder: t('All markets'), value: tax.market_master_id || undefined })),
                ],
                (v) => api.patch(`/tax-configurations/${tax.id}`, { ...v, market_master_id: v.market_master_id || null }),
                t('Tax saved')
            );
        const editAccount = (j) =>
            editDialog(
                t('Edit {0}', j.gl_code),
                [
                    field(t('Account code'), input('gl_code', { value: j.gl_code, required: true })),
                    field(t('Description'), input('gl_description', { value: j.gl_description || '' })),
                ],
                (v) => api.patch(`/journal-configurations/${j.id}`, { gl_code: v.gl_code, gl_description: v.gl_description ?? null }),
                t('GL account saved')
            );
        return [
            pageHead(t('Tax & accounting'), {
                sub: t('A tax set on a market also applies to every market within it. A tax without a market applies everywhere.'),
            }),
            h(
                'div.grid-2',
                card(
                    t('Taxes'),
                    h(
                        'div.card-body.flush',
                        table(
                            [
                                { label: t('Tax'), key: 'tax_name' },
                                { label: t('Market'), render: (tax) => mname(tax.market_master_id) },
                                { label: t('Rate'), render: (tax) => `${Number(tax.tax_rate)}%`, num: true },
                                {
                                    actions: true,
                                    render: (tax) =>
                                        rowActions(
                                            () => editTax(tax),
                                            {
                                                path: `/tax-configurations/${tax.id}`,
                                                name: tax.tax_name,
                                                message: t('The tax is removed from every charge that uses it. This cannot be undone.'),
                                            },
                                            'finance.manage'
                                        ),
                                },
                            ],
                            taxes
                        )
                    ),
                    {
                        perm: 'finance.manage',
                        foot: form(
                            [
                                field(t('Name'), input('tax_name', { required: true })),
                                field(t('Rate (%)'), input('tax_rate', { required: true, inputmode: 'decimal' })),
                                field(t('Market'), select('market_master_id', marketOpts, { placeholder: t('All markets') })),
                            ],
                            t('Add tax'),
                            (v) => api.post('/tax-configurations', v),
                            { success: t('Tax created'), title: t('New tax') }
                        ),
                    }
                ),
                card(
                    t('GL accounts'),
                    h(
                        'div.card-body.flush',
                        table(
                            [
                                { label: t('Account'), render: (j) => h('span.mono', j.gl_code) },
                                { label: t('Description'), key: 'gl_description' },
                                {
                                    actions: true,
                                    render: (j) =>
                                        rowActions(
                                            () => editAccount(j),
                                            {
                                                path: `/journal-configurations/${j.id}`,
                                                name: j.gl_code,
                                                message: t('The account is unlinked from every charge that uses it. This cannot be undone.'),
                                            },
                                            'finance.manage'
                                        ),
                                },
                            ],
                            journals
                        )
                    ),
                    {
                        perm: 'finance.manage',
                        foot: form(
                            [field(t('Account code'), input('gl_code', { required: true })), field(t('Description'), input('gl_description'))],
                            t('Add account'),
                            (v) => api.post('/journal-configurations', v),
                            { success: t('GL account created'), title: t('New GL account') }
                        ),
                    }
                ),
                card(
                    t('Taxes by charge'),
                    h(
                        'div.card-body.flush',
                        table(
                            [
                                { label: t('Charge'), render: (m) => cname(m.charge_specification_id) },
                                { label: t('Tax'), key: 'tax_name' },
                                {
                                    actions: true,
                                    render: (m) => unlink(t('tax'), `/charge-specifications/${m.charge_specification_id}/taxes/${m.tax_configuration_id}`),
                                },
                            ],
                            fin.taxes
                        )
                    ),
                    {
                        addLabel: t('Link a tax'),
                        perm: 'finance.manage',
                        foot: form(
                            [
                                field(t('Charge'), select('_charge', chargeOpts, { required: true })),
                                field(
                                    t('Tax'),
                                    select(
                                        'tax_configuration_id',
                                        taxes.map((row) => ({ value: row.id, label: row.tax_name })),
                                        { required: true }
                                    )
                                ),
                            ],
                            t('Link'),
                            (v) => api.post(`/charge-specifications/${v._charge}/taxes`, { tax_configuration_id: v.tax_configuration_id }),
                            { success: t('Tax linked') }
                        ),
                    }
                ),
                card(
                    t('Accounts by charge'),
                    h(
                        'div.card-body.flush',
                        table(
                            [
                                { label: t('Charge'), render: (m) => cname(m.charge_specification_id) },
                                { label: t('Account'), render: (m) => h('span.mono', m.gl_code) },
                                {
                                    actions: true,
                                    render: (m) =>
                                        unlink(t('account'), `/charge-specifications/${m.charge_specification_id}/journals/${m.journal_configuration_id}`),
                                },
                            ],
                            fin.journals
                        )
                    ),
                    {
                        addLabel: t('Link an account'),
                        perm: 'finance.manage',
                        foot: form(
                            [
                                field(t('Charge'), select('_charge', chargeOpts, { required: true })),
                                field(
                                    t('GL account'),
                                    select(
                                        'journal_configuration_id',
                                        journals.map((j) => ({ value: j.id, label: `${j.gl_code}${j.gl_description ? ' · ' + j.gl_description : ''}` })),
                                        { required: true }
                                    )
                                ),
                            ],
                            t('Link'),
                            (v) => api.post(`/charge-specifications/${v._charge}/journals`, { journal_configuration_id: v.journal_configuration_id }),
                            { success: t('Account linked') }
                        ),
                    }
                )
            ),
        ];
    }

    async function categoriesView() {
        const cats = await api.get('/categories');
        const name = (id) => (cats.find((c) => c.id === id) || {}).name;
        const editCategory = (c) =>
            editDialog(
                t('Edit {0}', c.name),
                [
                    field(t('Name'), input('name', { value: c.name, required: true })),
                    field(
                        t('Part of'),
                        select(
                            'parent_category_id',
                            cats.filter((x) => x.id !== c.id).map((x) => ({ value: x.id, label: x.name })),
                            { placeholder: t('Top level'), value: c.parent_category_id || undefined }
                        )
                    ),
                ],
                (v) => api.patch(`/categories/${c.id}`, { name: v.name, parent_category_id: v.parent_category_id || null }),
                t('Category saved')
            );
        return [
            pageHead(t('Categories'), {
                sub: t('Categories only organise how offerings are displayed. They never change price, availability or eligibility.'),
            }),
            card(
                t('Categories'),
                h(
                    'div.card-body.flush',
                    table(
                        [
                            { label: t('Category'), key: 'name' },
                            { label: t('Part of'), render: (c) => name(c.parent_category_id) || h('span.muted', t('Top level')) },
                            {
                                actions: true,
                                render: (c) =>
                                    rowActions(
                                        () => editCategory(c),
                                        {
                                            path: `/categories/${c.id}`,
                                            name: c.name,
                                            message: t(
                                                'Offerings in this category are kept; they are only removed from it. A category that still contains other categories cannot be deleted.'
                                            ),
                                        },
                                        'category.manage'
                                    ),
                            },
                        ],
                        cats
                    )
                ),
                {
                    perm: 'category.manage',
                    foot: form(
                        [
                            field(t('Name'), input('name', { required: true })),
                            field(
                                t('Part of'),
                                select(
                                    'parent_category_id',
                                    cats.map((c) => ({ value: c.id, label: c.name })),
                                    { placeholder: t('Top level') }
                                )
                            ),
                        ],
                        t('Add category'),
                        (v) => api.post('/categories', v),
                        { success: t('Category created'), title: t('New category') }
                    ),
                }
            ),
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
            ...approved.map((v) => ({ v, text: t('Approved and ready to release'), action: t('Release') })),
            ...drafts.map((v) => ({ v, text: t('Draft with {0} offering{1}', v.offering_count, v.offering_count === 1 ? '' : 's'), action: t('Continue') })),
        ];
        const taskList = tasks.length
            ? h(
                  'div',
                  tasks.map(({ v, text, action }) =>
                      h(
                          'div.task',
                          statusBadge(v.status),
                          h('div.grow', h('div.cell-title', `${v.catalogue_name} · ${v.version}`), h('div.cell-sub', text)),
                          h('a.btn.small', { href: `#/versions/${v.id}` }, action, icon('arrow'))
                      )
                  )
              )
            : h('div.empty', t('All caught up: no drafts or approvals waiting.'));

        const liveList = published.length
            ? h(
                  'div',
                  published.map((v) =>
                      h(
                          'div.task',
                          icon('catalogue'),
                          h(
                              'div.grow',
                              h('a.cell-title', { href: `#/versions/${v.id}` }, v.catalogue_name),
                              h('div.cell-sub', t('Version {0} · since {1}', v.version, date(v.valid_from)))
                          ),
                          h('span.muted.small', t('{0} offerings', v.offering_count))
                      )
                  )
              )
            : h('div.empty', t('Nothing is published yet. Approve and release a version to publish it.'));

        const quick = (ic, text, href) => h('a', { href }, icon(ic), text);
        return [
            pageHead(t('Overview'), { sub: t('What is live, what needs attention, and where to go next.') }),
            h(
                'div.stack',
                h(
                    'div.kpis',
                    kpi(
                        t('Live offerings'),
                        liveOfferings,
                        t('{0} published catalogue{1}', published.length, published.length === 1 ? '' : 's'),
                        '#/catalogues'
                    ),
                    kpi(t('Drafts in progress'), drafts.length, drafts.length ? t('Being prepared') : t('None open'), '#/catalogues'),
                    kpi(t('Awaiting release'), approved.length, approved.length ? t('Approved') : t('Nothing waiting'), '#/catalogues'),
                    kpi(t('Markets'), markets.length, t('{0} with their own prices', pricing), '#/markets'),
                    kpi(t('Products'), products.length, t('{0} charges', charges.length), '#/specifications')
                ),
                h(
                    'div.grid-2',
                    card(t('Needs attention'), h('div.card-body.flush', taskList), { meta: tasks.length ? t('{0} open', tasks.length) : null }),
                    card(t('Published now'), h('div.card-body.flush', liveList))
                ),
                card(
                    t('Quick actions'),
                    h(
                        'div.card-body',
                        h(
                            'div.quick',
                            quick('layers', t('Start a new version'), '#/catalogues'),
                            quick('calc', t('Simulate a price'), '#/simulator'),
                            quick('box', t('Add a product or charge'), '#/specifications'),
                            quick('globe', t('Manage markets'), '#/markets'),
                            h(
                                'a',
                                {
                                    href: '#/',
                                    onclick: (e) => {
                                        e.preventDefault();
                                        openPalette();
                                    },
                                },
                                icon('search'),
                                t('Search everything (Ctrl K)')
                            )
                        )
                    )
                ),
                h(
                    'p.small.muted',
                    t('Tip: press '),
                    h('kbd', t('Ctrl')),
                    ' ',
                    h('kbd', 'K'),
                    t(' to jump anywhere, '),
                    h('kbd', '/'),
                    t(' to filter the list on a page, '),
                    h('kbd', 'N'),
                    t(' to add a new item, and '),
                    h('kbd', '?'),
                    t(' for all shortcuts.')
                )
            ),
        ];
    }

    // ---- command palette ------------------------------------------------------------------------------

    const PAGES = [
        { kind: t('Page'), title: t('Overview'), href: '#/', ic: 'layers' },
        { kind: t('Page'), title: t('Catalogues'), href: '#/catalogues', ic: 'catalogue' },
        { kind: t('Page'), title: t('Price simulator'), href: '#/simulator', ic: 'calc' },
        { kind: t('Page'), title: t('Products & charges'), href: '#/specifications', ic: 'box' },
        { kind: t('Page'), title: t('Markets'), href: '#/markets', ic: 'globe' },
        { kind: t('Page'), title: t('Eligibility rules'), href: '#/policies', ic: 'tag' },
        { kind: t('Page'), title: t('Tax & accounting'), href: '#/finance', ic: 'tag' },
        { kind: t('Page'), title: t('Categories'), href: '#/categories', ic: 'tag' },
    ];
    let paletteIndex = null;
    let paletteIndexAt = 0;

    async function buildIndex() {
        if (paletteIndex && Date.now() - paletteIndexAt < 30_000) return paletteIndex;
        const [catalogues, versions, products, charges, markets, categories] = await Promise.all([
            api.get('/catalogues'),
            api.get('/versions'),
            api.get('/product-specifications'),
            api.get('/charge-specifications'),
            api.get('/markets'),
            api.get('/categories'),
        ]);
        const offeringLists = await Promise.all(versions.map((v) => api.get(`/versions/${v.id}/offerings`).then((os) => ({ v, os }))));
        paletteIndex = [
            ...catalogues.map((c) => ({
                kind: t('Catalogue'),
                title: c.name,
                sub: c.released_version ? t('Published: {0}', c.released_version) : t('Not published'),
                href: '#/catalogues',
                ic: 'catalogue',
            })),
            ...versions.map((v) => ({
                kind: t('Version'),
                title: `${v.catalogue_name} · ${v.version}`,
                sub: t('{0} · {1} offerings', label('status', v.status), v.offering_count),
                href: `#/versions/${v.id}`,
                ic: 'layers',
            })),
            ...offeringLists.flatMap(({ v, os }) =>
                os.map((o) => ({
                    kind: t('Offering'),
                    title: o.offering_name,
                    sub: `${v.catalogue_name} · ${v.version} (${label('status', v.status)}) · ${o.spec_name}`,
                    href: `#/offerings/${o.id}`,
                    ic: 'tag',
                    extra: o.offering_code,
                }))
            ),
            ...products.map((p) => ({ kind: t('Product'), title: p.spec_name, sub: p.spec_code, href: '#/specifications', ic: 'box' })),
            ...charges.map((c) => ({
                kind: t('Charge'),
                title: c.charge_name,
                sub: `${chargeKind(c)} · ${c.charge_code}`,
                href: '#/specifications',
                ic: 'calc',
            })),
            ...markets.map((m) => ({
                kind: t('Market'),
                title: m.market_name,
                sub: `${label('marketType', m.market_type)} · ${m.market_code}`,
                href: '#/markets',
                ic: 'globe',
            })),
            ...categories.map((c) => ({ kind: t('Category'), title: c.name, href: '#/categories', ic: 'tag' })),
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
                if (!tokens.every((token) => hay.includes(token))) return null;
                const title = it.title.toLowerCase();
                const score = title.startsWith(q) ? 0 : title.includes(q) ? 1 : tokens.every((token) => title.includes(token)) ? 2 : 3;
                return { it, score };
            })
            .filter(Boolean)
            .sort((a, b) => a.score - b.score)
            .map((x) => x.it);
    }

    function openPalette() {
        if (document.querySelector('dialog.palette')) return;
        const input = h('input', {
            type: 'text',
            placeholder: t('Search offerings, versions, markets, charges…'),
            'aria-label': t('Search'),
            role: 'combobox',
            'aria-expanded': 'true',
            'aria-controls': 'palette-list',
            autocomplete: 'off',
        });
        const list = h('ul.palette-list', { id: 'palette-list', role: 'listbox' });
        const status = h('span', t('Loading…'));
        const dlg = h(
            'dialog.palette',
            { 'aria-label': t('Search') },
            h('div.palette-input', icon('search'), input),
            list,
            h(
                'div.palette-foot',
                h('span', h('kbd', '↑'), h('kbd', '↓'), ' move'),
                h('span', h('kbd', t('Enter')), ' open'),
                h('span', h('kbd', t('Esc')), ' close'),
                h('span.spacer'),
                status
            )
        );
        let items = PAGES;
        let results = PAGES;
        let selected = 0;

        const close = () => {
            dlg.close();
            dlg.remove();
        };
        const go = (it) => {
            close();
            if (location.hash === it.href) render();
            else location.hash = it.href;
        };
        const paint = () => {
            clear(list);
            if (!results.length) {
                list.appendChild(h('li.palette-empty', t('No matches. Try another word.')));
                input.removeAttribute('aria-activedescendant');
                return;
            }
            results.slice(0, 60).forEach((it, i) => {
                const li = h(
                    'li.palette-item',
                    { role: 'option', id: `pal-${i}`, 'aria-selected': String(i === selected) },
                    icon(it.ic || 'arrow'),
                    h('div.text', h('div.cell-title', it.title), it.sub ? h('div.cell-sub', it.sub) : null),
                    h('span.palette-kind', it.kind)
                );
                li.addEventListener('mousemove', () => {
                    if (selected !== i) {
                        selected = i;
                        paint();
                    }
                });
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
            if (e.key === 'ArrowDown') {
                e.preventDefault();
                selected = selected >= max ? 0 : selected + 1;
                paint();
            } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                selected = selected <= 0 ? max : selected - 1;
                paint();
            } else if (e.key === 'Enter' && results[selected]) {
                e.preventDefault();
                go(results[selected]);
            }
        });
        dlg.addEventListener('cancel', (e) => {
            e.preventDefault();
            close();
        });
        dlg.addEventListener('click', (e) => {
            if (e.target === dlg) close();
        });
        document.body.appendChild(dlg);
        dlg.showModal();
        input.focus();
        paint();
        buildIndex()
            .then((idx) => {
                items = [...PAGES, ...idx];
                status.textContent = t('{0} items', idx.length);
                if (dlg.isConnected) update();
            })
            .catch((err) => {
                status.textContent = errorText(err);
            });
    }

    // ---- top bar tools & shortcuts ---------------------------------------------------------------------

    function mountTopbarTools() {
        const host = document.getElementById('topbar-tools');
        const searchBtn = h(
            'button.btn.search-trigger',
            { type: 'button', 'aria-label': t('Search (Ctrl K)') },
            icon('search'),
            h('span.grow', t('Search…')),
            h('kbd', /Mac|iPhone|iPad/.test(navigator.platform || '') ? '⌘K' : t('Ctrl K'))
        );
        searchBtn.addEventListener('click', openPalette);
        const keysBtn = h(
            'button.btn.ghost.icon-only',
            { type: 'button', title: t('Keyboard shortcuts (?)'), 'aria-label': t('Keyboard shortcuts') },
            icon('keyboard')
        );
        keysBtn.addEventListener('click', showShortcuts);
        host.append(searchBtn, languageSwitch(), themeButton(), keysBtn);
    }

    shortcut('mod+k', t('Search everything'), openPalette);
    shortcut('/', t('Filter the list on this page'), () => {
        const f = document.querySelector('[data-page-filter]');
        if (f) f.focus();
        else openPalette();
    });
    shortcut('n', t('Add a new item on this page'), () => {
        const toggle = [...document.querySelectorAll('[data-add-toggle]')].find((b) => b.getAttribute('aria-expanded') !== 'true');
        if (toggle) {
            toggle.scrollIntoView({ block: 'center' });
            toggle.click();
        }
    });
    shortcut('g', t('Go to the overview'), () => {
        location.hash = '#/';
    });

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

    const skeleton = () =>
        h(
            'div.skel-page',
            { 'aria-busy': 'true', 'aria-label': t('Loading') },
            h('div.skel-line.h'),
            h('div.skel-line.s'),
            h('div.skel-line.block'),
            h('div.skel-line.block')
        );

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
        const skelTimer = samePage
            ? null
            : setTimeout(() => {
                  if (seq === renderSeq) clear(view).appendChild(skeleton());
              }, 150);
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
            document.title = t('{0} · Product Catalogue', (view.querySelector('h2') || {}).textContent || t('Admin'));
        } catch (err) {
            if (seq !== renderSeq) return;
            const auth = err.status === 400 || err.status === 401 || err.status === 403;
            clear(view).append(
                h(
                    'div.callout.danger',
                    h(
                        'div',
                        h('strong', t('This page could not be loaded. ')),
                        errorText(err),
                        auth ? h('div.small', t('Check the connection settings in the top bar.')) : null
                    )
                )
            );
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
    renderSessionBar().then((ok) => {
        if (ok !== false) render();
    });
})();

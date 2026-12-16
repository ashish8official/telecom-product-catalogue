/* Catalogue viewer. Behaves like an external CRM: it reads only TM Forum APIs
   (TMF620 for the catalogue and prices, TMF674 for the markets). */
(function () {
    'use strict';
    const { h, clear, toast, request, errorText, money, statusBadge, store, mountConnection, label, icon, themeButton, shortcut, showShortcuts, filterBox } = window.Catalogue;
    const TMF = '/productCatalogManagement/v5';
    const SITES = '/geographicSiteManagement/v5';
    const view = document.getElementById('view');

    const state = {
        offerings: [],
        catalogs: [],
        categories: [],
        places: [],
        marketId: store.get('viewer.marketId', ''),
        subscriberId: '',
        accountId: '',
        category: '',
        selectedId: null,
        prices: new Map(),
        query: '',
        sort: store.get('viewer.sort', 'featured'),
    };

    const tmf = async (path) => (await request('GET', TMF + path)).data;

    async function load() {
        const [offerings, catalogs, categories, allPrices, sites] = await Promise.all([
            tmf('/productOffering?limit=1000'),
            tmf('/catalog'),
            tmf('/category'),
            tmf('/productOfferingPrice?limit=1000'),
            request('GET', `${SITES}/geographicSite?limit=1000`).then((r) => r.data),
        ]);
        state.offerings = offerings;
        state.catalogs = catalogs;
        state.categories = categories;
        // Every market, parents before children (TMF674 returns them in tree order).
        const parentOf = new Map(sites.map((s) => [s.id, (s.siteRelationship || [])[0]?.id]));
        const depth = (id) => {
            let d = 0;
            for (let p = parentOf.get(id); p && d < 10; p = parentOf.get(p)) d++;
            return d;
        };
        state.places = sites.filter((s) => s.status !== 'inactive').map((s) => ({ id: s.id, name: s.name, depth: depth(s.id) }));
        if (!state.places.some((p) => p.id === state.marketId)) {
            // Default to the first market that has its own prices.
            const priced = new Set(allPrices.flatMap((p) => (p.place || []).map((pl) => pl.id)));
            const first = state.places.find((p) => priced.has(p.id)) || state.places[0];
            state.marketId = first ? first.id : '';
        }
    }

    async function pricesFor(offeringId) {
        const q = new URLSearchParams({ 'productOffering.id': offeringId });
        if (state.marketId) q.set('marketId', state.marketId);
        if (state.subscriberId) q.set('subscriberId', state.subscriberId);
        if (state.accountId) q.set('accountId', state.accountId);
        return tmf(`/productOfferingPrice?${q}`);
    }

    function summarise(prices) {
        const recurring = prices.filter((p) => p.priceType === 'recurring' && p.price);
        const oneTime = prices.filter((p) => p.priceType === 'oneTime' && p.price);
        const pct = prices.filter((p) => p.percentage !== undefined);
        const sum = (ps) => ps.reduce((acc, p) => acc + p.price.value, 0);
        // Percentage charges apply to the recurring subtotal before them.
        const recurringTotal = sum(recurring) * (1 + pct.reduce((a, p) => a + p.percentage, 0) / 100);
        const unit = (recurring[0] || oneTime[0] || {}).price?.unit;
        // e.g. 'month', or '3 months' for a quarterly charge (TMF620: type month, length 3)
        const first = recurring[0] || {};
        const len = first.recurringChargePeriodLength || 1;
        const period = len > 1 ? `${len} ${first.recurringChargePeriodType || 'month'}s` : first.recurringChargePeriodType || 'month';
        return {
            recurringTotal,
            oneTimeTotal: sum(oneTime),
            unit,
            period,
            hasRecurring: recurring.length > 0,
            discounted: pct.some((p) => p.percentage < 0),
            personalised: prices.some((p) => p.priceResolution && !['CATALOGUE_RATE', 'MARKET'].includes(p.priceResolution.source)),
            marketPrice: prices.some((p) => p.priceResolution && p.priceResolution.source === 'MARKET'),
        };
    }

    function offerCard(o) {
        const prices = state.prices.get(o.id) || [];
        const s = summarise(prices);
        const relationships = (o.productOfferingRelationship || []).map((r) =>
            h('div.fact', h('span', label('tmfRelationship', r.relationshipType)), h('span', r.name)));
        const priceBlock = prices.length
            ? h('div',
                  h('div.price',
                      h('span.price-value', money(s.hasRecurring ? s.recurringTotal : s.oneTimeTotal, s.unit)),
                      h('span.price-unit', s.hasRecurring ? `per ${s.period}` : 'one-time')),
                  s.hasRecurring && s.oneTimeTotal ? h('div.price-extra', `plus ${money(s.oneTimeTotal, s.unit)} one-time`) : null)
            : h('div.muted', 'Not available in this market');
        const badges = [
            s.personalised ? h('span.badge.approved', 'Customer price') : null,
            !s.personalised && s.marketPrice ? h('span.badge.approved', 'Local price') : null,
            s.discounted ? h('span.badge.ok', 'Discount included') : null,
        ].filter(Boolean);

        const selected = state.selectedId === o.id;
        return h(`article.card.offer${selected ? '.selected' : ''}`,
            h('div.card-body',
                h('div.row', h('span.offer-kicker', o.productSpecification.name), h('span.spacer'), o.isBundle ? h('span.tag', 'Bundle') : null),
                h('h3', o.name),
                priceBlock,
                badges.length ? h('div.row', badges) : null,
                relationships.length ? h('div.facts', relationships) : null,
                o.category && o.category.length ? h('div.chips', o.category.map((c) => h('span.tag', c.name))) : null),
            h('div.card-foot', h('button.btn.small', {
                type: 'button',
                'aria-expanded': String(selected),
                onclick: () => {
                    state.selectedId = selected ? null : o.id;
                    renderOffers();
                    if (state.selectedId) document.getElementById('detail').scrollIntoView({ behavior: 'smooth', block: 'start' });
                },
            }, selected ? 'Hide price breakdown' : 'Price breakdown')));
    }

    function detailPanel() {
        const o = state.offerings.find((x) => x.id === state.selectedId);
        if (!o) return null;
        const prices = state.prices.get(o.id) || [];
        const market = (state.places.find((p) => p.id === state.marketId) || {}).name;
        const lines = prices.map((p) => {
            const changed = p.priceResolution && p.priceResolution.source !== 'CATALOGUE_RATE' && p.price;
            const kind = p.priceType === 'recurring'
                ? `Recurring · per ${p.recurringChargePeriodLength > 1 ? `${p.recurringChargePeriodLength} ` : ''}${p.recurringChargePeriodType}${p.recurringChargePeriodLength > 1 ? 's' : ''}`
                : p.priceType === 'oneTime' ? 'One-time' : 'Usage-based';
            return h('div.price-line',
                h('div', h('div.cell-title', p.description), h('div.cell-sub', kind)),
                h('div.amount',
                    changed ? h('span.strike', money(p.priceResolution.catalogueValue, p.price.unit)) : null,
                    h('strong', p.price ? money(p.price.value, p.price.unit) : `${p.percentage > 0 ? '+' : ''}${p.percentage}%`),
                    p.priceResolution && p.priceResolution.source !== 'CATALOGUE_RATE' ? h('div.cell-sub', label('source', p.priceResolution.source)) : null));
        });
        return h('section.card',
            h('div.card-head', h('h3', `${o.name} · price breakdown`), market ? h('span.meta', market) : null,
                h('button.btn.small.ghost', { type: 'button', onclick: () => { state.selectedId = null; renderOffers(); } }, 'Close')),
            h('div.card-body', prices.length ? lines : h('p.muted', 'This offering has no prices in the selected market.')),
            h('div.card-foot.small.muted', 'Prices exclude tax. Special prices are shown against the list price.'));
    }

    function renderOffers() {
        const grid = document.getElementById('offers');
        const detail = document.getElementById('detail');
        if (!grid || !detail) return;
        const inCategory = (o) => {
            if (!state.category) return true;
            return (o.category || []).some((c) => c.id === state.category || (state.categories.find((x) => x.id === c.id) || {}).parentId === state.category);
        };
        const matchesQuery = (o) => {
            if (!state.query) return true;
            const hay = [o.name, o.productSpecification.name, ...(o.category || []).map((c) => c.name)].join(' ').toLowerCase();
            return state.query.split(/s+/).every((t) => hay.includes(t));
        };
        // Sort by the headline price a customer would see first (recurring, else one-time).
        const headline = (o) => {
            const s = summarise(state.prices.get(o.id) || []);
            if (!s.unit) return Infinity; // not available in this market: last
            return s.hasRecurring ? s.recurringTotal : s.oneTimeTotal;
        };
        const sorters = {
            featured: () => 0,
            'price-asc': (a, b) => headline(a) - headline(b),
            'price-desc': (a, b) => (headline(b) === Infinity ? -1 : headline(a) === Infinity ? 1 : headline(b) - headline(a)),
            name: (a, b) => a.name.localeCompare(b.name),
        };
        const visible = state.offerings.filter(inCategory).filter(matchesQuery).sort(sorters[state.sort] || sorters.featured);
        const count = document.getElementById('result-count');
        if (count) count.textContent = `${visible.length} of ${state.offerings.length} offering${state.offerings.length === 1 ? '' : 's'}`;
        clear(grid).append(...(visible.length
            ? visible.map(offerCard)
            : [h('div.card', h('div.empty-hero', icon('search'), h('strong', 'No offerings match'), h('span', 'Try another word or category.'),
                h('button.btn.small', { type: 'button', onclick: () => { state.query = ''; state.category = ''; renderPage(); renderOffers(); } }, 'Clear filters')))]));
        clear(detail);
        const panel = detailPanel();
        if (panel) detail.appendChild(panel);
    }

    async function refreshPrices() {
        const grid = document.getElementById('offers');
        if (grid) clear(grid).append(...state.offerings.map(() => h('div.skeleton', { 'aria-hidden': 'true' })));
        try {
            const results = await Promise.all(state.offerings.map(async (o) => [o.id, await pricesFor(o.id)]));
            state.prices = new Map(results);
        } catch (err) {
            toast(errorText(err), 'error');
        }
        renderOffers();
    }

    function renderPage() {
        const catalog = state.catalogs[0];
        const marketSel = h('select', { name: 'market', id: 'ctx-market' }, state.places.map((p) => {
            const opt = h('option', { value: p.id }, `${'   '.repeat(p.depth)}${p.name}`);
            if (p.id === state.marketId) opt.selected = true;
            return opt;
        }));
        const sub = h('input', { name: 'subscriber', id: 'ctx-sub', value: state.subscriberId, placeholder: 'Optional', autocomplete: 'off' });
        const acc = h('input', { name: 'account', id: 'ctx-acc', value: state.accountId, placeholder: 'Optional', autocomplete: 'off' });
        const ctxForm = h('form.toolbar',
            h('div.field', h('label', { for: 'ctx-market' }, 'Market'), marketSel),
            h('div.field', h('label', { for: 'ctx-sub' }, 'Subscriber ID'), sub),
            h('div.field', h('label', { for: 'ctx-acc' }, 'Account ID'), acc),
            h('button.btn.primary', { type: 'submit' }, 'Show prices'));
        ctxForm.addEventListener('submit', (e) => {
            e.preventDefault();
            state.marketId = marketSel.value;
            store.set('viewer.marketId', state.marketId);
            state.subscriberId = sub.value.trim();
            state.accountId = acc.value.trim();
            refreshPrices();
        });

        const chips = state.categories.length
            ? h('div.chips', { role: 'group', 'aria-label': 'Filter by category' },
                  [{ id: '', name: 'All offerings' }, ...state.categories].map((c) =>
                      h(`button.chip${state.category === c.id ? '.active' : ''}`, {
                          type: 'button',
                          'aria-pressed': String(state.category === c.id),
                          onclick: () => { state.category = c.id; renderPage(); renderOffers(); },
                      }, c.name)))
            : null;

        clear(view).append(
            h('div.hero',
                h('div.grow',
                    h('h2', catalog ? catalog.name : 'Catalogue'),
                    h('div.sub.row.muted',
                        catalog ? [statusBadge(catalog.lifecycleStatus), h('span', `Version ${catalog.version || '—'}`), h('span', '·'), h('span', `${state.offerings.length} offering${state.offerings.length === 1 ? '' : 's'}`)] : 'No catalogue is published yet.'))),
            h('section.card', h('div.card-body.stack.tight', ctxForm, chips)),
            (() => {
                const search = filterBox('Search offerings', (q) => { state.query = q; renderOffers(); }, { id: 'offer-search', value: state.query });
                const sort = h('select', { 'aria-label': 'Sort offerings' },
                    [['featured', 'Featured'], ['price-asc', 'Price: low to high'], ['price-desc', 'Price: high to low'], ['name', 'Name']].map(([v, t]) => {
                        const o = h('option', { value: v }, t);
                        if (v === state.sort) o.selected = true;
                        return o;
                    }));
                sort.addEventListener('change', () => { state.sort = sort.value; store.set('viewer.sort', sort.value); renderOffers(); });
                return h('div.view-tools', search, h('label.check', { for: 'sort-select' }, 'Sort'), (sort.id = 'sort-select', sort), h('span.count', { id: 'result-count', 'aria-live': 'polite' }));
            })(),
            h('div.offer-grid', { id: 'offers', 'aria-live': 'polite' }),
            h('div', { id: 'detail' }));
    }

    function renderSessionBar() {
        return mountConnection(document.getElementById('session-bar'), {
            onChange: async () => {
                state.selectedId = null;
                state.category = '';
                await start();
            },
            validate: () => request('GET', `${TMF}/catalog`),
        });
    }

    async function start() {
        clear(view).append(h('div.offer-grid', [1, 2, 3].map(() => h('div.skeleton', { 'aria-hidden': 'true' }))));
        try {
            await load();
            renderPage();
            await refreshPrices();
        } catch (err) {
            clear(view).append(h('div.callout.danger', h('div', h('strong', 'The catalogue could not be loaded. '), errorText(err))));
        }
    }

    // Top bar tools and shortcuts
    const keysBtn = h('button.btn.ghost.icon-only', { type: 'button', title: 'Keyboard shortcuts (?)', 'aria-label': 'Keyboard shortcuts' }, icon('keyboard'));
    keysBtn.addEventListener('click', showShortcuts);
    document.getElementById('topbar-tools').append(themeButton(), keysBtn);
    shortcut('/', 'Search offerings', () => { const i = document.getElementById('offer-search'); if (i) i.focus(); });
    shortcut('escape', 'Close the price breakdown', () => { if (state.selectedId) { state.selectedId = null; renderOffers(); } }, 'Esc');

    renderSessionBar().then((ok) => { if (ok !== false) start(); });
})();

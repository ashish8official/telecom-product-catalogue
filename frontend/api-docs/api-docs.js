/* Interactive API docs (Swagger UI) for /openapi.json. A separate file, not an inline script, so the
   page works under the server's Content-Security-Policy (script-src 'self'). */
(function () {
    'use strict';

    // India Telecom, the richest demo operator (database/seeds/017_realistic_telecom_seed.sql).
    const DEMO_TENANT = '37000000-0000-4000-a000-000000000000';

    fetch('/api/auth-mode', { headers: { Accept: 'application/json' } })
        .then((res) => (res.ok ? res.json() : {}))
        .catch(() => ({}))
        .then((mode) => {
            // Without sign-in or API keys the tenant header identifies the operator: pre-fill a demo one.
            const tenantHeaderMode = mode.mode === 'demo' || mode.mode === 'open';
            if (mode.readOnly) document.getElementById('demo-note').hidden = false;
            // Signed-in modes (dev, oidc): requests from this page carry the console's session cookie.
            if (mode.signIn) document.getElementById('signin-note').hidden = false;

            const ui = window.SwaggerUIBundle({
                url: '/openapi.json',
                dom_id: '#swagger-ui',
                deepLinking: true,
                docExpansion: 'list',
                defaultModelsExpandDepth: 0,
                displayRequestDuration: true,
                filter: true,
                tryItOutEnabled: tenantHeaderMode,
                onComplete() {
                    if (tenantHeaderMode) ui.preauthorizeApiKey('tenantHeader', DEMO_TENANT);
                },
            });
            window.ui = ui;
        });
})();

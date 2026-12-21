/**
 * Builds a self-contained, shareable release of the catalogue:
 *
 *   npm run build:release
 *
 * Output: release/telecom-product-catalogue-<version>/ and a .zip of it in release/.
 * The release contains compiled JavaScript (no TypeScript toolchain needed), production
 * node_modules, migrations, seed, both UIs, docs and start scripts. The recipient only needs
 * Node.js 20+ and PostgreSQL 14+. No .env, backups or secrets are ever copied.
 */
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const backendDir = path.resolve(__dirname, '..');
const repoDir = path.resolve(backendDir, '..');
const pkg = require(path.join(backendDir, 'package.json'));
const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
let commit = 'unknown';
try {
    commit = execSync('git rev-parse --short HEAD', { cwd: repoDir }).toString().trim();
    // Tracked files changed since that commit: say so, so the name never claims to be exactly it.
    const dirty = execSync('git status --porcelain --untracked-files=no', { cwd: repoDir }).toString().trim();
    if (dirty) commit += '-modified';
} catch {
    /* not a git checkout */
}
const name = `telecom-product-catalogue-${pkg.version}-${stamp}-${commit}`;
const releaseRoot = path.join(repoDir, 'release');
const out = path.join(releaseRoot, name);

const run = (cmd, cwd = backendDir) => execSync(cmd, { cwd, stdio: 'inherit' });
const copy = (from, to, filter) => fs.cpSync(from, to, { recursive: true, filter });
const write = (file, content) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content.replace(/^\n/, ''));
};

console.log(`Building ${name}`);
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

// 1. Compile the backend (tests excluded) straight into the release.
run(`npx tsc -p tsconfig.build.json --outDir "${path.join(out, 'backend')}"`);

// 2. Runtime package.json (same dependencies, node-based scripts) + lockfile, then production deps.
const runtimePkg = {
    name: pkg.name,
    version: pkg.version,
    description: pkg.description,
    private: true,
    main: 'server.js',
    engines: { node: '>=20' },
    scripts: {
        start: 'node server.js',
        'db:migrate': 'node scripts/db.js migrate',
        'db:rollback': 'node scripts/db.js rollback',
        'db:status': 'node scripts/db.js status',
        'db:baseline': 'node scripts/db.js baseline',
        'db:seed': 'node scripts/db.js seed',
        smoke: 'node scripts/smoke.js',
    },
    dependencies: pkg.dependencies,
    devDependencies: pkg.devDependencies,
};
write(path.join(out, 'backend', 'package.json'), JSON.stringify(runtimePkg, null, 2) + '\n');
fs.copyFileSync(path.join(backendDir, 'package-lock.json'), path.join(out, 'backend', 'package-lock.json'));
fs.copyFileSync(path.join(backendDir, '.env.example'), path.join(out, 'backend', '.env.example'));
fs.rmSync(path.join(out, 'backend', 'scripts', 'build-release.js'), { force: true });
run('npm ci --omit=dev --no-audit --no-fund --ignore-scripts', path.join(out, 'backend'));

// 3. Database, UIs, docs. Never local backups.
copy(path.join(repoDir, 'database'), path.join(out, 'database'), (src) => !src.includes(`${path.sep}backups`));
copy(path.join(repoDir, 'frontend'), path.join(out, 'frontend'));
copy(path.join(repoDir, 'docs'), path.join(out, 'docs'));
fs.copyFileSync(path.join(repoDir, 'README.md'), path.join(out, 'README-DEVELOPERS.md'));
fs.copyFileSync(path.join(repoDir, 'LICENSE'), path.join(out, 'LICENSE'));

// 4. Recipient-facing instructions and launchers.
write(
    path.join(out, 'START-HERE.md'),
    `
# Telecom Product Catalogue: ready-to-run build

Build ${name}

You need **Node.js 20 or newer** and **PostgreSQL 14 or newer**. Nothing else needs installing:
the code is compiled and its libraries are included.

## 1. Configure the database connection

Copy \`backend/.env.example\` to \`backend/.env\`, then set \`PGHOST\`, \`PGPORT\`, \`PGUSER\`,
\`PGPASSWORD\`, \`PGDATABASE\` and \`PORT\` (for example 3000).

## 2. Start it

- **Windows:** double-click \`start.cmd\`
- **macOS / Linux:** run \`./start.sh\`

The first start creates the tables. To load the demo data (two sample telecom operators), run
the same launcher with \`seed\`: \`start.cmd seed\` or \`./start.sh seed\`.

## 3. Open it

- Admin console: http://localhost:3000/admin/
- Catalogue viewer (what a CRM sees over TMF620): http://localhost:3000/viewer/
- TMF620 API: http://localhost:3000/productCatalogManagement/v5/productOffering

- Interactive API docs: http://localhost:3000/docs/

Out of the box (development, \`AUTH_MODE=dev\`) you sign in as one of the demo people the seed creates.
Before exposing it to anyone else, set \`AUTH_MODE\` and \`API_KEYS\` in \`backend/.env\`
(see the comments in \`.env.example\` and \`docs/configuration.md\`).

## More

- \`README-DEVELOPERS.md\`: features, commands and API examples
- \`docs/\`: architecture, domain model, pricing, TMF620 mapping
- \`LICENSE\`: proprietary. Shared for evaluation only; no use, copying or redistribution without written permission
`
);

write(
    path.join(out, 'start.cmd'),
    `
@echo off
setlocal
cd /d "%~dp0backend"
where node >nul 2>nul || (echo Node.js 20+ is required: https://nodejs.org & pause & exit /b 1)
if not exist .env (
  copy .env.example .env >nul
  echo Created backend\\.env from the example. Edit the database settings in it, then run start.cmd again.
  notepad .env
  exit /b 1
)
call npm run -s db:migrate || (pause & exit /b 1)
if /i "%~1"=="seed" call npm run -s db:seed || (pause & exit /b 1)
call npm start
`.replace(/\n/g, '\r\n')
);

write(
    path.join(out, 'start.sh'),
    `
#!/usr/bin/env sh
set -e
cd "$(dirname "$0")/backend"
command -v node >/dev/null 2>&1 || { echo "Node.js 20+ is required: https://nodejs.org"; exit 1; }
if [ ! -f .env ]; then
  cp .env.example .env
  echo "Created backend/.env from the example. Edit the database settings in it, then run ./start.sh again."
  exit 1
fi
npm run -s db:migrate
if [ "$1" = "seed" ]; then npm run -s db:seed; fi
exec npm start
`
);
fs.chmodSync(path.join(out, 'start.sh'), 0o755);

// 5. Safety: nothing secret may leave.
const forbidden = [];
const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            if (entry.name !== 'node_modules') walk(p);
        } else if (entry.name === '.env' || /\.dump$/.test(entry.name)) forbidden.push(p);
    }
};
walk(out);
if (forbidden.length) throw new Error(`Refusing to package secrets/backups: ${forbidden.join(', ')}`);

// 6. Zip.
const zip = path.join(releaseRoot, `${name}.zip`);
fs.rmSync(zip, { force: true });
if (process.platform === 'win32') {
    run(`powershell -NoProfile -Command "Compress-Archive -Path '${out}' -DestinationPath '${zip}' -CompressionLevel Optimal"`, releaseRoot);
} else {
    run(`zip -qr "${zip}" "${name}"`, releaseRoot);
}
const mb = (fs.statSync(zip).size / 1024 / 1024).toFixed(1);
console.log(`\nRelease ready: ${zip} (${mb} MB)`);

/**
 * The Hindi dictionary (frontend/shared/i18n-hi.js) must cover every interface text the two web apps
 * show. Texts are found the same way the apps use them: t('…') calls in the JavaScript, and elements
 * marked data-i18n / data-i18n-label in the HTML. A text added without its Hindi version fails here.
 */
import fs from 'fs';
import path from 'path';
import vm from 'vm';

const frontend = path.resolve(__dirname, '../../../frontend');
const read = (rel: string) => fs.readFileSync(path.join(frontend, rel), 'utf8');

type Dictionary = { messages: Record<string, string>; patterns: [RegExp, string | ((...m: string[]) => string)][] };

function loadHindi(): Dictionary {
    const sandbox: { window: { CatalogueTranslations?: Record<string, Dictionary> } } = { window: {} };
    vm.runInNewContext(read('shared/i18n-hi.js'), sandbox);
    return sandbox.window.CatalogueTranslations!.hi;
}

function interfaceTexts(): Map<string, string> {
    const keys = new Map<string, string>();
    for (const file of ['shared/lib.js', 'catalogue-admin/app.js', 'catalogue-viewer/app.js']) {
        // t('…') or t("…"), possibly on the next line: Prettier wraps long calls, and uses double quotes for
        // a text that contains an apostrophe.
        for (const m of read(file).matchAll(/(?<![\w.$])t\(\s*(?:'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)")/g)) {
            const key = (m[1] ?? m[2]).replace(/\\'/g, "'").replace(/\\"/g, '"').replace(/\\n/g, '\n').replace(/\\\\/g, '\\');
            if (!keys.has(key)) keys.set(key, file);
        }
    }
    for (const file of ['catalogue-admin/index.html', 'catalogue-viewer/index.html']) {
        const html = read(file);
        for (const m of html.matchAll(/<[^>]*\bdata-i18n(?=[\s>])[^>]*>([^<]+)</g)) keys.set(m[1].trim().replace(/&amp;/g, '&'), file);
        for (const m of html.matchAll(/aria-label="([^"]+)"[^>]*data-i18n-label/g)) keys.set(m[1], file);
        keys.set(html.match(/<title>([^<]+)<\/title>/)![1], file);
    }
    return keys;
}

const placeholders = (s: string) => new Set(s.match(/\{\d+\}/g) ?? []);

describe('Hindi interface text', () => {
    const hi = loadHindi();
    const texts = interfaceTexts();

    it('finds the interface texts', () => {
        expect(texts.size).toBeGreaterThan(500);
    });

    it('has a Hindi version of every interface text', () => {
        const missing = [...texts].filter(([key]) => !(key in hi.messages)).map(([key, file]) => `${file}: ${key}`);
        expect(missing).toEqual([]);
    });

    it('never uses a placeholder the English text does not provide', () => {
        const bad = Object.entries(hi.messages)
            .filter(([en, h]) => [...placeholders(h)].some((p) => !placeholders(en).has(p)))
            .map(([en]) => en);
        expect(bad).toEqual([]);
    });

    it('has no empty translations', () => {
        expect(
            Object.entries(hi.messages)
                .filter(([, h]) => !h.trim())
                .map(([en]) => en)
        ).toEqual([]);
    });

    it('only keeps entries that the apps or the server actually use', () => {
        // Entries the apps do not use must be messages the server really sends, word for word.
        const server = ['http', 'auth', 'services', 'api', 'db', 'app.ts']
            .flatMap((p) => {
                const full = path.resolve(__dirname, '../..', p);
                return fs.statSync(full).isDirectory()
                    ? fs
                          .readdirSync(full, { recursive: true })
                          .map(String)
                          .filter((f) => f.endsWith('.ts'))
                          .map((f) => path.join(full, f))
                    : [full];
            })
            .map((f) => fs.readFileSync(f, 'utf8'))
            .join('\n');
        const stale = Object.keys(hi.messages).filter((en) => !texts.has(en) && !server.includes(en));
        expect(stale).toEqual([]);
    });

    it('translates server messages that carry names or values', () => {
        const translate = (msg: string) => {
            for (const [pattern, replacement] of hi.patterns) {
                if (pattern.test(msg)) return msg.replace(pattern, replacement as string);
            }
            return msg;
        };
        expect(translate('You do not have permission to edit prices in this operator')).toBe('इस ऑपरेटर में आपको मूल्य संपादित करने की अनुमति नहीं है');
        expect(translate('You changed version 2026.Nov, so someone else must approve it')).toContain('2026.Nov');
        expect(translate('Catalogue version v2 is RELEASED; only DRAFT versions can be edited')).toContain('जारी');
        expect(translate('Something nobody translated')).toBe('Something nobody translated');
    });
});

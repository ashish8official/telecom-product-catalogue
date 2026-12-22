import Ajv, { ValidateFunction } from 'ajv';
import { unprocessable } from '../http/errors';

// allErrors stays off: rules and schemas come from API callers, and collecting every error
// makes Ajv walk the whole input, so a large or deeply nested rule could exhaust the server
// (CodeQL js/resource-exhaustion-from-deep-object-traversal). Validation stops at the first error.
const ajv = new Ajv({ allErrors: false, strict: false });
const cache = new Map<string, ValidateFunction>();

/**
 * Schemas come from API callers (policy.manage) and every operator shares this process, so a schema
 * must not be able to make validation slow. Regex keywords are refused: Ajv runs them as backtracking
 * JavaScript regexes, and a pattern such as ^(a+)+$ takes time that doubles with each character of the
 * rule being checked, blocking the server for everyone (security audit S-01). Size and nesting are capped.
 */
export const POLICY_SCHEMA_LIMITS = { maxBytes: 64 * 1024, maxDepth: 32 } as const;
const REGEX_KEYWORDS = new Set(['pattern', 'patternProperties']);
/** Keywords whose value maps names to sub-schemas: the names are data, the values are schemas. */
const SCHEMA_MAPS = new Set(['properties', 'definitions', '$defs', 'dependentSchemas', 'dependencies']);
/** Keywords whose value is data, never a schema. */
const DATA_KEYWORDS = new Set(['enum', 'const', 'default', 'examples', 'title', 'description', '$comment', 'required']);

/** Throws a 422 when a policy schema uses a regex keyword, nests too deeply or is too large. */
export function assertSafePolicySchema(schemaJson: unknown): void {
    const stack: Array<{ node: unknown; depth: number; path: string }> = [{ node: schemaJson, depth: 0, path: '' }];
    while (stack.length) {
        const { node, depth, path } = stack.pop()!;
        if (node === null || typeof node !== 'object') continue;
        if (depth > POLICY_SCHEMA_LIMITS.maxDepth) throw unprocessable(`Policy schema nests more than ${POLICY_SCHEMA_LIMITS.maxDepth} levels deep`);
        if (Array.isArray(node)) {
            node.forEach((item, i) => stack.push({ node: item, depth: depth + 1, path: `${path}/${i}` }));
            continue;
        }
        for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
            const at = `${path}/${key}`;
            if (REGEX_KEYWORDS.has(key)) {
                throw unprocessable(
                    `Policy schemas may not use "${key}" (at ${at}): regular expressions could make validation hang. Use enum, const or a length limit instead.`
                );
            }
            if (DATA_KEYWORDS.has(key)) continue;
            if (SCHEMA_MAPS.has(key) && value && typeof value === 'object' && !Array.isArray(value)) {
                for (const [name, sub] of Object.entries(value as Record<string, unknown>)) stack.push({ node: sub, depth: depth + 2, path: `${at}/${name}` });
                continue;
            }
            stack.push({ node: value, depth: depth + 1, path: at });
        }
    }
    if (Buffer.byteLength(JSON.stringify(schemaJson) ?? '') > POLICY_SCHEMA_LIMITS.maxBytes) {
        throw unprocessable(`Policy schema is larger than ${POLICY_SCHEMA_LIMITS.maxBytes / 1024} KB`);
    }
}

/** Compiles a policy_schema.schema_json, rejecting anything that is not a valid JSON Schema. */
export function compilePolicySchema(schemaJson: unknown): ValidateFunction {
    // Before anything walks or serialises it, and also for schemas stored before this check existed.
    assertSafePolicySchema(schemaJson);
    const key = JSON.stringify(schemaJson);
    const cached = cache.get(key);
    if (cached) return cached;
    try {
        const validate = ajv.compile(schemaJson as object);
        if (cache.size > 500) cache.clear();
        cache.set(key, validate);
        return validate;
    } catch (err: any) {
        throw unprocessable(`Policy schema is not a valid JSON Schema: ${err.message}`);
    }
}

/**
 * Policy JSON is never accepted without validation against its policy_schema record (AGENTS.md).
 * Throws a 422 AppError describing the first violation found.
 */
export function validatePolicyRule(ruleJson: unknown, schemaJson: unknown): void {
    const validate = compilePolicySchema(schemaJson);
    if (!validate(ruleJson)) {
        throw unprocessable(`Policy rule validation failed: ${ajv.errorsText(validate.errors)}`, validate.errors);
    }
}

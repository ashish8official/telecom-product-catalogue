// Every test process talks to the isolated test database, never the configured one.
process.env.NODE_ENV = 'test';
delete process.env.API_KEYS;
// Most suites call the API with only the x-tenant-id header. Suites that test another mode set it and
// put 'open' back afterwards (deleting it would fall back to the dev default).
process.env.AUTH_MODE = 'open';
// One test process sends far more requests per minute than any real client, all from one address:
// rate limits are off here, and tests/integration/ratelimit.test.ts turns them on for itself.
process.env.RATE_LIMIT_PER_MINUTE = '0';
process.env.RATE_LIMIT_QUOTE_PER_MINUTE = '0';
process.env.RATE_LIMIT_SIGNIN_PER_MINUTE = '0';

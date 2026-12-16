// Every test process talks to the isolated test database, never the configured one.
process.env.NODE_ENV = 'test';
delete process.env.API_KEYS;
// Most suites call the API with only the x-tenant-id header. Suites that test another mode set it and
// put 'open' back afterwards (deleting it would fall back to the dev default).
process.env.AUTH_MODE = 'open';

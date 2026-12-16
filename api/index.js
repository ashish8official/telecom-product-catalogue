/**
 * Vercel entry point. The whole catalogue (TMF APIs, quote API, admin console, viewer and the API
 * docs at /docs/) runs as this one serverless function: vercel.json sends every path here, and the
 * build compiles backend/ to backend/dist. Not used anywhere else; locally run `npm start` in backend/.
 * Setup: docs/deploy-vercel.md.
 */
require('../backend/dist/startup').logStartup();
module.exports = require('../backend/dist/app').app;

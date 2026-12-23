// Canonical PM2 configuration lives in deploy/ecosystem.config.cjs.
// This file only delegates so `pm2 start ecosystem.config.cjs` from the repo root keeps working.
module.exports = require("./deploy/ecosystem.config.cjs");

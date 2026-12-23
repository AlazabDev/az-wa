const path = require("node:path");

const APP_DIR = path.resolve(__dirname, "..");

module.exports = {
  apps: [
    {
      name: "azwa-app",
      cwd: APP_DIR,
      script: ".output/server/index.mjs",
      instances: 1,
      exec_mode: "fork",
      node_args: "--env-file=/etc/az-wa/az-wa.env",
      env: {
        NODE_ENV: "production",
        HOST: "127.0.0.1",
        PORT: 8085,
      },
      max_memory_restart: "1G",
      restart_delay: 3000,
      exp_backoff_restart_delay: 200,
      max_restarts: 15,
      min_uptime: "30s",
      autorestart: true,
      watch: false,
      kill_timeout: 10000,
      listen_timeout: 10000,
      wait_ready: false,
      merge_logs: true,
      time: true,
    },
  ],
};

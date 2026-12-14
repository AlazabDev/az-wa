# Runtime settings — Supabase is the single source

The app reads configuration from Supabase, not from the server's environment.
Plain values live in `public.system_settings` (key `config.<NAME>`); secrets live in
**Supabase Vault** and are decrypted server-side only. Values are cached for 60 s; if
Supabase is briefly unreachable the last known values keep being served.

## Stays local (cannot be stored in the system it unlocks)
`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_PUBLISHABLE_KEY` and the browser
copies `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `VITE_SUPABASE_PROJECT_ID`
in `/etc/az-wa/az-wa.env`, plus `NODE_ENV/HOST/PORT`.

## Lives in Supabase
| Setting | Type | Default | Used by |
|---|---|---|---|
| `NEXTCLOUD_URL` | plain | — (required) | media storage |
| `NEXTCLOUD_USER` | plain | — (required) | media storage |
| `NEXTCLOUD_APP_PASSWORD` | **secret** | — (required) | media storage |
| `NEXTCLOUD_BASE_FOLDER` | plain | `AzWA/media` | media storage |
| `AZWA_CRON_SECRET` | **secret** | — (required) | `/api/public/jobs/*` auth |
| `AZWA_CRON_SECRET_PREVIOUS` | **secret** | — | secret rotation window |
| `META_GRAPH_VERSION` | plain | `v26.0` | Graph API calls |
| `META_WEBHOOK_PUBLIC_URL` | plain | `https://wa.alazab.com/webhooks/meta/whatsapp` | Meta App page |
| `PUBLIC_APP_URL` | plain | `https://wa.alazab.com` | public file links |
| `LOCAL_STORAGE_DIR` | plain | `./storage/media` | legacy local files |
| `LOVABLE_API_KEY` | **secret** | — | AI sync diagnosis (optional) |

Meta tokens, App Secret and Verify Token were already in Vault (Meta App page). They are
**no longer read from the environment** (`META_SYSTEM_USER_TOKEN`, `META_APP_ID`,
`META_APP_SECRET`, `META_WEBHOOK_VERIFY_TOKEN` can be deleted from the env file).

## How the scripts reach Supabase
`scripts/*.mjs` need no `source`: they take `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` from the
process environment if set, otherwise read **only those two keys** from `/etc/az-wa/az-wa.env`
(override the path with `AZWA_ENV_FILE`). Nothing else in that file is loaded into your shell.
(`deploy.sh` still sources the file because the build bakes in the `VITE_SUPABASE_*` values.)

## First-time load (run on the server)
```bash
cd /opt/apps/az-wa
node scripts/push-env-to-supabase.mjs            # dry run: lists what would move, prints no values
node scripts/push-env-to-supabase.mjs --apply    # stores plain values + encrypts secrets in Vault
node scripts/check-runtime-settings.mjs          # confirms the required keys exist (names only)
```
Then remove the moved keys from `/etc/az-wa/az-wa.env` (keep a backup first) and reload:
`pm2 reload azwa-app --update-env`. `deploy.sh` runs `check-runtime-settings.mjs` and refuses to
deploy when a required setting is missing.

## Changing a value later
In the Supabase SQL editor (service role / postgres), values never pass through the app:
```sql
select public.backend_set_runtime_setting('META_GRAPH_VERSION', 'v26.0', false);
select public.backend_set_runtime_setting('NEXTCLOUD_APP_PASSWORD', '<new app password>', true);
select * from public.backend_runtime_setting_status();   -- names + is_secret + updated_at, never values
```
A change is picked up within 60 s without a restart. Delete the SQL snippet afterwards if it
contains a secret (the editor stores snippet history).

## Security properties
- The three `backend_*_runtime_setting*` functions are executable by `service_role` only
  (revoked from `anon` and `authenticated`); `system_settings` has deny-all RLS for clients.
- Secrets are stored encrypted in Vault; the status function never returns values.
- `scripts/runtime-config-contract.test.mjs` fails the build if application code reads
  `process.env` anywhere except the Supabase bootstrap files.

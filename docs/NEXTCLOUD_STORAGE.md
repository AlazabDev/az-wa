# Nextcloud media storage (replaces MinIO)

WhatsApp media is pulled from Meta, uploaded to Nextcloud over WebDAV, and served to
browsers through AzWA's own tokenised link `/api/public/files/<token>` (streamed, Range
supported). Nextcloud credentials never reach the browser.

## 1. Nextcloud side (https://alazab.cloud)
1. Create a dedicated user (e.g. `azwa-bot`) — do not reuse an admin account.
2. As that user: Settings → Security → *Devices & sessions* → create an **App password**.
3. Optional: set a quota for the user. Files land in `AzWA/media/<year>/<month>/<type>/<id>.<ext>`.

## 2. Settings (stored in Supabase — not in the server env file)
`NEXTCLOUD_URL`, `NEXTCLOUD_USER`, `NEXTCLOUD_APP_PASSWORD` (secret, kept in Vault) and the
optional `NEXTCLOUD_BASE_FOLDER` (default `AzWA/media`). Load them with
`node scripts/push-env-to-supabase.mjs --apply` or `backend_set_runtime_setting(...)`;
see [RUNTIME_SETTINGS.md](RUNTIME_SETTINGS.md). `MINIO_*` variables are not read by the Node app.

## 3. Deploy, then verify
`./deploy/deploy.sh`, then open **Webhooks → Nextcloud Storage → Test connection**
(expects "HTTP 207 · authenticated").

## 4. Move existing files (627 rows on local disk)
```
set -a; source /etc/az-wa/az-wa.env; set +a      # only the Supabase variables are needed
node scripts/migrate-local-to-nextcloud.mjs                  # dry run, changes nothing
node scripts/migrate-local-to-nextcloud.mjs --apply --limit 5
node scripts/migrate-local-to-nextcloud.mjs --apply
```
Each file is uploaded, read back and size/sha256-verified before its row is switched to
`nextcloud`. Local files are never deleted by the script; delete `storage/media` yourself
only after you have checked the files open from the Files page.

# Nextcloud media storage (replaces MinIO)

WhatsApp media is pulled from Meta, uploaded to Nextcloud over WebDAV, and served to
browsers through AzWA's own tokenised link `/api/public/files/<token>` (streamed, Range
supported). Nextcloud credentials never reach the browser.

## 1. Nextcloud side (https://alazab.cloud)
1. Create a dedicated user (e.g. `azwa-bot`) — do not reuse an admin account.
2. As that user: Settings → Security → *Devices & sessions* → create an **App password**.
3. Optional: set a quota for the user. Files land in `AzWA/media/<year>/<month>/<type>/<id>.<ext>`.

## 2. Server env (`/etc/az-wa/az-wa.env`, mode 600)
```
NEXTCLOUD_URL=https://alazab.cloud
NEXTCLOUD_USER=azwa-bot
NEXTCLOUD_APP_PASSWORD=<app password>
NEXTCLOUD_BASE_FOLDER=AzWA/media
```
`MINIO_*` variables are no longer read by the Node app (legacy Supabase Edge Functions
under `supabase/functions/` still reference them; they are not part of production).

## 3. Deploy, then verify
`./deploy/deploy.sh`, then open **Webhooks → Nextcloud Storage → Test connection**
(expects "HTTP 207 · authenticated").

## 4. Move existing files (627 rows on local disk)
```
set -a; source /etc/az-wa/az-wa.env; set +a
node scripts/migrate-local-to-nextcloud.mjs                  # dry run, changes nothing
node scripts/migrate-local-to-nextcloud.mjs --apply --limit 5
node scripts/migrate-local-to-nextcloud.mjs --apply
```
Each file is uploaded, read back and size/sha256-verified before its row is switched to
`nextcloud`. Local files are never deleted by the script; delete `storage/media` yourself
only after you have checked the files open from the Files page.

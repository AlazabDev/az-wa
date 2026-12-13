#!/usr/bin/env bash
# Local-only bootstrap for the organization-scoped AzWA runtime.
# Never use this workdir to link, push or repair the production database.
set -Eeuo pipefail
ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)"
SOURCE="$ROOT/supabase/migrations"
DEST="${1:-$ROOT/.azwa-local-runtime}"
[[ ! -e "$DEST" && ! -L "$DEST" ]] || { echo "Refusing to overwrite existing workdir: $DEST" >&2; exit 1; }
python3 - "$SOURCE" "$DEST" <<'PY'
import pathlib, sys, shutil
src, dest = map(pathlib.Path, sys.argv[1:])
# Explicit allowlist: the canonical core, its extensions, and reviewed compatibility patches.
names = [
    "20260904000100_azwa_core_identity_meta.sql",
    "20260904000200_azwa_security_fk_indexes.sql",
    "20260904000300_azwa_meta_inventory_seed.sql",
    "20260904000400_azwa_complete_messaging_runtime.sql",
    "20260906000100_media_manage_permission.sql",
    "20260906000200_automation_rule_management.sql",
    "20260922000100_webhook_audit_and_minio_config.sql",
    "20260923000100_restore_whatsapp_account_schema.sql",
    "20261016011918_941237c9-eb30-44a7-82d0-1187ed406a26.sql",
    "20261104021758_d25a5c74-54bc-48d8-98f6-1ebc5b8b1b29.sql",
    "20261104021806_f081d312-9320-4bcf-9928-04efe3ae620b.sql",
]
patches = {
    names[0]: ("pg_catalog.coalesce(", "coalesce("),
    names[8]: ("EXECUTE FUNCTION public.update_updated_at_column()", "EXECUTE FUNCTION public.azwa_set_updated_at()"),
}
staged = {}
for name in names:
    sql = (src / name).read_text(encoding="utf-8")
    if name in patches:
        old, new = patches[name]
        if old not in sql:
            raise SystemExit(f"Expected SQL patch anchor missing: {name}")
        sql = sql.replace(old, new)
    staged[name] = sql
# Never copy linked-project cache, production credentials, or unknown local migrations.
dest.mkdir(mode=0o700, parents=False, exist_ok=False)
try:
    target = dest / "supabase" / "migrations"
    target.mkdir(parents=True)
    (dest / "supabase" / "config.toml").write_text('project_id = "azwa-local-runtime"\n[db]\nmajor_version = 17\n', encoding="utf-8")
    for name, sql in staged.items():
        (target / name).write_text(sql, encoding="utf-8")
    excluded = sorted(p.name for p in src.glob("*.sql") if p.name not in staged)
    (dest / "excluded-migrations.txt").write_text("\n".join(excluded) + "\n", encoding="utf-8")
    print(f"Prepared {len(staged)} reviewed migrations in {dest}")
    print(f"Excluded {len(excluded)} legacy or unreviewed migrations; originals unchanged.")
    print("Inspect excluded-migrations.txt before treating this as production parity.")
except Exception:
    shutil.rmtree(dest)
    raise
PY
echo "Local-only command: supabase start --workdir $DEST"

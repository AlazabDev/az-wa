# Local runtime bootstrap (candidate)

The historical migration directory contains four conflicting definitions of
contacts, conversations and messages. Do not replay all four into a fresh
database or change the linked production migration ledger.

Run on an isolated development host (Docker ports must not be publicly exposed):
```sh
bash scripts/prepare-local-runtime.sh
supabase start --workdir .azwa-local-runtime
```

The script stages an explicit allowlist of the organization-scoped September
baseline and reviewed follow-ups. It does not edit historical migrations,
copy the linked .temp cache, or touch production. The October compatibility
migration uses the timestamp trigger supplied by the September restore patch;
the staged core fixes the invalid schema qualification of COALESCE.

This is a candidate clean bootstrap, not a production migration or proof of
schema parity. Review excluded-migrations.txt, especially any unpublished
December SQL, before adoption. The historical CI verify-schema.sql asserts
the older 001-059 schema and is not the current runtime acceptance contract.
Use supabase/sql/production_preflight.sql against the isolated local database
and verify each blocker result is empty. Test authentication, RLS and RPCs
before deploying. Do not use db push, link, or migration repair in this workdir.

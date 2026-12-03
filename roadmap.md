# Targeted Security Fixes

- [ ] Resolve only the 31 security findings selected in the December 3 request; leave all other findings untouched.
- [ ] Confirm allowed external image hosts and webhook destination policy before restricting URL-based behavior.
- [x] Fix write-field allowlists, privileged finance-worker control, Magicplan access, and media-link exposure among the selected findings.
- [x] Run targeted regression checks and update only selected findings that are actually resolved.
- [ ] Resolve the earlier URL-target findings after destination requirements are confirmed.
- [ ] Confirm whether private/internal webhook destinations are required and which image hosts are trusted.
- [x] Run targeted regression checks and mark only the 23 resolved findings in the scanner.
- [x] Protect selected message, worker, media, and staff operations with trusted internal credentials or scoped user permissions.
- [x] Remove selected personal-data logs, constrain Daftra update fields, validate selected record ownership, and bound WhatsApp archive types and sizes.
- [ ] Restrict webhook challenge/dispatch and image-analysis URL destinations after the user's allowed-host requirements are confirmed.
- [x] Add regression checks, run relevant tests and build checks, then update only the requested security findings.

# Runtime Recovery

- [x] Redirect missing Supabase sessions to sign-in while preserving retry behavior for service failures.
- [x] Recheck protected routing on sign-in, sign-out, and user updates; preserve sessions when post-login verification is temporarily unavailable.
- [x] Verify the unauthenticated route flow and run the relevant checks.
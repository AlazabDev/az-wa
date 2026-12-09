import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('both legacy WhatsApp Edge receivers call the shared fail-closed verifier', () => {
  for (const p of ['supabase/functions/wa_webhook_inbound/index.ts', 'supabase/functions/whatsapp_webhook/index.ts']) {
    const source = read(p);
    assert.match(source, /import \{ verifyMetaSignature \} from ['"]\.\.\/_shared\/meta-signature\.mjs['"]/);
    assert.match(source, /await verifyMetaSignature\(/);
    assert.doesNotMatch(source, /signature verification skipped|skip if no secret configured|if \(!appSecret \|\| !signature\) return true/);
  }
});

test('verification challenge requires a configured nonempty token in both Edge receivers', () => {
  for (const p of ['supabase/functions/wa_webhook_inbound/index.ts', 'supabase/functions/whatsapp_webhook/index.ts']) {
    const source = read(p);
    assert.match(source, /if \(verifyToken && mode === 'subscribe'|if \(verifyToken && mode === "subscribe"|if \(!verifyToken\)/);
  }
});

test('status updates are constrained to tenants owning the receiving phone number', () => {
  const receiver = read('supabase/functions/whatsapp_webhook/index.ts');
  const inbound = read('supabase/functions/wa_webhook_inbound/index.ts');
  assert.match(receiver, /handleStatus\(supabase, status, tenantIds\)/);
  assert.match(receiver, /\.in\("tenant_id", tenantIds\)/);
  assert.match(inbound, /\.in\("tenant_id", waNumbers\.map\(/);
});

test('primary WhatsApp receiver fails closed on missing app secret', () => {
  const source = read('supabase/functions/wa-webhook/index.ts');
  assert.match(source, /if \(!APP_SECRET\) return new Response\([^\n]+503/);
  assert.match(source, /if \(!APP_SECRET \|\| !signature\?\.startsWith\("sha256="\)\) return false/);
});

test('CI invokes security tests and source secret scan', () => {
  const workflow = read('.github/workflows/quality-gate.yml');
  assert.match(workflow, /meta-signature\.test\.mjs/);
  assert.match(workflow, /security-contract\.test\.mjs/);
  assert.match(workflow, /node scripts\/security-scan\.mjs/);
});

test('deployment cannot apply historical migrations', () => {
  const deploy = read('deploy/deploy.sh');
  assert.match(deploy, /--apply-migrations\|--migrate\) echo "BLOCKED:/);
  assert.doesNotMatch(deploy, /supabase db push/);
});

test('privileged message, vision, media, and worker handlers require the internal service credential', () => {
  for (const path of [
    'supabase/functions/chatbot_engine/index.ts',
    'supabase/functions/ai_auto_reply/index.ts',
    'supabase/functions/ai_vision/index.ts',
    'supabase/functions/seafile_upload/index.ts',
    'supabase/functions/worker_dispatch/index.ts',
  ]) {
    const source = read(path);
    assert.match(source, /isTrustedServiceRequest\(req\)/, path);
    assert.match(source, /Unauthorized/, path);
  }
});

test('direct WhatsApp sending is limited to previously saved contacts', () => {
  const broadcast = read('supabase/functions/broadcast_send/index.ts');
  assert.match(broadcast, /getAuthenticatedUser\(req\)/);
  assert.match(broadcast, /hasTenantRole\(user\.userId, tenantId, \["admin"\]\)/);
  assert.match(broadcast, /sender\.phone_number_id !== phoneNumberId/);

  const sender = read('supabase/functions/wa-send/index.ts');
  assert.match(sender, /if \(!existingContact\)/);
  assert.match(sender, /Recipient must be saved as a contact before sending/);
  assert.doesNotMatch(sender, /Only tenant administrators may send to a new recipient/);
  assert.doesNotMatch(sender, /\.from\("contacts"\)\s*\.insert/);
});

test('image analysis accepts uploaded content only and validates saved webhook destinations', () => {
  const image = read('supabase/functions/ai_image_analyze/index.ts');
  assert.match(image, /getAuthenticatedUser\(req\)/);
  assert.match(image, /hasOrganizationPermission\(user, organizationId, requiredPermission\)/);
  assert.match(image, /image_url !== undefined && image_url !== null/);
  assert.match(image, /Only uploaded image content is accepted/);
  assert.doesNotMatch(image, /assertPublicWebhookUrl\(image_url\)/);
  assert.doesNotMatch(image, /fetch\(image_url/);
  assert.match(image, /\.eq\("organization_id", organizationId\)/);

  const upload = read('supabase/functions/seafile_upload/index.ts');
  assert.match(upload, /assertPublicWebhookUrl\(String\(file_url\)\)/);
  assert.match(upload, /fetch\(String\(file_url\), \{ redirect: "error" \}\)/);

  const webhookAdmin = read('supabase/functions/webhooks_manage/index.ts');
  assert.match(webhookAdmin, /assertPublicWebhookUrl\(ep\.url\)/);
  assert.match(webhookAdmin, /redirect: "error"/);

  const metaWebhook = read('src/lib/meta/webhook-admin.functions.ts');
  assert.match(metaWebhook, /META_WEBHOOK_CALLBACK_URL/);
  assert.match(metaWebhook, /data\.url\.trim\(\) !== META_WEBHOOK_CALLBACK_URL/);
  assert.match(metaWebhook, /endpoint\.url\.trim\(\) !== META_WEBHOOK_CALLBACK_URL/);
  assert.match(metaWebhook, /redirect: "manual"/);
});

test('webhook destinations are checked before saving and sending queued events', () => {
  const webhookAdmin = read('supabase/functions/webhooks_manage/index.ts');
  assert.match(webhookAdmin, /case "create"[\s\S]*?assertPublicWebhookUrl\(url\)/);
  assert.match(webhookAdmin, /case "update"[\s\S]*?assertPublicWebhookUrl\(url\)/);

  const worker = read('supabase/functions/worker_dispatch/index.ts');
  assert.match(worker, /assertPublicWebhookUrl\(ep\.url\)/);
  assert.match(worker, /fetch\(ep\.url, \{[\s\S]*?redirect: "error"/);
});

test('WhatsApp archive filenames and Seafile uploads are bounded', () => {
  const archive = read('supabase/functions/_shared/wa.ts');
  assert.match(archive, /sanitizeWhatsAppMediaFilename\(opts\.filenameHint\)/);

  const seafile = read('supabase/functions/seafile_upload/index.ts');
  assert.match(seafile, /MAX_WHATSAPP_MEDIA_BYTES/);
  assert.match(seafile, /isSupportedWhatsAppMime/);
  assert.match(seafile, /readMediaResponse\(fileRes\)/);
  assert.match(seafile, /sanitizeWhatsAppMediaFilename\(file_name\)/);
});

test('legacy WhatsApp webhook requires Meta signatures and scopes status updates to its account', () => {
  const webhook = read('supabase/functions/whatsapp-webhook/index.ts');
  assert.match(webhook, /verifyMetaSignature\(/);
  assert.match(webhook, /getMetaAppSecret\(\)/);
  assert.match(webhook, /\.eq\("account_id", account\.id\)/);
  assert.match(webhook, /\.eq\("wa_message_id", s\.id\)/);
});

test('Daftra writes require app permissions and customer search strips filter syntax', () => {
  const daftra = read('supabase/functions/daftra-mcp/index.ts');
  const daftraPermissions = read('supabase/functions/daftra-mcp/permissions.ts');
  assert.match(daftra, /getAuthenticatedUser\(request\)/);
  assert.match(daftra, /hasOrganizationPermission\(user, organizationId, requiresPermission\)/);
  assert.match(daftraPermissions, /users\.manage/);
  assert.match(daftraPermissions, /contacts\.manage/);

  const contacts = read('src/lib/contacts.functions.ts');
  assert.ok(contacts.includes('return code >= 32 && !/[%_*(),\\\\]/.test(ch);'));
  assert.match(contacts, /\.slice\(0, 100\)/);
});

test('customer phone numbers and message text are not written to selected diagnostic logs', () => {
  const chatbot = read('supabase/functions/chatbot_engine/index.ts');
  assert.doesNotMatch(chatbot, /replyText\.substring\(0, 50\)/);
  assert.doesNotMatch(chatbot, /AI reply sent to \$\{fromPhone\}/);

  const broadcast = read('supabase/functions/broadcast_send/index.ts');
  assert.doesNotMatch(broadcast, /Failed to send to \$\{contact\.phone_e164\}/);

  const webhook = read('supabase/functions/whatsapp_webhook/index.ts');
  assert.doesNotMatch(webhook, /from:\$\{fromPhone\}/);
});

test('selected external mutations require an organization administrator', () => {
  const magicplan = read('supabase/functions/magicplan-mcp/index.ts');
  assert.match(magicplan, /const user = await getAuthenticatedUser\(request\)/);
  assert.match(magicplan, /hasOrganizationPermission\(user, organizationId, requiredPermission\)/);
  assert.match(magicplan, /op\.id === "post_workspace_members_invite" \? "users\.manage" : "integrations\.manage"/);
  assert.doesNotMatch(magicplan, /if \(op\.m\.toUpperCase\(\) !== "GET"\)/);
  const magicplanClient = read('supabase/functions/magicplan-mcp/magicplan-client.ts');
  assert.match(magicplanClient, /sanitizeMagicplanProjectBody\(op\.id, args\.body\)/);

  const daftraPermissions = read('supabase/functions/daftra-mcp/permissions.ts');
  assert.match(daftraPermissions, /moduleName\.startsWith\("hr\/employee-asset\/"\).*"users\.manage"/s);
  assert.match(daftraPermissions, /moduleName\.startsWith\("payment-gateways\/"\)/);
  assert.match(daftraPermissions, /moduleName\.startsWith\("multi-entity-request\/"\)/);
  assert.match(daftraPermissions, /moduleName\.startsWith\("work-orders\/"\) && method === "DELETE"/);

  const uberfix = read('supabase/functions/uberfix-mcp/index.ts');
  assert.match(uberfix, /name === "uberfix_cancel"[\s\S]*?hasOrganizationPermission\(user, organizationId, "integrations\.manage"\)/);
});

test('Daftra update bodies reject fields outside each operation schema', () => {
  const products = read('supabase/functions/daftra-mcp/modules/inventory/products.ts');
  assert.match(products, /const PRODUCT_FIELDS = new Set\(/);
  assert.match(products, /Unsupported \$\{label\} field/);
  assert.match(products, /sanitizeProductUpdate\(args\.body\)/);

  const requisitions = read('supabase/functions/daftra-mcp/modules/inventory/requisitions.ts');
  assert.match(requisitions, /const REQUISITION_FIELDS = new Set\(/);
  assert.match(requisitions, /sanitizeRequisitionUpdate\(args\.body\)/);

  const attendance = read('supabase/functions/daftra-mcp/modules/clients/client-attendance-log.ts');
  assert.match(attendance, /new Set\(\["client_id", "added_by", "time"\]\)/);
  assert.match(attendance, /sanitizeAttendanceLog\(args\.body\)/);
});

test('selected finance mutations and global resume controls require elevated access', () => {
  const daftra = read('supabase/functions/daftra-mcp/permissions.ts');
  assert.match(daftra, /PRIVILEGED_WRITE_OPERATION_IDS/);
  assert.match(daftra, /delete_journal_cats_id_format/);
  assert.match(daftra, /delete_journals_id_format/);
  assert.match(daftra, /get_bookings_convert_to_invoice_bookingId/);
  for (const operationId of [
    'post_invoices',
    'post_sales_orders_convert_to_invoice_id_format',
    'delete_credit_notes_id_format',
    'post_categories_update_display_order_type_format',
    'post_invoices_add_bulk_refund_receipts_format',
    'delete_invoice_payments_id_format',
    'put_leave_application_ID',
    'delete_purchase_refunds_id_format',
    'put_designation_id',
    'put_employment_type_id',
    'delete_expenses_id_format',
  ]) {
    assert.ok(daftra.includes(operationId), `Missing elevated access for ${operationId}`);
  }

  const financeWorker = read('supabase/functions/finance-worker/index.ts');
  assert.match(financeWorker, /resume && !isTrustedServiceRequest\(req\)/);
});

test('shared-media download links expire quickly', () => {
  const source = read('supabase/functions/media_signed_url/index.ts');
  assert.match(source, /const expiresIn = 30/);
  assert.doesNotMatch(source, /action === "download" \? 120 : 60/);
});

test('maintenance and number diagnostics are scoped to authorized records', () => {
  const imageAnalysis = read('supabase/functions/ai_image_analyze/index.ts');
  assert.match(imageAnalysis, /maintenanceRequest\.conversation_id !== conversationId/);
  assert.match(imageAnalysis, /maintenanceRequest\.organization_id !== organizationId/);
  assert.match(imageAnalysis, /\.eq\("conversation_id", conversationId\)/);

  const diagnose = read('supabase/functions/diagnose_number/index.ts');
  assert.match(diagnose, /getAuthenticatedUser\(req\)/);
  assert.match(diagnose, /\.eq\("tenant_id", tenant_id\)[\s\S]*?\.eq\("user_id", user\.userId\)/);
  assert.match(diagnose, /\.eq\("phone_number_id", phone_number_id\)/);
});

test('invalid media deletion modes cannot reach hard deletion', () => {
  const source = read('supabase/functions/media_delete/index.ts');
  assert.match(source, /mode !== "soft" && mode !== "hard"/);
  assert.match(source, /mode must be soft or hard/);
});

test('new direct WhatsApp recipients require a matching contact or admin permission', () => {
  const messaging = read('src/lib/meta/messaging.functions.ts');
  assert.match(messaging, /Recipient does not match the selected contact/);
  assert.match(messaging, /p_permission: "users\.manage"/);

  const sender = read('supabase/functions/wa-send/index.ts');
  assert.match(sender, /if \(!existingContact\)/);
});

test('public readiness reports liveness without checking private WhatsApp configuration', () => {
  const source = read('src/routes/readyz.ts');
  assert.match(source, /status: "live"/);
  assert.doesNotMatch(source, /supabaseAdmin|backend_list_webhook_secrets|webhookCredentials|not_ready/);
});

test('chatbot regex matching rejects nested repetition and bounds incoming text', () => {
  const chatbot = read('supabase/functions/chatbot_engine/index.ts');
  assert.match(chatbot, /const MAX_REGEX_LENGTH = 256/);
  assert.match(chatbot, /const MAX_REGEX_INPUT_LENGTH = 4096/);
  assert.match(chatbot, /nextQuantifier !== null && \(group\.hasQuantifier \|\| group\.hasAlternation\)/);
  assert.match(chatbot, /if \(!isSafeRegexPattern\(pattern\)\) break/);
});

test('legacy webhook logging does not write customer payloads to server output', () => {
  const source = read('app.js');
  assert.doesNotMatch(source, /console\.log\(req\.body\)/);
});

test('all selected WhatsApp archive paths enforce a 25 MiB body cap', () => {
  const limits = read('supabase/functions/_shared/media-limits.ts');
  assert.match(limits, /MAX_WHATSAPP_MEDIA_BYTES = 25 \* 1024 \* 1024/);
  assert.match(limits, /totalBytes > MAX_WHATSAPP_MEDIA_BYTES/);
  assert.match(limits, /function isSupportedWhatsAppMime\(mime: unknown\)/);
  assert.match(limits, /SUPPORTED_WHATSAPP_MIME_TYPES\.has/);
  assert.doesNotMatch(limits, /"image\/\*"/);

  for (const path of [
    'supabase/functions/_shared/wa.ts',
    'supabase/functions/media_sync_wa/index.ts',
    'supabase/functions/worker_dispatch/index.ts',
  ]) {
    assert.match(read(path), /readMediaResponse\(/);
  }

  const localStorage = read('src/lib/storage/local.server.ts');
  assert.match(localStorage, /MAX_LOCAL_MEDIA_BYTES = 25 \* 1024 \* 1024/);
  assert.match(localStorage, /size > MAX_LOCAL_MEDIA_BYTES/);
  assert.match(localStorage, /fs\.unlink\(fullPath\)/);
  const nextcloudStorage = read('src/lib/storage/nextcloud.server.ts');
  assert.match(nextcloudStorage, /MAX_NEXTCLOUD_MEDIA_BYTES = 25 \* 1024 \* 1024/);
  assert.match(nextcloudStorage, /size > MAX_NEXTCLOUD_MEDIA_BYTES/);
  assert.match(nextcloudStorage, /bytes\.byteLength > MAX_NEXTCLOUD_MEDIA_BYTES/);
  assert.match(read('src/lib/meta/media.server.ts'), /MAX_NEXTCLOUD_MEDIA_BYTES/);
  assert.match(read('src/lib/meta/media.server.ts'), /hasOwnProperty\.call\(EXTENSIONS, mime\)/);
});

test('media sync batch size is bounded even when callers supply a larger limit', () => {
  const source = read('supabase/functions/media_sync_wa/index.ts');
  assert.match(source, /Math\.min\(requestedLimit, 50\)/);
  assert.match(source, /\.limit\(safeLimit\)/);
});

test('administrator checks use the organization permission RPC, not a missing role column', () => {
  const inbound = read('src/lib/meta/inbound-diagnostic.functions.ts');
  assert.match(inbound, /p_permission: "users\.manage"/);
  assert.doesNotMatch(inbound, /select\("organization_id, role"\)/);

  const template = read('src/lib/meta/template-messaging.functions.ts');
  assert.match(template, /p_permission: "users\.manage"/);
  assert.doesNotMatch(template, /select\("role"\)/);
});

test('Meta webhook challenge generation uses a defined unpredictable value', () => {
  const source = read('src/lib/meta/webhook-admin.functions.ts');
  assert.match(source, /const challenge = randomUUID\(\)/);
  assert.match(source, /target\.searchParams\.set\("hub\.challenge", challenge\)/);
});

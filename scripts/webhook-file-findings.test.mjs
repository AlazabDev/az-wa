import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isTrustedWebhookTestUrl } from '../supabase/functions/_shared/ssrf.ts';
import { validateImageMime, fileMatchesMime } from '../supabase/functions/_shared/file-signatures.ts';
import { readMediaResponse, MAX_WHATSAPP_MEDIA_BYTES } from '../supabase/functions/_shared/media-limits.ts';
import { validateBroadcastBindings, resolveBroadcastText } from '../supabase/functions/_shared/broadcast-bindings.ts';
const read = p => readFileSync(new URL('../'+p, import.meta.url), 'utf8');

test('exact webhook test destination allowlist is deny-by-default', () => {
  const approved = 'https://example.com/callback';
  assert.equal(isTrustedWebhookTestUrl(approved, approved), true);
  for (const url of ['https://example.com/other','https://example.com/callback?token=x','https://attacker.example/callback','https://example.com:444/callback','https://name@example.com/callback','https://example.com/callback#abc','http://example.com/callback'])
    assert.equal(isTrustedWebhookTestUrl(url,approved),false,url);
  assert.equal(isTrustedWebhookTestUrl(approved,undefined),false);
  const app=read('src/lib/meta/webhook-admin.functions.ts');
  const challenge=app.slice(app.indexOf('export const testWebhookChallenge'));
  assert.ok(challenge.indexOf('endpoint.url !== META_WEBHOOK_CALLBACK_URL') < challenge.indexOf('backend_list_webhook_secrets'));
  assert.match(challenge,/new URL\(META_WEBHOOK_CALLBACK_URL\)/);
  assert.doesNotMatch(challenge,/new URL\(String\(endpoint.url\)\)/);
  const legacy=read('supabase/functions/webhooks_manage/index.ts');
  assert.ok(legacy.indexOf('!isTrustedWebhookTestUrl(ep.url')<legacy.indexOf('await fetch(ep.url'));
  assert.match(legacy,/redirect: "error"/);
});

test('image and archive checks reject unsupported/mismatched bytes and bounded reads reject oversize', async () => {
  const png=Uint8Array.from([137,80,78,71,13,10,26,10]);
  assert.equal(validateImageMime(png,'image/png'),'image/png');
  assert.throws(()=>validateImageMime(png,'image/jpeg'),/do not match/);
  assert.throws(()=>validateImageMime(new TextEncoder().encode('<svg />'),'image/svg+xml'),/do not match/);
  assert.equal(fileMatchesMime(new TextEncoder().encode('%PDF-1.4'),'application/pdf'),true);
  assert.equal(fileMatchesMime(new TextEncoder().encode('<html>'),'application/pdf'),false);
  assert.equal(fileMatchesMime(new TextEncoder().encode('anything'),'text/html'),false);
  await assert.rejects(()=>readMediaResponse(new Response('a',{headers:{'content-length':String(MAX_WHATSAPP_MEDIA_BYTES+1)}})),/exceeds/);
  await assert.rejects(()=>readMediaResponse(new Response(new ReadableStream({start(controller){controller.enqueue(new Uint8Array(MAX_WHATSAPP_MEDIA_BYTES));controller.enqueue(new Uint8Array(1));controller.close();}}))),/exceeds/);
  assert.equal((await readMediaResponse(new Response(png))).length,8);
  const finance=read('supabase/functions/finance-ingest/index.ts');
  assert.equal(finance.match(/validateImageMime\(bytes, declaredMime\)/g)?.length,2);
  assert.match(read('supabase/functions/seafile_upload/index.ts'),/!fileMatchesMime\(fileBytes, verifiedMime\)/);
});

test('broadcast parameters can only select server-resolved contact fields', () => {
  const template=text=>[{type:'body',parameters:[{type:'text',text}]}];
  validateBroadcastBindings(template('{{name}}'),{name:'{{contact.name}}'});
  assert.equal(resolveBroadcastText('{{name}}',{display_name:'Test',phone_e164:'+10000000'},{name:'{{contact.name}}'}),'Test');
  assert.throws(()=>validateBroadcastBindings(template('Free text'),{}));
  assert.throws(()=>validateBroadcastBindings(template('{{name}}'),{name:'arbitrary'}));
  assert.throws(()=>validateBroadcastBindings(template('{{contact.metadata}}'),{}));
  assert.throws(()=>validateBroadcastBindings([{type:'header',parameters:[{type:'image',image:{link:'https://example.com'}}]}],{}));
  const broadcast=read('supabase/functions/broadcast_send/index.ts');
  assert.ok(broadcast.indexOf('validateBroadcastBindings(template.components, paramMapping)')<broadcast.indexOf('await fetch('));
  const sender=read('supabase/functions/wa-send/index.ts');
  assert.ok(sender.indexOf('if (!existingContact)')<sender.indexOf('await fetch('));
  assert.doesNotMatch(sender,/!existingContact && member.role/);
  const active=read('src/lib/meta/messaging.functions.ts');
  assert.match(active,/Recipient must be an existing contact in this organization/);
  assert.doesNotMatch(active,/Only organization administrators may message a new recipient/);
});

test('legacy credentials readiness is gated by the organization health permission', () => {
  const source=read('supabase/functions/wa-health/index.ts');
  assert.match(source,/getAuthenticatedUser\(req\)/);
  assert.ok(source.indexOf('hasOrganizationPermission(user, organizationId, "health.read")')<source.indexOf('const envStatus'));
  assert.match(source,/"Cache-Control": "no-store"/);
});

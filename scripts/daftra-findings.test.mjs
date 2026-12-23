import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import catalog from '../supabase/functions/daftra-mcp/catalog.json' with { type: 'json' };
import { callDaftra } from '../supabase/functions/daftra-mcp/daftra-client.ts';

const find = id => {
  const op = catalog.find(o => o.id === id);
  assert.ok(op, id);
  return op;
};
const env = { DAFTRA_BASE_URL: 'https://example.daftra.com', DAFTRA_API_KEY: 'mock', ENABLE_WRITE_TOOLS: 'true', DRY_RUN: 'true', MCP_ACCESS_KEY: 'mock-key' };
const ids = [
  'put_expenses_id_format', 'put_incomes_id_format', 'delete_expenses_id_format',
  'delete_incomes_id_format', 'delete_treasuries_id_format', 'post_charge_usage',
  'post_credit_charge', 'post_purchase_debit_note', 'put_purchase_invoices_id_format',
  'post_cost_center', 'put_cost_center_ID', 'get_v2_api_apps_manager_appId_entityKey_entityId_lock'
];
const hr = ['put_leave_application_ID', 'post_department', 'put_department_id'];

test('actual Daftra transport rejects top-level, nested and bulk unknown fields before dispatch', async () => {
  globalThis.Deno = { env: { get: k => env[k] } };
  for (const id of ['put_expenses_id_format', 'put_incomes_id_format', 'post_cost_center',
    'put_cost_center_ID', 'post_department', 'put_department_id', 'post_clients_add_bulk_format']) {
    const op = find(id);
    const body = op.body['application/json'].example ?? [{ Client: { business_name: 'Test' } }];
    const path_params = { id: body.id ?? 1, ID: body.id ?? 1 };
    assert.equal((await callDaftra(op, { path_params, body })).isError, false, id);
    const bad = structuredClone(body);
    if (Array.isArray(bad)) bad.push({ Client: { business_name: 'Test', protected_field: true } });
    else bad.protected_field = true;
    await assert.rejects(() => callDaftra(op, { path_params, body: bad }), /Unsupported field/, id);
  }
  for (const id of ['put_expenses_id_format', 'put_incomes_id_format']) {
    const key = id.includes('expenses') ? 'Expense' : 'Income';
    await assert.rejects(() => callDaftra(find(id), { path_params: { id: 1 }, body: { [key]: { amount: 100, protected_field: true } } }), /Unsupported field/);
    await assert.rejects(() => callDaftra(find(id), { path_params: { id: 1 }, body: { [key]: { amount: 100 }, JournalTransaction: [{ amount: 100, protected_field: true }] } }), /Unsupported field/);
  }
  await assert.rejects(() => callDaftra(find('put_cost_center_ID'), { path_params: { ID: 1 }, body: { id: 2, name: 'Test' } }), /must match/);
  delete env.ENABLE_WRITE_TOOLS;
  assert.equal((await callDaftra(find(ids.at(-1)), { path_params: { appId: 1, entityKey: 'Invoice', entityId: 1, lock: 'lock' } })).isError, true);
  env.ENABLE_WRITE_TOOLS = 'true';
});

test('actual MCP HTTP boundary rejects key-only, wrong permission and aliases; allows authorized calls', async () => {
  let handler;
  globalThis.Deno = { env: { get: k => env[k] }, serve: cb => { handler = cb; } };
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (context.parentURL?.endsWith('/daftra-mcp/index.ts')) {
        if (specifier.endsWith('/registry.ts')) return { url: 'test:registry', shortCircuit: true };
        if (specifier.endsWith('/access-control.ts')) return { url: 'test:auth', shortCircuit: true };
        if (specifier.endsWith('/arabic-aliases.ts')) return { url: 'test:aliases', shortCircuit: true };
      }
      return next(specifier, context);
    },
    load(url, context, next) {
      const sources = {
        'test:registry': 'export const validateRegistry = () => ({ modules: 1, operations: 1 }); export const executeRegistered = async op => ({isError:false,content:[{type:"text",text:op.id}]});',
        'test:auth': 'export const getAuthenticatedUser=async req=>req.headers.get("authorization")?.startsWith("Bearer mock-")?{role:req.headers.get("authorization").slice(12)}:null; export const getOrganizationIdBySlug=async()=> "org"; export const hasOrganizationPermission=async(user,org,perm)=>org==="org"&&user.role===perm;',
        'test:aliases': 'export const expandSearchTerms=()=>[];export const normalizeArabic=s=>s;'
      };
      return sources[url] ? { format: 'module', source: sources[url], shortCircuit: true } : next(url, context);
    }
  });
  try {
    await import('../supabase/functions/daftra-mcp/index.ts');
    const call = async (id, permission) => {
      const headers = { 'x-mcp-key': 'mock-key', 'content-type': 'application/json' };
      if (permission) headers.authorization = 'Bearer mock-' + permission;
      const request = new Request('https://example.test', { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'daftra_call', arguments: { operation_id: id } } }) });
      return (await (await handler(request)).json()).result;
    };
    for (const [group, permission] of [[ids, 'integrations.manage'], [hr, 'users.manage']]) {
      for (const id of group) {
        assert.equal((await call(id)).isError, true, id);
        assert.equal((await call(id, 'messages.send')).isError, true, id);
        assert.equal((await call(id, permission)).isError, false, id);
        if (id.endsWith('_format')) assert.equal((await call(id.slice(0,-7))).isError,true,id);
      }
    }
    assert.equal((await call('get_expenses_format')).isError, false);
  } finally { hooks.deregister(); }
});

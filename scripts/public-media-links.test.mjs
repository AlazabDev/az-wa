import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import vm from 'node:vm';
const paths = {
  'public-route.ts': '../src/routes/api/public/files.$token.ts',
  'media.server.ts': '../src/lib/meta/media.server.ts',
  'files.functions.ts': '../src/lib/storage/files.functions.ts',
  'files.tsx': '../src/routes/_authenticated/files.tsx',
};
const input = (name)=>readFileSync(new URL(paths[name],import.meta.url),'utf8');
const token='a'.repeat(48);
const canonical='https://wa.alazab.com/api/public/files/'+token;
async function moduleWithMocks(name, mocks, globals={}) {
  const context=vm.createContext({Response,Request,URL,ReadableStream,console,Buffer,crypto,...globals});
  const modules=new Map();
  async function linker(specifier) {
    if (modules.has(specifier)) return modules.get(specifier);
    if (!(specifier in mocks)) throw Error('Unexpected import '+specifier);
    const values=mocks[specifier];
    const mod=new vm.SyntheticModule(Object.keys(values),function(){for(const [k,v] of Object.entries(values))this.setExport(k,v)},{context});
    modules.set(specifier,mod);
    return mod;
  }
  const mod=new vm.SourceTextModule(stripTypeScriptTypes(input(name),{mode:'strip'}),{context,importModuleDynamically:async spec=>{const m=await linker(spec);if(m.status==='unlinked')await m.link(linker);if(m.status==='linked')await m.evaluate();return m;}});
  await mod.link(linker);await mod.evaluate();return mod.namespace;
}
test('public route serves Arabic PDF name and range, with no-store; revoked/failed never opens upstream',async()=>{
  const row={storage_provider:'nextcloud',storage_path:'test.pdf',mime_type:'application/pdf',filename:'فاتورة.pdf',download_status:'downloaded',metadata:{public_token:token}};
  let queries=[], calls=0;
  const query={select(){return this},eq(k,v){queries.push([k,v]);return this},async maybeSingle(){const ok=queries.every(([k,v])=>k==='metadata->>public_token'?row.metadata.public_token===v:row[k]===v);return {data:ok?row:null}}};
  const {Route}=await moduleWithMocks('public-route.ts',{'@tanstack/react-router':{createFileRoute:()=>x=>x},'@/integrations/supabase/client.server':{supabaseAdmin:{from(){queries=[];return query}}},'@/lib/storage/nextcloud.server':{getNextcloudObject:async(path,range)=>{calls++;assert.equal(path,row.storage_path);return new Response('abc',{status:range?206:200,headers:{'content-range':'bytes 0-2/3'}})}}});
  const get=Route.server.handlers.GET;
  const req=()=>new Request(canonical,{headers:{range:'bytes=0-2'}});
  let res=await get({params:{token},request:req()});
  assert.equal(res.status,206);assert.equal(await res.text(),'abc');assert.equal(res.headers.get('cache-control'),'private, no-store');assert.match(res.headers.get('content-disposition'),/filename\*=UTF-8''%D9/);
  row.mime_type='text/html';res=await get({params:{token},request:req()});assert.equal(res.headers.get('content-type'),'application/octet-stream');assert.match(res.headers.get('content-disposition'),/^attachment/);
  row.download_status='failed';res=await get({params:{token},request:req()});assert.equal(res.status,404);
  row.download_status='downloaded';row.metadata.public_token='b'.repeat(48);res=await get({params:{token},request:req()});assert.equal(res.status,404);assert.equal(calls,2);
});
test('archive writes actual size/hash and existing stable token only after storage; DB failure is not reported as success',async()=>{
  const row={id:'media1',organization_id:'org1',whatsapp_number_id:null,meta_media_id:'meta1',media_type:'document',mime_type:'application/pdf',filename:'file.pdf',download_status:'pending',download_attempts:0,metadata:{public_token:token}};
  let writes=[],stored=false, failWrite=false;
  const client={from(table){const q={select(){return this},eq(){return this},async maybeSingle(){return {data:row}},update(data){writes.push(data);return this},async single(){assert.ok(stored);return failWrite?{data:null,error:{message:'DB unavailable'}}:{data:{id:row.id},error:null}},insert(){return Promise.resolve({error:null})},then(ok){return Promise.resolve({error:null}).then(ok)}};return q}};
  const mocks={'@/integrations/supabase/client.server':{supabaseAdmin:client},'@/lib/storage/local.server':{newPublicToken:()=>{throw Error('token rotated')},publicFileUrl:async t=>canonical},'@/lib/storage/number-folder':{numberFolderName:()=>'',UNASSIGNED_FOLDER:'unassigned'},'@/lib/storage/nextcloud.server':{MAX_NEXTCLOUD_MEDIA_BYTES:25*1024*1024,NEXTCLOUD_PROVIDER:'nextcloud',nextcloudConfigured:async()=>true,putNextcloudObject:async()=>{stored=true;return {key:'test.pdf',folder:'storage',size:3,sha256:'sha-test',status:201}}},'./graph.server':{graphBase:async()=> 'https://graph.example',resolveCredential:async()=>({token:'mock'})}};
  const globals={fetch:async url=>String(url).startsWith('https://graph.example')?Response.json({url:'https://cdn.example',mime_type:'application/pdf',file_size:3}):new Response('abc')};
  const {downloadMedia}=await moduleWithMocks('media.server.ts',mocks,globals);
  assert.equal((await downloadMedia('media1')).status,'downloaded');
  const saved=writes.find(w=>w.download_status==='downloaded');assert.equal(saved.metadata.public_url,canonical);assert.equal(saved.metadata.public_token,token);assert.equal(saved.sha256,'sha-test');assert.equal(saved.file_size,3);
  failWrite=true;assert.equal((await downloadMedia('media1')).status,'failed');assert.equal(writes.at(-1).download_status,'failed');
});
test('files listing returns canonical ready links and UI uses them',()=>{
  const server=input('files.functions.ts');const ui=input('files.tsx');stripTypeScriptTypes(server,{mode:'strip'});
  assert.match(server,/row\.storage_provider === "nextcloud"/);assert.match(server,/await publicFileUrl\(token\)/);assert.match(server,/publicUrl,/);assert.match(ui,/file\.publicUrl/);assert.match(ui,/clipboard\.writeText\(existing\.url\)/);
});

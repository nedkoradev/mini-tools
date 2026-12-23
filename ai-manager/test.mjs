import {test} from 'node:test';
import assert from 'node:assert/strict';
import {endpointOrigin,makeBatch,normalizePaths,runLabel} from './logic.mjs';
import {createServer,quota,verifyOwner,sofiaDay} from './server.mjs';
const id='12345678-1234-1234-1234-123456789abc';
const request={id,name:'test',description:'D',acceptance:'A',paths:'docs/TEST.md',approved:true};
test('endpoint excludes credentials, paths and other domains',()=>{
 assert.equal(endpointOrigin('https://ned-ai-manager-123.europe-west1.run.app'),'https://ned-ai-manager-123.europe-west1.run.app');
 for(const url of ['https://evil.run.app','http://ned-ai-manager-a.run.app','https://ned-ai-manager-a.run.app.evil.com','https://ned-ai-manager-a.run.app/path','https://x@ned-ai-manager-a.run.app'])assert.throws(()=>endpointOrigin(url));
});
test('batch defaults to explicit approval and low risk',()=>{
 assert.equal(makeBatch(request).body.approval,'execute-approved-batch');
 assert.throws(()=>makeBatch({...request,approved:false}));
 for(const p of ['../test.js','cloud.js','geometry.mjs','docs/x.md\ndocs/x.md','.github/a.yml','src/auth.js'])assert.throws(()=>normalizePaths(p));
});
test('Sofia quota includes failures, no rerun, no fake charge',()=>{
 const date=new Date('2026-12-23T12:00:00Z'),run={status:'completed',created_at:'2026-12-23T08:00:00Z',conclusion:'failure',display_title:'NED-AI-APPROVED #1'};
 assert.equal(sofiaDay(date),'2026-12-23');
 assert.equal(quota([],{enabled:true,start:'2026-12-18'},date).canSubmit,true);
 assert.equal(quota([run],{enabled:true,start:'2026-12-18'},date).canSubmit,false);
 assert.equal(quota([run],{enabled:true,start:'2026-12-18'},date).reserve,1.8);
 assert.equal(quota([],{enabled:true,start:'2026-12-18'},new Date('2026-12-25T02:00:00Z')).canSubmit,false);
 assert.equal(quota([],{enabled:false,start:'2026-12-18'},date).canSubmit,false);
 assert.equal(quota([],{enabled:true,start:'2026-12-18'},date,true).canSubmit,false);
 assert.equal(runLabel({status:'completed',conclusion:'success'}),'Кандидат за преглед');
});
const fakeToken='Bearer x.'+Buffer.from(JSON.stringify({sub:'owner',aud:'my-tools-82534',email_verified:true,firebase:{sign_in_provider:'google.com'}})).toString('base64url')+'.x';
test('owner verification demands actual Firestore permission',async()=>{
 await assert.rejects(verifyOwner(fakeToken,async()=>new Response('',{status:403})));
 assert.equal(await verifyOwner(fakeToken,async(url,o)=>{assert.match(url,/users\/owner\/projects\/nediq\/tasks/);assert.equal(o.headers.Authorization,fakeToken);return new Response('{}')}),'owner');
});
test('private API blocks other origins and unapproved/disabled dispatch; no real calls',async()=>{
 let posts=0;const fetcher=async(url,o)=>{
  if(url.includes('firestore.googleapis.com'))return Response.json({});
  if(url.endsWith('/user'))return Response.json({login:'nedkoradev'});
  if(url.includes('/runs?'))return Response.json({total_count:0,workflow_runs:[]});
  if(url.endsWith('/release.json'))return Response.json({version:'test'});
  if(url.includes('/issues?')||url.includes('/pulls?'))return Response.json([]);
  if(o.method==='POST'){posts++;return Response.json({number:123})}
  throw Error(url);
 };
 const server=createServer({token:'fake',enabled:false,start:'2026-12-18',now:()=>new Date('2026-12-23T12:00:00Z'),fetcher});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const url='http://127.0.0.1:'+server.address().port;
 try{
  assert.equal((await fetch(url+'/api/status')).status,403);
  const headers={Origin:'https://nedkoradev.github.io',Authorization:fakeToken,'Content-Type':'application/json'};
  assert.equal((await fetch(url+'/api/status',{headers})).status,200);
  assert.equal((await fetch(url+'/api/batches',{method:'POST',headers,body:JSON.stringify(makeBatch(request))})).status,409);
  assert.equal(posts,0);
 }finally{server.close()}
});
test('enabled dispatch creates exactly one structured owner-approved issue in mock; duplicate is returned',async()=>{
 let posted=null,posts=0;
 const fetcher=async(url,o)=>{
  if(url.includes('firestore.googleapis.com'))return Response.json({});
  if(url.endsWith('/user'))return Response.json({login:'nedkoradev'});
  if(url.includes('/runs?'))return Response.json({total_count:0,workflow_runs:[]});
  if(url.endsWith('/release.json'))return Response.json({version:'test'});
  if(url.includes('/issues?'))return Response.json(posted?[{number:42,title:posted.title,user:{login:'nedkoradev'},state:'open',created_at:'2026-12-23T12:00:00Z'}]:[]);
  if(url.includes('/pulls?'))return Response.json([]);
  if(o.method==='POST'&&url.endsWith('/issues')){posts++;posted=JSON.parse(o.body);return Response.json({number:42})}
  throw Error(url);
 };
 const server=createServer({token:'fake',enabled:true,start:'2026-12-18',now:()=>new Date('2026-12-23T12:00:00Z'),fetcher});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const url='http://127.0.0.1:'+server.address().port;
 try{
  const headers={Origin:'https://nedkoradev.github.io',Authorization:fakeToken,'Content-Type':'application/json'},body=JSON.stringify(makeBatch(request));
  let response=await fetch(url+'/api/batches',{method:'POST',headers,body});
  assert.equal(response.status,201);assert.equal((await response.json()).number,42);assert.equal(JSON.parse(posted.body).approval,'execute-approved-batch');
  response=await fetch(url+'/api/batches',{method:'POST',headers,body});assert.equal(response.status,200);assert.equal(posts,1);
 }finally{server.close()}
});

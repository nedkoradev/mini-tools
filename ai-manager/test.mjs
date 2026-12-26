import {test} from 'node:test';
import assert from 'node:assert/strict';
import {endpointOrigin,makeBatch,normalizePaths,runLabel,NEDIQ_POLICY,NEDIQ_MEDIUM_PATHS,riskForPaths} from './logic.mjs';
import {createServer,quota,verifyOwner,sofiaDay} from './server.mjs';
const id='12345678-1234-1234-1234-123456789abc';
const request={id,name:'test',description:'D',acceptance:'A',paths:'docs/TEST.md',approved:true};
test('endpoint excludes credentials, paths and other domains',()=>{
 assert.equal(endpointOrigin('https://ned-ai-manager-579302190437.europe-west1.run.app'),'https://ned-ai-manager-579302190437.europe-west1.run.app');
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

import {makeMultiBatch} from './logic.mjs';
import {journalBody,MARK,readJournal,plannerBudget,queueOf,validatePlan,modelCall,inspectCandidate,verifyChecks,verifyScheduler,buildPlannerContext,project} from './manager.mjs';
import {generateKeyPairSync,sign} from 'node:crypto';
const base='a'.repeat(40),head='b'.repeat(40),date='2026-12-24T08:00:00Z';
const planned=makeMultiBatch({id,name:'Две промени',tasks:[{description:'Една',acceptance:'Видима'},{description:'Две',acceptance:'Проверена'}],paths:'docs/TEST.md',approved:true});
test('multi task batch preserves unique IDs and rejects unapproved tasks',()=>{
 assert.equal(planned.body.tasks.length,2);assert.notEqual(planned.body.tasks[0].id,planned.body.tasks[1].id);
 assert.throws(()=>makeMultiBatch({id,name:'x',tasks:[{description:'a',acceptance:''}],paths:'docs/TEST.md',approved:true}));
 assert.throws(()=>validatePlan({kind:'plan',reply:'x',name:'test',tasks:[{description:'x',acceptance:'y'}],paths:['unknown.js']},id,new Set()));
 assert.equal(validatePlan({kind:'plan',reply:'x',name:'test',tasks:[{description:'x',acceptance:'y'}],paths:['docs/NEW.md']},id,new Set()).batch.body.paths[0],'docs/NEW.md');
});
test('persistent journal and shared reserve survive restart, failed responses keep reserve',async()=>{
 const events=[{type:'reserve',id,at:date,purpose:'plan'},{type:'plan',id,at:date,estimatedUsd:.007,batch:planned},{type:'approve',id,at:date,autoPR:true},{type:'dispatch-intent',id,at:date}];
 const loaded=await readJournal(async path=>path.endsWith('/issues/999')?{...journalBody,user:{login:'nedkoradev'},state:'open'}:events.map((e,i)=>({id:i,body:MARK+JSON.stringify(e),user:{login:'nedkoradev'},created_at:date})),999);
 assert.equal(queueOf(loaded)[0].queueState,'dispatching');assert.equal(plannerBudget(loaded,'2026-12-18',new Date(date)).estimatedUsd,.007);
 loaded.push({type:'reserve',id:'22345678-1234-1234-1234-123456789abc',at:date,purpose:'review'});
 const q=plannerBudget(loaded,'2026-12-18',new Date(date));assert.equal(q.canPlan,false);assert.equal(q.unknown,1);assert.equal(q.accountedUsd,.057);
 assert.equal(plannerBudget([],'2026-12-18',new Date('2026-12-25T01:00Z')).canPlan,false);
});
test('model sends strict bounded Responses request and reports token-based estimate only',async()=>{
 const r=await modelCall({key:'fixture',prompt:'goal',schema:{type:'object'},fetcher:async(url,o)=>{assert.equal(url,'https://api.openai.com/v1/responses');const b=JSON.parse(o.body);assert.equal(b.store,false);assert.equal(b.model,'gpt-5.4-mini');assert.equal(b.max_output_tokens,2000);assert.equal(b.text.format.strict,true);return Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text:'{"reply":"ok"}'}]}],usage:{input_tokens:1000,output_tokens:100}})}});assert.equal(r.estimatedUsd,.0012);
 await assert.rejects(modelCall({key:'fixture',prompt:'x'.repeat(27000),schema:{},fetcher:()=>{throw Error('must not fetch')}}),/твърде голям/i);
});
const candidate={number:42,title:'[NED-AI] docs · '+id,body:JSON.stringify(planned.body),run:{id:123,status:'completed',conclusion:'success',head_sha:base}};
const comparison={status:'ahead',ahead_by:1,behind_by:0,merge_base_commit:{sha:base},commits:[{sha:head}],files:[{filename:'docs/TEST.md',status:'added',patch:'@@\n+test',additions:1,deletions:0}]};
test('candidate inspect refuses unapproved files, stale branch and unknown head',async()=>{
 assert.equal((await inspectCandidate(async()=>comparison,candidate)).head,head);
 await assert.rejects(inspectCandidate(async()=>({...comparison,files:[{filename:'src/auth.js',status:'added'}]}),candidate));
 await assert.rejects(inspectCandidate(async()=>({...comparison,ahead_by:2}),candidate));
 await assert.rejects(inspectCandidate(async()=>comparison,{...candidate,run:{...candidate.run,head_sha:null}}));
});
test('CI gates require exact head, matching PR, clean merge state and passing workflow',async()=>{
 const pr={number:5,state:'open',head:{sha:head,repo:{full_name:'nedkoradev/kitchen-calculator'}},base:{ref:'main',repo:{full_name:'nedkoradev/kitchen-calculator'}},mergeable:true,mergeable_state:'clean'};
 const result={workflow_runs:[{head_sha:head,status:'completed',conclusion:'success',pull_requests:[{number:5}]}]};
 assert.equal(await verifyChecks(async()=>result,pr,head),true);
 assert.equal(await verifyChecks(async()=>result,{...pr,mergeable_state:'behind'},head),false);
 assert.equal(await verifyChecks(async()=>({...result,workflow_runs:[{...result.workflow_runs[0],conclusion:'failure'}]}),pr,head),false);
 assert.equal(await verifyChecks(async()=>result,pr,base),false);
});
test('scheduler checks RSA signature, issuer, expiration, service account and audience',async()=>{
 const {publicKey,privateKey}=generateKeyPairSync('rsa',{modulusLength:2048});const key={...publicKey.export({format:'jwk'}),kid:'k'};
 const config={schedulerEmail:'scheduler@test.iam.gserviceaccount.com',schedulerAudience:'https://test.run.app/api/scheduled-tick'};const n=new Date(date);const t=+n/1000;
 function token(overrides={}){const h=Buffer.from(JSON.stringify({alg:'RS256',kid:'k'})).toString('base64url'),p=Buffer.from(JSON.stringify({iss:'https://accounts.google.com',aud:config.schedulerAudience,email:config.schedulerEmail,email_verified:true,iat:t-10,exp:t+300,...overrides})).toString('base64url');return 'Bearer '+h+'.'+p+'.'+sign('RSA-SHA256',Buffer.from(h+'.'+p),privateKey).toString('base64url');}
 const f=async()=>Response.json({keys:[key]});await verifyScheduler(token(),config,f,n);await assert.rejects(verifyScheduler(token({aud:'bad'}),config,f,n));await assert.rejects(verifyScheduler(token({exp:t-1}),config,f,n));await assert.rejects(verifyScheduler(token()+'bad',config,f,n));
});

test('end-to-end mock: real structured plan, durable reservation, one dispatch, candidate preview, review and PR (no external calls)',async()=>{
 let comments=[],issues=[],runs=[],prs=[],modelCalls=0,dispatchCalls=0,prCalls=0,phase='plan';
 const journal=999;
 const modOutput=value=>Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(value)}]}],usage:{input_tokens:1000,output_tokens:100}});
 const fetcher=async(url,o={})=>{
  if(url.includes('firestore.googleapis.com'))return Response.json({documents:[{name:'projects/my-tools-82534/databases/(default)/documents/users/owner/projects/nediq/tasks/task-1',fields:{text:{stringValue:'Промени документация'}}}]});
  if(url.endsWith('/release.json'))return Response.json({version:'test'});
  if(url.endsWith('/user'))return Response.json({login:'nedkoradev'});
  if(url.endsWith('/issues/999'))return Response.json({...journalBody,user:{login:'nedkoradev'},state:'open'});
  if(url.includes('/issues/999/comments')){if(o.method==='POST'){const v={id:comments.length+1,user:{login:'nedkoradev'},created_at:date,body:JSON.parse(o.body).body};comments.push(v);return Response.json(v)}return Response.json(comments);}
  if(url.includes('/git/trees/'))return Response.json({tree:[{type:'blob',path:'docs/TEST.md'}]});
  if(url==='https://api.openai.com/v1/responses'){modelCalls++;assert.ok(comments.some(c=>JSON.parse(c.body.slice(MARK.length)).type==='reserve'));return modOutput(phase==='plan'?{kind:'plan',reply:'Реален пакет',name:'Документ',tasks:[{description:'Документ',acceptance:'Проверено'}],paths:['docs/TEST.md']}:{verdict:'pass',summary:'Дифът отговаря'});}
  if(url.includes('/runs?'))return Response.json({total_count:runs.length,workflow_runs:runs});
  if(url.includes('/issues?'))return Response.json(issues);
  if(url.includes('/pulls?'))return Response.json(prs);
  if(url.includes('/compare/'))return Response.json(comparison);
  if(url.includes('/contents/'))return Response.json({encoding:'base64',size:4,content:Buffer.from('test').toString('base64')});
  if(url.endsWith('/issues')&&o.method==='POST'){dispatchCalls++;const i={number:42,...JSON.parse(o.body),state:'open',user:{login:'nedkoradev'},created_at:date};issues.push(i);return Response.json(i);}
  if(url.endsWith('/pulls')&&o.method==='POST'){prCalls++;const p={number:5,state:'open',head:{ref:'ned-ai/batch-42-123',sha:head}};prs.push(p);return Response.json(p);}
  throw Error(url);
 };
 const server=createServer({token:'fake',enabled:true,start:'2026-12-18',journal,plannerKey:'fake',reviewEnabled:true,now:()=>new Date(date),fetcher});await new Promise(r=>server.listen(0,'127.0.0.1',r));const url='http://127.0.0.1:'+server.address().port;
 const headers={Origin:'https://nedkoradev.github.io',Authorization:fakeToken,'Content-Type':'application/json'};
 const call=async(path,body)=>{const r=await fetch(url+path,{headers,...(body===undefined?{}:{method:'POST',body:JSON.stringify(body)})});return {code:r.status,data:await r.json()}};
 try{
  assert.equal((await call('/api/plan',{id,message:'goal',approved:false})).code,400);assert.equal(modelCalls,0);
  assert.equal((await call('/api/plan',{id,message:'goal',approved:true})).code,200);assert.equal(modelCalls,1);
  assert.equal((await call('/api/plan',{id,message:'goal',approved:true})).code,200);assert.equal(modelCalls,1);
  const approval=await call('/api/approve',{id,approved:true,autoPR:true,autoMerge:false});assert.equal(approval.code,200,JSON.stringify(approval));assert.equal(approval.data.next.action,'dispatched');assert.equal(dispatchCalls,1);
  await call('/api/tick',{});assert.equal(dispatchCalls,1);
  runs=[{id:123,display_title:'NED-AI-APPROVED #42',status:'completed',conclusion:'success',created_at:date,head_sha:base}];phase='review';
  assert.equal((await call('/api/candidate/42')).data.files[0].content,'test');
  assert.equal((await call('/api/tick',{})).data.action,'reviewed');assert.equal(modelCalls,2);
  assert.equal((await call('/api/tick',{})).data.action,'pr-opened');assert.equal(prCalls,1);
  assert.equal((await call('/api/tick',{})).data.action,'waiting');assert.equal(prCalls,1);
  assert.equal((await call('/api/status')).data.plans[0].queueState,'candidate');
 }finally{server.close()}
});

import {normalizeObservation,normalizeChoice,executorState,selectExecutor,fallbackEligible,confirmedExecutorQuota} from './executors.mjs';
test('executor routing separates subscription and paid API; unknown/reset is not available',()=>{
 const now=new Date('2026-12-24T08:00:00Z'),config={claudeEnabled:true};
 const observation={type:'executor-observation',provider:'claude',state:'available',remaining:25,resetAt:'2026-12-24T10:00:00Z',bonusExpiresAt:'2026-12-25T00:00:00Z',at:'2026-12-24T07:00:00Z'};
 const auto=normalizeChoice({mode:'auto'}),paid=normalizeChoice({mode:'auto',allowPaid:true});
 assert.throws(()=>normalizeChoice({mode:'codex'}));assert.throws(()=>normalizeObservation({provider:'claude',state:'available',remaining:0}));
 assert.equal(selectExecutor(auto,executorState([],[],config,now)).executor,null);
 assert.equal(selectExecutor(paid,executorState([],[],config,now)).executor,'codex');
 const available=executorState([observation],[],config,now);
 assert.equal(selectExecutor(paid,available).executor,'claude');
 assert.equal(selectExecutor(paid,available,{codexSlot:false}).executor,'claude');
 assert.equal(selectExecutor({mode:'codex',allowPaid:true},available,{codexSlot:false}).executor,null);
 assert.equal(selectExecutor(auto,available,{claudeSlot:false}).executor,null);
 assert.equal(selectExecutor(auto,available,{canSubmit:false}).executor,null);
 assert.equal(selectExecutor(auto,executorState([observation],[],{claudeEnabled:false},now)).executor,null);
 assert.equal(executorState([observation],[],config,new Date('2026-12-24T11:00:00Z')).claude.state,'unknown');
 assert.equal(executorState([observation],[{executor:'claude',run:{created_at:'2026-12-24T07:30:00Z'}}],config,now).claude.state,'unknown');
 const denial={type:'executor-quota',provider:'claude',at:'2026-12-24T07:55:00Z'};
 assert.equal(executorState([observation,denial],[],config,now).claude.state,'exhausted');
 assert.equal(selectExecutor(auto,executorState([observation,denial],[],config,now)).executor,null);
 assert.equal(selectExecutor(paid,executorState([observation,denial],[],config,now)).executor,'codex');
 const apiDenial={type:'executor-quota',provider:'codex',at:'2026-12-24T07:55:00Z'};
 assert.equal(selectExecutor(paid,executorState([denial,apiDenial],[],config,now)).executor,null);
});
test('fallback requires completed exact quota marker, no patch or PR; never retries ambiguous failure',async()=>{
 for(const provider of ['claude','codex']){
  const batch={number:42,executor:provider,run:{id:123,status:'completed',conclusion:'failure'}};
  const marker={name:'ned-ai-'+provider+'-quota-123',expired:false};
  const fetcher=async path=>path.includes('/artifacts?')?{total_count:1,artifacts:[marker]}:[];
  assert.equal(await confirmedExecutorQuota(fetcher,'/repo',batch),true);
  assert.equal(await confirmedExecutorQuota(async path=>path.includes('/artifacts?')?{total_count:2,artifacts:[marker,{name:'ned-ai-patch-123'}]}:[], '/repo',batch),false);
  assert.equal(await confirmedExecutorQuota(async path=>path.includes('/artifacts?')?{total_count:1,artifacts:[marker]}:[{ref:'candidate'}], '/repo',batch),false);
  assert.equal(await confirmedExecutorQuota(fetcher,'/repo',{...batch,run:{...batch.run,conclusion:'cancelled'}}),false);
  const plan={queueState:'failed',choice:{mode:'auto',allowPaid:true}};
  assert.equal(fallbackEligible(plan,batch),true);assert.equal(fallbackEligible({...plan,fallback:'previous'},batch),false);assert.equal(fallbackEligible({...plan,choice:{mode:provider,allowPaid:true}},batch),false);
 }
});
test('queue binds fallback UUID to a distinct attempt; unconfirmed write never reuses prior issue',()=>{
 const attemptId='22345678-1234-1234-1234-123456789abc';
 const events=[{type:'plan',id,batch:planned},{type:'approve',id,choice:{mode:'auto',allowPaid:true}},{type:'dispatch-intent',id,executor:'claude'},{type:'fallback-intent',id,attemptId,executor:'codex'}];
 const old={number:42,title:'x · '+id,run:{status:'completed',conclusion:'failure'}};
 assert.equal(queueOf(events,[old])[0].queueState,'dispatching');
 const next={number:43,title:'x · '+attemptId,run:{status:'in_progress'}};
 assert.equal(queueOf(events,[old,next])[0].issue,43);
});

test('medium risk is derived from exact paths, not a model claim or a general exception',()=>{
 const p={...request,policy:NEDIQ_POLICY};
 for(const path of NEDIQ_MEDIUM_PATHS){assert.equal(riskForPaths(path,NEDIQ_POLICY),'medium');assert.throws(()=>normalizePaths(path,NEDIQ_POLICY,'low'));assert.equal(makeBatch({...p,paths:path}).body.risk,'medium');}
 for(const path of ['src/auth.mjs','cloud.js','firebase.mjs','storage.mjs','geometry-unsafe.mjs','cost-other.mjs','release-candidate/public-access.mjs','release-candidate/service.mjs','release-candidate/usage-limits.mjs','project-store.mjs','tools/geometry.mjs','package.json','.github/workflows/test.yml'])assert.throws(()=>normalizePaths(path,NEDIQ_POLICY,'medium'));
 assert.throws(()=>makeBatch({...p,paths:'geometry.mjs',risk:'low'}));
 assert.throws(()=>makeBatch({...p,paths:'docs/TEST.md',risk:'medium'}));
 const output={kind:'plan',reply:'x',name:'test',tasks:[{description:'x',acceptance:'y'}],paths:['cabinet-generator.mjs']};
 assert.equal(validatePlan(output,id,new Set(output.paths),NEDIQ_POLICY).batch.body.risk,'medium');
 assert.throws(()=>validatePlan({...output,paths:['geometry-unsafe.mjs']},id,new Set(['geometry-unsafe.mjs']),NEDIQ_POLICY));
});
test('planner preserves later tasks and has full selected task, never silent truncation',()=>{
 const backlog=Array.from({length:6},(_,i)=>({id:'task-'+(i+1),text:'задача '+(i+1)+' '+('текст '.repeat(350))}));
 const paths=['cabinet-generator.mjs','rendering.mjs','docs/A.md'];
 const c=buildPlannerContext({project,message:'Развитие',backlog,hubTask:'task-6',history:[],feedback:[],paths});
 assert.deepEqual(c.backlog.map(x=>x.id),backlog.map(x=>x.id));
 assert.equal(c.backlog[5].text,backlog[5].text);assert.equal(c.backlog[5].truncated,false);assert.ok(c.backlog.some(x=>x.truncated));
 assert.ok(c.mediumFiles.includes('cabinet-generator.mjs'));
 assert.ok(Buffer.byteLength(JSON.stringify(c))<=18000);
 assert.throws(()=>buildPlannerContext({project,message:'x',backlog,hubTask:'missing',history:[],feedback:[],paths}));
});

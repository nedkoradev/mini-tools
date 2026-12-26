// Local mocks only: no network, no model, no billing.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {PROJECTS,GLOBAL_API_DAILY_USD,validateRegistry,activeProjects} from './projects.mjs';
import {makeBatch,makeMultiBatch,normalizePaths} from './logic.mjs';
import {WORKER_MARK,parseWorker,workerRun,limitSignal,resetTime} from './worker-protocol.mjs';
import {run,runClaude,parseOutput,checkEdits,readTask,cliArgs,makeGithub,buildPrompt} from './claude-worker.mjs';
import {createServer,quota,apiReserved,hubStatuses,projectConfig} from './server.mjs';
import {executorState,selectExecutor,complexityOf,confirmedExecutorQuota} from './executors.mjs';
import {MARK} from './manager.mjs';
const project=PROJECTS.nediq,id='12345678-1234-1234-1234-123456789abc',base='a'.repeat(40),head='b'.repeat(40),blob='c'.repeat(40);
const T0=Date.parse('2026-12-26T08:00:00Z'),iso=(min=0)=>new Date(T0+min*60000).toISOString();
const line=(...events)=>events.map(e=>JSON.stringify(e)).join('\n');
const success=value=>({code:0,timedOut:false,output:line({type:'rate_limit_event',rate_limit_info:{status:'allowed',resetsAt:T0/1000+7200}},{type:'result',subtype:'success',is_error:false,num_turns:2,usage:{input_tokens:10,output_tokens:5},structured_output:value})});
const good={status:'complete',summary:'Готово',edits:[{path:'docs/TEST.md',old:'стар',new:'нов'}]};

test('registry: only NED-IQ is active, limits are bounded, projects cannot share rights',()=>{
 assert.deepEqual(activeProjects().map(p=>p.id),['nediq']);
 assert.ok(project.budget.apiDailyUsd<=GLOBAL_API_DAILY_USD);
 assert.ok(project.budget.codexReserveUsd+project.budget.plannerPerDay*project.budget.plannerReserveUsd<=GLOBAL_API_DAILY_USD);
 const other={...project,id:'demo',name:'Demo',repo:'nedkoradev/demo',hub:'demo',enabled:true,env:{...project.env,token:'DEMO_TOKEN',journal:'DEMO_JOURNAL'}};
 assert.equal(activeProjects({nediq:project,demo:other}).length,2);
 for(const bad of [{...other,repo:project.repo},{...other,env:project.env},{...other,budget:{...project.budget,apiDailyUsd:5}},{...other,repo:'someone/else'},{...other,publish:{}}])assert.throws(()=>validateRegistry({nediq:project,demo:bad}));
 const config=projectConfig(other,{GITHUB_TOKEN:'nediq-only',NED_AI_JOURNAL_ISSUE:'262'});
 assert.equal(config.token,undefined);assert.equal(config.journal,0);
 assert.throws(()=>normalizePaths('docs/a.md',{...project.policy,denied:/^docs\//}));
});
test('task carries constraints and maximum time; invalid limits are refused',()=>{
 const input={id,name:'x',description:'d',acceptance:'a',paths:'docs/TEST.md',approved:true};
 assert.deepEqual(makeBatch({...input,constraints:'без UI\n\nкратко',maxMinutes:'7'}).body.constraints,['без UI','кратко']);
 assert.equal(makeBatch({...input,maxMinutes:7}).body.maxMinutes,7);assert.equal('maxMinutes' in makeBatch(input).body,false);
 for(const maxMinutes of [1,21,2.5,'x'])assert.throws(()=>makeBatch({...input,maxMinutes}));
 const body={...makeBatch(input).body,executor:'claude',repository:project.repo};
 assert.equal(readTask({body:JSON.stringify(body)},project).maxMinutes,project.budget.defaultMinutes);
 assert.equal(readTask({body:JSON.stringify({...body,executor:undefined})},project),null);
 for(const bad of [{repository:'nedkoradev/other'},{extra:1},{risk:'high'},{maxMinutes:60},{paths:['.github/x.yml']}])assert.throws(()=>readTask({body:JSON.stringify({...body,...bad})},project));
});
test('CLI outcome uses typed events only',()=>{
 assert.equal(parseOutput(success(good)).status,'complete');
 const failed={type:'result',subtype:'error_during_execution',is_error:true},reject={type:'rate_limit_event',rate_limit_info:{status:'rejected',resetsAt:T0/1000+60}};
 assert.equal(parseOutput({code:1,output:line(reject,failed)}).status,'quota-exhausted');
 assert.equal(parseOutput({code:1,output:line({type:'assistant',message:'rate limit rejected'},failed)}).status,'error');
 assert.equal(parseOutput({code:0,output:line(reject)}).status,'error');
 assert.equal(parseOutput({code:0,output:'not json'}).status,'error');
 assert.equal(parseOutput({code:null,timedOut:true,output:'{"type":'}).status,'timeout');
 assert.equal(parseOutput({code:0,output:line({type:'result',subtype:'success',is_error:false})}).status,'error');
 assert.equal(resetTime(T0/1000),new Date(T0).toISOString());assert.equal(resetTime(T0),new Date(T0).toISOString());assert.equal(resetTime(5),null);
 assert.equal(limitSignal({status:'other'}),null);
});
test('CLI process gets only the subscription token, no tools, and is killed at the time limit',async()=>{
 let seen;const spawner=(command,args,options)=>{seen={command,args,options};const c=new EventEmitter();c.stdout=new PassThrough();c.stdin=new PassThrough();c.kill=()=>setImmediate(()=>c.emit('close',null));return c};
 const result=await runClaude({prompt:'x',model:'sonnet',token:'fixture',minutes:.0005,spawner});
 assert.equal(result.timedOut,true);assert.equal(seen.args[seen.args.indexOf('--tools')+1],'');assert.ok(!seen.args.includes('--bare'));
 assert.equal(seen.options.env.CLAUDE_CODE_OAUTH_TOKEN,'fixture');
 for(const key of ['GITHUB_TOKEN','ANTHROPIC_API_KEY','ANTHROPIC_AUTH_TOKEN'])assert.equal(key in seen.options.env,false);
 assert.ok(!JSON.stringify(cliArgs('sonnet')).includes('fixture'));
});
test('edits are exact, bounded to approved files and never delete',()=>{
 const files={'docs/TEST.md':'стар текст','docs/NEW.md':null};
 assert.equal(checkEdits(good,files).length,1);
 assert.equal(checkEdits({...good,edits:[{path:'docs/NEW.md',old:null,new:'x $& y'}]},files).length,1);
 for(const edits of [[{path:'other.md',old:null,new:'x'}],[{path:'docs/TEST.md',old:'липсва',new:'x'}],[{path:'docs/TEST.md',old:'т',new:'x'}],[{path:'docs/TEST.md',old:'стар текст',new:''}],[{path:'docs/TEST.md',old:'стар',new:'стар'}],[{path:'constructor',old:'x',new:'y'}],[]])assert.throws(()=>checkEdits({...good,edits},files));
 assert.throws(()=>checkEdits({status:'blocked',summary:'няма как',edits:[]},files),/няма как/);
});

// Shared in-memory GitHub used by the coordinator and by the worker.
function world(){
 const w={now:T0,issues:[],comments:new Map([[262,[]]]),runs:[],prs:[],labels:[],launches:0,launchStatus:200,models:0,seq:0,checks:null};
 w.fetcher=async(url,o={})=>{
  const at=new Date(w.now).toISOString(),u=new URL(url),p=u.pathname.replace('/repos/'+project.repo,''),body=o.body?JSON.parse(o.body):null;
  if(u.hostname==='metadata.google.internal'){assert.equal(o.headers['Metadata-Flavor'],'Google');return Response.json({access_token:'t'})}
  if(u.hostname==='run.googleapis.com'){assert.equal(o.body,'{}');assert.ok(url.endsWith('/projects/kitchen-designer-9d437/locations/europe-west1/jobs/ned-ai-claude-worker:run'));w.launches++;return Response.json({metadata:{name:'x/executions/exec-1'}},{status:w.launchStatus})}
  if(u.hostname==='firestore.googleapis.com')return Response.json({});
  if(u.hostname==='nediq.eu')return Response.json({version:'t'});
  if(p==='/user')return Response.json({login:'nedkoradev'});
  if(p==='/issues/262')return Response.json({title:project.journalTitle,user:{login:'nedkoradev'},state:'open'});
  let m=p.match(/^\/issues\/(\d+)\/comments$/);
  if(m){const list=w.comments.get(+m[1])||[];if(o.method==='POST'){const c={id:++w.seq,user:{login:'nedkoradev'},created_at:at,body:body.body};list.push(c);w.comments.set(+m[1],list);return Response.json(c)}return Response.json(list)}
  m=p.match(/^\/issues\/(\d+)\/labels$/);if(m){w.labels.push([+m[1],...body.labels]);return Response.json([])}
  if(p==='/issues'&&o.method==='POST'){const i={number:300+w.issues.length,...body,state:'open',user:{login:'nedkoradev'},created_at:at};w.issues.push(i);w.runs.push({id:900+i.number,display_title:'NED-AI-APPROVED #'+i.number,status:'completed',conclusion:'skipped',created_at:at,head_sha:base});return Response.json(i)}
  if(p==='/issues')return Response.json(w.issues);
  if(p.startsWith('/git/ref/heads/'))return Response.json({object:{sha:base}});
  if(p.startsWith('/git/matching-refs/'))return Response.json([]);
  if(p.startsWith('/contents/')){const name=decodeURIComponent(p.slice(10));if(name==='docs/NEW.md')return Response.json({},{status:404});return Response.json({type:'file',encoding:'base64',sha:blob,content:Buffer.from('стар текст').toString('base64')})}
  if(p.includes('/pr-checks.yml/runs'))return Response.json({workflow_runs:w.checks?[{head_sha:head,...w.checks}]:[]});
  if(p.includes('/runs'))return Response.json({total_count:w.runs.length,workflow_runs:w.runs});
  if(p.startsWith('/compare/'))return Response.json({status:'ahead',ahead_by:1,behind_by:0,merge_base_commit:{sha:base},commits:[{sha:head}],files:[{filename:'docs/TEST.md',status:'modified',patch:'@@',additions:1,deletions:1}]});
  if(p==='/pulls'&&o.method==='POST'){const pr={number:7,state:'open',head:{ref:body.head,sha:head}};w.prs.push(pr);return Response.json(pr)}
  if(p==='/pulls')return Response.json(w.prs);
  throw Error('unexpected '+url);
 };
 w.journal=event=>w.comments.get(262).push({id:++w.seq,user:{login:'nedkoradev'},created_at:new Date(w.now).toISOString(),body:MARK+JSON.stringify(event)});
 w.worker=(claude)=>run({project,gh:makeGithub('fake',w.fetcher),token:'fixture',now:()=>new Date(w.now),log:()=>{},claude:async args=>{w.models++;return claude(args)}});
 return w;
}
async function withServer(w,fn,options={}){
 const server=createServer({token:'fake',enabled:true,start:'2026-12-26',journal:262,claudeEnabled:true,reviewEnabled:true,now:()=>new Date(w.now),fetcher:w.fetcher,...options});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const url='http://127.0.0.1:'+server.address().port;
 const token='Bearer x.'+Buffer.from(JSON.stringify({sub:'owner',aud:'my-tools-82534',email_verified:true,firebase:{sign_in_provider:'google.com'}})).toString('base64url')+'.x';
 const call=async(path,body)=>{const r=await fetch(url+path,{headers:{Origin:'https://nedkoradev.github.io',Authorization:token,'Content-Type':'application/json'},...(body===undefined?{}:{method:'POST',body:JSON.stringify(body)})});return {code:r.status,data:await r.json()}};
 try{await fn(call)}finally{server.close()}
}
const other='22345678-1234-1234-1234-123456789abc';
const pack=(uuid=id,choice={mode:'claude'})=>({...makeBatch({id:uuid,name:'Документ',description:'Смени дума',acceptance:'Новата дума е в текста',paths:'docs/TEST.md',approved:true,constraints:'само една дума',maxMinutes:5}),choice,hubTask:'task-1'});
const available=w=>w.journal({type:'executor-observation',id:other,provider:'claude',state:'available',remaining:60,resetAt:null,bonusExpiresAt:null});

test('end to end: Hub task, Claude job, durable result, publish, PR, checks and statuses',async()=>{
 const w=world();available(w);w.now+=1000;
 await withServer(w,async call=>{
  const status=async()=>(await call('/api/hub-status')).data.tasks['task-1']?.status;
  const sent=await call('/api/batches',pack());assert.equal(sent.code,201,JSON.stringify(sent));assert.equal(sent.data.next.executor,'claude');assert.equal(w.launches,1);
  const body=JSON.parse(w.issues[0].body);assert.equal(body.repository,project.repo);assert.equal(body.maxMinutes,5);assert.deepEqual(body.constraints,['само една дума']);
  assert.equal(await status(),'Изпълнява се');
  // Duplicate and parallel work are refused.
  assert.equal((await call('/api/batches',pack())).data.existing,true);
  assert.equal((await call('/api/batches',pack(other))).code,409);
  const paidWaiting=await call('/api/batches',{...pack('32345678-1234-1234-1234-123456789abc',{mode:'codex',allowPaid:true}),hubTask:'task-paid'});assert.equal(paidWaiting.data.next.action,'waiting');
  const second=await call('/api/batches',{...pack(other),hubTask:'task-2'});assert.equal(second.code,201);assert.equal(second.data.next.action,'waiting');assert.equal(w.issues.length,1);assert.equal(w.launches,1);
  let prompt;const done=await w.worker(async args=>{prompt=args.prompt;assert.equal(args.minutes,5);return success(good)});
  assert.equal(done.status,'complete');assert.match(prompt,/само една дума/);assert.deepEqual(w.labels,[[300,'ned-ai-publish']]);
  // A second execution finds nothing and makes no model call.
  assert.equal((await w.worker(async()=>success(good))).status,'idle');assert.equal(w.models,1);
  let s=(await call('/api/status')).data;assert.equal(s.batches[0].run.stage,'publish');assert.equal(s.pilot.canSubmit,false);assert.equal(s.pilot.reserve,0);assert.equal(s.api.reservedToday,0);
  assert.equal(s.executors.claude.state,'available');assert.equal(s.executors.claude.source,'worker');assert.equal(s.executors.claude.remaining,null);
  w.runs.push({id:55,display_title:'NED-AI-PUBLISH #300',status:'completed',conclusion:'success',created_at:iso(3),head_sha:base});
  assert.equal(await status(),'Чака одобрение');
  assert.equal((await call('/api/decision',{number:300,action:'accept',head,approved:true})).data.pr,7);assert.equal(w.prs[0].head.ref,'ned-ai/batch-300-55');
  w.checks={status:'in_progress'};assert.equal(await status(),'Тестване');
  w.checks={status:'completed',conclusion:'failure'};assert.equal(await status(),'Блокирана');
  w.checks={status:'completed',conclusion:'success'};assert.equal(await status(),'Чака одобрение');
  w.prs[0]={...w.prs[0],state:'closed',merged_at:iso(20),merge_commit_sha:head};assert.equal(await status(),'Тестване');
  w.now=Date.parse('2026-12-26T16:05:00Z');
  assert.equal((await call('/api/tick',{})).data.action,'daily-report');
  const report=JSON.parse(w.comments.get(262).at(-1).body.slice(MARK.length));
  assert.equal(report.claudeAttempts,1);assert.equal(report.codexAttempts,0);assert.equal(report.workerReserve,0);assert.equal(report.apiDailyLimitUsd,2);
  const secondDispatch=(await call('/api/tick',{})).data;
  assert.equal(secondDispatch.action,'dispatched');assert.equal(secondDispatch.executor,'claude');
  assert.equal(w.issues.length,2);assert.equal(w.launches,2);assert.equal(w.models,1);
  assert.equal((await call('/api/status')).data.pilot.count,2);
 });
});
test('launch refusal is final and visible; no silent retry',async()=>{
 const w=world();available(w);w.now+=1000;w.launchStatus=403;
 await withServer(w,async call=>{
  await call('/api/batches',pack());const s=(await call('/api/status')).data;
  assert.equal(s.plans[0].queueState,'failed');assert.match(s.batches[0].run.reason,/403/);assert.equal(s.hub['task-1'].status,'Блокирана');
  await call('/api/tick',{});assert.equal(w.launches,1);assert.equal(w.issues.length,1);
 });
});
test('quota rejection: fallback only next day, only with approved paid API, never twice',async()=>{
 for(const allowPaid of [false,true]){
  const w=world();available(w);w.now+=1000;
  await withServer(w,async call=>{
   await call('/api/batches',pack(id,{mode:'auto',allowPaid}));
   assert.equal((await w.worker(async()=>({code:1,output:line({type:'rate_limit_event',rate_limit_info:{status:'rejected',resetsAt:T0/1000+5*86400}},{type:'result',subtype:'error_during_execution',is_error:true})}))).status,'quota-exhausted');
   assert.deepEqual(w.labels,[]);
   assert.equal((await call('/api/tick',{})).data.action,'quota-detected');
   assert.equal((await call('/api/status')).data.executors.claude.resetAt,new Date(T0+5*86400000).toISOString());
   assert.equal((await call('/api/tick',{})).data.action,'waiting');assert.equal(w.issues.length,1);
   w.now+=86400000;const next=(await call('/api/tick',{})).data;
   if(!allowPaid){assert.equal(next.action,'waiting');assert.equal(w.issues.length,1);return}
   assert.equal(next.executor,'codex');assert.equal(w.issues.length,2);assert.equal(w.launches,1);
   await call('/api/tick',{});assert.equal(w.issues.length,2);
  });
 }
});
test('worker failures are recorded and never published',async()=>{
 const cases=[[async()=>({code:null,timedOut:true,output:''}),'timeout'],[async()=>success({status:'blocked',summary:'неясно',edits:[]}),'blocked'],[async()=>success({...good,edits:[{path:'AGENTS.md',old:'x',new:'y'}]}),'error'],[async()=>{throw Error('secret detail')},'error'],[async()=>success({...good,edits:[{path:'docs/TEST.md',old:'стар',new:'я'.repeat(40000)}]}),'blocked']];
 for(const [claude,expected] of cases){
  const w=world();available(w);w.now+=1000;
  await withServer(w,async call=>{
   await call('/api/batches',pack());assert.equal((await w.worker(claude)).status,expected);
   assert.deepEqual(w.labels,[]);assert.ok(!JSON.stringify(w.comments.get(300)).includes('secret detail'));
   assert.equal((await call('/api/status')).data.plans[0].queueState,'failed');
  });
 }
});
test('claims: first wins, foreign comments are ignored, lost and late workers do not repeat',()=>{
 const claim=(cid,nonce,login='nedkoradev')=>({id:cid,user:{login},created_at:iso(),body:WORKER_MARK+JSON.stringify({type:'claim',nonce,base,deadline:iso(7)})});
 assert.equal(parseWorker([claim(2,'b'),claim(1,'a')],'nedkoradev').claim.nonce,'a');
 assert.equal(parseWorker([claim(1,'x','stranger')],'nedkoradev').claim,null);
 const issue={number:300,created_at:iso()},w=parseWorker([claim(1,'a')],'nedkoradev');
 assert.equal(workerRun(issue,w,[],null,new Date(iso(5))).status,'in_progress');
 assert.equal(workerRun(issue,w,[],null,new Date(iso(30))).stage,'lost');
 assert.equal(workerRun(issue,{claim:null,result:null},[],null,new Date(iso(11))).conclusion,'failure');
 assert.equal(workerRun(issue,{invalid:true},[],null,new Date(iso(1))).conclusion,'failure');
});
test('routing uses reset, size, paid approval and the daily API limit',()=>{
 const now=new Date(T0),config={claudeEnabled:true},signal=(o={})=>({status:'allowed',resetAt:null,overageEnabled:null,creditsRequired:false,at:iso(-10),issue:1,...o});
 const pick=(sig,opts={},choice={mode:'auto',allowPaid:true})=>selectExecutor(choice,executorState([],[],config,now,sig),{now,...opts}).executor;
 assert.equal(pick(signal()),'claude');
 assert.equal(pick(signal({status:'rejected',resetAt:iso(60)})),null);
 assert.equal(pick(signal({status:'rejected',resetAt:iso(600)})),'codex');
 assert.equal(pick(signal({status:'rejected',resetAt:iso(-1)})),'claude');
 assert.equal(pick(signal({overageEnabled:true}),{},{mode:'auto',allowPaid:false}),null);
 assert.equal(pick(signal({status:'rejected',resetAt:iso(600)}),{codexBudget:false}),null);
 const low={claude:{enabled:true,state:'available',remaining:10,resetAt:null},codex:{enabled:true,state:'unknown'}};
 assert.equal(selectExecutor({mode:'auto',allowPaid:true},low,{now,complexity:'complex'}).executor,'codex');
 assert.equal(selectExecutor({mode:'auto',allowPaid:true},low,{now,complexity:'simple'}).executor,'claude');
 assert.equal(selectExecutor({mode:'auto',allowPaid:false},low,{now,complexity:'complex'}).executor,'claude');
 assert.equal(complexityOf(pack()),'simple');
 assert.equal(complexityOf(makeMultiBatch({id,name:'x',tasks:Array.from({length:10},()=>({description:'d',acceptance:'a'})),paths:'docs/TEST.md',approved:true})),'complex');
});
test('attempt limits include Claude; API reservation counts only paid providers',()=>{
 const now=new Date(iso(60)),config={enabled:true,claudeEnabled:true,start:'2026-12-26'},batch={number:1,executor:'claude',created_at:iso(),run:{status:'in_progress',created_at:iso()}};
 assert.equal(quota([],config,now,false,[batch]).reason,'Има активен пакет.');
 const done={...batch,run:{...batch.run,status:'completed'}};
 const q=quota([{display_title:'NED-AI-APPROVED #1',status:'completed',created_at:iso()}],config,now,false,[done]);
 assert.equal(q.count,1);assert.equal(q.reserve,0);assert.equal(q.canSubmit,true);
 assert.deepEqual(q.dailyEligible,{claude:true,codex:false});assert.equal(q.claudeToday,1);
 assert.equal(quota([],config,now,true,[done]).canSubmit,false);
 const five=Array.from({length:5},(_,i)=>({...done,number:i+1}));
 const full=quota([],config,now,false,five);assert.equal(full.canSubmit,false);assert.equal(full.count,5);
 assert.equal(full.reason,'Квотата от опити за пилота е изчерпана.');
 assert.equal(quota([],config,new Date(iso(1440)),false,[done]).dailyEligible.codex,true);
 assert.equal(quota([],{...config,claudeEnabled:false},now,false,[done]).canSubmit,false);
 assert.equal(apiReserved([{type:'reserve',at:iso()}],[done,{executor:'codex',run:{created_at:iso()}}],project.budget,now),1.85);
});
test('second project works by configuration only and shares the single active slot',async()=>{
 const w=world();available(w);w.now+=1000;
 const demo={...project,id:'demo',name:'Demo',repo:'nedkoradev/demo',hub:'demo',journalTitle:'Demo journal',env:Object.fromEntries(Object.keys(project.env).map(k=>[k,'DEMO_'+k.toUpperCase()]))};
 const inner=w.fetcher;w.fetcher=async(url,o={})=>{
  if(!url.includes('/repos/nedkoradev/demo'))return inner(url,o);
  assert.equal(o.headers.Authorization,'Bearer demo-token');
  if(url.endsWith('/issues/5'))return Response.json({title:'Demo journal',user:{login:'nedkoradev'},state:'open'});
  return Response.json(url.includes('/runs')?{total_count:0,workflow_runs:[]}:[]);
 };
 const env={DEMO_TOKEN:'demo-token',DEMO_JOURNAL:'5',DEMO_START:'2026-12-26',DEMO_SUBMIT:'1',DEMO_CLAUDE:'1'};
 await withServer(w,async call=>{
  assert.equal((await call('/api/status?project=demo')).data.pilot.canSubmit,true);
  await call('/api/batches',pack());
  assert.match((await call('/api/status?project=demo')).data.pilot.reason,/активна разработка по NED-IQ/);
  assert.equal((await call('/api/status?project=missing')).code,404);
 },{registry:{nediq:project,demo},env});
});
test('hub status is planned without a linked package and is never "done" without evidence',()=>{
 assert.deepEqual(hubStatuses([{queueState:'merged',issue:1}],[]),{});
 const plan={hubTask:'t',queueState:'merged',issue:1};
 assert.equal(hubStatuses([plan],[{number:1,pr:{merged:true,deployed:false}}]).t.status,'Тестване');
 assert.equal(hubStatuses([plan],[{number:1,pr:{merged:true,deployed:true}}]).t.status,'Публикувана');
});

test('medium package needs explicit scoped approval, launches only Claude and never permits paid routing',async()=>{
 const w=world();available(w);w.now+=1000;
 const batch={...makeBatch({id,name:'Шкаф',description:'Добави шаблон',acceptance:'Тест',paths:'cabinet-generator.mjs',approved:true,policy:project.policy}),choice:{mode:'claude',allowPaid:false}};
 assert.equal(batch.body.risk,'medium');
 await withServer(w,async call=>{
  assert.equal((await call('/api/batches',batch)).code,409);
  assert.equal((await call('/api/batches',{...batch,mediumApproved:true,choice:{mode:'codex',allowPaid:true}})).code,409);
  assert.equal((await call('/api/batches',{...batch,mediumApproved:true,choice:{mode:'auto',allowPaid:true}})).code,409);
  assert.equal(w.issues.length,0);
  const result=await call('/api/batches',{...batch,mediumApproved:true});
  assert.equal(result.code,201,JSON.stringify(result));assert.equal(result.data.next.executor,'claude');
  assert.equal(w.launches,1);assert.equal(w.issues.length,1);
  assert.equal((await call('/api/status')).data.plans[0].mediumApproved,true);
  const issue=w.issues[0];assert.equal(readTask(issue,project).risk,'medium');
  assert.throws(()=>readTask({...issue,body:JSON.stringify({...JSON.parse(issue.body),risk:'low'})},project));
  assert.equal((await call('/api/status')).data.api.reservedToday,0);
 });
});

test('medium Claude context fits full project instructions and functional sources, still bounded',()=>{
 const task={risk:'medium',paths:['cabinet-generator.mjs'],tasks:[{description:'Шкаф',acceptance:'Тест'}]};
 const files={'cabinet-generator.mjs':'x'.repeat(110000)},instructions={'AGENTS.md':'x'.repeat(60000),'PROJECT_CONTEXT.md':'x'.repeat(93000)};
 assert.ok(Buffer.byteLength(buildPrompt(project,task,files,instructions))>240000);
 assert.throws(()=>buildPrompt(project,{...task,risk:'low'},files,instructions),/Контекстът/);
 assert.throws(()=>buildPrompt(project,task,{'cabinet-generator.mjs':'x'.repeat(330000)},instructions),/Контекстът/);
});

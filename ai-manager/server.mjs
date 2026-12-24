import http from 'node:http';
import {pathToFileURL} from 'node:url';
import {randomUUID} from 'node:crypto';
import {normalizeObservation,normalizeChoice,batchExecutor,executorState,selectExecutor,fallbackEligible,confirmedExecutorQuota} from './executors.mjs';
import {makeMultiBatch,MAX_RESERVE} from './logic.mjs';
import {Fault,sofiaDay,inPilot,repoPath,project,uuid,readJournal,append,plannerBudget,queueOf,planWithAI,inspectCandidate,findPR,openCandidatePR,reviewCandidate,verifyChecks,verifyScheduler,branchName} from './manager.mjs';
export {sofiaDay};
const ORIGIN='https://nedkoradev.github.io', OWNER='nedkoradev', API='https://api.github.com', PREFIX='NED-AI-APPROVED #';
const safeId=s=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(s);
export function quota(runs,config,now=new Date(),incomplete=false){
 const active=inPilot(now,config.start),today=sofiaDay(now),qualified=runs.filter(r=>r.display_title?.startsWith(PREFIX));
 const inWindow=qualified.filter(r=>inPilot(new Date(r.created_at),config.start)),count=inWindow.length;
 const reason=!config.enabled?'Подаването не е разрешено от сървъра.':!active?'Извън одобрения 7-дневен прозорец.':incomplete?'Историята на опитите е непълна.':qualified.some(r=>r.status!=='completed')?'Има активен пакет.':count>=5?'Квотата от пет опита е изчерпана.':inWindow.some(r=>sofiaDay(new Date(r.created_at))===today)?'Вече има опит за днес.':'';
 return {active,count,reserve:Number((count*MAX_RESERVE).toFixed(2)),canSubmit:!reason,reason};
}
async function boundedFetch(url,options={},fetcher=fetch){return fetcher(url,{...options,redirect:'error',signal:AbortSignal.timeout(15000)})}
export async function verifyOwner(auth,fetcher=fetch){
 if(typeof auth!=='string'||!/^Bearer [A-Za-z0-9._-]{20,8192}$/.test(auth))throw new Fault(401,'Необходим е вход с Google.');
 const token=auth.slice(7);let claims;
 try{claims=JSON.parse(Buffer.from(token.split('.')[1],'base64url').toString('utf8'))}catch{throw new Fault(401,'Невалиден вход.')}
 if(!safeId(claims.sub)||claims.aud!=='my-tools-82534'||claims.email_verified!==true||claims.firebase?.sign_in_provider!=='google.com')throw new Fault(403,'Няма разрешен достъп.');
 const url='https://firestore.googleapis.com/v1/projects/my-tools-82534/databases/(default)/documents/users/'+encodeURIComponent(claims.sub)+'/projects/nediq/tasks?pageSize=1';
 const res=await boundedFetch(url,{headers:{Authorization:auth}},fetcher);
 if(!res.ok)throw new Fault(res.status===401?401:403,'Облачният собственик не е потвърден.');
 return claims.sub;
}
async function backlogFor(auth,uid,fetcher){
 const url='https://firestore.googleapis.com/v1/projects/my-tools-82534/databases/(default)/documents/users/'+encodeURIComponent(uid)+'/projects/nediq/tasks?pageSize=100';
 const r=await boundedFetch(url,{headers:{Authorization:auth}},fetcher);if(!r.ok)throw new Fault(503,'Списъкът в Projects Hub не е достъпен.');
 const d=await r.json();return (d.documents||[]).filter(x=>!x.fields?.done?.booleanValue&&!x.fields?.deleted?.booleanValue).map(x=>x.fields?.text?.stringValue||'').join('\n---\n').slice(0,4500);
}
function makeGithub(token,fetcher){return async (path,options={})=>{
 if(!token)throw new Fault(503,'Няма настроена сървърна GitHub връзка.');
 const res=await boundedFetch(API+path,{...options,headers:{Authorization:'Bearer '+token,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28',...(options.body?{'Content-Type':'application/json'}:{})}},fetcher);
 if(!res.ok)throw new Fault(502,'GitHub не потвърди заявката (HTTP '+res.status+').');
 return res.json();
}}
const runInfo=r=>({id:r.id,status:r.status,conclusion:r.conclusion,created_at:r.created_at,display_title:r.display_title,head_sha:r.head_sha});
async function collect(gh,config,fetcher,now){
 const [history,issues,open,pulls,release,events]=await Promise.all([
  gh(repoPath+'/actions/workflows/'+project.worker+'/runs?event=issues&per_page=100'),
  gh(repoPath+'/issues?state=all&per_page=100&sort=created&direction=desc'),
  gh(repoPath+'/issues?state=open&per_page=100&sort=created&direction=desc'),
  gh(repoPath+'/pulls?state=all&per_page=100&sort=created&direction=desc'),
  boundedFetch(project.release,{},fetcher).then(r=>r.ok?r.json():null).catch(()=>null),
  readJournal(gh,config.journal)
 ]);
 const runs=history.workflow_runs||[],p=quota(runs,config,now,history.total_count>runs.length||open.length>=100);
 const all=[...new Map([...issues,...open].map(i=>[i.number,i])).values()];
 const batches=all.filter(x=>!x.pull_request&&x.user?.login===OWNER&&x.title?.startsWith('[NED-AI] ')).map(x=>{
  const run=runs.find(r=>r.display_title===PREFIX+x.number);
  const pr=run&&pulls.find(y=>y.head?.ref===branchName({number:x.number,run}));
  const sha=release?.commit||release?.sha||release?.revision||release?.buildRevision;
  const decision=x.state==='closed'&&x.state_reason==='not_planned'?'rejected':pr?.merged_at?'merged':null;
  let paths=[];try{paths=JSON.parse(x.body).paths||[]}catch{}
  return {number:x.number,title:x.title,body:x.body,executor:batchExecutor(x),state:x.state,decision,paths,created_at:x.created_at,run:run?runInfo(run):null,pr:pr?{number:pr.number,state:pr.state,merged:!!pr.merged_at,deployed:!!pr.merged_at&&!!sha&&sha===pr.merge_commit_sha}:null};
 });
 if(batches.some(x=>!x.run&&x.state==='open'&&now-Date.parse(x.created_at)<10*60*1000)){p.canSubmit=false;p.reason='Има ново задание без потвърден run.'}
 if(batches.some(x=>x.run?.conclusion==='success'&&x.decision!=='rejected'&&!x.pr?.merged)){p.canSubmit=false;p.reason='Има предишен кандидат, който още не е приключен.'}
 const plans=queueOf(events,batches),budget=plannerBudget(events,config.start,now),executors=executorState(events,batches,config,now);
 if(plans.some(p=>p.queueState==='running'&&!batches.find(b=>b.number===p.issue)?.run)){p.canSubmit=false;p.reason='Има възложен пакет без потвърден run.';}
 if(plans.some(p=>p.queueState==='dispatching')||events.some(e=>e.type==='manual-dispatch-intent'&&!batches.some(b=>b.title.endsWith(' · '+e.id)))){p.canSubmit=false;p.reason='Има непотвърдено възлагане. Не се повтаря автоматично.';}
 return {pilot:p,batches,release:release?{version:typeof release.version==='string'?release.version:null}:null,executors,capabilities:{executorRouting:true,planner:!!config.plannerKey&&!!config.journal,review:config.reviewEnabled&&!!config.journal,merge:config.mergeEnabled&&config.reviewEnabled&&!!config.journal,scheduler:!!config.schedulerEmail&&!!config.schedulerAudience,project:project.name,executor:project.executor},events,plans,budget,day:sofiaDay(now)};
}
async function readJson(req){
 if(!String(req.headers['content-type']||'').startsWith('application/json'))throw new Fault(415,'Очаква се JSON.');
 const chunks=[];let size=0;for await(const c of req){size+=c.length;if(size>20000)throw new Fault(413,'Твърде голяма заявка.');chunks.push(c)}
 try{return JSON.parse(Buffer.concat(chunks).toString('utf8'))}catch{throw new Fault(400,'Невалидна заявка.')}
}
async function submit(gh,status,batch,executor='codex'){
 const existing=status.batches.find(x=>x.title.endsWith(' · '+batch.id));if(existing)return {number:existing.number,existing:true};
 if(!status.pilot.canSubmit)throw new Fault(409,status.pilot.reason);
 const title='[NED-AI] '+batch.name+' · '+batch.id;
 const issue=await gh(repoPath+'/issues',{method:'POST',body:JSON.stringify({title,body:JSON.stringify({...batch.body,...(executor==='claude'?{executor:'claude'}:{})})})});
 if(!Number.isInteger(issue.number))throw new Fault(502,'Няма потвърден номер на задание.');return {number:issue.number};
}
const selectBatch=(status,number)=>{const b=status.batches.find(b=>b.number===number);if(!b)throw new Fault(404,'Заданието не е намерено.');return b;};
async function candidateView(gh,b){
 const c=await inspectCandidate(gh,b);
 const files=await Promise.all(c.files.map(async f=>{
  let content=null;if(f.path.endsWith('.md')){const file=await gh(`${repoPath}/contents/${f.path.split('/').map(encodeURIComponent).join('/')}?ref=${c.head}`);if(file.encoding==='base64'&&file.size<=30000)content=Buffer.from(file.content,'base64').toString('utf8');}
  return {...f,patch:f.patch?.slice(0,12000)||null,content};
 }));
 return {...c,files};
}
async function closeIssue(gh,b,reason){const response=await gh(`${repoPath}/issues/${b.number}`,{method:'PATCH',body:JSON.stringify({state:'closed',state_reason:reason})});if(response.state!=='closed')throw new Fault(502,'Приключването не е потвърдено.');}
async function tick(gh,status,config,now,fetcher){
 // One operation per tick; the persisted authorization survives tab close/restart.
 if(!config.enabled||!status.pilot.active||!config.journal)return {action:'paused',reason:'Пилотът не е активен.'};
 const hour=Number(new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Sofia',hour:'2-digit',hourCycle:'h23'}).format(now));
 if(hour>=18&&!status.events.some(e=>e.type==='daily-report'&&e.day===status.day)){
  const today=status.batches.filter(b=>b.run?.created_at&&sofiaDay(new Date(b.run.created_at))===status.day);
  const events=status.events.filter(e=>sofiaDay(new Date(e.at))===status.day);
  const summary={type:'daily-report',id:randomUUID(),day:status.day,workerAttempts:today.length,claudeAttempts:today.filter(b=>b.executor==='claude').length,codexAttempts:today.filter(b=>b.executor==='codex').length,candidates:today.filter(b=>b.run.conclusion==='success').length,merged:today.filter(b=>b.pr?.merged).length,pending:status.plans.filter(p=>['queued','dispatching','running','candidate'].includes(p.queueState)).length,plannerEstimate:+events.filter(e=>['plan','review'].includes(e.type)).reduce((n,e)=>n+(e.estimatedUsd||0),0).toFixed(6),workerReserve:+(today.length*MAX_RESERVE).toFixed(2)};
  await append(gh,config.journal,summary);return {action:'daily-report',reason:'Дневният отчет е записан в частния журнал.'};
 }
 const p=status.plans.find(p=>p.queueState==='candidate'&&p.autoPR);
 if(p){
  if(!config.reviewEnabled)return {action:'waiting',reason:'Няма разрешение за създаване на PR.'};
  const b=selectBatch(status,p.issue),inspection=await inspectCandidate(gh,b);
  let review=status.events.find(e=>e.type==='review'&&e.head===inspection.head);
  if(!review){if(!status.budget.canPlan||!config.plannerKey)return {action:'waiting',reason:'Очаква квота за независим преглед.'};review=await reviewCandidate({gh,b,inspection,events:status.events,config,now,fetcher,id:randomUUID()});return {action:'reviewed',verdict:review.verdict,issue:b.number};}
  if(review.verdict!=='pass')return {action:'waiting',reason:'AI прегледът изисква човешко решение.'};
  const pr=await findPR(gh,b);
  if(!pr){const created=await openCandidatePR(gh,b,inspection);return {action:'pr-opened',pr:created.number,issue:b.number};}
  if(pr.merged_at){await closeIssue(gh,b,'completed');return {action:'closed',issue:b.number};}
  if(!p.autoMerge||!config.mergeEnabled)return {action:'waiting',reason:'PR очаква приемане/сливане.'};
  if(!await verifyChecks(gh,pr,inspection.head))return {action:'waiting',reason:'Очакват се успешни задължителни CI проверки на точния кандидат.'};
  const main=await gh(repoPath+'/git/ref/heads/main');if(main.object?.sha!==b.run.head_sha)return {action:'waiting',reason:'Основният клон е променен. Необходимо е безопасно обновяване/преглед.'};
  // Only an explicitly authorized plan, independent pass, verified PR checks, exact head and base.
  const result=await gh(`${repoPath}/pulls/${pr.number}/merge`,{method:'PUT',body:JSON.stringify({sha:inspection.head,merge_method:'squash'})});if(!result.merged)throw new Fault(409,'GitHub не потвърди сливането.');
  await closeIssue(gh,b,'completed');return {action:'merged',pr:pr.number,issue:b.number,sha:result.sha};
 }
 // Confirm a provider quota event from the trusted workflow, not an AI message.
 for(const plan of status.plans.filter(p=>p.queueState==='failed'&&!p.fallback)){
  const batch=status.batches.find(b=>b.number===plan.issue);
  if(!['claude','codex'].includes(batch?.executor)||batch.run?.conclusion!=='failure'||status.events.some(e=>e.type==='executor-quota'&&e.issue===batch.number))continue;
  if(await confirmedExecutorQuota(gh,repoPath,batch)){
   await append(gh,config.journal,{type:'executor-quota',id:randomUUID(),provider:batch.executor,issue:batch.number,run:batch.run.id});
   return {action:'quota-detected',reason:batch.executor+' потвърди изчерпан лимит. Няма приложени промени; следващият разрешен слот може да използва друг изпълнител.',issue:batch.number};
  }
 }
 const retry=status.plans.find(p=>fallbackEligible(p,status.batches.find(b=>b.number===p.issue))&&status.events.some(e=>e.type==='executor-quota'&&e.issue===p.issue));
 if(retry){
  if(!status.pilot.canSubmit)return {action:'waiting',reason:status.pilot.reason};
  const previous=selectBatch(status,retry.issue);
  const choice=selectExecutor({mode:previous.executor==='claude'?'codex':'claude',allowPaid:retry.choice.allowPaid===true},status.executors);
  if(!choice.executor)return {action:'waiting',reason:choice.reason};
  if(!await confirmedExecutorQuota(gh,repoPath,previous))return {action:'waiting',reason:'Липсва потвърждение, че няма кандидат от предишния опит.'};
  const attemptId=randomUUID();
  await append(gh,config.journal,{type:'fallback-intent',id:retry.id,attemptId,previousIssue:retry.issue,executor:choice.executor,reason:'Потвърден отказ по квота на '+previous.executor+'; '+choice.reason});
  const result=await submit(gh,status,{...retry.batch,id:attemptId},choice.executor);
  return {action:'dispatched',issue:result.number,executor:choice.executor};
 }
 const queued=status.plans.find(p=>p.queueState==='queued');
 if(queued&&status.pilot.canSubmit){const selection=selectExecutor(queued.choice||{mode:'codex',allowPaid:true},status.executors);if(!selection.executor)return {action:'waiting',reason:selection.reason};await append(gh,config.journal,{type:'dispatch-intent',id:queued.id,executor:selection.executor,reason:selection.reason});const result=await submit(gh,status,queued.batch,selection.executor);return {action:'dispatched',issue:result.number,executor:selection.executor};}
 return {action:'waiting',reason:status.pilot.reason||'Няма одобрени пакети в опашката.'};
}
export function createServer({token=process.env.GITHUB_TOKEN,start=process.env.NED_AI_PILOT_START,enabled=process.env.NED_AI_SUBMIT_ENABLED==='1',journal=Number(process.env.NED_AI_JOURNAL_ISSUE)||0,plannerKey=process.env.OPENAI_PLANNER_KEY,reviewEnabled=process.env.NED_AI_REVIEW_ENABLED==='1',mergeEnabled=process.env.NED_AI_MERGE_ENABLED==='1',schedulerEmail=process.env.NED_AI_SCHEDULER_EMAIL,schedulerAudience=process.env.NED_AI_SCHEDULER_AUDIENCE,claudeEnabled=process.env.NED_AI_CLAUDE_ENABLED==='1',fetcher=fetch,now=()=>new Date()}={}){
 const config={start,enabled,journal,plannerKey,reviewEnabled,mergeEnabled,schedulerEmail,schedulerAudience,claudeEnabled},gh=makeGithub(token,fetcher);let pending=false;
 return http.createServer(async(req,res)=>{
  res.setHeader('Cache-Control','no-store');res.setHeader('Content-Type','application/json; charset=utf-8');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Vary','Origin');
  const json=(status,value)=>{res.statusCode=status;res.end(JSON.stringify(value))};
  const scheduled=req.method==='POST'&&req.url==='/api/scheduled-tick';
  if(!scheduled){if(req.headers.origin!==ORIGIN)return json(403,{error:'Неразрешен произход.'});res.setHeader('Access-Control-Allow-Origin',ORIGIN);res.setHeader('Access-Control-Allow-Headers','Authorization, Content-Type');res.setHeader('Access-Control-Allow-Methods','GET, POST, OPTIONS');if(req.method==='OPTIONS'){res.statusCode=204;return res.end();}}
  try{
   let uid;if(scheduled){await verifyScheduler(req.headers.authorization,config,fetcher,now());if(!config.enabled||!inPilot(now(),config.start))return json(200,{action:'paused',reason:'Пилотът не е активен.'});}else uid=await verifyOwner(req.headers.authorization,fetcher);
   if(req.method==='GET'&&req.url==='/api/status')return json(200,await collect(gh,config,fetcher,now()));
   if(req.method==='GET'&&/^\/api\/candidate\/[1-9]\d*$/.test(req.url)){
    const status=await collect(gh,config,fetcher,now());return json(200,await candidateView(gh,selectBatch(status,Number(req.url.split('/').pop()))));
   }
   if(req.method!=='POST'||!['/api/executors','/api/batches','/api/plan','/api/approve','/api/cancel','/api/decision','/api/tick','/api/scheduled-tick'].includes(req.url))throw new Fault(404,'Непозната операция.');
   if(pending)throw new Fault(409,'Има активна операция. Няма автоматично повторение.');pending=true;
   try{
    const status=await collect(gh,config,fetcher,now());
    const current=await gh('/user');if(current.login!==OWNER)throw new Fault(403,'GitHub токенът не е на собственика.');
    if(req.url==='/api/tick'||scheduled)return json(200,await tick(gh,status,config,now(),fetcher));
    const b=await readJson(req);
    if(req.url==='/api/batches'){
     if(b?.body?.approval!=='execute-approved-batch'||b?.body?.risk!=='low'||!Array.isArray(b.body.paths))throw new Fault(400,'Неодобрен пакет.');
     let validated;try{validated=makeMultiBatch({id:b.id,name:b.name,tasks:b.body.tasks,paths:b.body.paths.join('\n'),approved:true})}catch(err){throw new Fault(400,err.message)}
     // New clients submit a durable approved plan instead of spending a
     // model call on planning. Legacy clients explicitly approved Codex only.
     if(b.choice){
      if(!uuid(validated.id)||!config.journal||!config.enabled||!status.pilot.active)throw new Fault(409,'Няма активен одобрен пилот и постоянен журнал.');
      let choice;try{choice=normalizeChoice(b.choice)}catch(err){throw new Fault(400,err.message)}
      const previous=status.plans.find(p=>p.id===validated.id);
      if(previous)return json(200,{queued:true,existing:true,number:previous.issue??null});
      await append(gh,journal,{type:'plan',id:validated.id,message:'Ръчно одобрен пакет',reply:'Ръчно одобрен пакет',kind:'plan',batch:validated});
      await append(gh,journal,{type:'approve',id:validated.id,autoPR:false,autoMerge:false,choice});
      const updated=await collect(gh,config,fetcher,now());
      const next=await tick(gh,updated,config,now(),fetcher).catch(e=>({action:'waiting',reason:e.status?e.message:'Следващата операция не е потвърдена.'}));
      return json(201,{queued:true,next,number:next.issue??null});
     }
     const existing=status.batches.find(x=>x.title.endsWith(' · '+validated.id));if(existing)return json(200,{number:existing.number,existing:true});
     if(!status.pilot.canSubmit)throw new Fault(409,status.pilot.reason);
     let choice;try{choice=b.choice?normalizeChoice(b.choice):{mode:'codex',allowPaid:true}}catch(err){throw new Fault(400,err.message)}
     const selection=selectExecutor(choice,status.executors);if(!selection.executor)throw new Fault(409,selection.reason);
     if(config.journal){if(status.events.some(e=>e.type==='manual-dispatch-intent'&&e.id===validated.id))throw new Fault(409,'Този опит е неподтвърден и няма да бъде повторен.');await append(gh,journal,{type:'manual-dispatch-intent',id:validated.id,executor:selection.executor,reason:selection.reason});}
     const result=await submit(gh,status,validated,selection.executor);return json(result.existing?200:201,result);
    }
    if(!config.journal)throw new Fault(503,'Не е настроен постоянен журнал.');
    if(req.url==='/api/executors'){
     // No credentials, account scraping or AI calls: owner records observable quota.
     let observation;try{observation=normalizeObservation(b)}catch(err){throw new Fault(400,err.message)}
     await append(gh,journal,{type:'executor-observation',id:randomUUID(),...observation});
     return json(200,{saved:true});
    }
    if(req.url==='/api/plan'){
     if(b.approved!==true)throw new Fault(400,'Необходим е одобрен AI разход.');
     return json(200,await planWithAI({gh,events:status.events,config,now:now(),fetcher,message:b.message,id:b.id,backlog:await backlogFor(req.headers.authorization,uid,fetcher)}));
    }
    if(req.url==='/api/approve'||req.url==='/api/cancel'){
     const p=status.plans.find(p=>p.id===b.id);if(!p)throw new Fault(404,'Планът не е намерен.');
     if(req.url==='/api/cancel'){if(p.queueState==='failed'&&p.choice?.mode==='auto'&&!p.fallback&&!p.fallbackCancelled){await append(gh,journal,{type:'fallback-cancel',id:b.id});return json(200,{cancelled:true});}if(!['draft','queued'].includes(p.queueState))throw new Fault(409,'Пакетът вече е възложен или приключен.');await append(gh,journal,{type:'cancel',id:b.id});return json(200,{cancelled:true});}
     if(p.queueState!=='draft'||b.approved!==true||!status.pilot.active||!config.enabled)throw new Fault(409,'Няма чернова или пилотът не е разрешен.');
     if(b.autoPR===true&&!config.reviewEnabled||b.autoMerge===true&&(!b.autoPR||!config.mergeEnabled))throw new Fault(409,'Не са разрешени избраните операции.');
     let choice;try{choice=b.choice?normalizeChoice(b.choice):{mode:'codex',allowPaid:true}}catch(err){throw new Fault(400,err.message)}
     await append(gh,journal,{type:'approve',id:b.id,autoPR:b.autoPR===true,autoMerge:b.autoMerge===true,choice});
     // approval persists even if quota is blocked. Do not spend if no slot.
     const updated=await collect(gh,config,fetcher,now());
     const next=await tick(gh,updated,config,now(),fetcher).catch(e=>({action:'waiting',reason:e.status?e.message:'Следващата операция не е потвърдена.'}));
     return json(200,{queued:true,next});
    }
    if(req.url==='/api/decision'){
     const batch=selectBatch(status,b.number);
     if(b.approved!==true||batch.run?.status!=='completed'||batch.run.conclusion!=='success'||batch.state==='closed'||batch.pr?.merged)throw new Fault(409,'Кандидатът не очаква решение.');
     if(['reject','revise'].includes(b.action)){
      const pr=await findPR(gh,batch);if(pr?.state==='open'||pr?.merged_at)throw new Fault(409,'Първо приключи отворения PR; слят PR не може да бъде отхвърлен.');
      const feedback=typeof b.feedback==='string'?b.feedback.trim().slice(0,2000):'';
      if(b.action==='revise'&&!feedback)throw new Fault(400,'Опиши необходимата доработка.');
      await append(gh,journal,{type:'decision',id:randomUUID(),issue:batch.number,decision:b.action,feedback});await closeIssue(gh,batch,'not_planned');return json(200,{closed:true});
     }
     if(!config.reviewEnabled)throw new Fault(503,'Backend още няма разрешение за PR и преглед.');
     const inspection=await inspectCandidate(gh,batch);
     if(b.head!==inspection.head)throw new Fault(409,'Кандидатът се е променил; прегледай го отново.');
     if(b.action==='review')return json(200,await reviewCandidate({gh,b:batch,inspection,events:status.events,config,now:now(),fetcher,id:randomUUID()}));
     if(b.action==='accept'){
      const pr=await openCandidatePR(gh,batch,inspection);await append(gh,journal,{type:'decision',id:randomUUID(),issue:batch.number,decision:'accepted-for-pr',head:inspection.head,pr:pr.number});return json(200,{pr:pr.number});
     }
     throw new Fault(400,'Непознато решение.');
    }
    throw new Fault(404,'Непозната операция.');
   }finally{pending=false}
  }catch(err){return json(err.status||502,{error:err.status?err.message:'Неуспешна връзка със сървърните услуги.'})}
 });
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)createServer().listen(Number(process.env.PORT)||8080,'0.0.0.0');

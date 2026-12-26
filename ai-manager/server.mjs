import http from 'node:http';
import {pathToFileURL} from 'node:url';
import {randomUUID} from 'node:crypto';
import {normalizeObservation,normalizeChoice,batchExecutor,executorState,selectExecutor,complexityOf,fallbackEligible,confirmedExecutorQuota} from './executors.mjs';
import {PROJECTS,DEFAULT_PROJECT,GLOBAL_API_DAILY_USD,activeProjects} from './projects.mjs';
import {parseWorker,workerRun,latestSignal} from './worker-protocol.mjs';
import {makeMultiBatch,riskForPaths} from './logic.mjs';
import {Fault,sofiaDay,inPilot,pathOf,uuid,readJournal,append,plannerBudget,queueOf,planWithAI,inspectCandidate,findPR,openCandidatePR,reviewCandidate,verifyChecks,verifyScheduler,branchName} from './manager.mjs';
export {sofiaDay};
const ORIGIN='https://nedkoradev.github.io', API='https://api.github.com', PREFIX='NED-AI-APPROVED #', PUBLISH='NED-AI-PUBLISH #';
const usd=n=>+n.toFixed(6);
const safeId=s=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(s);
// Attempts are counted per task issue, whichever executor was used.
export function quota(runs,config,now=new Date(),incomplete=false,batches=[]){
 const budget=(config.project||PROJECTS[DEFAULT_PROJECT]).budget,active=inPilot(now,config.start,budget.pilotDays),today=sofiaDay(now);
 const attempts=new Map(runs.filter(r=>r.display_title?.startsWith(PREFIX)).map(r=>[Number(r.display_title.slice(PREFIX.length)),{...r,executor:'codex'}]));
 for(const b of batches)if(b.executor==='claude')attempts.set(b.number,{created_at:b.created_at,status:b.run?.status??'queued',executor:'claude'});
 const qualified=[...attempts.values()],inWindow=qualified.filter(r=>inPilot(new Date(r.created_at),config.start,budget.pilotDays)),count=inWindow.length;
 const daily=inWindow.filter(r=>sofiaDay(new Date(r.created_at))===today),claudeToday=daily.filter(r=>r.executor==='claude').length;
 // Paid Codex keeps the existing one-attempt rule (its workflow checks all runs).
 const dailyEligible={claude:!!config.claudeEnabled&&claudeToday<budget.claudeAttemptsPerDay,codex:daily.length<budget.attemptsPerDay};
 const reason=!config.enabled?'Подаването не е разрешено от сървъра.':!active?'Извън одобрения 7-дневен прозорец.':incomplete?'Историята на опитите е непълна.':qualified.some(r=>r.status!=='completed')?'Има активен пакет.':count>=budget.attemptsPerPilot?'Квотата от опити за пилота е изчерпана.':!dailyEligible.claude&&!dailyEligible.codex?'Дневният лимит за опити е достигнат.':'';
 return {active,count,dailyEligible,claudeToday,claudeDailyLimit:budget.claudeAttemptsPerDay,reserve:Number((inWindow.filter(r=>r.executor!=='claude').length*budget.codexReserveUsd).toFixed(2)),canSubmit:!reason,reason};
}
// Conservative daily reservation for paid APIs only. Subscription use is not money here.
export function apiReserved(events,batches,budget,now){
 const today=sofiaDay(now),same=t=>t&&sofiaDay(new Date(t))===today;
 return usd(batches.filter(b=>b.executor!=='claude'&&same(b.run?.created_at||b.created_at)).length*budget.codexReserveUsd+events.filter(e=>e.type==='reserve'&&same(e.at)).length*budget.plannerReserveUsd);
}
async function boundedFetch(url,options={},fetcher=fetch){return fetcher(url,{...options,redirect:'error',signal:AbortSignal.timeout(15000)})}
export async function verifyOwner(auth,fetcher=fetch,hub='nediq'){
 if(typeof auth!=='string'||!/^Bearer [A-Za-z0-9._-]{20,8192}$/.test(auth))throw new Fault(401,'Необходим е вход с Google.');
 const token=auth.slice(7);let claims;
 try{claims=JSON.parse(Buffer.from(token.split('.')[1],'base64url').toString('utf8'))}catch{throw new Fault(401,'Невалиден вход.')}
 if(!safeId(claims.sub)||claims.aud!=='my-tools-82534'||claims.email_verified!==true||claims.firebase?.sign_in_provider!=='google.com')throw new Fault(403,'Няма разрешен достъп.');
 const url='https://firestore.googleapis.com/v1/projects/my-tools-82534/databases/(default)/documents/users/'+encodeURIComponent(claims.sub)+'/projects/'+hub+'/tasks?pageSize=1';
 const res=await boundedFetch(url,{headers:{Authorization:auth}},fetcher);
 if(!res.ok)throw new Fault(res.status===401?401:403,'Облачният собственик не е потвърден.');
 return claims.sub;
}
async function backlogFor(auth,uid,fetcher,hub){
 const url='https://firestore.googleapis.com/v1/projects/my-tools-82534/databases/(default)/documents/users/'+encodeURIComponent(uid)+'/projects/'+hub+'/tasks?pageSize=100';
 const tasks=[];let pageToken=null;
 for(let page=0;page<5;page++){
  const r=await boundedFetch(url+(pageToken?'&pageToken='+encodeURIComponent(pageToken):''),{headers:{Authorization:auth}},fetcher);if(!r.ok)throw new Fault(503,'Списъкът в Projects Hub не е достъпен.');
  const d=await r.json();for(const x of d.documents||[]){
   if(x.fields?.done?.booleanValue||x.fields?.deleted?.booleanValue)continue;
   const id=x.name?.split('/').at(-1),text=x.fields?.text?.stringValue;
   if(!safeId(id)||typeof text!=='string')throw new Fault(503,'Невалидна задача в Projects Hub.');
   tasks.push({id,text});
  }
  pageToken=d.nextPageToken;if(!pageToken)return tasks;
 }
 throw new Fault(413,'Твърде много задачи в Projects Hub. Няма AI заявка.');
}
function makeGithub(token,fetcher,project){return Object.assign(async (path,options={})=>{
 if(!token)throw new Fault(503,'Няма настроена сървърна GitHub връзка.');
 const res=await boundedFetch(API+path,{...options,headers:{Authorization:'Bearer '+token,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28',...(options.body?{'Content-Type':'application/json'}:{})}},fetcher);
 if(!res.ok)throw new Fault(502,'GitHub не потвърди заявката (HTTP '+res.status+').');
 return res.json();
},{project})}
const runInfo=r=>({id:r.id,status:r.status,conclusion:r.conclusion,created_at:r.created_at,display_title:r.display_title,head_sha:r.head_sha,...(r.runtime?{runtime:r.runtime,stage:r.stage,reason:r.reason}:{})});
async function collect(gh,config,fetcher,now){
 const project=gh.project,repoPath=pathOf(gh),OWNER=project.owner;
 const [history,issues,open,pulls,release,events]=await Promise.all([
  gh(repoPath+'/actions/workflows/'+project.executors.codex.workflow+'/runs?event=issues&per_page=100'),
  gh(repoPath+'/issues?state=all&per_page=100&sort=created&direction=desc'),
  gh(repoPath+'/issues?state=open&per_page=100&sort=created&direction=desc'),
  gh(repoPath+'/pulls?state=all&per_page=100&sort=created&direction=desc'),
  boundedFetch(project.release,{},fetcher).then(r=>r.ok?r.json():null).catch(()=>null),
  readJournal(gh,config.journal)
 ]);
 const runs=history.workflow_runs||[];
 const all=[...new Map([...issues,...open].map(i=>[i.number,i])).values()];
 const tasks=all.filter(x=>!x.pull_request&&x.user?.login===OWNER&&x.title?.startsWith('[NED-AI] '));
 // The worker reports through task comments. Old closed tasks are not re-read.
 const claudeTasks=tasks.filter(x=>batchExecutor(x)==='claude').sort((a,b)=>b.number-a.number).filter((x,i)=>i<project.budget.attemptsPerPilot||x.state==='open').slice(0,10);
 const workers=new Map(await Promise.all(claudeTasks.map(async x=>[x.number,parseWorker(await gh(repoPath+'/issues/'+x.number+'/comments?per_page=100'),OWNER)])));
 const batches=tasks.map(x=>{
  const published=runs.find(r=>r.display_title===PUBLISH+x.number),worker=workers.get(x.number);
  const run=batchExecutor(x)==='claude'?workerRun(x,worker,events,published,now):runs.find(r=>r.display_title===PREFIX+x.number);
  const pr=run&&pulls.find(y=>y.head?.ref===branchName({number:x.number,run}));
  const sha=release?.commit||release?.sha||release?.revision||release?.buildRevision;
  const decision=x.state==='closed'&&x.state_reason==='not_planned'?'rejected':pr?.merged_at?'merged':null;
  let paths=[];try{paths=JSON.parse(x.body).paths||[]}catch{}
  return {number:x.number,title:x.title,body:x.body,executor:batchExecutor(x),state:x.state,decision,paths,created_at:x.created_at,run:run?runInfo(run):null,worker:worker?.result?{status:worker.result.status,summary:worker.result.summary||null,minutes:worker.result.minutes??null,usage:worker.result.usage||null}:null,pr:pr?{number:pr.number,head:pr.head?.sha,state:pr.state,merged:!!pr.merged_at,deployed:!!pr.merged_at&&!!sha&&sha===pr.merge_commit_sha}:null};
 });
 // Evidence for the Testing status: required checks of the exact open PR head.
 for(const b of batches)if(b.pr?.state==='open'&&/^[a-f0-9]{40}$/.test(b.pr.head||'')){
  const checks=await gh(repoPath+'/actions/workflows/'+project.tests.workflow+'/runs?event=pull_request&head_sha='+b.pr.head+'&per_page=10').catch(()=>null);
  const check=checks?.workflow_runs?.find(r=>r.head_sha===b.pr.head);b.pr.checks=check?(check.status==='completed'?check.conclusion:'running'):null;
 }
 const p=quota(runs,config,now,history.total_count>runs.length||open.length>=100,batches);
 if(batches.some(x=>!x.run&&x.state==='open'&&now-Date.parse(x.created_at)<10*60*1000)){p.canSubmit=false;p.reason='Има ново задание без потвърден run.'}
 if(batches.some(x=>x.run?.conclusion==='success'&&x.decision!=='rejected'&&!x.pr?.merged)){p.canSubmit=false;p.reason='Има предишен кандидат, който още не е приключен.'}
 const plans=queueOf(events,batches),budget=plannerBudget(events,config.start,now,project.budget),executors=executorState(events,batches,config,now,latestSignal(workers));
 const api={reservedToday:apiReserved(events,batches,project.budget,now),dailyLimit:Math.min(project.budget.apiDailyUsd,GLOBAL_API_DAILY_USD)};
 if(api.reservedToday+project.budget.plannerReserveUsd>api.dailyLimit)budget.canPlan=false;
 if(plans.some(p=>p.queueState==='running'&&!batches.find(b=>b.number===p.issue)?.run)){p.canSubmit=false;p.reason='Има възложен пакет без потвърден run.';}
 if(plans.some(p=>p.queueState==='dispatching')||events.some(e=>e.type==='manual-dispatch-intent'&&!batches.some(b=>b.title.endsWith(' · '+e.id)))){p.canSubmit=false;p.reason='Има непотвърдено възлагане. Не се повтаря автоматично.';}
 return {pilot:p,batches,release:release?{version:typeof release.version==='string'?release.version:null}:null,executors,api,hub:hubStatuses(plans,batches),capabilities:{executorRouting:true,mediumScope:true,claudeWorker:!!config.claudeEnabled,planner:!!config.plannerKey&&!!config.journal,review:config.reviewEnabled&&!!config.journal,merge:config.mergeEnabled&&config.reviewEnabled&&!!config.journal,scheduler:!!config.schedulerEmail&&!!config.schedulerAudience,project:project.name,executor:'Auto / Codex / Claude',projectId:project.id},events,plans,budget,codexReserve:project.budget.codexReserveUsd,day:sofiaDay(now)};
}
// Status of linked Projects Hub tasks. Derived from evidence, never stored or guessed.
export function hubStatuses(plans,batches){
 const result={};
 for(const p of plans){
  if(!p.hubTask)continue;
  const b=batches.find(b=>b.number===p.issue),pr=b?.pr;let status='Планирана',note=null;
  if(['queued','dispatching'].includes(p.queueState))status='Възложена';
  else if(p.queueState==='running')status='Изпълнява се';
  else if(p.queueState==='failed'){status='Блокирана';note=b?.run?.reason||'Неуспешно изпълнение';}
  else if(p.queueState==='candidate'){
   status='Чака одобрение';
   if(pr?.state==='open'&&pr.checks&&pr.checks!=='success'){status=pr.checks==='running'?'Тестване':'Блокирана';note=pr.checks==='running'?null:'Неуспешни задължителни проверки';}
   else if(pr?.state==='open'&&!pr.checks){status='Тестване';note='Проверките още не са потвърдени';}
  }else if(p.queueState==='merged'){status=pr?.deployed?'Публикувана':'Тестване';note=pr?.deployed?null:'Слята; публичната версия още не е потвърдена';}
  else if(['cancelled','rejected'].includes(p.queueState))note=p.queueState==='rejected'?'Кандидатът е отхвърлен':'Пакетът е отменен';
  result[p.hubTask]={status,note,issue:p.issue??null,pr:pr?.number??null,executor:p.selected??null};
 }
 return result;
}
// Starts one execution of the project's own job. No overrides, no retries.
export async function launchJob(project,fetcher){
 const c=project.executors.claude;
 const meta=await boundedFetch('http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token',{headers:{'Metadata-Flavor':'Google'}},fetcher);
 if(!meta.ok)throw new Fault(502,'metadata HTTP '+meta.status);
 const {access_token}=await meta.json();
 const res=await boundedFetch('https://run.googleapis.com/v2/projects/'+c.cloudProject+'/locations/'+c.region+'/jobs/'+c.job+':run',{method:'POST',headers:{Authorization:'Bearer '+access_token,'Content-Type':'application/json'},body:'{}'},fetcher);
 if(!res.ok)throw new Fault(502,'HTTP '+res.status);
 const operation=await res.json();
 return typeof operation.metadata?.name==='string'?operation.metadata.name.split('/').pop().slice(0,100):null;
}
async function dispatch(gh,config,status,batch,executor,fetcher){
 const result=await submit(gh,status,batch,executor);
 if(executor!=='claude'||result.existing)return result;
 try{await append(gh,config.journal,{type:'worker-launch',id:randomUUID(),issue:result.number,execution:await launchJob(gh.project,fetcher)});}
 catch(err){
  // An explicit refusal is final. An unclear answer is decided by the worker claim.
  await append(gh,config.journal,{type:err.status?'worker-launch-failed':'worker-launch-unconfirmed',id:randomUUID(),issue:result.number,reason:err.status?err.message:'без потвърден отговор'});
  if(err.status)throw new Fault(502,'Cloud Run Job не е стартиран ('+err.message+').');
 }
 return result;
}
const routing=(status,batch,now)=>({complexity:complexityOf(batch),now,claudeSlot:status.pilot.dailyEligible.claude,codexSlot:batch.body.risk!=='medium'&&status.pilot.dailyEligible.codex,codexBudget:status.api.reservedToday+status.codexReserve<=status.api.dailyLimit});
async function readJson(req){
 if(!String(req.headers['content-type']||'').startsWith('application/json'))throw new Fault(415,'Очаква се JSON.');
 const chunks=[];let size=0;for await(const c of req){size+=c.length;if(size>20000)throw new Fault(413,'Твърде голяма заявка.');chunks.push(c)}
 try{return JSON.parse(Buffer.concat(chunks).toString('utf8'))}catch{throw new Fault(400,'Невалидна заявка.')}
}
async function submit(gh,status,batch,executor='codex'){
 if(riskForPaths(batch.body.paths.join('\n'),gh.project.policy)!==batch.body.risk)throw new Fault(409,'Рискът не съответства на текущия файлов обхват.');
 if(batch.body.risk==='medium'&&executor!=='claude')throw new Fault(409,'Среден риск: разрешен е само Claude.');
 const existing=status.batches.find(x=>x.title.endsWith(' · '+batch.id));if(existing)return {number:existing.number,existing:true};
 if(!status.pilot.canSubmit)throw new Fault(409,status.pilot.reason);
 if(status.pilot.dailyEligible[executor]!==true)throw new Fault(409,'Дневният лимит на избрания изпълнител е достигнат.');
 const title='[NED-AI] '+batch.name+' · '+batch.id;
 const issue=await gh(pathOf(gh)+'/issues',{method:'POST',body:JSON.stringify({title,body:JSON.stringify({...batch.body,...(executor==='claude'?{executor:'claude',repository:gh.project.repo}:{})})})});
 if(!Number.isInteger(issue.number))throw new Fault(502,'Няма потвърден номер на задание.');return {number:issue.number};
}
const hubTask=b=>safeId(b?.hubTask)?b.hubTask:null;
// One Hub task has at most one live or finished package.
function uniqueHubTask(status,b){
 const task=hubTask(b);
 if(task&&status.plans.some(p=>p.hubTask===task&&p.id!==b.id&&!['cancelled','rejected','failed'].includes(p.queueState)))throw new Fault(409,'Тази задача от Projects Hub вече има пакет.');
}
const selectBatch=(status,number)=>{const b=status.batches.find(b=>b.number===number);if(!b)throw new Fault(404,'Заданието не е намерено.');return b;};
async function candidateView(gh,b){
 const c=await inspectCandidate(gh,b);
 const files=await Promise.all(c.files.map(async f=>{
  let content=null;if(f.path.endsWith('.md')){const file=await gh(`${pathOf(gh)}/contents/${f.path.split('/').map(encodeURIComponent).join('/')}?ref=${c.head}`);if(file.encoding==='base64'&&file.size<=30000)content=Buffer.from(file.content,'base64').toString('utf8');}
  return {...f,patch:f.patch?.slice(0,12000)||null,content};
 }));
 return {...c,files};
}
async function closeIssue(gh,b,reason){const response=await gh(`${pathOf(gh)}/issues/${b.number}`,{method:'PATCH',body:JSON.stringify({state:'closed',state_reason:reason})});if(response.state!=='closed')throw new Fault(502,'Приключването не е потвърдено.');}
async function tick(gh,status,config,now,fetcher){
 const project=gh.project,repoPath=pathOf(gh);
 // One operation per tick; the persisted authorization survives tab close/restart.
 if(!config.enabled||!status.pilot.active||!config.journal)return {action:'paused',reason:'Пилотът не е активен.'};
 const hour=Number(new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Sofia',hour:'2-digit',hourCycle:'h23'}).format(now));
 if(hour>=18&&!status.events.some(e=>e.type==='daily-report'&&e.day===status.day)){
  const today=status.batches.filter(b=>b.run?.created_at&&sofiaDay(new Date(b.run.created_at))===status.day);
  const events=status.events.filter(e=>sofiaDay(new Date(e.at))===status.day);
  const summary={type:'daily-report',id:randomUUID(),day:status.day,workerAttempts:today.length,claudeAttempts:today.filter(b=>b.executor==='claude').length,codexAttempts:today.filter(b=>b.executor==='codex').length,claudeMinutes:usd(today.reduce((n,b)=>n+(b.worker?.minutes||0),0)),blocked:today.filter(b=>b.run.conclusion==='failure').map(b=>({issue:b.number,reason:b.run.reason||'неуспешен run'})),apiReservedUsd:status.api.reservedToday,apiDailyLimitUsd:status.api.dailyLimit,candidates:today.filter(b=>b.run.conclusion==='success').length,merged:today.filter(b=>b.pr?.merged).length,pending:status.plans.filter(p=>['queued','dispatching','running','candidate'].includes(p.queueState)).length,plannerEstimate:+events.filter(e=>['plan','review'].includes(e.type)).reduce((n,e)=>n+(e.estimatedUsd||0),0).toFixed(6),workerReserve:+(today.filter(b=>b.executor!=='claude').length*project.budget.codexReserveUsd).toFixed(2),infrastructure:'не се измерва тук; виж Cloud Billing'};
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
  if(p.batch.body.risk==='medium'||!p.autoMerge||!config.mergeEnabled)return {action:'waiting',reason:'PR очаква приемане/сливане.'};
  if(!await verifyChecks(gh,pr,inspection.head))return {action:'waiting',reason:'Очакват се успешни задължителни CI проверки на точния кандидат.'};
  const main=await gh(repoPath+'/git/ref/heads/'+project.base);if(main.object?.sha!==b.run.head_sha)return {action:'waiting',reason:'Основният клон е променен. Необходимо е безопасно обновяване/преглед.'};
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
  if(sofiaDay(new Date(previous.created_at))===status.day)return {action:'waiting',reason:'Автоматична смяна на изпълнителя е разрешена най-рано на следващия ден.'};
  const choice=selectExecutor({mode:previous.executor==='claude'?'codex':'claude',allowPaid:retry.choice.allowPaid===true},status.executors,routing(status,retry.batch,now));
  if(!choice.executor)return {action:'waiting',reason:choice.reason};
  if(!await confirmedExecutorQuota(gh,repoPath,previous))return {action:'waiting',reason:'Липсва потвърждение, че няма кандидат от предишния опит.'};
  const attemptId=randomUUID();
  await append(gh,config.journal,{type:'fallback-intent',id:retry.id,attemptId,previousIssue:retry.issue,executor:choice.executor,reason:'Потвърден отказ по квота на '+previous.executor+'; '+choice.reason});
  const result=await dispatch(gh,config,status,{...retry.batch,id:attemptId},choice.executor,fetcher);
  return {action:'dispatched',issue:result.number,executor:choice.executor};
 }
 let waiting=null;
 for(const queued of status.plans.filter(p=>p.queueState==='queued'&&status.pilot.canSubmit)){
 if(queued.batch.body.risk==='medium'&&!queued.mediumApproved){waiting||='Необходим е запис на одобрението за среден риск.';continue;}
 const selection=selectExecutor(queued.choice||{mode:'codex',allowPaid:true},status.executors,routing(status,queued.batch,now));if(!selection.executor){waiting||=selection.reason;continue;}await append(gh,config.journal,{type:'dispatch-intent',id:queued.id,executor:selection.executor,reason:selection.reason});const result=await dispatch(gh,config,status,queued.batch,selection.executor,fetcher);return {action:'dispatched',issue:result.number,executor:selection.executor};}
 return {action:'waiting',reason:status.pilot.reason||waiting||'Няма одобрени пакети в опашката.'};
}
const flag=v=>v==='1';
// Settings of one project, read only from its own environment variables.
export function projectConfig(project,env=process.env){
 const e=project.env;
 return {project,token:env[e.token],start:env[e.start],enabled:flag(env[e.submit]),journal:Number(env[e.journal])||0,reviewEnabled:flag(env[e.review]),mergeEnabled:flag(env[e.merge])&&project.publish.autoMerge,claudeEnabled:flag(env[e.claude])&&!!project.executors.claude};
}
export function createServer({registry=PROJECTS,env=process.env,plannerKey=process.env.OPENAI_PLANNER_KEY,schedulerEmail=process.env.NED_AI_SCHEDULER_EMAIL,schedulerAudience=process.env.NED_AI_SCHEDULER_AUDIENCE,fetcher=fetch,now=()=>new Date(),...overrides}={}){
 // Overrides are for local tests of the default project only.
 const contexts=new Map(activeProjects(registry).map(project=>{
  const config={...projectConfig(project,env),plannerKey,schedulerEmail,schedulerAudience,...(project.id===DEFAULT_PROJECT?overrides:{})};
  return [project.id,{config,gh:makeGithub(config.token,fetcher,project)}];
 }));
 // One active development and one paid API limit across every enabled project.
 async function collectFor(id){
  const {gh,config}=contexts.get(id),status=await collect(gh,config,fetcher,now());
  for(const [other,c] of contexts){
   if(other===id)continue;
   const s=await collect(c.gh,c.config,fetcher,now());
   if(s.batches.some(b=>b.run&&b.run.status!=='completed')||s.plans.some(p=>['dispatching','running'].includes(p.queueState))){status.pilot.canSubmit=false;status.pilot.reason='Има активна разработка по '+c.gh.project.name+'.';}
   status.api.reservedToday=usd(status.api.reservedToday+s.api.reservedToday);
  }
  if(status.api.reservedToday+contexts.get(id).gh.project.budget.plannerReserveUsd>status.api.dailyLimit)status.budget.canPlan=false;
  return status;
 }
 const schedulerConfig={schedulerEmail,schedulerAudience,...overrides};let pending=false;
 return http.createServer(async(req,res)=>{
  res.setHeader('Cache-Control','no-store');res.setHeader('Content-Type','application/json; charset=utf-8');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Vary','Origin');
  const json=(status,value)=>{res.statusCode=status;res.end(JSON.stringify(value))};
  const target=new URL(req.url,'http://localhost'),path=target.pathname,id=target.searchParams.get('project')||DEFAULT_PROJECT;
  const scheduled=req.method==='POST'&&path==='/api/scheduled-tick';
  if(!scheduled){if(req.headers.origin!==ORIGIN)return json(403,{error:'Неразрешен произход.'});res.setHeader('Access-Control-Allow-Origin',ORIGIN);res.setHeader('Access-Control-Allow-Headers','Authorization, Content-Type');res.setHeader('Access-Control-Allow-Methods','GET, POST, OPTIONS');if(req.method==='OPTIONS'){res.statusCode=204;return res.end();}}
  try{
   const context=contexts.get(id);if(!context)throw new Fault(404,'Непознат или неактивен проект.');
   const {gh,config}=context,{project}=gh,journal=config.journal;
   if(scheduled){
    await verifyScheduler(req.headers.authorization,schedulerConfig,fetcher,now());
    if(pending)throw new Fault(409,'Има активна операция. Няма автоматично повторение.');pending=true;
    try{
     const results=[];
     for(const [name,c] of contexts){
      if(!c.config.enabled||!inPilot(now(),c.config.start,c.gh.project.budget.pilotDays)){results.push({project:name,action:'paused',reason:'Пилотът не е активен.'});continue;}
      const user=await c.gh('/user');if(user.login!==c.gh.project.owner)throw new Fault(403,'GitHub токенът не е на собственика.');
      results.push({project:name,...await tick(c.gh,await collectFor(name),c.config,now(),fetcher)});
     }
     return json(200,results.length===1?results[0]:{results});
    }finally{pending=false}
   }
   const uid=await verifyOwner(req.headers.authorization,fetcher,project.hub);
   if(req.method==='GET'&&path==='/api/status')return json(200,await collectFor(id));
   if(req.method==='GET'&&path==='/api/hub-status'){const status=await collectFor(id);return json(200,{project:id,checkedAt:now().toISOString(),tasks:status.hub});}
   if(req.method==='GET'&&/^\/api\/candidate\/[1-9]\d*$/.test(path)){
    const status=await collectFor(id);return json(200,await candidateView(gh,selectBatch(status,Number(path.split('/').pop()))));
   }
   if(req.method!=='POST'||!['/api/executors','/api/batches','/api/plan','/api/approve','/api/cancel','/api/decision','/api/tick'].includes(path))throw new Fault(404,'Непозната операция.');
   if(pending)throw new Fault(409,'Има активна операция. Няма автоматично повторение.');pending=true;
   try{
    const status=await collectFor(id);
    const current=await gh('/user');if(current.login!==project.owner)throw new Fault(403,'GitHub токенът не е на собственика.');
    if(path==='/api/tick')return json(200,await tick(gh,status,config,now(),fetcher));
    const b=await readJson(req);
    if(path==='/api/batches'){
     if(b?.body?.approval!=='execute-approved-batch'||!['low','medium'].includes(b?.body?.risk)||!Array.isArray(b.body.paths))throw new Fault(400,'Неодобрен пакет.');
     let validated;try{validated=makeMultiBatch({id:b.id,name:b.name,tasks:b.body.tasks,paths:b.body.paths.join('\n'),approved:true,constraints:b.body.constraints,maxMinutes:b.body.maxMinutes,policy:project.policy,risk:b.body.risk})}catch(err){throw new Fault(400,err.message)}
     if(validated.body.risk==='medium'&&(!b.choice||b.mediumApproved!==true))throw new Fault(409,'Необходимо е отделно одобрение на средния риск.');
     // New clients submit a durable approved plan instead of spending a
     // model call on planning. Legacy clients explicitly approved Codex only.
     if(b.choice){
      if(!uuid(validated.id)||!config.journal||!config.enabled||!status.pilot.active)throw new Fault(409,'Няма активен одобрен пилот и постоянен журнал.');
      let choice;try{choice=normalizeChoice(b.choice)}catch(err){throw new Fault(400,err.message)}
      if(validated.body.risk==='medium'&&(choice.mode==='codex'||choice.allowPaid))throw new Fault(409,'Среден риск: само абонаментен Claude.');
      const previous=status.plans.find(p=>p.id===validated.id);
      if(previous)return json(200,{queued:true,existing:true,number:previous.issue??null});
      uniqueHubTask(status,b);
      await append(gh,journal,{type:'plan',id:validated.id,message:'Ръчно одобрен пакет',reply:'Ръчно одобрен пакет',kind:'plan',batch:validated,...(hubTask(b)?{hubTask:b.hubTask}:{})});
      await append(gh,journal,{type:'approve',id:validated.id,autoPR:false,autoMerge:false,mediumApproved:validated.body.risk==='medium'&&b.mediumApproved===true,choice});
      const updated=await collectFor(id);
      const next=await tick(gh,updated,config,now(),fetcher).catch(e=>({action:'waiting',reason:e.status?e.message:'Следващата операция не е потвърдена.'}));
      return json(201,{queued:true,next,number:next.issue??null});
     }
     const existing=status.batches.find(x=>x.title.endsWith(' · '+validated.id));if(existing)return json(200,{number:existing.number,existing:true});
     if(!status.pilot.canSubmit)throw new Fault(409,status.pilot.reason);
     let choice;try{choice=b.choice?normalizeChoice(b.choice):{mode:'codex',allowPaid:true}}catch(err){throw new Fault(400,err.message)}
     const selection=selectExecutor(choice,status.executors,routing(status,validated,now()));if(!selection.executor)throw new Fault(409,selection.reason);
     if(config.journal){if(status.events.some(e=>e.type==='manual-dispatch-intent'&&e.id===validated.id))throw new Fault(409,'Този опит е неподтвърден и няма да бъде повторен.');await append(gh,journal,{type:'manual-dispatch-intent',id:validated.id,executor:selection.executor,reason:selection.reason});}
     const result=await dispatch(gh,config,status,validated,selection.executor,fetcher);return json(result.existing?200:201,result);
    }
    if(!config.journal)throw new Fault(503,'Не е настроен постоянен журнал.');
    if(path==='/api/executors'){
     // No credentials, account scraping or AI calls: owner records observable quota.
     let observation;try{observation=normalizeObservation(b)}catch(err){throw new Fault(400,err.message)}
     await append(gh,journal,{type:'executor-observation',id:randomUUID(),...observation});
     return json(200,{saved:true});
    }
    if(path==='/api/plan'){
     if(b.approved!==true)throw new Fault(400,'Необходим е одобрен AI разход.');
     if(!status.budget.canPlan&&!status.events.some(e=>e.id===b.id))throw new Fault(409,'Дневният лимит за API или квотата за планиране са изчерпани.');
     uniqueHubTask(status,b);
     return json(200,await planWithAI({gh,events:status.events,config,now:now(),fetcher,message:b.message,id:b.id,backlog:await backlogFor(req.headers.authorization,uid,fetcher,project.hub),hubTask:hubTask(b)}));
    }
    if(path==='/api/approve'||path==='/api/cancel'){
     const p=status.plans.find(p=>p.id===b.id);if(!p)throw new Fault(404,'Планът не е намерен.');
     if(path==='/api/cancel'){if(p.queueState==='failed'&&p.choice?.mode==='auto'&&!p.fallback&&!p.fallbackCancelled){await append(gh,journal,{type:'fallback-cancel',id:b.id});return json(200,{cancelled:true});}if(!['draft','queued'].includes(p.queueState))throw new Fault(409,'Пакетът вече е възложен или приключен.');await append(gh,journal,{type:'cancel',id:b.id});return json(200,{cancelled:true});}
     if(p.queueState!=='draft'||b.approved!==true||!status.pilot.active||!config.enabled)throw new Fault(409,'Няма чернова или пилотът не е разрешен.');
     if(b.autoPR===true&&!config.reviewEnabled||b.autoMerge===true&&(!b.autoPR||!config.mergeEnabled))throw new Fault(409,'Не са разрешени избраните операции.');
     let choice;try{choice=b.choice?normalizeChoice(b.choice):{mode:'codex',allowPaid:true}}catch(err){throw new Fault(400,err.message)}
     if(p.batch.body.risk==='medium'&&(b.mediumApproved!==true||choice.mode==='codex'||choice.allowPaid||b.autoMerge===true))throw new Fault(409,'Среден риск: отделно одобрение, само Claude, без автоматично сливане.');
     await append(gh,journal,{type:'approve',id:b.id,autoPR:b.autoPR===true,autoMerge:b.autoMerge===true,mediumApproved:p.batch.body.risk==='medium'&&b.mediumApproved===true,choice});
     // approval persists even if quota is blocked. Do not spend if no slot.
     const updated=await collectFor(id);
     const next=await tick(gh,updated,config,now(),fetcher).catch(e=>({action:'waiting',reason:e.status?e.message:'Следващата операция не е потвърдена.'}));
     return json(200,{queued:true,next});
    }
    if(path==='/api/decision'){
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
     if(b.action==='review'&&!status.budget.canPlan&&!status.events.some(e=>e.type==='review'&&e.head===inspection.head))throw new Fault(409,'Дневният лимит за API или квотата за преглед са изчерпани.');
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

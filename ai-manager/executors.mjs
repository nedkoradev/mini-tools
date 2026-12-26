// Server-side policy. Subscription observations are not billing data.
export const MAX_AGE=24*60*60*1000;
const providers=['claude','codex'];
const states=['unknown','available','exhausted'];
const modes=['auto','claude','codex'];
function timestamp(v){
 if(v==null||v==='')return null;
 if(typeof v!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d{1,3})?)?Z$/.test(v)||!Number.isFinite(Date.parse(v)))throw Error('Невалидна дата.');
 return new Date(v).toISOString();
}
export function normalizeObservation(body){
 if(!providers.includes(body?.provider)||!states.includes(body?.state))throw Error('Невалиден изпълнител или статус.');
 const remaining=body.remaining==null||body.remaining===''?null:body.remaining;
 if(remaining!==null&&(typeof remaining!=='number'||!Number.isFinite(remaining)||remaining<0||remaining>100))throw Error('Остатъкът трябва да е 0–100%.');
 if(body.state==='available'&&remaining===0||body.state==='exhausted'&&remaining>0)throw Error('Статусът и остатъкът си противоречат.');
 return {provider:body.provider,state:body.state,remaining,resetAt:timestamp(body.resetAt),bonusExpiresAt:body.provider==='claude'?timestamp(body.bonusExpiresAt):null};
}
export function normalizeChoice(body={}){
 const mode=body.mode??'auto';
 if(!modes.includes(mode)||body.allowPaid!==undefined&&typeof body.allowPaid!=='boolean'||mode==='codex'&&body.allowPaid!==true)throw Error('Codex API изисква изрично разрешение за платен опит.');
 return {mode,allowPaid:body.allowPaid===true};
}
export function batchExecutor(b){try{return JSON.parse(b.body).executor==='claude'?'claude':'codex'}catch{return 'codex'}}
const SIGNAL_AGE=7*MAX_AGE;
// A typed limit event of the last Claude run. It is newer than any manual entry
// or it is ignored. Exact remaining credit is not available, so it stays null.
function signalState(signal,now){
 if(signal.overageEnabled===true||signal.creditsRequired)return {state:'unknown',source:'overage'};
 if(signal.status==='rejected')return Date.parse(signal.resetAt||'')<=+now?{state:'available',source:'reset'}:{state:'exhausted',source:'worker',remaining:0};
 return +now-Date.parse(signal.at)<=SIGNAL_AGE?{state:'available',source:'worker'}:{state:'unknown',source:'worker'};
}
export function executorState(events,batches,config,now,signal=null){
 return Object.fromEntries(providers.map(provider=>{
  const observation=events.filter(e=>e.type==='executor-observation'&&e.provider===provider).at(-1);
  const detected=events.filter(e=>e.type==='executor-quota'&&e.provider===provider||provider==='claude'&&e.type==='claude-quota').at(-1);
  const lastRun=batches.filter(b=>b.executor===provider&&b.run?.created_at).map(b=>Date.parse(b.run.created_at)).reduce((a,b)=>Math.max(a,b),0);
  const latest=detected&&Date.parse(detected.at)>(observation?Date.parse(observation.at):0)?detected:observation;
  const enabled=provider==='claude'?!!config.claudeEnabled:true;
  const snapshot=observation?{...observation}:null;
  let state='unknown',source='unknown',remaining=null;
  if(latest===detected&&detected){state='exhausted';source='worker';remaining=0;}
  else if(observation){
   state=observation.state;source='manual';remaining=observation.remaining??null;
   if(+now-Date.parse(observation.at)>MAX_AGE||Date.parse(observation.resetAt||'')<=+now||Date.parse(observation.bonusExpiresAt||'')<=+now||lastRun>=Date.parse(observation.at)){state='unknown';remaining=null;}
  }
  // A rejection stays exhausted until a newer observation, even after the displayed reset,
  // unless the provider itself sent the reset time.
  let resetAt=snapshot?.resetAt??null,checkedAt=latest?.at??null;
  const sameRejection=signal&&latest===detected&&detected?.issue===signal.issue;
  if(provider==='claude'&&signal&&(!latest||sameRejection||Date.parse(signal.at)>Date.parse(latest.at))){
   const s=signalState(signal,now);state=s.state;source=s.source;remaining=s.remaining??null;resetAt=signal.resetAt;checkedAt=signal.at;
  }
  return [provider,{enabled,state,source,remaining,checkedAt,resetAt,bonusExpiresAt:snapshot?.bonusExpiresAt??null,billing:provider==='claude'?'subscription':'api',stale:(!!latest||source==='overage')&&state==='unknown'}];
 }));
}
// Rough size of a package, used only for routing. Not a cost or token measurement.
export function complexityOf(batch){
 const b=batch?.body||{},tasks=b.tasks||[],text=tasks.reduce((n,t)=>n+(t.description||'').length+(t.acceptance||'').length,0);
 const score=tasks.length+(b.paths||[]).length/3+text/1500;
 return score<4?'simple':score<9?'medium':'complex';
}
const SOON=3*60*60*1000,LOW=20;
const sizeText={simple:'малък',medium:'среден',complex:'голям'};
export function selectExecutor(choice,executors,{canSubmit=true,complexity='simple',now=null,codexBudget=true,claudeSlot=true,codexSlot=true}={}){
 if(!canSubmit)return {executor:null,reason:'Изчаква разрешен пилотен слот.'};
 const claude=executors.claude, codex=executors.codex;
 // An available Claude subscription is prioritized over paid API even
 // when the reset time or bonus expiration is missing.
 const claudeOK=claudeSlot&&claude?.enabled&&claude.state==='available';
 const codexOK=codexSlot&&codexBudget&&choice.allowPaid&&codex?.enabled&&codex.state!=='exhausted'&&!codex.stale;
 const untilReset=now&&claude?.resetAt?Date.parse(claude.resetAt)-+now:null,resetSoon=untilReset!==null&&untilReset>0&&untilReset<=SOON;
 // Waiting a short time for included credit is cheaper than a paid API attempt.
 if(choice.mode==='auto'&&claude?.enabled&&claude.state==='exhausted'&&resetSoon)return {executor:null,reason:'Claude се възстановява до 3 часа; изчаква се вместо платен API опит.'};
 // Little known credit, a large package and no close reset: use the approved API.
 if(choice.mode==='auto'&&claudeOK&&codexOK&&complexity==='complex'&&claude.remaining!==null&&claude.remaining<LOW&&!resetSoon)return {executor:'codex',reason:'Пакетът е '+sizeText[complexity]+', а Claude има под '+LOW+'% (ръчно въведени). Разрешен платен Codex API до $1.80.'};
 if(choice.mode!=='codex'&&claudeOK)return {executor:'claude',reason:claude.bonusExpiresAt?'Наличен абонамент Claude (въведен срок на бонуса).':'Наличен абонамент Claude.'};
 if(choice.mode!=='claude'&&codexOK)return {executor:'codex',reason:'Изрично разрешен отделно платен Codex API; Claude не е избран или не е наличен.'};
 if(choice.mode==='codex'&&!codexSlot)return {executor:null,reason:'Дневният слот за платен Codex вече е затворен.'};
 if(choice.mode==='claude'&&!claudeSlot)return {executor:null,reason:'Дневният слот за Claude не е наличен.'};
 return {executor:null,reason:choice.mode==='codex'?codexBudget?'Codex API е изчерпан или не е разрешен.':'Дневният лимит за API е достигнат.':'Няма потвърден наличен абонамент Claude или разрешен платен изпълнител. Обнови квотата след reset.'};
}
export function fallbackEligible(plan,batch){
 return plan?.queueState==='failed'&&plan.choice?.mode==='auto'&&(batch?.executor==='codex'||plan.choice.allowPaid===true)&&!plan.fallback&&!plan.fallbackCancelled&&['claude','codex'].includes(batch?.executor)&&batch.run?.status==='completed'&&batch.run.conclusion==='failure'&&!batch.pr;
}
export async function confirmedExecutorQuota(gh,repoPath,batch){
 if(!['claude','codex'].includes(batch?.executor)||batch.run?.status!=='completed'||batch.run.conclusion!=='failure'||batch.pr)return false;
 if(batch.run.runtime==='cloud-run-job'){
  if(batch.run.stage!=='quota-exhausted')return false;
  const refs=await gh(repoPath+'/git/matching-refs/heads/ned-ai/batch-'+batch.number+'-');
  return Array.isArray(refs)&&!refs.length;
 }
 const id=batch.run.id;
 if(!Number.isSafeInteger(id)||id<1)return false;
 const result=await gh(repoPath+'/actions/runs/'+id+'/artifacts?per_page=100');
 if(result.total_count!==1||result.artifacts?.length!==1||result.artifacts[0].expired!==false||result.artifacts[0].name!=='ned-ai-'+batch.executor+'-quota-'+id)return false;
 const branch='ned-ai/batch-'+batch.number+'-'+id;
 const refs=await gh(repoPath+'/git/matching-refs/heads/'+branch);
 if(!Array.isArray(refs)||refs.length)return false;
 const prs=await gh(repoPath+'/pulls?state=all&head='+encodeURIComponent((gh.project?.owner||'nedkoradev')+':'+branch)+'&base='+(gh.project?.base||'main')+'&per_page=20');
 return Array.isArray(prs)&&prs.length===0;
}

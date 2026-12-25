// Contract between the coordinator, the Claude worker job and the publisher.
// State lives in comments of the private task issue, so it survives restarts.
export const WORKER_MARK='NED-WORKER-V1:';
export const START_WINDOW=10*60*1000;
export const CLAIM_WINDOW=8*60*1000;
const GRACE=3*60*1000;
export const RESULTS=['complete','blocked','quota-exhausted','timeout','error'];
const sha=s=>/^[a-f0-9]{40}$/.test(s||'');
export function parseWorker(comments,owner){
 const events=[];
 for(const c of [...comments].sort((a,b)=>a.id-b.id)){
  if(c.user?.login!==owner||typeof c.body!=='string'||!c.body.startsWith(WORKER_MARK))continue;
  let value;try{value=JSON.parse(c.body.slice(WORKER_MARK.length))}catch{return {invalid:true}}
  events.push({...value,commentId:c.id,at:c.created_at});
 }
 // The first claim wins. A later claim or a foreign result is never used.
 const claim=events.find(e=>e.type==='claim')||null;
 if(!claim)return events.length?{invalid:true}:{claim:null,result:null};
 if(!sha(claim.base)||!Number.isFinite(Date.parse(claim.deadline)))return {invalid:true};
 const results=events.filter(e=>e.type==='result'&&e.nonce===claim.nonce);
 if(results.length>1||results[0]&&!RESULTS.includes(results[0].status))return {invalid:true};
 return {claim,result:results[0]||null};
}
// A run-like view, so queue, quota and reporting treat both executors equally.
export function workerRun({number,created_at},worker,events,published,now){
 const view=(status,conclusion,stage,reason=null)=>({id:null,runtime:'cloud-run-job',status,conclusion,created_at,display_title:null,head_sha:null,stage,reason});
 if(published){
  const reason=published.status==='completed'&&published.conclusion!=='success'?'Публикуването на клон е отказано от проверката. Резултатът е запазен в заданието.':null;
  return {...view(published.status,published.conclusion,'publish',reason),id:published.id,head_sha:published.head_sha};
 }
 if(!worker||worker.invalid)return view('completed','failure','invalid','Записът на изпълнителя не е валиден.');
 const {claim,result}=worker,age=now-Date.parse(created_at);
 if(!claim){
  const failed=events.find(e=>e.type==='worker-launch-failed'&&e.issue===number);
  if(failed)return view('completed','failure','launch','Cloud Run Job не е стартиран ('+failed.reason+').');
  return age<START_WINDOW?view('queued',null,'launch'):view('completed','failure','launch','Изпълнителят не е започнал навреме.');
 }
 if(!result)return +now<Date.parse(claim.deadline)+GRACE?view('in_progress',null,'model'):view('completed','failure','lost','Няма потвърден резултат в срока. Няма автоматично повторение.');
 if(result.status!=='complete')return view('completed','failure',result.status,result.reason||result.status);
 return now-Date.parse(result.at)<START_WINDOW?view('in_progress',null,'publish'):view('completed','failure','publish','Резултатът е запазен, но клонът не е публикуван.');
}
// Documentation does not state the unit of resetsAt; accept seconds or milliseconds.
export function resetTime(value){
 if(typeof value!=='number'||!Number.isFinite(value)||value<=0)return null;
 const ms=value>1e11?value:value*1000;
 return ms>Date.UTC(2025,0,1)&&ms<Date.UTC(2100,0,1)?new Date(ms).toISOString():null;
}
export function limitSignal(info){
 if(!info||!['allowed','allowed_warning','rejected'].includes(info.status))return null;
 return {status:info.status,resetAt:resetTime(info.resetsAt),utilization:Number.isFinite(info.utilization)?info.utilization:null,creditsRequired:info.errorCode==='credits_required',overageEnabled:typeof info.overageEnabled==='boolean'?info.overageEnabled:null};
}
export function latestSignal(workers){
 let latest=null;
 for(const [issue,w] of workers)if(w?.result?.limits&&(!latest||Date.parse(w.result.at)>Date.parse(latest.at)))latest={...w.result.limits,at:w.result.at,issue};
 return latest;
}

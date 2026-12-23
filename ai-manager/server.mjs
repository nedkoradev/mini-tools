import http from 'node:http';
import {pathToFileURL} from 'node:url';
import {makeBatch,MAX_RESERVE} from './logic.mjs';
const ORIGIN='https://nedkoradev.github.io', REPO='nedkoradev/kitchen-calculator', OWNER='nedkoradev', API='https://api.github.com';
const WORKFLOW='ned-ai-worker.yml', PREFIX='NED-AI-APPROVED #';
const safeId=s=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(s);
export const sofiaDay=d=>new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Sofia',year:'numeric',month:'2-digit',day:'2-digit'}).format(d);
const dayNumber=s=>/^\d{4}-\d{2}-\d{2}$/.test(s)?Date.parse(s+'T00:00:00Z')/86400000:NaN;
class Fault extends Error{constructor(status,message){super(message);this.status=status}}
export function quota(runs,config,now=new Date(),incomplete=false){
 const today=sofiaDay(now),start=dayNumber(config.start||''),current=dayNumber(today);
 const qualified=runs.filter(r=>r.display_title?.startsWith(PREFIX));
 const inWindow=qualified.filter(r=>{const day=dayNumber(sofiaDay(new Date(r.created_at)));return day>=start&&day<start+7});
 const count=inWindow.length,active=Number.isFinite(start)&&current>=start&&current<start+7;
 const running=qualified.some(r=>r.status!=='completed');
 const reason=!config.enabled?'Подаването не е разрешено от сървъра.':!active?'Извън одобрения 7-дневен прозорец.':incomplete?'Историята на опитите е непълна.':running?'Има активен пакет.':count>=5?'Квотата от пет опита е изчерпана.':inWindow.some(r=>sofiaDay(new Date(r.created_at))===today)?'Вече има опит за днес.':'';
 return {active,count,reserve:Number((count*MAX_RESERVE).toFixed(2)),canSubmit:!reason,reason};
}
async function boundedFetch(url,options={},fetcher=fetch){return fetcher(url,{...options,redirect:'error',signal:AbortSignal.timeout(12000)})}
export async function verifyOwner(auth,fetcher=fetch){
 if(typeof auth!=='string'||!/^Bearer [A-Za-z0-9._-]{20,8192}$/.test(auth))throw new Fault(401,'Необходим е вход с Google.');
 const token=auth.slice(7);let claims;
 try{claims=JSON.parse(Buffer.from(token.split('.')[1],'base64url').toString('utf8'))}catch{throw new Fault(401,'Невалиден вход.')}
 if(!safeId(claims.sub)||claims.aud!=='my-tools-82534'||claims.email_verified!==true||claims.firebase?.sign_in_provider!=='google.com')throw new Fault(403,'Няма разрешен достъп.');
 // Firestore validates the Firebase token signature and the existing owner-only rule.
 // List a single document: an empty authorised list yields 200 and never exposes the result.
 const url='https://firestore.googleapis.com/v1/projects/my-tools-82534/databases/(default)/documents/users/'+encodeURIComponent(claims.sub)+'/projects/nediq/tasks?pageSize=1';
 const res=await boundedFetch(url,{headers:{Authorization:auth}},fetcher);
 if(!res.ok)throw new Fault(res.status===401?401:403,'Облачният собственик не е потвърден.');
 return claims.sub;
}
function makeGithub(token,fetcher){return async (path,options={})=>{
 if(!token)throw new Fault(503,'Няма настроена сървърна GitHub връзка.');
 const res=await boundedFetch(API+path,{...options,headers:{Authorization:'Bearer '+token,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28',...(options.body?{'Content-Type':'application/json'}:{})}},fetcher);
 if(!res.ok)throw new Fault(502,'GitHub не потвърди заявката (HTTP '+res.status+').');
 return res.json();
}}
const runInfo=r=>({id:r.id,status:r.status,conclusion:r.conclusion,created_at:r.created_at,display_title:r.display_title});
async function collect(gh,config,fetcher,now){
 const [history,issues,pulls,release]=await Promise.all([
  gh('/repos/'+REPO+'/actions/workflows/'+WORKFLOW+'/runs?event=issues&per_page=100'),
  gh('/repos/'+REPO+'/issues?state=all&per_page=100&sort=created&direction=desc'),
  gh('/repos/'+REPO+'/pulls?state=all&per_page=100&sort=created&direction=desc'),
  boundedFetch('https://nediq.eu/release.json',{},fetcher).then(r=>r.ok?r.json():null).catch(()=>null)
 ]);
 const runs=history.workflow_runs||[],p=quota(runs,config,now,history.total_count>runs.length);
 const batches=issues.filter(x=>!x.pull_request&&x.user?.login===OWNER&&x.title?.startsWith('[NED-AI] ')).map(x=>{
  const run=runs.find(r=>r.display_title===PREFIX+x.number);
  const pr=run&&pulls.find(y=>y.head?.ref==='ned-ai/batch-'+x.number+'-'+run.id);
  const sha=release?.commit||release?.sha||release?.revision||release?.buildRevision;
  return {number:x.number,title:x.title,run:run?runInfo(run):null,pr:pr?{number:pr.number,state:pr.state,merged:!!pr.merged_at,deployed:!!pr.merged_at&&!!sha&&sha===pr.merge_commit_sha}:null};
 });
 // A newly created issue may not have a run yet. Block another submission while GitHub catches up.
 if(batches.some(x=>!x.run&&issues.find(y=>y.number===x.number)?.state==='open'&&now-Date.parse(issues.find(y=>y.number===x.number).created_at)<10*60*1000)){p.canSubmit=false;p.reason='Има ново задание без потвърден run.'}
 if(batches.some(x=>x.run?.conclusion==='success'&&(!x.pr||x.pr.state==='open'))){p.canSubmit=false;p.reason='Има предишен кандидат, който още не е приключен.'}
 return {pilot:p,batches,release:release?{version:typeof release.version==='string'?release.version:null}:null};
}
async function readJson(req){
 if(!String(req.headers['content-type']||'').startsWith('application/json'))throw new Fault(415,'Очаква се JSON.');
 const chunks=[];let size=0;for await(const c of req){size+=c.length;if(size>16000)throw new Fault(413,'Твърде голям пакет.');chunks.push(c)}
 try{return JSON.parse(Buffer.concat(chunks).toString('utf8'))}catch{throw new Fault(400,'Невалиден пакет.')}
}
export function createServer({token=process.env.GITHUB_TOKEN,start=process.env.NED_AI_PILOT_START,enabled=process.env.NED_AI_SUBMIT_ENABLED==='1',fetcher=fetch,now=()=>new Date()}={}){
 const config={start,enabled},gh=makeGithub(token,fetcher);let pending=false;
 return http.createServer(async(req,res)=>{
  res.setHeader('Cache-Control','no-store');res.setHeader('Content-Type','application/json; charset=utf-8');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Vary','Origin');
  const json=(status,value)=>{res.statusCode=status;res.end(JSON.stringify(value))};
  if(req.headers.origin!==ORIGIN)return json(403,{error:'Неразрешен произход.'});
  res.setHeader('Access-Control-Allow-Origin',ORIGIN);res.setHeader('Access-Control-Allow-Headers','Authorization, Content-Type');res.setHeader('Access-Control-Allow-Methods','GET, POST, OPTIONS');
  if(req.method==='OPTIONS'){res.statusCode=204;return res.end();}
  try{
   if(!((req.method==='GET'&&req.url==='/api/status')||(req.method==='POST'&&req.url==='/api/batches')))throw new Fault(404,'Непозната операция.');
   await verifyOwner(req.headers.authorization,fetcher);
   if(req.method==='GET')return json(200,await collect(gh,config,fetcher,now()));
   if(pending)throw new Fault(409,'Има подаващ се пакет.');
   pending=true;
   try{
    const b=await readJson(req),task=b?.body?.tasks?.[0];
    if(b?.body?.tasks?.length!==1||b?.body?.approval!=='execute-approved-batch'||b?.body?.risk!=='low'||!Array.isArray(b?.body?.paths))throw new Fault(400,'Неодобрен пакет.');
    let validated;try{validated=makeBatch({id:b.id,name:b.name,description:task.description,acceptance:task.acceptance,paths:b.body.paths.join('\n'),approved:true})}catch(err){throw new Fault(400,err.message)}
    const current=await gh('/user');if(current.login!==OWNER)throw new Fault(403,'GitHub токенът не е на собственика.');
    const status=await collect(gh,config,fetcher,now()),title='[NED-AI] '+validated.name+' · '+validated.id;
    const existing=status.batches.find(x=>x.title.endsWith(' · '+validated.id));
    if(existing)return json(200,{number:existing.number});
    if(!status.pilot.canSubmit)throw new Fault(409,status.pilot.reason);
    if(Buffer.byteLength(JSON.stringify(validated.body))>16000)throw new Fault(413,'Твърде голям пакет.');
    // Owner explicitly approves one low-risk batch. No auto retry, merge, or deploy.
    const issue=await gh('/repos/'+REPO+'/issues',{method:'POST',body:JSON.stringify({title,body:JSON.stringify(validated.body)})});
    if(!Number.isInteger(issue.number))throw new Fault(502,'Няма потвърден номер на задание.');
    return json(201,{number:issue.number});
   }finally{pending=false}
  }catch(err){return json(err.status||502,{error:err.status?err.message:'Неуспешна връзка със сървърните услуги.'})}
 });
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)createServer().listen(Number(process.env.PORT)||8080,'0.0.0.0');

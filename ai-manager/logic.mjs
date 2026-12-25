// The server enforces the same constraints again. No credentials in the client.
export const MAX_RESERVE=1.8;
export function endpointOrigin(value){
 const u=new URL(String(value).trim());
 if(u.protocol!=='https:'||u.port||u.username||u.password||u.pathname!=='/'||u.search||u.hash||u.hostname!=='ned-ai-manager-579302190437.europe-west1.run.app')throw Error('Невалиден Cloud Run адрес.');
 return u.origin;
}
// Default file policy; a project may define its own in projects.mjs.
export const LOW_RISK_POLICY=Object.freeze({
 denied:/^(tools|scripts|pilot|rollout-preflight|workspace-persistence|document-format)\//,
 deniedFiles:Object.freeze(['AGENTS.md','Dockerfile','cloud.js','sw.js','local-reset.js']),
 deniedWords:/(firebase|firestore|auth|secret|credential|storage|deploy|geometry|cost|pricing|cutlist|version-guard|package|lockfile|workflow)/i,
 extensions:/\.(mjs|js|cjs|css|html|md)$/,
 extraFiles:Object.freeze(['_data/version.json','release.json'])
});
export function normalizePaths(value,policy=LOW_RISK_POLICY){
 const paths=String(value).split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
 if(!paths.length||paths.length>40||new Set(paths).size!==paths.length)throw Error('Въведи 1–40 уникални файла.');
 for(const p of paths){
  if(!/^[A-Za-z0-9_][A-Za-z0-9_./-]{0,180}$/.test(p)||p.split('/').some(s=>!s||s==='.'||s==='..'||s.startsWith('.'))||policy.denied.test(p)||policy.deniedFiles.includes(p)||policy.deniedWords.test(p)||!(policy.extensions.test(p)||policy.extraFiles.includes(p)))throw Error('Файл извън нискорисковия пилот: '+p);
 }
 return paths;
}
// Optional limits of a package: constraints (one per line) and maximum minutes.
export function normalizeLimits({constraints,maxMinutes}={}){
 const list=(Array.isArray(constraints)?constraints:String(constraints??'').split(/\r?\n/)).map(x=>typeof x==='string'?x.trim():'').filter(Boolean);
 if(list.length>10||list.some(x=>x.length>500))throw Error('До 10 ограничения, всяко до 500 знака.');
 const minutes=maxMinutes==null||maxMinutes===''?null:Number(maxMinutes);
 if(minutes!==null&&(!Number.isInteger(minutes)||minutes<3||minutes>20))throw Error('Максималното време е 3–20 минути.');
 return {...(list.length?{constraints:list}:{}),...(minutes?{maxMinutes:minutes}:{})};
}
export function makeBatch({name,description,acceptance,paths,id,approved,constraints,maxMinutes,policy}){
 const clean=v=>typeof v==='string'?v.trim():'';
 name=clean(name);description=clean(description);acceptance=clean(acceptance);
 if(!approved||!name||name.length>80||/[\r\n]/.test(name)||!description||description.length>4000||!acceptance||acceptance.length>2000||!/^[a-f0-9-]{36}$/.test(id))throw Error('Непълен или неодобрен пакет.');
 return {id,name,body:{approval:'execute-approved-batch',risk:'low',tasks:[{id:'NED-'+id,description,acceptance}],paths:normalizePaths(paths,policy),...normalizeLimits({constraints,maxMinutes})}};
}
export function runLabel(run){
 if(!run)return 'Не е стартиран';
 if(run.status!=='completed'&&run.stage==='publish')return 'Проверка и публикуване на кандидат';
 if(run.status!=='completed')return run.status==='in_progress'?'Изпълнява се':'Изчаква';
 if(run.conclusion==='success')return 'Кандидат за преглед';
 if(run.conclusion==='cancelled')return 'Спрян';
 return 'Блокиран / неуспешен';
}

export function makeMultiBatch({id,name,tasks,paths,approved,constraints,maxMinutes,policy}){
 if(!Array.isArray(tasks)||tasks.length<1||tasks.length>10)throw Error('Пакетът трябва да има 1–10 задачи.');
 const first=makeBatch({id,name,description:tasks[0]?.description,acceptance:tasks[0]?.acceptance,paths,approved,constraints,maxMinutes,policy});
 first.body.tasks=tasks.map((t,i)=>{const checked=makeBatch({id,name,description:t?.description,acceptance:t?.acceptance,paths,approved,policy});return {...checked.body.tasks[0],id:'NED-'+id+'-'+(i+1)}});
 if(new TextEncoder().encode(JSON.stringify(first.body)).length>16000)throw Error('Пакетът е твърде голям.');
 return first;
}

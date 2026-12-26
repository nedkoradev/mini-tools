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
// Only these reviewed, existing NED-IQ functional paths may cross the low-risk boundary.
export const NEDIQ_MEDIUM_PATHS=Object.freeze(["cabinet-dimensions.mjs","cabinet-generator-ui.mjs","cabinet-generator.mjs","geometry.mjs","rendering.mjs","release-candidate/cabinet-units.mjs","release-candidate/oriented-geometry.mjs","release-candidate/oriented-dimensions.mjs","release-candidate/scene-dimensions.mjs","release-candidate/cost-budget.mjs","release-candidate/extra-cost-ui.mjs","tests/cabinet-dimensions-browser.cjs","tests/cabinet-dimensions-complex-browser.cjs","tests/cabinet-dimensions.test.mjs","tests/cabinet-generator-browser.cjs","tests/cabinet-generator.test.mjs","tests/cabinet-save-browser.cjs","tests/cost-budget.test.mjs","tests/generator-edge-helper.cjs","tests/generator-independent-bands-browser.cjs","tests/generator-materials-browser.cjs","tests/generator-shared-edges-browser.cjs","tests/geometry.test.mjs","tests/initial-render-browser.cjs","tests/rendering-browser.cjs"]);
export const NEDIQ_POLICY=Object.freeze({...LOW_RISK_POLICY,deniedFiles:Object.freeze([...LOW_RISK_POLICY.deniedFiles,...["project-store.mjs", "draft-store.mjs", "sharing-store.mjs", "sharing-ui.mjs", "release-candidate/client.mjs", "release-candidate/service.mjs", "release-candidate/google-account-choice.mjs", "release-candidate/public-access.mjs", "release-candidate/sharing.mjs", "release-candidate/usage-limits.mjs", "release-candidate/migration.mjs", "release-candidate/legacy-migration.mjs", "release-candidate/gallery-client.mjs", "release-candidate/gallery-upload.mjs", "release-candidate/gallery-metadata.mjs", "release-candidate/http.mjs"]]),mediumPaths:NEDIQ_MEDIUM_PATHS});
export function normalizePaths(value,policy=LOW_RISK_POLICY,risk='low'){
 if(!['low','medium'].includes(risk))throw Error('Висок риск: необходим е отделен човешки преглед.');
 const paths=String(value).split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
 if(!paths.length||paths.length>40||new Set(paths).size!==paths.length)throw Error('Въведи 1–40 уникални файла.');
 for(const p of paths){
  if(!/^[A-Za-z0-9_][A-Za-z0-9_./-]{0,180}$/.test(p)||p.split('/').some(s=>!s||s==='.'||s==='..'||s.startsWith('.'))||policy.denied.test(p)||policy.deniedFiles.includes(p)||(policy.deniedWords.test(p)&&!(risk==='medium'&&policy.mediumPaths?.includes(p)))||(risk==='low'&&policy.mediumPaths?.includes(p))||!(policy.extensions.test(p)||policy.extraFiles.includes(p)))throw Error('Файл извън разрешения обхват: '+p);
 }
 return paths;
}
export function riskForPaths(value,policy=LOW_RISK_POLICY){
 const paths=normalizePaths(value,policy,'medium');
 return paths.some(p=>policy.mediumPaths?.includes(p))?'medium':'low';
}
// Optional limits of a package: constraints (one per line) and maximum minutes.
export function normalizeLimits({constraints,maxMinutes}={}){
 const list=(Array.isArray(constraints)?constraints:String(constraints??'').split(/\r?\n/)).map(x=>typeof x==='string'?x.trim():'').filter(Boolean);
 if(list.length>10||list.some(x=>x.length>500))throw Error('До 10 ограничения, всяко до 500 знака.');
 const minutes=maxMinutes==null||maxMinutes===''?null:Number(maxMinutes);
 if(minutes!==null&&(!Number.isInteger(minutes)||minutes<3||minutes>20))throw Error('Максималното време е 3–20 минути.');
 return {...(list.length?{constraints:list}:{}),...(minutes?{maxMinutes:minutes}:{})};
}
export function makeBatch({name,description,acceptance,paths,id,approved,constraints,maxMinutes,policy=LOW_RISK_POLICY,risk}){
 const clean=v=>typeof v==='string'?v.trim():'';
 name=clean(name);description=clean(description);acceptance=clean(acceptance);
 if(!approved||!name||name.length>80||/[\r\n]/.test(name)||!description||description.length>4000||!acceptance||acceptance.length>2000||!/^[a-f0-9-]{36}$/.test(id))throw Error('Непълен или неодобрен пакет.');
 const actual=riskForPaths(paths,policy);if(risk!==undefined&&risk!==actual)throw Error('Нивото на риска не съответства на файловете.');
 return {id,name,body:{approval:'execute-approved-batch',risk:actual,tasks:[{id:'NED-'+id,description,acceptance}],paths:normalizePaths(paths,policy,actual),...normalizeLimits({constraints,maxMinutes})}};
}
export function runLabel(run){
 if(!run)return 'Не е стартиран';
 if(run.status!=='completed'&&run.stage==='publish')return 'Проверка и публикуване на кандидат';
 if(run.status!=='completed')return run.status==='in_progress'?'Изпълнява се':'Изчаква';
 if(run.conclusion==='success')return 'Кандидат за преглед';
 if(run.conclusion==='cancelled')return 'Спрян';
 return 'Блокиран / неуспешен';
}

export function makeMultiBatch({id,name,tasks,paths,approved,constraints,maxMinutes,policy,risk}){
 if(!Array.isArray(tasks)||tasks.length<1||tasks.length>10)throw Error('Пакетът трябва да има 1–10 задачи.');
 const first=makeBatch({id,name,description:tasks[0]?.description,acceptance:tasks[0]?.acceptance,paths,approved,constraints,maxMinutes,policy,risk});
 first.body.tasks=tasks.map((t,i)=>{const checked=makeBatch({id,name,description:t?.description,acceptance:t?.acceptance,paths,approved,policy,risk});return {...checked.body.tasks[0],id:'NED-'+id+'-'+(i+1)}});
 if(new TextEncoder().encode(JSON.stringify(first.body)).length>16000)throw Error('Пакетът е твърде голям.');
 return first;
}

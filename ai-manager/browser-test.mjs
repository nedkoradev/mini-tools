import {createRequire} from 'node:module';
const {chromium}=createRequire(import.meta.url)('playwright');
import assert from 'node:assert/strict';
const browser=await chromium.launch({...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{}),headless:true,args:['--no-sandbox']});
const page=await browser.newPage({viewport:{width:1366,height:900}});
const errors=[];page.on('pageerror',err=>errors.push(err.message));page.on('dialog',d=>d.accept());
const fixtures="export function mountAuth(f){f('owner')} export function watchTasks(u,p,f){f([{id:'task1',text:'Проверка на параметрични шкафове',done:false}]);return ()=>{}} export async function createTask(){return true} export async function getManagerToken(){return 'fixture-token'}";
await page.route('**/my-tools/cloud.js?v=2',route=>route.fulfill({contentType:'text/javascript',body:fixtures}));
const at='2026-12-24T08:00:00Z',id='12345678-1234-1234-1234-123456789abc',batch={id,name:'План за тест',body:{tasks:[{id:'one',description:'Промяна',acceptance:'Проверка'}],paths:['docs/TEST.md']}},state={pilot:{active:true,count:1,reserve:1.8,canSubmit:false,reason:'Има кандидат'},release:{version:'3.0.92'},day:'2026-12-24',executors:{claude:{enabled:true,state:'available',source:'manual',remaining:40},codex:{enabled:true,state:'unknown'}},capabilities:{executorRouting:true,planner:true,review:true,merge:false,scheduler:false},events:[],plans:[],budget:{usedToday:0,canPlan:true,reservedUsd:0},batches:[{number:261,title:'[NED-AI] Предишен',paths:['docs/TEST.md'],state:'open',run:{id:123,status:'completed',conclusion:'success',created_at:at}}]};
let calls=[];
await page.route('https://ned-ai-manager-579302190437.europe-west1.run.app/api/**',async route=>{const req=route.request(),path=new URL(req.url()).pathname;const headers={'access-control-allow-origin':'*','access-control-allow-headers':'authorization,content-type','access-control-allow-methods':'GET,POST,OPTIONS'};if(req.method()==='OPTIONS')return route.fulfill({status:204,headers});let result=state;if(path==='/api/plan'){calls.push(path);const b=req.postDataJSON();state.events=[{type:'reserve',id,purpose:'plan',at,message:b.message},{type:'plan',id,at,message:b.message,reply:'Потвърден AI план',batch,usage:{input:120,output:40},estimatedUsd:.001}];state.plans=[{...state.events[1],queueState:'draft'}];result=state.events[1];}if(path==='/api/approve'){calls.push(path);assert.deepEqual(req.postDataJSON().choice,{mode:'auto',allowPaid:false});state.plans[0].queueState='queued';result={queued:true};}if(path==='/api/candidate/261')result={head:'abcdef1234567890',files:[{path:'docs/TEST.md',content:'Истински текст на кандидата',additions:4,deletions:0}]};if(path==='/api/decision'){calls.push(path);state.batches[0].decision='rejected';state.batches[0].state='closed';result={closed:true};}return route.fulfill({status:200,headers,contentType:'application/json',body:JSON.stringify(result)});});
try {
 await page.goto(process.env.TEST_URL||'http://127.0.0.1:8137/ai-manager/');
 await page.getByRole('heading',{name:'NED AI Development Manager'}).waitFor();await page.getByRole('main').waitFor();
 await page.getByText('Свързан · ново възлагане е блокирано: Има кандидат').waitFor();
 await page.getByLabel('Какво искаш да се свърши?').fill('Ново задание');await page.getByRole('button',{name:'Запиши задание'}).click();await page.getByText('Записано в облака. Не е възложено за изпълнение.').waitFor();
 await page.getByText('Следващи задачи от My Projects Hub').click();await page.getByRole('button',{name:'Обсъди с Manager'}).first().click();assert.equal(await page.locator('#message').inputValue(),'Проверка на параметрични шкафове');
 await page.getByRole('button',{name:'Планирай с AI'}).click();await page.getByText('Потвърден AI план').waitFor();
 await page.getByRole('button',{name:'Одобри пакета'}).filter({visible:true}).click();await page.getByText('Одобрено · в опашка').filter({visible:true}).waitFor();
 await page.locator('[data-tab="queue"]').click();await page.getByText('Ръчно възлагане (разширени настройки)').click();assert.equal(await page.getByRole('button',{name:'Добави в опашката'}).isDisabled(),false);
 await page.locator('[data-tab="results"]').click();await page.getByRole('button',{name:'Преглед на резултата'}).click();await page.getByText('Истински текст на кандидата').waitFor();await page.getByRole('button',{name:'Затвори'}).click();
 await page.getByRole('button',{name:'Отхвърли',exact:true}).click();await page.getByText('Отхвърлен / върнат за доработка').waitFor();
 await page.locator('[data-tab="report"]').click();await page.getByText('AI планиране/преглед: 1 потвърдени резултата · 0 непотвърдени опита').waitFor();
 assert.deepEqual(calls,['/api/plan','/api/approve','/api/decision']);
 await page.locator('[data-tab="settings"]').click();await page.getByRole('heading',{name:'Claude · абонамент'}).waitFor();assert.equal(await page.locator('#executor-settings input[type=number]').first().inputValue(),'40');
 for(const width of [1366,900,390,320]){await page.setViewportSize({width,height:900});for(const tab of ['chat','queue','results','report','settings']){await page.locator(`[data-tab="${tab}"]`).click();assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,'overflow '+width+' '+tab);}}
 assert.deepEqual(errors,[]);console.log('Browser: login-gated, draft, AI plan, approval, blocked direct dispatch, candidate and rejection, report, 4 layouts passed.');
} finally {await browser.close()}

import {createRequire} from 'node:module';
const {chromium}=createRequire(import.meta.url)('playwright');
import assert from 'node:assert/strict';
const browser=await chromium.launch({...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{}),headless:true,args:['--no-sandbox']});
const page=await browser.newPage({viewport:{width:1366,height:900}});
const errors=[];page.on('pageerror',err=>errors.push(err.message));
const fixtures="export function mountAuth(f){f('owner')} export function watchTasks(u,p,f){f([{id:'task1',text:'Проверка на параметрични шкафове',done:false}]);return ()=>{}} export async function createTask(){return true} export async function getManagerToken(){return 'fixture-token'}";
await page.route('**/my-tools/cloud.js?v=2',route=>route.fulfill({contentType:'text/javascript',body:fixtures}));
try {
 await page.goto(process.env.TEST_URL||'http://127.0.0.1:8137/ai-manager/');
 await page.getByRole('heading',{name:'NED AI Development Manager'}).waitFor();
 await page.getByRole('main').waitFor();
 assert.equal(await page.getByRole('button',{name:'Възложи на Codex'}).isDisabled(),true);
 await page.getByLabel('Какво искаш да се свърши?').fill('Ново задание');
 await page.getByRole('button',{name:'Запиши задание'}).click();
 await page.getByText('Записано в облака. Не е възложено за изпълнение.').waitFor();
 await page.getByRole('button',{name:'Използвай в пакет'}).first().click();
 assert.equal(await page.locator('#batch-description').inputValue(),'Проверка на параметрични шкафове');
 for(const width of [1366,900,390,320]){await page.setViewportSize({width,height:900});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,'overflow '+width);}
 assert.deepEqual(errors,[]);
 console.log('Browser: login-gated fixture, draft, selection, disabled dispatch, 4 layouts passed.');
} finally {await browser.close()}

const {chromium}=require('playwright');
const assert=require('node:assert/strict');
(async()=>{
 const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage({viewport:{width:390,height:844},permissions:['clipboard-read','clipboard-write']});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto('http://127.0.0.1:8769/projects-hub/');
  await page.waitForSelector('.project');
  const total=await page.locator('.project').count();assert.ok(total>=10);
  await page.locator('#filter').selectOption('development');assert.ok(await page.locator('.project').count()>=1);
  await page.locator('#filter').selectOption('');
  await page.locator('#search').fill('Garmin');assert.equal(await page.locator('.project').count(),1);
  await page.locator('summary').click();await page.getByText('Архитектура',{exact:true}).first().waitFor();
  await page.getByRole('button',{name:'Копирай задача'}).click();await page.getByText('Копирана задача: My Tennis Diary').waitFor();
  assert.match(await page.evaluate(()=>navigator.clipboard.readText()),/My Tennis Diary/);
  await page.locator('#search').fill('');assert.equal(await page.locator('.project').count(),total);
  for(const width of [320,390,768,1440]){await page.setViewportSize({width,height:850});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'horizontal overflow at '+width)}
  assert.deepEqual(errors,[]);
  for(const href of await page.locator('a[href^="projects/"]').evaluateAll(xs=>xs.map(a=>a.href)))assert.equal((await page.request.get(href)).status(),200);
  console.log('Browser checks passed');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});

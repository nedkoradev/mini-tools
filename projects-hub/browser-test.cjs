const {chromium}=require('playwright');
const assert=require('node:assert/strict');
(async()=>{
 const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage({viewport:{width:390,height:844}});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto('http://127.0.0.1:8769/projects-hub/');
  await page.waitForSelector('.project');
  const total=await page.locator('.project').count();assert.ok(total>=10);
  await page.locator('#filter').selectOption('development');assert.ok(await page.locator('.project').count()>=1);
  await page.locator('#filter').selectOption('');
  await page.locator('#search').fill('Garmin');assert.equal(await page.locator('.project').count(),1);
  await page.locator('summary').click();await page.getByText('Архитектура',{exact:true}).first().waitFor();
  assert.equal(await page.getByRole('button',{name:'Копирай задача'}).count(),0);
  await page.getByRole('button',{name:'Следващи стъпки'}).click();
  const dialog=page.getByRole('dialog');await dialog.waitFor();
  assert.match(await dialog.locator('h2').textContent(),/My Tennis Diary/);
  for(const text of ['Тестова задача 1','Тестова задача 2']){
   await dialog.getByRole('button',{name:'+ Нова задача'}).click();
   await dialog.locator('textarea').fill(text);await dialog.getByRole('button',{name:'Запази',exact:true}).click();
  }
  assert.equal(await dialog.locator('.tasks-list .task-box').count(),2);
  const first=dialog.locator('.tasks-list .task-box').first();
  await first.getByRole('checkbox').check();
  assert.ok(await first.locator('.task-text').evaluate(e=>getComputedStyle(e).textDecorationLine.includes('line-through')));
  await dialog.getByRole('button',{name:'Затвори'}).click();
  await page.reload();await page.waitForSelector('.project');
  await page.locator('#search').fill('Garmin');await page.getByRole('button',{name:'Следващи стъпки'}).click();
  assert.equal(await dialog.locator('.tasks-list .task-box').count(),2);
  assert.ok(await first.getByRole('checkbox').isChecked());
  await first.getByRole('checkbox').uncheck();
  await first.getByRole('button',{name:'Редактирай'}).click();await dialog.locator('textarea').fill('Редактирана задача');await dialog.getByRole('button',{name:'Запази',exact:true}).click();
  assert.equal(await first.locator('.task-text').textContent(),'Редактирана задача');
  page.once('dialog',d=>d.accept());await first.getByRole('button',{name:'Изтрий'}).click();
  assert.equal(await dialog.locator('.tasks-list .task-box').count(),1);
  await dialog.getByRole('button',{name:'Затвори'}).click();
  await page.locator('#search').fill('Family Albums');await page.getByRole('button',{name:'Следващи стъпки'}).click();
  assert.equal(await dialog.locator('.tasks-list .task-box').count(),0);
  await dialog.getByRole('button',{name:'+ Нова задача'}).click();
  await dialog.locator('textarea').fill('Отделна задача');await dialog.getByRole('button',{name:'Запази',exact:true}).click();
  for(const width of [320,390,768,1440]){await page.setViewportSize({width,height:850});assert.ok(await dialog.evaluate(e=>e.scrollWidth<=e.clientWidth+1),'task dialog overflow at '+width)}
  await dialog.getByRole('button',{name:'Затвори'}).click();
  await page.locator('#search').fill('');assert.equal(await page.locator('.project').count(),total);
  for(const width of [320,390,768,1440]){await page.setViewportSize({width,height:850});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'horizontal overflow at '+width)}
  await page.getByRole('link',{name:'Архитектура →',exact:true}).click();
  await page.waitForSelector('.arch-project');assert.equal(await page.locator('.arch-project').count(),total);
  assert.equal(await page.locator('.arch-project').filter({has:page.locator('dl dt')}).count(),total);
  await page.getByRole('navigation',{name:'Избери проект'}).getByRole('link',{name:'NED-IQ',exact:true}).click();
  await page.waitForURL('**/architecture.html#nediq');
  assert.ok(await page.locator('#nediq').getByText('Cloud Run',{exact:true}).isVisible());
  for(const width of [320,390,768,1440]){await page.setViewportSize({width,height:850});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'architecture overflow at '+width)}
  await page.getByRole('link',{name:'← My Projects Hub'}).click();await page.waitForSelector('.project');
  const architectureLinks=await page.locator('.project a[href^="architecture.html?project="]').evaluateAll(xs=>xs.map(a=>a.href));
  assert.equal(architectureLinks.length,total);
  await page.locator('.project').filter({has:page.getByRole('heading',{name:'NED-IQ',exact:true})}).getByRole('link',{name:'Архитектура',exact:true}).click();
  await page.waitForURL('**/architecture.html?project=nediq');await page.locator('#nediq').waitFor();
  assert.equal(await page.locator('.arch-project').count(),1);
  assert.equal(await page.locator('#architecture-general,#architecture-nav').count(),0);
  assert.equal(await page.locator('h1').textContent(),'Архитектура · NED-IQ');
  for(const href of architectureLinks){
   await page.goto(href);await page.waitForSelector('.arch-project');
   const id=new URL(href).searchParams.get('project');
   assert.equal(await page.locator('.arch-project').count(),1);
   assert.equal(await page.locator('.arch-project').getAttribute('id'),id);
   assert.equal(await page.locator('#architecture-general,#architecture-nav').count(),0);
   for(const width of [320,390,768,1440]){await page.setViewportSize({width,height:850});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'project architecture overflow at '+width)}
  }
  await page.goto('http://127.0.0.1:8769/projects-hub/architecture.html?project=unknown');
  await page.getByText('Проектът не е намерен.',{exact:false}).waitFor();
  assert.equal(await page.locator('.arch-project').count(),0);
  await page.getByRole('link',{name:'Към общата архитектура'}).click();await page.waitForSelector('.arch-project');
  assert.equal(await page.locator('.arch-project').count(),total);
  await page.getByRole('link',{name:'← My Projects Hub'}).click();await page.waitForSelector('.project');
  assert.deepEqual(errors,[]);
  for(const href of await page.locator('a[href^="projects/"]').evaluateAll(xs=>xs.map(a=>a.href)))assert.equal((await page.request.get(href)).status(),200);
  console.log('Browser checks passed');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});

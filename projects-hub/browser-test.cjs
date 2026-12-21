const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const mock="const listeners=new Map();let current=null;const name=(u,p)=>'mock-cloud:'+u+':'+p;\nfunction list(u,p){return JSON.parse(localStorage.getItem(name(u,p))||'[]')}\nfunction emit(u,p){for(const fn of listeners.get(name(u,p))||[])fn(list(u,p).filter(t=>!t.deleted))}\nexport function mountAuth(cb){const login=document.getElementById('auth-login'),logout=document.getElementById('auth-logout');function set(value){current=value;login.hidden=!!value;logout.hidden=!value;cb(value)}login.onclick=()=>{sessionStorage.setItem('mock-auth','test-owner');set('test-owner')};logout.onclick=()=>{sessionStorage.removeItem('mock-auth');set(null)};set(sessionStorage.getItem('mock-auth'))}\nexport function watchTasks(u,p,fn){const key=name(u,p);if(!listeners.has(key))listeners.set(key,new Set());listeners.get(key).add(fn);queueMicrotask(()=>emit(u,p));return()=>listeners.get(key).delete(fn)}\nexport async function createTask(u,p,t){if(u!==current)throw Error('auth');const items=list(u,p);if(items.some(x=>x.id===t.id))return false;items.push({...t,deleted:false});localStorage.setItem(name(u,p),JSON.stringify(items));emit(u,p);return true}\nexport async function updateTask(u,p,id,patch){if(u!==current)throw Error('auth');const items=list(u,p);const t=items.find(x=>x.id===id);if(!t||t.deleted)throw Error('missing');Object.assign(t,patch);if(patch.deleted)t.text='';localStorage.setItem(name(u,p),JSON.stringify(items));emit(u,p)}\n";
(async()=>{
 const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage({viewport:{width:390,height:844}});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/my-tools/cloud.js?v=1',route=>route.fulfill({contentType:'application/javascript',body:mock}));
  await page.goto('http://127.0.0.1:8769/my-tools/');
  await page.getByRole('button',{name:'Вход с Google'}).waitFor();
  assert.equal(await page.getByRole('link',{name:/My Projects Hub/}).isVisible(),false);
  await page.getByRole('button',{name:'Вход с Google'}).click();
  await page.getByRole('link',{name:/My Projects Hub/}).click();
  await page.waitForSelector('.project');
  await page.evaluate(()=>{localStorage.setItem('projects-hub:tasks:v1:nediq',JSON.stringify([{id:'global1',text:'Global import A',done:false}]));localStorage.setItem('projects-hub:tasks:v1:projects-hub',JSON.stringify([{id:'global2',text:'Global import B',done:true}]))});
  await page.reload();await page.waitForSelector('.project');
  page.once('dialog',d=>d.accept());await page.getByRole('button',{name:'Прехвърли всички локални задачи'}).click();
  await page.getByText('Импортирани: 2.',{exact:false}).waitFor();
  page.once('dialog',d=>d.accept());await page.getByRole('button',{name:'Прехвърли всички локални задачи'}).click();
  await page.getByText('Импортирани: 0.',{exact:false}).waitFor();
  assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('projects-hub:tasks:v1:nediq'))[0].text),'Global import A');
  const card=name=>page.locator('.project').filter({has:page.getByRole('heading',{name,exact:true})});
  const pending=name=>card(name).locator('.next-tasks li').allTextContents();
  const panel=name=>card(name).locator('.next');
  const assertEmpty=async name=>{await panel(name).locator('strong:only-child').waitFor();assert.equal(await panel(name).textContent(),'Следваща стъпка');assert.equal(await panel(name).evaluate(e=>e.classList.contains('has-tasks')),false);assert.equal(await panel(name).evaluate(e=>getComputedStyle(e).backgroundColor),'rgb(240, 245, 249)')};
  const assertYellow=async name=>{await card(name).locator('.next.has-tasks').waitFor();assert.equal(await panel(name).evaluate(e=>getComputedStyle(e).backgroundColor),'rgb(255, 246, 216)')};
  assert.deepEqual(await pending('NED-IQ'),['Global import A']);
  assert.deepEqual(await pending('My Projects Hub'),[]);
  await assertYellow('NED-IQ');
  await assertEmpty('My Projects Hub');
  await assertEmpty('Family Albums');
  const total=await page.locator('.project').count();assert.ok(total>=10);
  await page.locator('#filter').selectOption('development');assert.ok(await page.locator('.project').count()>=1);
  await page.locator('#filter').selectOption('');
  await page.locator('#search').fill('Garmin');assert.equal(await page.locator('.project').count(),1);
  await page.locator('summary').click();await page.getByText('Архитектура',{exact:true}).first().waitFor();
  assert.equal(await page.getByRole('button',{name:'Копирай задача'}).count(),0);
  await page.getByRole('button',{name:'Документация',exact:true}).click();
  const docs=page.locator('#docs-dialog');await docs.waitFor();
  assert.equal(await docs.locator('h2').textContent(),'Документация · My Tennis Diary');
  assert.equal(await docs.locator('.docs-row').count(),12);
  assert.equal(await docs.locator('.docs-row').filter({hasText:'AGENTS.md'}).filter({has:page.locator('.docs-badge.present')}).count(),1);
  assert.equal(await docs.locator('.docs-row').filter({hasText:'PROJECT_CONTEXT.md'}).filter({has:page.locator('.docs-badge.missing')}).count(),1);
  assert.equal(await docs.getByRole('link',{name:'AGENTS.md',exact:true}).getAttribute('href'),'https://github.com/nedkoradev/tennis-training-analysis/blob/main/AGENTS.md');
  for(const width of [320,390,768,1440]){await page.setViewportSize({width,height:850});assert.ok(await docs.evaluate(e=>e.scrollWidth<=e.clientWidth+1),'documentation overflow at '+width)}
  await page.keyboard.press('Escape');assert.equal(await docs.isVisible(),false);
  await page.locator('#search').fill('Family Albums');await page.getByRole('button',{name:'Документация',exact:true}).click();
  assert.equal(await docs.locator('h2').textContent(),'Документация · Family Albums');assert.equal(await docs.locator('a').count(),0);
  await docs.getByRole('button',{name:'Затвори'}).click();await page.locator('#search').fill('Garmin');
  await assertEmpty('My Tennis Diary');
  await page.getByRole('button',{name:'Следващи стъпки'}).click();
  const dialog=page.getByRole('dialog');await dialog.waitFor();
  assert.match(await dialog.locator('h2').textContent(),/My Tennis Diary/);
  for(const text of ['Тестова задача 1','Тестова задача 2']){
   await dialog.getByRole('button',{name:'+ Нова задача'}).click();
   await dialog.locator('textarea').fill(text);await dialog.getByRole('button',{name:'Запази',exact:true}).click();
  }
  await dialog.locator('.tasks-list .task-box').nth(1).waitFor();assert.equal(await dialog.locator('.tasks-list .task-box').count(),2);
  assert.deepEqual(await pending('My Tennis Diary'),['Тестова задача 1','Тестова задача 2']);
  await assertYellow('My Tennis Diary');
  const first=dialog.locator('.tasks-list .task-box').first();
  await first.getByRole('checkbox').check();await first.locator('.task-text').waitFor();
  assert.ok(await first.locator('.task-text').evaluate(e=>getComputedStyle(e).textDecorationLine.includes('line-through')));
  assert.deepEqual(await pending('My Tennis Diary'),['Тестова задача 2']);
  await dialog.getByRole('button',{name:'Затвори'}).click();
  await page.reload();await page.waitForSelector('.project');
  await page.locator('#search').fill('Garmin');await page.getByRole('button',{name:'Следващи стъпки'}).click();
  assert.equal(await dialog.locator('.tasks-list .task-box').count(),2);
  assert.ok(await first.getByRole('checkbox').isChecked());
  assert.deepEqual(await pending('My Tennis Diary'),['Тестова задача 2']);
  await first.getByRole('checkbox').uncheck();
  await first.getByRole('button',{name:'Редактирай'}).click();await dialog.locator('textarea').fill('Редактирана задача');await dialog.getByRole('button',{name:'Запази',exact:true}).click();
  assert.equal(await first.locator('.task-text').textContent(),'Редактирана задача');
  assert.deepEqual(await pending('My Tennis Diary'),['Редактирана задача','Тестова задача 2']);
  page.once('dialog',d=>d.accept());await first.getByRole('button',{name:'Изтрий'}).click();
  assert.equal(await dialog.locator('.tasks-list .task-box').count(),1);
  assert.deepEqual(await pending('My Tennis Diary'),['Тестова задача 2']);
  await dialog.getByRole('button',{name:'Затвори'}).click();
  await page.locator('#search').fill('Family Albums');await page.getByRole('button',{name:'Следващи стъпки'}).click();
  await dialog.getByText('Няма записани задачи.',{exact:false}).waitFor();
  assert.equal(await dialog.locator('.tasks-list .task-box').count(),0);
  const legacy=JSON.stringify([{id:'legacy-1',text:'Локална задача за импорт',done:true}]);
  await page.evaluate(legacy=>localStorage.setItem('projects-hub:tasks:v1:family-albums',legacy),legacy);
  await dialog.getByRole('button',{name:'Затвори'}).click();
  await page.getByRole('button',{name:'Следващи стъпки'}).click();
  page.once('dialog',d=>d.accept());await dialog.getByRole('button',{name:'Прехвърли локалните задачи'}).click();
  await dialog.getByText('Локална задача за импорт',{exact:true}).waitFor();
  assert.equal(await dialog.locator('.tasks-list .task-box').count(),1);
  assert.ok(await dialog.getByRole('checkbox').isChecked());
  await assertEmpty('Family Albums');
  page.once('dialog',d=>d.accept());await dialog.getByRole('button',{name:'Прехвърли локалните задачи'}).click();
  await dialog.getByText('Импортирани: 0.',{exact:false}).waitFor();
  assert.equal(await dialog.locator('.tasks-list .task-box').count(),1);
  page.once('dialog',d=>d.accept());await dialog.getByRole('button',{name:'Изтрий'}).click();
  await dialog.getByText('Няма записани задачи.',{exact:false}).waitFor();
  page.once('dialog',d=>d.accept());await dialog.getByRole('button',{name:'Прехвърли локалните задачи'}).click();
  await dialog.getByText('Импортирани: 0.',{exact:false}).waitFor();
  assert.equal(await page.evaluate(()=>localStorage.getItem('projects-hub:tasks:v1:family-albums')),legacy);
  assert.equal(await dialog.locator('.tasks-list .task-box').count(),0);
  await dialog.getByRole('button',{name:'+ Нова задача'}).click();
  await dialog.locator('textarea').fill('Отделна задача');await dialog.getByRole('button',{name:'Запази',exact:true}).click();
  for(const width of [320,390,768,1440]){await page.setViewportSize({width,height:850});assert.ok(await dialog.evaluate(e=>e.scrollWidth<=e.clientWidth+1),'task dialog overflow at '+width)}
  const longTask='Подробна задача: '+('Проверка на визуализацията и запазване на целия текст. '.repeat(22)).trim();
  for(const text of [longTask,'Трета задача','Четвърта задача']){
   await dialog.getByRole('button',{name:'+ Нова задача'}).click();
   await dialog.locator('textarea').fill(text);await dialog.getByRole('button',{name:'Запази',exact:true}).click();
  }
  assert.equal(await dialog.locator('.tasks-list .task-box').count(),4);
  assert.deepEqual(await pending('Family Albums'),['Отделна задача',longTask]);
  assert.equal(await panel('Family Albums').locator('.next-remaining').textContent(),'Още 2 задачи');
  await dialog.getByRole('button',{name:'Затвори'}).click();
  for(const width of [320,390,768,1440]){
   await page.setViewportSize({width,height:850});
   const preview=panel('Family Albums').locator('.next-task-preview').nth(1);
   assert.ok(await preview.evaluate(e=>e.scrollHeight>e.clientHeight&&e.clientHeight<=3*parseFloat(getComputedStyle(e).lineHeight)+1),'long preview not clamped at '+width);
  }
  await card('Family Albums').getByRole('button',{name:'Следващи стъпки'}).click();
  assert.equal(await dialog.locator('.tasks-list .task-box').count(),4);
  assert.equal(await dialog.locator('.task-text').nth(1).textContent(),longTask);
  for(let i=0;i<3;i++){page.once('dialog',d=>d.accept());await dialog.locator('.tasks-list .task-box').nth(1).getByRole('button',{name:'Изтрий'}).click()}
  await dialog.getByRole('button',{name:'Затвори'}).click();
  await page.locator('#search').fill('');assert.equal(await page.locator('.project').count(),total);
  assert.deepEqual(await pending('Family Albums'),['Отделна задача']);
  await assertYellow('Family Albums');
  assert.deepEqual(await pending('My Tennis Diary'),['Тестова задача 2']);
  assert.deepEqual(await pending('NED-IQ'),['Global import A']);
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
  await page.getByRole('button',{name:'Изход',exact:true}).click();
  assert.equal(await page.locator('#private-content').isVisible(),false);
  assert.equal(await page.locator('.next-tasks li').count(),0);
  assert.equal(await page.locator('#tasks-list .task-text').count(),0);
  await page.reload();await page.getByRole('button',{name:'Вход с Google'}).waitFor();
  assert.equal(await page.locator('#private-content').isVisible(),false);
  await page.getByRole('button',{name:'Вход с Google'}).click();await page.waitForSelector('.project');
  await card('Family Albums').locator('.next-tasks li').waitFor();
  assert.deepEqual(await pending('Family Albums'),['Отделна задача']);
  await assertYellow('Family Albums');
  assert.deepEqual(await pending('My Tennis Diary'),['Тестова задача 2']);
  assert.deepEqual(errors,[]);
  for(const href of await page.locator('a[href^="projects/"]').evaluateAll(xs=>xs.map(a=>a.href)))assert.equal((await page.request.get(href)).status(),200);
  console.log('Browser checks passed');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});

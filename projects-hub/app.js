'use strict';
const labels={active:'Активен',development:'В разработка',prototype:'Прототип',personal:'Личен'};
const byId=id=>document.getElementById(id);
function el(tag,content,cls){const node=document.createElement(tag);if(content!==undefined)node.textContent=content;if(cls)node.className=cls;return node}
function link(text,url){const a=el('a',text);a.href=url;return a}
function list(items){const ul=el('ul');for(const item of items)ul.append(el('li',item));return ul}
// The number is a view of the current pending order, never stored in Firestore.
function taskText(text){
 const plain=text.replace(/^[ \t]*[1-9]\d{0,2}[.)](?!\d)[ \t]*/,'');
 return plain.trim()?plain:text;
}
function numberedTasks(items){
 let n=0;
 return items.filter(task=>!task.deleted).map(task=>({task,text:taskText(task.text),number:task.done?null:++n}));
}
const taskFeeds=new Map(),nextPanels=new Map();
let feedSession=0;
function renderNext(panel,feed){
 panel.className='next';
 panel.replaceChildren(el('strong','Следваща стъпка'));
 if(!feed||feed.status==='loading'){panel.append(el('span','Зареждане на задачи…','next-message'));return}
 if(feed.status==='error'){panel.append(el('span','Задачите не могат да се заредят.','next-message'));return}
 const pending=numberedTasks(feed.items).filter(t=>t.number!==null);
 if(!pending.length)return;
 panel.className='next has-tasks';
 const ol=el('ol',undefined,'next-tasks');
 for(const task of pending.slice(0,2)){const item=el('li');item.append(el('span',task.text,'next-task-preview'));ol.append(item)}
 panel.append(ol);
 const remaining=pending.length-2;
 if(remaining>0)panel.append(el('span','Още '+remaining+(remaining===1?' задача':' задачи'),'next-message next-remaining'));
}
function card(p){const article=el('article',undefined,'project');article.append(el('span',labels[p.status],'badge '+p.status),el('h2',p.name),el('p',p.goal),el('p','Версия: '+p.version+' · Проверено: '+p.checked,'meta'));
const next=el('div',undefined,'next');nextPanels.set(p.id,next);renderNext(next,taskFeeds.get(p.id));article.append(next);
const actions=el('div',undefined,'actions');if(p.url)actions.append(link('Сайт ↗',p.url));if(p.repo)actions.append(link('GitHub ↗',p.repo+(p.path?'/tree/main/'+p.path:'')));actions.append(link('Брифинг','projects/'+p.id+'.md'),link('Архитектура','architecture.html?project='+encodeURIComponent(p.id)));
const docs=el('button','Документация');docs.type='button';docs.addEventListener('click',()=>openDocumentation(p,docs));actions.append(docs);
const b=el('button','Следващи стъпки','primary');b.type='button';b.addEventListener('click',()=>openTasks(p,b));actions.append(b);article.append(actions);
const d=el('details');d.append(el('summary','Архитектура и подробности'),el('h3','Архитектура'),el('p',p.architecture),el('h3','Реализирано'),list(p.done),el('h3','Предстои'),list(p.next),el('h3','Уточнения'),el('p',p.notes));
if(p.commit&&p.repo)d.append(el('p','Main при проверката: '+p.commit.slice(0,7)+' ('+p.commitDate+')','meta'),link('Commit ↗',p.repo+'/commit/'+p.commit));
if(p.source&&p.repo){const row=el('p');row.append(link('Източник / документация ↗',p.repo+'/blob/main/'+p.source));d.append(row)}
article.append(d);return article}
const docStates={present:'Наличен',partial:'Частично',missing:'Липсва',na:'Неприложимо',unknown:'Непотвърдено'};
// Derived by the coordinator from evidence. Never stored, never marks a task done.
const MANAGER='https://ned-ai-manager-579302190437.europe-west1.run.app',managed=new Set(['nediq']);
let aiStatuses={},aiSerial=0;
async function loadAiStatuses(id){
 aiStatuses={};const serial=++aiSerial;
 if(!managed.has(id)||!cloud?.getManagerToken||localStorage.getItem('ned-ai-manager:endpoint:'+uid)==='disconnected')return;
 try{
  const token=await cloud.getManagerToken(uid);
  const r=await fetch(MANAGER+'/api/hub-status?project='+encodeURIComponent(id),{headers:{Authorization:'Bearer '+token},cache:'no-store',redirect:'error'});
  const data=r.ok?await r.json():null;
  if(serial!==aiSerial||taskProject?.id!==id)return;
  aiStatuses=data?.tasks||{};if(!data)aiStatuses.error=true;
 }catch(e){if(serial!==aiSerial||taskProject?.id!==id)return;aiStatuses={error:true}}
 if(!busy&&byId('tasks-form').hidden)renderTasks();
}
function aiStatus(task){
 if(!managed.has(taskProject?.id)||task.done)return null;
 const s=aiStatuses.error?null:Object.hasOwn(aiStatuses,task.id)?aiStatuses[task.id]:{status:'Планирана'};
 const row=el('p',undefined,'task-ai');
 row.append(el('span',s?'AI Manager: '+s.status:'AI Manager: статусът не е потвърден'));
 if(s?.note)row.append(el('span',' · '+s.note));
 if(s?.pr||s?.issue)row.append(el('span',' · '),link(s.pr?'PR #'+s.pr:'Задание #'+s.issue,'https://github.com/nedkoradev/kitchen-calculator/'+(s.pr?'pull/'+s.pr:'issues/'+s.issue)));
 return row;
}
let docsOpener=null;
function openDocumentation(p,opener){
 const dialog=byId('docs-dialog'),audit=p.documentation;
 docsOpener=opener;byId('docs-title').textContent='Документация · '+p.name;
 const rows=byId('docs-list');rows.replaceChildren();
 if(!audit){byId('docs-date').textContent='Няма проверка на документацията.';byId('docs-summary').textContent='';dialog.showModal();return}
 byId('docs-date').textContent='Проверено в main: '+audit.checked+(audit.private?' · Частно хранилище; линковете не се публикуват.':'');
 const counts={present:0,partial:0,missing:0,na:0,unknown:0};
 for(const entry of audit.entries){
  const state=Object.hasOwn(docStates,entry.status)?entry.status:'unknown';counts[state]++;
  const row=el('li',undefined,'docs-row');
  const body=el('div',undefined,'docs-description');
  const name=p.repo&&entry.path&&!audit.private?link(entry.name,p.repo+'/blob/main/'+entry.path.split('/').map(encodeURIComponent).join('/')):el('span',entry.name);
  name.className='docs-name';body.append(name);
  if(entry.note)body.append(el('div',entry.note,'docs-note'));
  row.append(body,el('span',docStates[state],'docs-badge '+state));rows.append(row);
 }
 byId('docs-summary').textContent=Object.entries(counts).filter(([,n])=>n).map(([k,n])=>n+' '+({present:'налични',partial:'частични',missing:'липсващи',na:'неприложими',unknown:'непотвърдени'}[k])).join(' · ');
 dialog.showModal();
}
function initDocumentation(){
 const dialog=byId('docs-dialog');
 byId('docs-close').addEventListener('click',()=>dialog.close());
 dialog.addEventListener('close',()=>{docsOpener?.focus();docsOpener=null});
}
// Legacy local data is read only for explicit migration; never cleared or overwritten.
const tasksKey=id=>'projects-hub:tasks:v1:'+id;
function readTasks(id){
 const raw=localStorage.getItem(tasksKey(id));
 if(raw===null)return [];
 const data=JSON.parse(raw);
 if(!Array.isArray(data)||data.some(t=>!t||typeof t.id!=='string'||typeof t.text!=='string'||typeof t.done!=='boolean')||new Set(data.map(t=>t.id)).size!==data.length)throw Error('Invalid saved tasks');
 return data;
}
let cloud,uid=null,taskProject=null,editingId=null,taskOpener=null;
let taskItems=[],taskReady=false,busy=false,session=0;
// One server-confirmed subscription per project, shared by its card and editor.
// Invalidate old callbacks before clearing personal content on auth changes.
function clearTaskFeeds(){
 feedSession++;
 for(const feed of taskFeeds.values())feed.unsubscribe?.();
 taskFeeds.clear();
 for(const panel of nextPanels.values())renderNext(panel,null);
}
function syncTaskFeed(id,feed){
 const panel=nextPanels.get(id);
 if(panel)renderNext(panel,feed);
 if(taskProject?.id!==id)return;
 const first=!taskReady;
 taskReady=feed.status==='ready';taskItems=taskReady?feed.items:[];
 renderTasks();
 if(feed.status==='error')taskStatus('Няма потвърден облачен достъп. Затвори и отвори списъка отново.');
 else if(taskReady&&first)taskStatus('Синхронизирано.');
}
function watchProjectTasks(id){
 if(!uid)return;
 const old=taskFeeds.get(id);
 if(old&&old.status!=='error')return;
 old?.unsubscribe?.();
 const token=feedSession,u=uid,feed={status:'loading',items:[],unsubscribe:null};
 taskFeeds.set(id,feed);syncTaskFeed(id,feed);
 const current=()=>token===feedSession&&uid===u&&taskFeeds.get(id)===feed;
 const onError=()=>{if(current()){feed.status='error';feed.items=[];syncTaskFeed(id,feed)}};
 try{
  feed.unsubscribe=cloud.watchTasks(u,id,items=>{
   if(!current())return;
   feed.status='ready';feed.items=items;syncTaskFeed(id,feed);
  },onError);
 }catch(e){onError()}
}
function watchAllTasks(){if(uid)for(const p of projects)watchProjectTasks(p.id)}
function taskButton(text,fn,cls){const b=el('button',text,cls);b.type='button';b.disabled=!taskReady||busy;b.addEventListener('click',fn);return b}
function taskStatus(message){byId('tasks-status').textContent=message}
function resetTaskForm(){editingId=null;byId('tasks-form').hidden=true;byId('tasks-text').value='';}
function showTaskForm(task){
 if(!taskReady||busy)return;
 editingId=task?.id??null;
 byId('tasks-form-label').textContent=task?'Редактирай задача':'Нова задача';
 byId('tasks-text').value=task?taskText(task.text):'';
 byId('tasks-form').hidden=false;taskStatus('');byId('tasks-text').focus();
}
function controls(){
 const disabled=!taskReady||busy;
 byId('tasks-add').disabled=disabled;byId('tasks-import').disabled=disabled;
 byId('tasks-text').disabled=disabled;
 byId('tasks-form').querySelector('button[type=submit]').disabled=disabled;
}
function renderTasks(){
 const container=byId('tasks-list');container.replaceChildren();
 byId('tasks-count').textContent=taskReady?taskItems.filter(t=>t.done).length+' / '+taskItems.length+' изпълнени':'';
 controls();
 if(!taskReady)return;
 if(!taskItems.length)container.append(el('p','Няма записани задачи. Натисни „Нова задача“, за да добавиш идея.','tasks-empty'));
 for(const {task,text,number} of numberedTasks(taskItems)){
  const row=el('div',undefined,'task-box'+(task.done?' task-done':''));
  const label=el('label',undefined,'task-check');const check=el('input');check.type='checkbox';check.checked=task.done;check.disabled=busy;
  label.append(check,el('span',number===null?'':number+'.','task-number'),el('span',text,'task-text'));row.append(label);
  const ai=aiStatus(task);if(ai)row.append(ai);
  check.addEventListener('change',()=>perform((u,p)=>cloud.updateTask(u,p,task.id,{done:check.checked}),'Задачата е обновена.'));
  const actions=el('div',undefined,'task-actions');
  actions.append(taskButton('Редактирай',()=>showTaskForm(task)),taskButton('Изтрий',()=>{
   if(!confirm('Да изтрия ли тази задача?'))return;
   perform((u,p)=>cloud.updateTask(u,p,task.id,{deleted:true}),'Задачата е изтрита.',()=>{if(editingId===task.id)resetTaskForm()});
  },'task-delete'));row.append(actions);container.append(row);
 }
}
async function perform(operation,message,after){
 if(!taskReady||busy||!uid||!taskProject)return;
 const token=session,u=uid,p=taskProject.id;
 busy=true;renderTasks();taskStatus('Запис в облака…');
 try{
  const result=await operation(u,p);
  if(token!==session)return;
  after?.(result);taskStatus(typeof message==='function'?message(result):message);
 }catch(e){if(token===session)taskStatus('Записът не е потвърден. Провери връзката и опитай отново. Локалният архив не е променен.')}
 finally{if(token===session){busy=false;renderTasks()}}
}
function closeTasks(){
 session++;aiSerial++;aiStatuses={};taskProject=null;taskItems=[];taskReady=false;busy=false;
 resetTaskForm();byId('tasks-list').replaceChildren();byId('tasks-count').textContent='';byId('tasks-import').hidden=true;taskStatus('');
}
function openTasks(p,opener){
 if(!uid)return;
 closeTasks();taskProject=p;taskOpener=opener;
 byId('tasks-title').textContent='Следващи стъпки · '+p.name;taskStatus('Зареждане от облака…');
 try{byId('tasks-import').hidden=!readTasks(p.id).length}catch(e){taskStatus('Локалният архив не може да се прочете; не е променен.')}
 renderTasks();byId('tasks-dialog').showModal();
 watchProjectTasks(p.id);loadAiStatuses(p.id);
 const feed=taskFeeds.get(p.id);if(feed)syncTaskFeed(p.id,feed);
}
function initTasks(){
 const dialog=byId('tasks-dialog');
 byId('tasks-add').addEventListener('click',()=>{if(byId('tasks-form').hidden)showTaskForm(null);else byId('tasks-text').focus()});
 byId('tasks-import').addEventListener('click',()=>{
  if(!taskProject||busy||!taskReady)return;
  let legacy;try{legacy=readTasks(taskProject.id);if(legacy.some(t=>!t.text.trim()||t.text.length>5000||!/^[A-Za-z0-9_-]{1,128}$/.test(t.id)))throw Error('invalid legacy')}catch(e){taskStatus('Локалният архив съдържа невалидни записи. Не е променен.');return}
  if(!legacy.length||!confirm('Да копирам ли '+legacy.length+' локални задачи в облака? Съществуващите облачни записи няма да бъдат презаписани.'))return;
  perform(async(u,p)=>{let count=0;for(let i=0;i<legacy.length;i++){if(await cloud.createTask(u,p,{...legacy[i],createdAt:i}))count++}return count;},n=>'Импортирани: '+n+'. Вече налични или изтрити: '+(legacy.length-n)+'. Локалният архив е запазен.');
 });
 byId('tasks-cancel').addEventListener('click',()=>{resetTaskForm();taskStatus('');byId('tasks-add').focus()});
 byId('tasks-close').addEventListener('click',()=>dialog.close());
 dialog.addEventListener('close',()=>{closeTasks();taskOpener?.focus();taskOpener=null});
 byId('tasks-form').addEventListener('submit',e=>{
  e.preventDefault();const text=byId('tasks-text').value.trim();if(!text){taskStatus('Въведи текст на задачата.');return}
  const id=editingId;
  perform((u,p)=>id?cloud.updateTask(u,p,id,{text}):cloud.createTask(u,p,{id:crypto.randomUUID(),text,done:false}),'Задачата е записана.',()=>{resetTaskForm();byId('tasks-add').focus()});
 });
}
let projects=[];
function legacyGroups(){
 const groups=[],invalid=[];
 for(const p of projects){try{
  const items=readTasks(p.id);
  if(items.some(t=>!t.text.trim()||t.text.length>5000||!/^[A-Za-z0-9_-]{1,128}$/.test(t.id)))throw Error('invalid');
  if(items.length)groups.push({id:p.id,items});
 }catch(e){invalid.push(p.name)}}
 return {groups,invalid};
}
function setupMigration(){
 const panel=byId('migration-panel'),button=byId('import-all'),status=byId('migration-status');
 const refresh=()=>{const {groups,invalid}=legacyGroups();panel.hidden=!groups.length&&!invalid.length;button.hidden=!groups.length;if(invalid.length)status.textContent='Непрочетени локални записи: '+invalid.join(', ')+'. Архивите не са променени.'};
 refresh();
 button.addEventListener('click',async()=>{
  if(!uid||button.disabled)return;
  const {groups,invalid}=legacyGroups(),count=groups.reduce((sum,g)=>sum+g.items.length,0);
  if(!count||!confirm('Да копирам ли '+count+' задачи от '+groups.length+' проекта в облака? Локалните оригинали и наличните облачни записи няма да бъдат променени.'))return;
  const u=uid;button.disabled=true;status.textContent='Импорт в облака…';let added=0,skipped=0;
  try{
   for(const group of groups)for(let i=0;i<group.items.length;i++){
    if(uid!==u)throw Error('Auth changed');
    if(await cloud.createTask(u,group.id,{...group.items[i],createdAt:i}))added++;else skipped++;
   }
   if(uid===u)status.textContent='Импортирани: '+added+'. Вече налични или изтрити: '+skipped+'. '+(invalid.length?'Непрочетени проекти: '+invalid.join(', ')+'. ':'')+'Локалните архиви са запазени.';
  }catch(e){if(uid===u)status.textContent='Импортът е прекъснат. Потвърдени: '+added+'. Можеш да повториш безопасно. Локалните архиви са запазени.'}
  finally{button.disabled=false}
 });
}
function matches(p,query,status){return (!status||p.status===status)&&[p.name,p.goal,p.architecture,p.version,...p.next,...p.done].join(' ').toLocaleLowerCase('bg').includes(query.toLocaleLowerCase('bg').trim())}
function render(){const found=projects.filter(p=>matches(p,byId('search').value,byId('filter').value));nextPanels.clear();byId('cards').replaceChildren(...found.map(card));byId('notice').textContent=found.length+' от '+projects.length+' проекта';}
function stats(){const values=[['Всички',projects.length],['Активни',projects.filter(p=>p.status==='active').length],['В разработка',projects.filter(p=>p.status==='development').length],['Други',projects.filter(p=>['prototype','personal'].includes(p.status)).length]];for(const [name,count] of values){const m=el('div',undefined,'metric');m.append(el('strong',count),el('span',name));byId('summary').append(m)}}
async function init(){try{const response=await fetch('projects.json',{cache:'no-cache'});if(!response.ok)throw Error('HTTP '+response.status);const data=await response.json();if(data.schema!==1||!Array.isArray(data.projects))throw Error('Invalid schema');projects=data.projects;initDocumentation();initTasks();setupMigration();stats();render();watchAllTasks();byId('search').addEventListener('input',render);byId('filter').addEventListener('change',render)}catch(e){byId('notice').textContent='Регистърът не се зареди. Отвори Markdown регистъра от менюто.'}}
if(typeof document!=='undefined'){
 import('../my-tools/cloud.js?v=2').then(module=>{
  cloud=module;let started=false;
  cloud.mountAuth(nextUid=>{
   const changed=uid!==nextUid;
   uid=nextUid;byId('private-content').hidden=!uid;
   if(changed||!uid){clearTaskFeeds();if(byId('docs-dialog').open)byId('docs-dialog').close();if(byId('tasks-dialog').open)byId('tasks-dialog').close();closeTasks()}
   if(!uid)return;
   if(!started){started=true;init()}else watchAllTasks();
  });
 }).catch(()=>{byId('auth-status').textContent='Входът не се зареди. Провери връзката и презареди.'});
}

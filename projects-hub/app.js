'use strict';
const labels={active:'Активен',development:'В разработка',prototype:'Прототип',personal:'Личен'};
const byId=id=>document.getElementById(id);
function el(tag,content,cls){const node=document.createElement(tag);if(content!==undefined)node.textContent=content;if(cls)node.className=cls;return node}
function link(text,url){const a=el('a',text);a.href=url;return a}
function list(items){const ul=el('ul');for(const item of items)ul.append(el('li',item));return ul}
function card(p){const article=el('article',undefined,'project');article.append(el('span',labels[p.status],'badge '+p.status),el('h2',p.name),el('p',p.goal),el('p','Версия: '+p.version+' · Проверено: '+p.checked,'meta'));
const next=el('div',undefined,'next');next.append(el('strong','Следваща стъпка'),el('span',p.next[0]));article.append(next);
const actions=el('div',undefined,'actions');if(p.url)actions.append(link('Сайт ↗',p.url));if(p.repo)actions.append(link('GitHub ↗',p.repo+(p.path?'/tree/main/'+p.path:'')));actions.append(link('Брифинг','projects/'+p.id+'.md'),link('Архитектура','architecture.html?project='+encodeURIComponent(p.id)));
const b=el('button','Следващи стъпки','primary');b.type='button';b.addEventListener('click',()=>openTasks(p,b));actions.append(b);article.append(actions);
const d=el('details');d.append(el('summary','Архитектура и подробности'),el('h3','Архитектура'),el('p',p.architecture),el('h3','Реализирано'),list(p.done),el('h3','Предстои'),list(p.next),el('h3','Уточнения'),el('p',p.notes));
if(p.commit&&p.repo)d.append(el('p','Main при проверката: '+p.commit.slice(0,7)+' ('+p.commitDate+')','meta'),link('Commit ↗',p.repo+'/commit/'+p.commit));
if(p.source&&p.repo){const row=el('p');row.append(link('Източник / документация ↗',p.repo+'/blob/main/'+p.source));d.append(row)}
article.append(d);return article}
// Personal notes are stored only on this browser, separately for each project.
const tasksKey=id=>'projects-hub:tasks:v1:'+id;
function readTasks(id){
 const raw=localStorage.getItem(tasksKey(id));
 if(raw===null)return [];
 const data=JSON.parse(raw);
 if(!Array.isArray(data)||data.some(t=>!t||typeof t.id!=='string'||typeof t.text!=='string'||typeof t.done!=='boolean')||new Set(data.map(t=>t.id)).size!==data.length)throw Error('Invalid saved tasks');
 return data;
}
function writeTasks(id,items){localStorage.setItem(tasksKey(id),JSON.stringify(items))}
let taskProject=null,editingId=null,taskOpener=null;
function taskButton(text,fn,cls){const b=el('button',text,cls);b.type='button';b.addEventListener('click',fn);return b}
function taskStatus(message){byId('tasks-status').textContent=message}
function resetTaskForm(){editingId=null;byId('tasks-form').hidden=true;byId('tasks-text').value='';}
function showTaskForm(task){
 editingId=task?.id??null;
 byId('tasks-form-label').textContent=task?'Редактирай задача':'Нова задача';
 byId('tasks-text').value=task?.text??'';
 byId('tasks-form').hidden=false;taskStatus('');byId('tasks-text').focus();
}
function renderTasks(){
 const items=readTasks(taskProject.id),container=byId('tasks-list');container.replaceChildren();
 byId('tasks-count').textContent=items.filter(t=>t.done).length+' / '+items.length+' изпълнени';
 if(!items.length)container.append(el('p','Няма записани задачи. Натисни „Нова задача“, за да добавиш идея.','tasks-empty'));
 for(const task of items){
  const row=el('div',undefined,'task-box'+(task.done?' task-done':''));
  const label=el('label',undefined,'task-check');const check=el('input');check.type='checkbox';check.checked=task.done;
  const message=el('span',task.text,'task-text');label.append(check,message);row.append(label);
  check.addEventListener('change',()=>{const desired=check.checked;if(changeTasks(items=>items.map(t=>t.id===task.id?{...t,done:desired}:t),'Задачата е обновена.')){task.done=desired;row.classList.toggle('task-done',desired);const count=readTasks(taskProject.id);byId('tasks-count').textContent=count.filter(t=>t.done).length+' / '+count.length+' изпълнени';}else check.checked=!desired});
  const actions=el('div',undefined,'task-actions');
  actions.append(taskButton('Редактирай',()=>showTaskForm(task)),taskButton('Изтрий',()=>{
   if(!confirm('Да изтрия ли тази задача?'))return;
   if(changeTasks(items=>items.filter(t=>t.id!==task.id),'Задачата е изтрита.')){if(editingId===task.id)resetTaskForm();renderTasks();}
  },'task-delete'));row.append(actions);container.append(row);
 }
}
function changeTasks(transform,message){
 try{const current=readTasks(taskProject.id);writeTasks(taskProject.id,transform(current));taskStatus(message);return true}
 catch(e){taskStatus('Не успях да запазя задачите. Провери дали браузърът позволява локално съхранение.');return false}
}
function openTasks(p,opener){
 taskProject=p;taskOpener=opener;resetTaskForm();byId('tasks-title').textContent='Следващи стъпки · '+p.name;
 byId('tasks-list').replaceChildren();byId('tasks-count').textContent='';taskStatus('');
 byId('tasks-add').disabled=false;
 try{renderTasks()}catch(e){byId('tasks-add').disabled=true;taskStatus('Не успях да прочета записаните задачи. Данните не са променени.')}
 byId('tasks-dialog').showModal();
}
function initTasks(){
 const dialog=byId('tasks-dialog');
 byId('tasks-add').addEventListener('click',()=>{if(byId('tasks-form').hidden)showTaskForm(null);else byId('tasks-text').focus()});
 byId('tasks-cancel').addEventListener('click',()=>{resetTaskForm();taskStatus('');byId('tasks-add').focus()});
 byId('tasks-close').addEventListener('click',()=>dialog.close());
 dialog.addEventListener('close',()=>{resetTaskForm();taskProject=null;taskOpener?.focus();taskOpener=null});
 byId('tasks-form').addEventListener('submit',e=>{
  e.preventDefault();const text=byId('tasks-text').value.trim();if(!text){taskStatus('Въведи текст на задачата.');byId('tasks-text').focus();return}
  const id=editingId;
  if(changeTasks(items=>{if(id){if(!items.some(t=>t.id===id))throw Error('Task removed');return items.map(t=>t.id===id?{...t,text}:t)}return [...items,{id:crypto.randomUUID(),text,done:false}]},'Задачата е записана.')){resetTaskForm();renderTasks();byId('tasks-add').focus()}
 });
}
let projects=[];
function matches(p,query,status){return (!status||p.status===status)&&[p.name,p.goal,p.architecture,p.version,...p.next,...p.done].join(' ').toLocaleLowerCase('bg').includes(query.toLocaleLowerCase('bg').trim())}
function render(){const found=projects.filter(p=>matches(p,byId('search').value,byId('filter').value));byId('cards').replaceChildren(...found.map(card));byId('notice').textContent=found.length+' от '+projects.length+' проекта';}
function stats(){const values=[['Всички',projects.length],['Активни',projects.filter(p=>p.status==='active').length],['В разработка',projects.filter(p=>p.status==='development').length],['Други',projects.filter(p=>['prototype','personal'].includes(p.status)).length]];for(const [name,count] of values){const m=el('div',undefined,'metric');m.append(el('strong',count),el('span',name));byId('summary').append(m)}}
async function init(){try{const response=await fetch('projects.json',{cache:'no-cache'});if(!response.ok)throw Error('HTTP '+response.status);const data=await response.json();if(data.schema!==1||!Array.isArray(data.projects))throw Error('Invalid schema');projects=data.projects;initTasks();stats();render();byId('search').addEventListener('input',render);byId('filter').addEventListener('change',render)}catch(e){byId('notice').textContent='Регистърът не се зареди. Отвори Markdown регистъра от менюто.'}}
if(typeof document!=='undefined')init();

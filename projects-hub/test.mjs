import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync,existsSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
const root=new URL('./',import.meta.url);
const data=JSON.parse(readFileSync(new URL('projects.json',root),'utf8'));
const code=readFileSync(new URL('app.js',root),'utf8');
test('generated files match source and briefs exist',()=>{
 execFileSync(process.execPath,[new URL('generate.mjs',root).pathname,'--check']);
 for(const p of data.projects)assert.ok(existsSync(new URL('projects/'+p.id+'.md',root)));
});
test('search and status',()=>{
 const ctx=vm.createContext({});
 vm.runInContext(code,ctx);
 const projects=data.projects;
 assert.equal(projects.filter(x=>ctx.matches(x,'Garmin','')).length,1);
 assert.equal(projects.filter(x=>ctx.matches(x,'','development')).length,2);
 assert.equal(projects.filter(x=>ctx.matches(x,'','')).length,projects.length);
});
test('render cards and source links with minimal DOM',()=>{
 class Node{constructor(tag){this.tag=tag;this.children=[];this.events={}}append(...nodes){this.children.push(...nodes)}setAttribute(k,v){this[k]=v}addEventListener(k,v){this.events[k]=v}replaceChildren(...nodes){this.children=nodes}}
 const ctx=vm.createContext({});vm.runInContext(code,ctx);ctx.document={createElement:t=>new Node(t)};
 for(const p of data.projects){const c=ctx.card(p);assert.equal(c.tag,'article');assert.ok(c.children.some(x=>x.tag==='h2'&&x.textContent===p.name));assert.ok(c.children.some(x=>x.tag==='details'));const a=c.children.find(x=>x.className==='actions');assert.ok(a.children.some(x=>x.href==='projects/'+p.id+'.md'));assert.ok(a.children.some(x=>x.tag==='button'&&x.textContent==='Документация'&&typeof x.events.click==='function'));assert.ok(a.children.some(x=>x.tag==='button'&&x.textContent==='Следващи стъпки'&&typeof x.events.click==='function'))}
});

test('personal tasks are isolated and invalid storage is not overwritten',()=>{
 const data=new Map();const ctx=vm.createContext({localStorage:{getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v)}});vm.runInContext(code,ctx);
 data.set('projects-hub:tasks:v1:nediq',JSON.stringify([{id:'a',text:'Test',done:false}]));assert.equal(ctx.readTasks('nediq')[0].text,'Test');assert.equal(ctx.readTasks('family-albums').length,0);assert.equal(typeof ctx.writeTasks,'undefined');
 data.set('projects-hub:tasks:v1:family-albums','broken');assert.throws(()=>ctx.readTasks('family-albums'));assert.equal(data.get('projects-hub:tasks:v1:family-albums'),'broken');
});

test('documentation audits cover every project and hide private links',()=>{
 const names=data.projects[0].documentation.entries.map(e=>e.name).sort();assert.equal(names.length,12);
 for(const p of data.projects){assert.deepEqual(p.documentation.entries.map(e=>e.name).sort(),names);for(const entry of p.documentation.entries)if(!p.repo)assert.equal(entry.path,undefined)}
 const tennis=data.projects.find(p=>p.id==='my-tennis-diary');assert.equal(tennis.documentation.entries.find(e=>e.name==='AGENTS.md').status,'present');assert.equal(tennis.documentation.entries.find(e=>e.name==='PROJECT_CONTEXT.md').status,'missing');
});

test('card previews share one feed per project and erase private data on auth changes',()=>{
 class Node{constructor(tag){this.tag=tag;this.children=[];this.events={}}append(...nodes){this.children.push(...nodes)}addEventListener(k,v){this.events[k]=v}replaceChildren(...nodes){this.children=nodes}}
 const subscriptions=[];
 const ctx=vm.createContext({testCloud:{watchTasks(u,id,accept,reject){const sub={u,id,accept,reject,closed:false};subscriptions.push(sub);return()=>{sub.closed=true}}}});
 vm.runInContext(code,ctx);ctx.document={createElement:t=>new Node(t)};
 const one=ctx.card(data.projects[0]).children.find(x=>x.className==='next');
 const two=ctx.card(data.projects[1]).children.find(x=>x.className==='next');
 const first=data.projects[0].id,second=data.projects[1].id;
 vm.runInContext("uid='owner';cloud=testCloud",ctx);
 ctx.watchProjectTasks(first);ctx.watchProjectTasks(first);ctx.watchProjectTasks(second);
 assert.equal(subscriptions.length,2);
 assert.equal(one.children[1].textContent,'Зареждане на задачи…');
 subscriptions[0].accept([{text:'<b>One</b>',done:false},{text:'Complete',done:true},{text:'Two',done:false},{text:'Three',done:false},{text:'Four',done:false},{text:'Deleted',deleted:true}]);
 assert.deepEqual(one.children[1].children.map(n=>n.children[0].textContent),['<b>One</b>','Two']);
 assert.equal(one.children[2].textContent,'Още 2 задачи');
 assert.equal(one.children[1].tag,'ol');
 assert.equal(one.children[1].children[0].children[0].className,'next-task-preview');
 subscriptions[0].accept([{text:'First',done:false},{text:'Second',done:false},{text:'Third',done:false}]);
 assert.equal(one.children[2].textContent,'Още 1 задача');
 subscriptions[0].accept([{text:'First',done:true},{text:'Second',done:false},{text:'Third',done:false}]);
 assert.deepEqual(one.children[1].children.map(n=>n.children[0].textContent),['Second','Third']);assert.equal(one.children.length,2);
 subscriptions[0].accept([{text:'Only',done:false}]);
 assert.equal(one.children[1].children.length,1);assert.equal(one.children.length,2);
 assert.equal(one.className,'next has-tasks');
 assert.equal(two.className,'next');
 assert.equal(two.children[1].textContent,'Зареждане на задачи…');
 subscriptions[1].accept([{text:'Complete',done:true}]);
 assert.equal(two.children.length,1);assert.equal(two.className,'next');
 subscriptions[1].reject();
 assert.equal(two.children[1].textContent,'Задачите не могат да се заредят.');
 ctx.watchProjectTasks(second);assert.equal(subscriptions.length,3);assert.ok(subscriptions[1].closed);
 subscriptions[2].accept([]);assert.equal(two.children.length,1);assert.equal(two.className,'next');
 subscriptions[0].accept([{text:'Now done',done:true}]);assert.equal(one.children.length,1);assert.equal(one.className,'next');
 vm.runInContext("uid=null;clearTaskFeeds()",ctx);
 assert.ok(subscriptions.every(s=>s.closed));
 subscriptions[0].accept([{text:'Stale',done:false}]);
 assert.equal(one.children[1].textContent,'Зареждане на задачи…');assert.equal(one.className,'next');
});

test('pending task numbers are derived from current order and manual prefixes are not duplicated',()=>{
 const ctx=vm.createContext({});vm.runInContext(code,ctx);
 const entries=[{id:'a',text:'7. Първа задача',done:false},{id:'b',text:'2.Втора задача',done:true},{id:'c',text:'14) Трета задача\n1. Подзадача',done:false},{id:'d',text:'4. Изтрита',deleted:true},{id:'e',text:'3.0 версия',done:false},{id:'f',text:'21.12.2026 дата',done:false}];
 const view=()=>Array.from(ctx.numberedTasks(entries),x=>[x.task.id,x.number,x.text]);
 assert.deepEqual(view(),[['a',1,'Първа задача'],['b',null,'Втора задача'],['c',2,'Трета задача\n1. Подзадача'],['e',3,'3.0 версия'],['f',4,'21.12.2026 дата']]);
 assert.equal(entries[0].text,'7. Първа задача');
 entries[0].done=true;assert.deepEqual(view().map(x=>x[1]),[null,null,1,2,3]);
 entries[0].deleted=true;entries[1].deleted=true;assert.deepEqual(view().map(x=>x[1]),[1,2,3]);
 entries.push({id:'g',text:'Нова задача',done:false});assert.deepEqual(view().map(x=>x[1]),[1,2,3,4]);
 assert.equal(ctx.taskText('1.'),'1.');
});

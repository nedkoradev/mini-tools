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

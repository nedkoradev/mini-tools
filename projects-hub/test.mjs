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
test('search, status and resume',()=>{
 const ctx=vm.createContext({});
 vm.runInContext(code,ctx);
 const projects=data.projects;
 assert.equal(projects.filter(x=>ctx.matches(x,'Garmin','')).length,1);
 assert.equal(projects.filter(x=>ctx.matches(x,'','development')).length,2);
 assert.equal(projects.filter(x=>ctx.matches(x,'','')).length,projects.length);
 for(const p of projects){assert.ok(ctx.resume(p).includes(p.name));assert.ok(ctx.resume(p).includes(p.next[0]));}
});
test('render cards and source links with minimal DOM',()=>{
 class Node{constructor(tag){this.tag=tag;this.children=[];this.events={}}append(...nodes){this.children.push(...nodes)}setAttribute(k,v){this[k]=v}addEventListener(k,v){this.events[k]=v}replaceChildren(...nodes){this.children=nodes}}
 const ctx=vm.createContext({});vm.runInContext(code,ctx);ctx.document={createElement:t=>new Node(t)};
 for(const p of data.projects){const c=ctx.card(p);assert.equal(c.tag,'article');assert.ok(c.children.some(x=>x.tag==='h2'&&x.textContent===p.name));assert.ok(c.children.some(x=>x.tag==='details'));const a=c.children.find(x=>x.className==='actions');assert.ok(a.children.some(x=>x.href==='projects/'+p.id+'.md'));assert.ok(a.children.some(x=>x.tag==='button'&&typeof x.events.click==='function'))}
});

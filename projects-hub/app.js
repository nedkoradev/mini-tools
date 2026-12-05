'use strict';
const labels={active:'Активен',development:'В разработка',prototype:'Прототип',personal:'Личен'};
const byId=id=>document.getElementById(id);
function el(tag,content,cls){const node=document.createElement(tag);if(content!==undefined)node.textContent=content;if(cls)node.className=cls;return node}
function link(text,url){const a=el('a',text);a.href=url;return a}
function list(items){const ul=el('ul');for(const item of items)ul.append(el('li',item));return ul}
function resume(p){return 'Продължи '+p.name+'. Прочети актуалната проектна документация и провери main, PR, тестовете и действително публикуваната версия. Следваща задача: '+p.next[0]+' Не променяй production данни, IAM или платени услуги без одобрение.'}
function card(p){const article=el('article',undefined,'project');article.append(el('span',labels[p.status],'badge '+p.status),el('h2',p.name),el('p',p.goal),el('p','Версия: '+p.version+' · Проверено: '+p.checked,'meta'));
const next=el('div',undefined,'next');next.append(el('strong','Следваща стъпка'),el('span',p.next[0]));article.append(next);
const actions=el('div',undefined,'actions');if(p.url)actions.append(link('Сайт ↗',p.url));if(p.repo)actions.append(link('GitHub ↗',p.repo+(p.path?'/tree/main/'+p.path:'')));actions.append(link('Брифинг','projects/'+p.id+'.md'),link('Архитектура','architecture.html?project='+encodeURIComponent(p.id)));
const b=el('button','Копирай задача','copy');b.type='button';b.addEventListener('click',async()=>{try{await navigator.clipboard.writeText(resume(p));byId('notice').textContent='Копирана задача: '+p.name}catch{const field=el('textarea');field.value=resume(p);field.setAttribute('aria-label','Задача за копиране');field.readOnly=true;article.append(field);field.focus();field.select();byId('notice').textContent='Маркирай и копирай текста ръчно.';b.disabled=true}});actions.append(b);article.append(actions);
const d=el('details');d.append(el('summary','Архитектура и подробности'),el('h3','Архитектура'),el('p',p.architecture),el('h3','Реализирано'),list(p.done),el('h3','Предстои'),list(p.next),el('h3','Уточнения'),el('p',p.notes));
if(p.commit&&p.repo)d.append(el('p','Main при проверката: '+p.commit.slice(0,7)+' ('+p.commitDate+')','meta'),link('Commit ↗',p.repo+'/commit/'+p.commit));
if(p.source&&p.repo){const row=el('p');row.append(link('Източник / документация ↗',p.repo+'/blob/main/'+p.source));d.append(row)}
article.append(d);return article}
let projects=[];
function matches(p,query,status){return (!status||p.status===status)&&[p.name,p.goal,p.architecture,p.version,...p.next,...p.done].join(' ').toLocaleLowerCase('bg').includes(query.toLocaleLowerCase('bg').trim())}
function render(){const found=projects.filter(p=>matches(p,byId('search').value,byId('filter').value));byId('cards').replaceChildren(...found.map(card));byId('notice').textContent=found.length+' от '+projects.length+' проекта';}
function stats(){const values=[['Всички',projects.length],['Активни',projects.filter(p=>p.status==='active').length],['В разработка',projects.filter(p=>p.status==='development').length],['Други',projects.filter(p=>['prototype','personal'].includes(p.status)).length]];for(const [name,count] of values){const m=el('div',undefined,'metric');m.append(el('strong',count),el('span',name));byId('summary').append(m)}}
async function init(){try{const response=await fetch('projects.json',{cache:'no-cache'});if(!response.ok)throw Error('HTTP '+response.status);const data=await response.json();if(data.schema!==1||!Array.isArray(data.projects))throw Error('Invalid schema');projects=data.projects;stats();render();byId('search').addEventListener('input',render);byId('filter').addEventListener('change',render)}catch(e){byId('notice').textContent='Регистърът не се зареди. Отвори Markdown регистъра от менюто.'}}
if(typeof document!=='undefined')init();

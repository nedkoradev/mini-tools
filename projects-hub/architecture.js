'use strict';
const byId=id=>document.getElementById(id);
function el(tag,text,cls){const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n}
function link(text,url){const a=el('a',text);a.href=url;return a}
async function init(){
 const notice=byId('architecture-notice');
 const params=new URLSearchParams(location.search);
 const single=params.has('project');
 const requested=params.get('project');
 if(single){
  byId('architecture-general').remove();
  byId('architecture-nav').remove();
  byId('architecture-heading').textContent='Компоненти и връзки';
  byId('architecture-subtitle').textContent='Кой какво прави в този проект.';
 }
 try{
  const response=await fetch('projects.json',{cache:'no-cache'});if(!response.ok)throw Error('HTTP '+response.status);
  const data=await response.json();if(data.schema!==1||!Array.isArray(data.projects))throw Error('Invalid schema');
  const projects=single?data.projects.filter(p=>p.id===requested):data.projects;
  if(single&&!projects.length){notice.textContent='Проектът не е намерен. ';notice.append(link('Към общата архитектура','architecture.html'));return;}
  if(single){
   const name=projects[0].name;
   byId('architecture-title').textContent='Архитектура · '+name;
   document.title='Архитектура · '+name;
  }
  for(const p of projects){
   if(!single)byId('architecture-nav').append(link(p.name,'#'+p.id));
   const section=el('article',undefined,'arch-project');section.id=p.id;
   section.append(el('h3',p.name),el('p',p.architecture),el('p','Проверка: '+p.checked,'meta'));
   if(p.architectureFlow)section.append(el('p',p.architectureFlow,'arch-note'));
   const list=el('dl',undefined,'arch-roles');
   for(const role of p.architectureRoles||[]){list.append(el('dt',role.name),el('dd',role.description))}
   section.append(list);
   if(!p.architectureRoles?.length)section.append(el('p','Подробните роли още не са описани.','hint'));
   section.append(el('p',p.notes,'hint'));
   if(p.repo&&p.source)section.append(link('Източник ↗',p.repo+'/blob/main/'+p.source));
   byId('architecture-projects').append(section);
  }
  notice.textContent=single?'':projects.length+' проекта';
  if(!single){const target=byId(location.hash.slice(1));if(target?.classList.contains('arch-project'))target.scrollIntoView();}
 }catch(e){notice.textContent=single?'Архитектурата на проекта не се зареди. Опитай отново.':'Архитектурата по проекти не се зареди. Виж общия модел по-горе.'}
}
init();

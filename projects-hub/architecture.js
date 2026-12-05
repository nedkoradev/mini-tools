'use strict';
const byId=id=>document.getElementById(id);
function el(tag,text,cls){const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n}
function link(text,url){const a=el('a',text);a.href=url;return a}
async function init(){
 const notice=byId('architecture-notice');
 try{
  const response=await fetch('projects.json',{cache:'no-cache'});if(!response.ok)throw Error('HTTP '+response.status);
  const data=await response.json();if(data.schema!==1||!Array.isArray(data.projects))throw Error('Invalid schema');
  for(const p of data.projects){
   byId('architecture-nav').append(link(p.name,'#'+p.id));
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
  notice.textContent=data.projects.length+' проекта';
  const target=byId(location.hash.slice(1));if(target?.classList.contains('arch-project'))target.scrollIntoView();
 }catch(e){notice.textContent='Архитектурата по проекти не се зареди. Виж общия модел по-горе.'}
}
init();

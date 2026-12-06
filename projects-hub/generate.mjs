import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
const root=path.dirname(fileURLToPath(import.meta.url));
const data=JSON.parse(readFileSync(path.join(root,'projects.json'),'utf8'));
const labels={active:'Активен',development:'В разработка',prototype:'Прототип',personal:'Личен'};
const check=process.argv.includes('--check');
const fail=m=>{throw Error(m)};
if(data.schema!==1||!Array.isArray(data.projects))fail('Invalid schema');
const seen=new Set();
const requiredDocs=['AGENTS.md','PROJECT_CONTEXT.md','README.md','ARCHITECTURE.md','UI-DESIGN-SYSTEM.md','UX-SPECIFICATION.md','UI-COMPONENTS.md','CHANGELOG.md','TESTING.md','DEPLOYMENT.md','SECURITY-PRIVACY.md','DATA-MODEL.md'];
function write(file,content){const target=path.join(root,file);if(check){if(readFileSync(target,'utf8')!==content)fail('Stale generated file: '+file)}else{mkdirSync(path.dirname(target),{recursive:true});writeFileSync(target,content)}}
const link=(p)=>p.repo?(p.repo+(p.path?'/tree/main/'+p.path:'')):null;
const list=a=>a.map(s=>'- '+s).join('\n');
const cell=s=>String(s).replaceAll('|','\\|').replaceAll('\n',' ');
const header='<!-- Generated from projects.json; edit JSON, then run node generate.mjs. -->\n\n';
for(const p of data.projects){
 if(!/^[a-z0-9-]+$/.test(p.id)||seen.has(p.id)||!labels[p.status])fail('Invalid project '+p.id);seen.add(p.id);
 for(const k of ['name','version','goal','architecture','notes','checked'])if(typeof p[k]!=='string'||!p[k].trim())fail('Missing '+k+' in '+p.id);
 for(const k of ['done','next'])if(!Array.isArray(p[k])||!p[k].length||p[k].some(x=>typeof x!=='string'||!x.trim()))fail('Invalid '+k);
 for(const k of ['repo','url'])if(p[k]!==null&&(!/^https:\/\//.test(p[k])||/[\s<>]/.test(p[k])))fail('Unsafe URL');
 if(p.repo&&!/^https:\/\/github\.com\/nedkoradev\/[a-z0-9-]+$/.test(p.repo))fail('Unexpected repository');
 if(p.commit!==null&&!/^[a-f0-9]{40}$/.test(p.commit))fail('Invalid SHA');
 if(!/^\d{4}-\d{2}-\d{2}$/.test(p.checked))fail('Invalid checked date');
 if(!Array.isArray(p.architectureRoles)||!p.architectureRoles.length||p.architectureRoles.some(r=>typeof r.name!=='string'||!r.name.trim()||typeof r.description!=='string'||!r.description.trim())||typeof p.architectureFlow!=='string'||!p.architectureFlow.trim())fail('Invalid architecture roles in '+p.id);
 const audit=p.documentation;
 if(!audit||!/^\d{4}-\d{2}-\d{2}$/.test(audit.checked)||!Array.isArray(audit.entries)||audit.entries.length!==requiredDocs.length||new Set(audit.entries.map(e=>e.name)).size!==requiredDocs.length)fail('Invalid documentation audit in '+p.id);
 if(!p.repo&&audit.private!==true)fail('Private audit must not link in '+p.id);
 for(const entry of audit.entries){
  if(!requiredDocs.includes(entry.name)||!['present','partial','missing','na','unknown'].includes(entry.status))fail('Invalid doc entry in '+p.id);
  if(entry.path!==undefined&&(!p.repo||audit.private||!['present','partial'].includes(entry.status)||typeof entry.path!=='string'||!/^([A-Za-z0-9_.-]+\/)*[A-Za-z0-9_.-]+$/.test(entry.path)||entry.path.split('/').some(x=>x==='.'||x==='..')))fail('Invalid doc path in '+p.id);
  if(entry.note!==undefined&&typeof entry.note!=='string')fail('Invalid doc note in '+p.id);
 }
 const roleText=p.architectureRoles.map(r=>'- **'+r.name+':** '+r.description).join('\n');
 const resume='Продължи '+p.name+'. Прочети актуалната проектна документация и провери main, PR, тестовете и действително публикуваната версия. Следваща задача: '+p.next[0]+' Не променяй production данни, IAM или платени услуги без одобрение.';
 write('projects/'+p.id+'.md',header+'# '+p.name+'\n\n- Статус: '+labels[p.status]+'\n- Версия (код/документация): '+p.version+'\n- Проверка: '+p.checked+'\n'+(p.commit?'- main SHA при проверката: `'+p.commit+'` ('+p.commitDate+')\n':'')+(link(p)?'- [Код]('+link(p)+')\n':'')+(p.url?'- [Сайт]('+p.url+')\n':'')+(p.source&&p.repo?'- [Документация / източник]('+p.repo+'/blob/main/'+p.source+')\n':'')+'\n## Цел\n'+p.goal+'\n\n## Архитектура\n'+p.architecture+'\n\n### Кой какво прави\n'+roleText+'\n\n**Поток:** '+p.architectureFlow+'\n\n## Реализирано\n'+list(p.done)+'\n\n## Следващи задачи\n'+list(p.next)+'\n\n## Уточнения\n'+p.notes+'\n\n## Продължаване в нов чат\n'+resume+'\n');
}
write('PROJECTS_OVERVIEW.md',header+'# My Projects Hub\n\nВерсиите са от прегледа на кода, не доказателство за deployment.\n\n| Проект | Статус | Версия | Следваща задача | Проверено |\n| --- | --- | --- | --- | --- |\n'+data.projects.map(p=>'| ['+cell(p.name)+'](projects/'+p.id+'.md) | '+labels[p.status]+' | '+cell(p.version)+' | '+cell(p.next[0])+' | '+p.checked+' |').join('\n')+'\n');
console.log(check?'Generated briefs verified':'Generated briefs refreshed');

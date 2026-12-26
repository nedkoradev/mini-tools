// Project registry. A new project is added here as configuration only.
// This repository is public: no secret values, only environment variable names.
// An entry grants nothing by itself. Cloud and GitHub rights are given separately
// to the project's own credentials, and only after explicit owner approval.
import {NEDIQ_POLICY} from './logic.mjs';
export const DEFAULT_PROJECT='nediq';
// Shared by ALL projects: one owner, one daily limit for paid AI APIs.
export const GLOBAL_API_DAILY_USD=2;
export const PROJECTS=Object.freeze({
 nediq:{
  id:'nediq',name:'NED-IQ',enabled:true,
  owner:'nedkoradev',repo:'nedkoradev/kitchen-calculator',base:'main',
  hub:'nediq',
  release:'https://nediq.eu/release.json',
  journalTitle:'NED AI Manager — private control journal v2',
  // Names of variables, never values. Every project has its own set.
  env:{token:'GITHUB_TOKEN',journal:'NED_AI_JOURNAL_ISSUE',start:'NED_AI_PILOT_START',submit:'NED_AI_SUBMIT_ENABLED',review:'NED_AI_REVIEW_ENABLED',merge:'NED_AI_MERGE_ENABLED',claude:'NED_AI_CLAUDE_ENABLED'},
  executors:{
   codex:{runtime:'github-actions',workflow:'ned-ai-worker.yml',billing:'api'},
   claude:{runtime:'cloud-run-job',billing:'subscription',cloudProject:'kitchen-designer-9d437',region:'europe-west1',job:'ned-ai-claude-worker',model:'sonnet'}
  },
  instructions:['AGENTS.md','PROJECT_CONTEXT.md'],
  plannerRules:'Използвай само посочени реални файлове или нов .md в docs/. Правилата са по конкретни файлове: low е обичайният ограничен обхват; mediumFiles са изрично разрешени функционални файлове за среден риск (само Claude, отделно одобрение и PR проверки, без auto merge). Не пипай auth, storage, инфраструктура, зависимости, CI, клиентски данни или секрети. За висок риск или файл извън позволения обхват предложи човешки преглед. Изпълнявай разрешената част: не блокирай цялата цел заради друга забранена задача в backlog или историята. Задачи за самия AI Manager не са задачи за разработка на NED-IQ. Използвай избраната hubTask като водеща; ако няма такава, избери изпълним конкретен пакет. Не превръщай реална разработка в документация само за да избегнеш medium. За runtime промени включи release-candidate/release.mjs и необходимите разрешени release metadata; не измисляй файлове.',
  policy:NEDIQ_POLICY,
  budget:{pilotDays:7,attemptsPerDay:1,claudeAttemptsPerDay:5,attemptsPerPilot:5,apiDailyUsd:2,codexReserveUsd:1.8,plannerReserveUsd:.05,plannerPerDay:2,maxMinutes:20,defaultMinutes:10},
  tests:{workflow:'pr-checks.yml'},
  // The worker workflow in the target repository validates and publishes a branch.
  publish:{workflow:'ned-ai-worker.yml',label:'ned-ai-publish',autoMerge:false}
 }
});
const filled=v=>typeof v==='string'&&v.length>0;
export function validateRegistry(registry=PROJECTS){
 const repos=new Set(),journals=new Set();
 for(const [id,p] of Object.entries(registry)){
  const fail=why=>{throw Error('Невалидна конфигурация на проект '+id+': '+why)};
  if(!/^[a-z0-9-]{1,40}$/.test(id)||p.id!==id||!filled(p.name)||typeof p.enabled!=='boolean')fail('идентификатор');
  if(!/^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/.test(p.repo||'')||!filled(p.owner)||!p.repo.startsWith(p.owner+'/')||!filled(p.base))fail('репозиторий');
  if(!filled(p.hub)||!filled(p.journalTitle)||!Array.isArray(p.instructions)||!p.instructions.every(filled))fail('инструкции или журнал');
  for(const key of ['token','journal','start','submit','review','merge','claude'])if(!/^[A-Z][A-Z0-9_]*$/.test(p.env?.[key]||''))fail('env.'+key);
  const b=p.budget||{};
  for(const key of ['pilotDays','attemptsPerDay','claudeAttemptsPerDay','attemptsPerPilot','apiDailyUsd','codexReserveUsd','plannerReserveUsd','plannerPerDay','maxMinutes','defaultMinutes'])if(!Number.isFinite(b[key])||b[key]<=0)fail('budget.'+key);
  if(!Number.isSafeInteger(b.claudeAttemptsPerDay)||b.claudeAttemptsPerDay>b.attemptsPerPilot)fail('budget.claudeAttemptsPerDay');
  if(b.apiDailyUsd>GLOBAL_API_DAILY_USD||b.maxMinutes>20||b.defaultMinutes>b.maxMinutes)fail('лимит над общия');
  const c=p.executors?.claude;
  if(c&&(c.runtime!=='cloud-run-job'||c.billing!=='subscription'||![c.cloudProject,c.region,c.job].every(v=>/^[a-z][a-z0-9-]{1,62}$/.test(v||''))||!filled(c.model)))fail('executors.claude');
  if(p.executors?.codex&&!filled(p.executors.codex.workflow))fail('executors.codex');
  if(!p.policy?.denied||!p.policy?.extensions||!filled(p.tests?.workflow)||!filled(p.publish?.workflow)||!filled(p.publish?.label)||typeof p.publish.autoMerge!=='boolean')fail('правила');
  // Separate rights: two projects never share a repository or a journal variable.
  if(repos.has(p.repo)||journals.has(p.env.journal))fail('споделено репо или журнал');
  repos.add(p.repo);journals.add(p.env.journal);
 }
 return registry;
}
export const activeProjects=(registry=PROJECTS)=>Object.values(validateRegistry(registry)).filter(p=>p.enabled);

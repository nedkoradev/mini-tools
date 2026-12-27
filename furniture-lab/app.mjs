import * as THREE from 'three';
import {OrbitControls} from '../transport-optimizer/vendor/OrbitControls.js';
import {CanvasView} from './canvas-view.mjs?v=0.1.2';
import {VERSION,DEFAULTS,LENGTHS,calculate,clone,find,parentOf,ungroup,flatten,cutList} from './model.mjs?v=0.1.2';
const $=id=>document.getElementById(id);
let model,nodes=[],selected='cabinet',isolated=null,history=[],future=[],expanded=new Set(['cabinet']),renderer,scene,camera,controls,meshRoot,grid,clickStart,fallback;
const colors=()=>({body:model.params.bodyColor,drawer:model.params.drawerColor,front:model.params.frontColor,back:'#b4b1a2',hardware:'#87939d'});
const matLabel={body:'ПДЧ корпус',drawer:'ПДЧ кутия',front:'ПДЧ чело',back:'Гръб'};
const fmt=n=>Number(n.toFixed(2)).toLocaleString('bg-BG');
const state=()=>({nodes:clone(nodes),model:clone(model),selected});
function checkpoint(){history.push(state());if(history.length>60)history.shift();future=[]}
function restore(s){nodes=s.nodes;model=s.model;selected=s.selected;isolated=null;syncForm();render()}
function syncForm(){const p=model.params;for(const k of ['w','h','d','n','t','boxT','nl','bodyColor','drawerColor','frontColor'])$(k).value=p[k];$('backT').value=p.back}
function generate(){
  const p={};for(const k of ['w','h','d','n','t','boxT','nl'])p[k]=Number($(k).value);p.back=Number($('backT').value);
  for(const k of ['bodyColor','drawerColor','frontColor'])p[k]=$(k).value;
  try{const m=calculate(p);if(model)checkpoint();model=m;nodes=[m.root];selected='cabinet';isolated=null;expanded=new Set(['cabinet']);$('error').textContent='';render();fit()}catch(e){$('error').textContent=e.message}
}
function select(id){selected=id;let p=parentOf(nodes,id);while(p){expanded.add(p.id);p=parentOf(nodes,p.id)}render()}
function actionUngroup(){const n=find(nodes,selected);if(n?.kind!=='group')return;checkpoint();const first=n.children[0]?.id;ungroup(nodes,selected);selected=first??null;isolated=null;render()}
function actionExtract(){const n=find(nodes,selected);if(!n||n.id==='cabinet'||n.kind!=='group')return;checkpoint();n.position[2]+=model.params.d+80;render();fit()}
function move(){const node=find(nodes,selected);if(!node)return;const pos=['mx','my','mz'].map(k=>Number($(k).value));if(pos.some(v=>!Number.isFinite(v)||Math.abs(v)>100000))return;checkpoint();node.position=pos;render()}
function rowNode(n,depth=0){
  const row=document.createElement('div');row.className='tree-row'+(selected===n.id?' selected':'');row.style.paddingLeft=(depth*14)+'px';
  if(n.kind==='group'){const t=document.createElement('button');t.className='toggle';t.textContent=expanded.has(n.id)?'▾':'▸';t.setAttribute('aria-label',(expanded.has(n.id)?'Свий ':'Разгъни ')+n.name);t.onclick=()=>{expanded.has(n.id)?expanded.delete(n.id):expanded.add(n.id);renderTree()};row.append(t)}
  else{const span=document.createElement('span');span.className='spacer';row.append(span)}
  const b=document.createElement('button');b.className='node';b.textContent=(n.kind==='group'?'▣ ':'▪ ')+n.name;b.title=n.name;b.dataset.node=n.id;b.onclick=()=>select(n.id);row.append(b);$('tree').append(row);
  if(n.children&&expanded.has(n.id))n.children.forEach(c=>rowNode(c,depth+1))
}
function renderTree(){$('tree').replaceChildren();nodes.forEach(n=>rowNode(n))}
function render(){
  renderTree();const n=find(nodes,selected);$('selection').textContent=n?'Избран: '+n.name:'Няма избран обект';
  $('props').replaceChildren();if(n){const p=document.createElement('p');p.textContent=n.kind==='group'?n.name+' · '+flatten([n]).length+' компонента':n.name+' · '+n.size.map(fmt).join(' × ')+' mm';$('props').append(p);['mx','my','mz'].forEach((k,i)=>$(k).value=n.position[i])}
  $('ungroup').disabled=n?.kind!=='group';$('extract').disabled=!n||n.kind!=='group'||n.id==='cabinet';$('isolate').disabled=!n;$('isolate').textContent=isolated?'Покажи всички':'Изолирай';$('applyMove').disabled=!n;$('undo').disabled=!history.length;$('redo').disabled=!future.length;
  const d=model.dimensions;$('metrics').innerHTML='<div class="metrics">'+[['Светла ширина',d.lw],['Вътрешна кутия',d.iw],['Външна кутия',d.ow],['Дължина кутия',d.len],['Водач NL',d.nl],['Височина страници',d.sideH]].map(([k,v])=>'<div class="metric"><span>'+k+'</span><strong>'+fmt(v)+' mm</strong></div>').join('')+'</div>';
  $('cut').replaceChildren();for(const p of cutList(nodes)){const tr=document.createElement('tr');for(const v of [p.name,fmt(p.a),fmt(p.b),fmt(p.t),matLabel[p.material],p.edges.join(', ')||'—']){const td=document.createElement('td');td.textContent=v;tr.append(td)}$('cut').append(tr)}
  $('bom').replaceChildren();for(const b of model.bom){const div=document.createElement('div');div.textContent=b.name+' — '+b.qty+' '+b.unit;$('bom').append(div)}
  updateScene();
}
function pick(id,individual){if(individual){select(id);return}let top=find(nodes,id),p=parentOf(nodes,id);while(p){top=p;p=parentOf(nodes,p.id)}select(top.id)}
function initScene(){
  try{renderer=new THREE.WebGLRenderer({antialias:true});renderer.setPixelRatio(Math.min(window.devicePixelRatio,2));renderer.setClearColor(0xe8edf2);renderer.outputColorSpace=THREE.SRGBColorSpace;$('view').append(renderer.domElement);
    scene=new THREE.Scene();camera=new THREE.PerspectiveCamera(42,1,1,50000);camera.position.set(1250,1050,1600);controls=new OrbitControls(camera,renderer.domElement);controls.enableDamping=true;
    scene.add(new THREE.HemisphereLight(0xffffff,0x8995a2,2.1));const light=new THREE.DirectionalLight(0xfff4e3,2.2);light.position.set(1500,2500,1800);scene.add(light);
    const fill=new THREE.DirectionalLight(0xffffff,.8);fill.position.set(-1000,700,-1200);scene.add(fill);
    grid=new THREE.GridHelper(5000,50,0x9caab6,0xc7d1d8);grid.position.y=-1;scene.add(grid);
    meshRoot=new THREE.Group();scene.add(meshRoot);
    new ResizeObserver(()=>{const w=$('view').clientWidth,h=$('view').clientHeight;renderer.setSize(w,h,false);camera.aspect=w/h;camera.updateProjectionMatrix()}).observe($('view'));
    renderer.domElement.addEventListener('pointerdown',e=>{clickStart=[e.clientX,e.clientY]});
    renderer.domElement.addEventListener('pointerup',e=>{if(!clickStart||Math.hypot(e.clientX-clickStart[0],e.clientY-clickStart[1])>5)return;const rect=renderer.domElement.getBoundingClientRect();const ray=new THREE.Raycaster();ray.setFromCamera(new THREE.Vector2((e.clientX-rect.left)/rect.width*2-1,-(e.clientY-rect.top)/rect.height*2+1),camera);const hit=ray.intersectObjects(meshRoot.children,true).find(h=>h.object.userData.partId&&h.object.visible);if(!hit)return;pick(hit.object.userData.partId,e.altKey)});
    renderer.setAnimationLoop(()=>{controls.update();renderer.render(scene,camera)});
  }catch(e){renderer=null;fallback=new CanvasView($('view'),pick);$('view').title='Софтуерна 3D проекция (WebGL не е наличен)'}
}
function clearMeshes(){while(meshRoot.children.length){const a=meshRoot.children[0];a.traverse(o=>{o.geometry?.dispose();o.material?.dispose()});meshRoot.remove(a)}}
function updateScene(){const palette=colors();const marked=new Set(flatten([find(nodes,selected)].filter(Boolean)).map(p=>p.id));const allowed=isolated?new Set(flatten([find(nodes,isolated)].filter(Boolean)).map(p=>p.id)):null;
  const visible=flatten(nodes).filter(p=>(!allowed||allowed.has(p.id))&&($('hideFront').checked||p.material!=='front'));if(fallback){fallback.set(visible,palette,marked);return}if(!renderer||!meshRoot)return;clearMeshes();
  for(const p of visible){const g=new THREE.BoxGeometry(...p.size);const m=new THREE.MeshStandardMaterial({color:palette[p.material],roughness:p.material==='hardware'?.35:.85,metalness:p.material==='hardware'?.65:0});const mesh=new THREE.Mesh(g,m);mesh.position.set(...p.position.map((v,i)=>v+p.size[i]/2));mesh.userData.partId=p.id;
    const edge=new THREE.LineSegments(new THREE.EdgesGeometry(g),new THREE.LineBasicMaterial({color:marked.has(p.id)?0x1d75ae:0x766d60,transparent:true,opacity:marked.has(p.id)?1:.45}));mesh.add(edge);meshRoot.add(mesh)}
}
function fit(preset){if(fallback){fallback.fit(preset);return}if(!renderer||!meshRoot)return;const box=new THREE.Box3().setFromObject(meshRoot);if(box.isEmpty())return;const center=box.getCenter(new THREE.Vector3()),size=box.getSize(new THREE.Vector3()),radius=Math.max(size.x,size.y,size.z)*1.25;let dir=preset==='front'?new THREE.Vector3(0,0,1):preset==='iso'?new THREE.Vector3(1,.7,1.35):camera.position.clone().sub(controls.target).normalize();if(dir.lengthSq()<.1)dir.set(1,.7,1.35);camera.position.copy(center).add(dir.normalize().multiplyScalar(radius/Math.tan(THREE.MathUtils.degToRad(camera.fov/2))/2.0*Math.max(1,1/camera.aspect)));controls.target.copy(center);controls.update()}
function download(name,data,type){const u=URL.createObjectURL(new Blob([data],{type}));const a=document.createElement('a');a.href=u;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(u),500)}
function validateImport(data){if(data?.format!=='nediq-furniture-lab'||!['0.1','0.1.1',VERSION].includes(data.version)||!Array.isArray(data.nodes))throw Error('Непознат формат.');const m=calculate(data.params),expected=new Map(flatten([m.root]).map(p=>[p.id,p])),ids=new Set();let count=0;function check(ns,depth=0){if(depth>10||!Array.isArray(ns))throw Error('Невалидна структура.');for(const n of ns){if(++count>500||!n||typeof n.id!=='string'||ids.has(n.id)||typeof n.name!=='string'||!Array.isArray(n.position)||n.position.length!==3||n.position.some(v=>!Number.isFinite(v)||Math.abs(v)>100000))throw Error('Невалидна структура.');ids.add(n.id);if(n.kind==='group'){check(n.children,depth+1)}else if(n.kind==='part'){const ref=expected.get(n.id);if(!ref||JSON.stringify(n.size)!==JSON.stringify(ref.size)||n.material!==ref.material||JSON.stringify(n.edges)!==JSON.stringify(ref.edges))throw Error('Детайлите не съвпадат с параметрите.');expected.delete(n.id)}else throw Error('Невалиден тип.')}}check(data.nodes);if(expected.size)throw Error('Липсващи детайли.');return m}
for(const v of [0,...LENGTHS])$('nl').add(new Option(v?v+' mm':'Автоматично',v));$('nl').value=DEFAULTS.nl;
$('form').onsubmit=e=>{e.preventDefault();generate()};$('ungroup').onclick=actionUngroup;$('extract').onclick=actionExtract;$('applyMove').onclick=move;$('isolate').onclick=()=>{isolated=isolated?null:selected;render();fit()};$('hideFront').onchange=updateScene;$('fit').onclick=()=>fit();$('frontView').onclick=()=>fit('front');$('isoView').onclick=()=>fit('iso');
$('undo').onclick=()=>{if(history.length){future.push(state());restore(history.pop())}};$('redo').onclick=()=>{if(future.length){history.push(state());restore(future.pop())}};
$('export').onclick=()=>download('furniture-lab.json',JSON.stringify({format:'nediq-furniture-lab',version:VERSION,params:model.params,nodes},null,2),'application/json');
$('import').onchange=async e=>{try{const file=e.target.files[0];if(!file)return;if(file.size>500000)throw Error('Файлът е твърде голям.');const data=JSON.parse(await file.text()),m=validateImport(data);checkpoint();model=m;nodes=data.nodes;selected=nodes[0]?.id;isolated=null;syncForm();render();fit();$('error').textContent=''}catch(e){$('error').textContent=e.message}finally{$('import').value=''}};
$('csv').onclick=()=>download('furniture-lab-cut.csv','\ufeff'+['Детайл;Размер A;Размер B;Дебелина;Материал;Кант',...cutList(nodes).map(p=>[p.name,p.a,p.b,p.t,matLabel[p.material],p.edges.join(', ')].map(v=>'"'+String(v).replaceAll('"','""')+'"').join(';'))].join('\r\n'),'text/csv;charset=utf-8');
initScene();generate();

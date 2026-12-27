export const VERSION='0.1.1';
export const SOURCE='https://publications.blum.com/2022/catalogue/en/419/';
export const LENGTHS=[250,270,300,320,350,380,400,420,450,480,500,520,550,600];
export const DEFAULTS={w:600,h:761,d:555,t:18,boxT:16,back:8,n:3,nl:500,bodyColor:'#b9ad9a',drawerColor:'#e7d4b8',frontColor:'#ece9e3'};
const group=(id,name,children,position=[0,0,0])=>({id,name,kind:'group',children,position});
const part=(id,name,size,position,material='body',edges=[])=>({id,name,kind:'part',size,position,material,edges});
const validInt=(v,min,max)=>Number.isInteger(v)&&v>=min&&v<=max;
export function calculate(raw){
  const p={...DEFAULTS,...raw};
  for(const [key,min,max] of [['w',250,1500],['h',250,2200],['d',280,800],['t',16,30],['boxT',12,16],['back',3,18],['n',1,8]])
    if(!validInt(p[key],min,max)) throw Error('Невалидна стойност: '+key+' ('+min+'–'+max+' mm/бр.)');
  const {w,h,d,t,boxT:b,back,n}=p, lw=w-2*t, depth=d-back;
  const possible=LENGTHS.filter(x=>x+3<=depth);
  const nl=p.nl===0?possible.at(-1):p.nl;
  if(!possible.includes(nl)) throw Error('Водачът не се побира: необходима е свободна дълбочина NL + 3 mm.');
  const iw=lw-42, ow=iw+2*b, len=nl-10;
  const innerH=h-2*t, slot=Math.floor(innerH/n), sideH=slot-38-7;
  if(iw<=0||sideH<45) throw Error('Недостатъчно място за избрания брой чекмеджета.');
  const x=(w-ow)/2, z=d-len;
  const body=group('carcass','Корпус на шкафа',[
    part('left','Лява страница',[t,h,d],[0,0,0],'body',['преден']),
    part('right','Дясна страница',[t,h,d],[w-t,0,0],'body',['преден']),
    part('bottom','Дъно на шкафа',[lw,t,d-back],[t,0,back],'body',['преден']),
    part('top','Таван',[lw,t,d-back],[t,h-t,back],'body',['преден']),
    part('back','Гръб',[lw,innerH,back],[t,t,0],'back',[])
  ]);
  const drawers=[];
  for(let i=0;i<n;i++){
    const id='drawer-'+(i+1), start=Math.floor(i*innerH/n), end=Math.floor((i+1)*innerH/n), y=t+start+38, faceY=t+start+1, faceH=end-start-3;
    const prefix=id+'-';
    const box=group(prefix+'box','Кутия '+(i+1),[
      part(prefix+'left','Лява страница',[b,sideH,len],[0,0,0],'drawer',['горен']),
      part(prefix+'right','Дясна страница',[b,sideH,len],[ow-b,0,0],'drawer',['горен']),
      part(prefix+'back','Задна стена',[iw,sideH-13,b],[b,13,0],'drawer',['горен']),
      part(prefix+'front','Предна стена',[iw,sideH-13,b],[b,13,len-b],'drawer',['горен']),
      part(prefix+'bottom','Дъно на чекмеджето',[iw,b,len-2*b],[b,13,b],'drawer',[])
    ],[x,y,z]);
    const front=part(prefix+'face','Декоративно чело',[w-4,faceH,t],[2,faceY,d],'front',['четири ръба']);
    const runners=group(prefix+'runners','Водачи (схематични)',[
      part(prefix+'runner-l','Ляв водач',[13,9,nl],[t,y-13,d-nl],'hardware'),
      part(prefix+'runner-r','Десен водач',[13,9,nl],[w-t-13,y-13,d-nl],'hardware')
    ]);
    body.children.push(runners);
    drawers.push(group(id,'Чекмедже '+(i+1),[box,front]));
  }
  return {params:{...p,nl},dimensions:{lw,iw,ow,len,nl,depth,sideH,slot},root:group('cabinet','Шкаф с чекмеджета',[body,...drawers]),bom:[{name:'MOVENTO 760H 40 kg, NL '+nl+' mm',qty:n,unit:'чифт'},{name:'Фиксатори T51.7601 (ляв/десен)',qty:n,unit:'комплект'}]};
}
export const clone=x=>JSON.parse(JSON.stringify(x));
export function find(nodes,id){for(const node of nodes){if(node.id===id)return node;if(node.children){const found=find(node.children,id);if(found)return found}}return null}
export function parentOf(nodes,id,parent=null){for(const n of nodes){if(n.id===id)return parent;if(n.children){const p=parentOf(n.children,id,n);if(p)return p}}return null}
export function add(a,b){return a.map((v,i)=>v+b[i])}
export function ungroup(nodes,id){
  function visit(list){const idx=list.findIndex(n=>n.id===id);
    if(idx>=0){const n=list[idx];if(n.kind!=='group')return false;
      list.splice(idx,1,...n.children.map(c=>({...c,position:add(n.position,c.position)})));return true}
    return list.some(n=>n.children&&visit(n.children))
  }return visit(nodes)
}
export function flatten(nodes,offset=[0,0,0],out=[]){for(const n of nodes){const at=add(offset,n.position);if(n.kind==='part')out.push({...n,position:at});else flatten(n.children,at,out)}return out}
export function cutList(nodes){return flatten(nodes).filter(p=>p.material!=='hardware').map(p=>{const [a,b,t]=[...p.size].sort((a,b)=>b-a);return {...p,a,b,t}})}

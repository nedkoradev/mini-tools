import { initializeApp } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js';
import { getAuth, GoogleAuthProvider, onAuthStateChanged, signInWithPopup, signOut } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js';
import { getFirestore, doc, collection, getDocFromServer, onSnapshot, runTransaction } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js';

// Public Firebase web configuration, not an administrative credential.
const app = initializeApp({
 apiKey:"AIzaSyDbKJkBb7MolL0H0tDmzIsY9YLCXBgzfkk",
 authDomain:"my-tools-82534.firebaseapp.com",
 projectId:"my-tools-82534",
 storageBucket:"my-tools-82534.firebasestorage.app",
 messagingSenderId:"410750326757",
 appId:"1:410750326757:web:0a4405599b8943c375c10c"
});
const auth=getAuth(app),db=getFirestore(app);
const provider=new GoogleAuthProvider();
provider.setCustomParameters({prompt:'select_account'});
const $=id=>document.getElementById(id);
let authorizedUid=null;
function ensure(uid){if(!uid||authorizedUid!==uid||auth.currentUser?.uid!==uid)throw Error('No authorised session')}
export function mountAuth(onChange){
 const status=$('auth-status'),login=$('auth-login'),logout=$('auth-logout');
 let serial=0;
 login.addEventListener('click',async()=>{
  login.disabled=true;status.textContent='Вход с Google…';
  try{await signInWithPopup(auth,provider)}catch(e){status.textContent='Входът не завърши. Опитай отново.';login.disabled=false;}
 });
 logout.addEventListener('click',async()=>{
  logout.disabled=true;
  try{await signOut(auth)}catch(e){status.textContent='Неуспешен изход. Опитай отново.';logout.disabled=false}
 });
 onAuthStateChanged(auth,async user=>{
  const current=++serial;authorizedUid=null;onChange(null);
  login.hidden=!!user;login.disabled=false;logout.hidden=!user;logout.disabled=false;
  if(!user){status.textContent='Влез с Google, за да отвориш личните инструменти.';return}
  status.textContent='Проверка на достъпа…';
  try{
   // A server read of the owner-only path must succeed even if the document does not exist.
   await getDocFromServer(doc(db,'users',user.uid));
   if(serial!==current||auth.currentUser?.uid!==user.uid)return;
   authorizedUid=user.uid;status.textContent='Влязъл си · Облачен достъп';onChange(user.uid);
  }catch(e){
   if(serial!==current)return;
   status.textContent=e.code==='permission-denied'?'Този акаунт няма разрешение. Излез и избери разрешения профил.':'Достъпът не може да бъде проверен. Провери интернета и презареди.';
  }
 },()=>{authorizedUid=null;onChange(null);status.textContent='Неуспешна проверка на входа. Презареди страницата.'});
}
function tasks(uid,project){ensure(uid);return collection(db,'users',uid,'projects',project,'tasks')}
function taskRef(uid,project,id){if(!/^[A-Za-z0-9_-]{1,128}$/.test(id))throw Error('Invalid task ID');return doc(tasks(uid,project),id)}
export function watchTasks(uid,project,onData,onError){
 return onSnapshot(tasks(uid,project),{includeMetadataChanges:true},snap=>{
  if(authorizedUid!==uid||snap.metadata.fromCache||snap.metadata.hasPendingWrites)return;
  onData(snap.docs.map(d=>({id:d.id,...d.data()})).filter(t=>!t.deleted).sort((a,b)=>a.createdAt-b.createdAt||a.id.localeCompare(b.id)));
 },onError);
}
export async function createTask(uid,project,task){
 const ref=taskRef(uid,project,task.id);
 return runTransaction(db,async tx=>{
  ensure(uid);const old=await tx.get(ref);
  if(old.exists())return false;
  tx.set(ref,{text:task.text,done:task.done,deleted:false,createdAt:task.createdAt??Date.now()});return true;
 });
}
export async function updateTask(uid,project,id,patch){
 const ref=taskRef(uid,project,id);
 await runTransaction(db,async tx=>{
  ensure(uid);const old=await tx.get(ref);if(!old.exists()||old.data().deleted)throw Error('Task unavailable');
  const change=patch.deleted?{text:'',done:false,deleted:true}:patch;
  tx.update(ref,change);
 });
}

// Scoped token for the owner-only manager. Never persisted by this module.
export async function getManagerToken(uid){ensure(uid);const user=auth.currentUser;const token=await user.getIdToken();ensure(uid);return token}

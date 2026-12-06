const {initializeTestEnvironment,assertSucceeds,assertFails}=require('@firebase/rules-unit-testing');
const {doc,collection,getDoc,getDocs,setDoc,updateDoc,deleteDoc}=require('firebase/firestore');
const {readFileSync}=require('node:fs');
const assert=require('node:assert/strict');
(async()=>{
 const env=await initializeTestEnvironment({projectId:'demo-my-tools',firestore:{rules:readFileSync('my-tools/firestore.rules','utf8')}});
 try{
  await env.clearFirestore();
  const email='owner@example.test';
  await env.withSecurityRulesDisabled(async ctx=>setDoc(doc(ctx.firestore(),'config/access'),{ownerEmail:email}));
  const claims={email,email_verified:true,firebase:{sign_in_provider:'google.com'}};
  const owner=env.authenticatedContext('owner',claims).firestore();
  const other=env.authenticatedContext('other',{...claims,email:'other@example.test'}).firestore();
  const unverified=env.authenticatedContext('unverified',{...claims,email_verified:false}).firestore();
  const guest=env.unauthenticatedContext().firestore();
  await assertSucceeds(getDoc(doc(owner,'users/owner')));
  await assertFails(getDoc(doc(other,'users/other')));
  await assertFails(getDoc(doc(unverified,'users/unverified')));
  await assertFails(getDoc(doc(guest,'users/owner')));
  await assertFails(getDoc(doc(owner,'config/access')));
  await assertFails(setDoc(doc(other,'config/access'),{ownerEmail:'other@example.test'}));
  const path='users/owner/projects/nediq/tasks/one';
  const task={text:'Test task',done:false,deleted:false,createdAt:1};
  await assertSucceeds(setDoc(doc(owner,path),task));
  await assertSucceeds(getDocs(collection(owner,'users/owner/projects/nediq/tasks')));
  await assertFails(getDoc(doc(other,path)));
  await assertFails(getDocs(collection(guest,'users/owner/projects/nediq/tasks')));
  await assertFails(setDoc(doc(owner,'users/other/projects/nediq/tasks/one'),task));
  await assertFails(setDoc(doc(owner,path+'2'),{...task,extra:true}));
  await assertFails(updateDoc(doc(owner,path),{createdAt:2}));
  await assertSucceeds(updateDoc(doc(owner,path),{done:true}));
  await assertSucceeds(updateDoc(doc(owner,path),{text:'',done:false,deleted:true}));
  await assertFails(setDoc(doc(owner,path),task));
  await assertFails(deleteDoc(doc(owner,path)));
  assert.equal((await getDoc(doc(owner,path))).data().deleted,true);
  console.log('Firestore access, validation and tombstone checks passed');
 }finally{await env.cleanup()}
})().catch(e=>{console.error(e);process.exitCode=1});

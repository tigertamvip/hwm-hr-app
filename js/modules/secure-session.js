// The legacy client is kept for unrelated modules. Only the authenticated client accesses protected tables.
var hwmPlans=null;
var HwmSession=(function(){
  'use strict';
  const byId=id=>document.getElementById(id);
  let db=null,working=false,live=false,poll,baseline={},epoch=0;
  const writes=new Map(),versions=new Map();
  function notice(msg,warning){
    const line=byId('ppSyncNotice');
    if(line){line.textContent=msg;line.classList.toggle('sync-warning',warning);}
  }
  function mode(){
    const on=byId('firstLogin').hidden;
    byId('firstLogin').hidden=!on;
    byId('activationToggle').textContent=on?'返回登录':'首次登录 · 使用激活码';
    byId('loginSubmit').textContent=on?'激活并登录':'登录';
    byId('pwdInput').placeholder=on?'设置新密码，至少 12 个字符':'密码';
    byId('pwdInput').autocomplete=on?'new-password':'current-password';
    byId('loginSub').textContent=on?'请输入管理员私下发放的激活码':'请输入登录账号和密码';
    byId('pwdError').textContent='';
    for(const k of ['activationCode','pwdInput','passwordAgain'])byId(k).value='';
  }
  async function verify(){
    if(working)return;
    const account=byId('loginUser').value.trim(),password=byId('pwdInput').value;
    const activating=!byId('firstLogin').hidden,code=byId('activationCode').value.trim();
    const err=byId('pwdError');
    if(!db){err.textContent='登录服务暂不可用，请刷新页面。';return;}
    if(!account||!password){err.textContent='请输入账号和密码';return;}
    if(activating&&(!code||password.length<12||new TextEncoder().encode(password).length>72)){
      err.textContent='请输入激活码，新密码至少 12 字符且不超过 72 字节';return;
    }
    if(activating&&password!==byId('passwordAgain').value){err.textContent='两次密码不一致';return;}
    working=true;err.textContent='';byId('loginSubmit').disabled=true;
    let accepted=false;
    try{
      const r=await fetch(SUPABASE_URL+'/functions/v1/hwm-access',{method:'POST',cache:'no-store',credentials:'omit',
        headers:{'Content-Type':'application/json',apikey:SUPABASE_ANON_KEY},
        body:JSON.stringify({account,password,code:activating?code:undefined})});
      if(!r.ok){err.textContent=r.status===401?(activating?'账号或激活码无效，如已激活请返回登录':'账号或密码错误，请确认已激活'):'登录服务暂时不可用，请稍后再试';return;}
      accepted=true;
      const session=await r.json();
      const {error}=await db.auth.setSession(session);
      if(error)throw error;
      if(activating)mode();
      await enter(account);
    }catch(e){err.textContent=accepted?'已验证账号，加载失败，请用新密码重新登录':'无法连接登录服务，请检查网络';}
    finally{
      byId('loginSubmit').disabled=false;working=false;
      for(const k of ['activationCode','pwdInput','passwordAgain'])byId(k).value='';
    }
  }
  async function users(){
    const {data,error}=await db.from('hwm_users').select('uid,user_data,updated_at').limit(1000);
    if(error||!data?.length)throw Error('directory');
    const items={};
    for(const r of data){
      if(!r.user_data?.name || Object.hasOwn(Object.prototype,r.uid))continue;
      const u={...r.user_data};delete u.pwd;delete u.password;
      items[r.uid]=u;
    }
    baseline=JSON.parse(JSON.stringify(items));USERS=items;
  }
  async function enter(expected){
    const now=++epoch;
    const {data:id,error}=await db.rpc('hwm_login_uid_v1');
    if(error||!id||(expected&&expected!==id))throw Error('account');
    await users();
    if(now!==epoch||!Object.hasOwn(USERS,id)||_cloudUserPositionExcluded(USERS[id]))throw Error('unavailable');
    const plans=createPeriodCloud(db,id,USERS,notice);
    try{
      await plans.pull(true);
      if(_effectivePerms(USERS[id]).mbo){await plans.flush();await plans.loadWeeks(USERS[id].name,true);}
    }catch(e){plans.close();throw e;}
    if(now!==epoch){plans.close();return;}
    live=true;hwmPlans=plans;
    try{sessionStorage.removeItem('hr_auth_session');}catch{}
    finishVerifiedLogin(id,USERS[id]);
    if(hasPermission('hr')||hasPermission('editHr'))initApp();
    for(const key of Object.keys(localStorage)){
      if(key.startsWith('hwm_biz_draft:'+encodeURIComponent(id)+':')){showToast('有未同步的经营指标，已保留本机原件，请核对');break;}
    }
    clearInterval(poll);
    poll=setInterval(refresh,30000);
    if(typeof showToast==='function'&&new Set(Object.values(USERS).filter(x=>x.name===USERS[id].name)).size>1)showToast('同名账号的旧计划已保留，需核对后接入');
  }
  function refresh(){
    if(live&&document.visibilityState!=='hidden'){
      hwmPlans.pull();
      for(const [y,state] of writes)if(!state.writing)businessSave(y,state.doc);
      if(_ppBizState.viewer===hwmPlans.viewer && !writes.has(_ppBizState.year) &&
        !document.querySelector('dialog[open],#wpContent :focus:is(textarea,input),.pp-biz-auth-panel')&&
        _ppState.year===_ppBizState.year && ['year','quarter'].includes(_ppState.mode) &&
        byId('workPlanView').style.display!=='none')_ppBizRefresh(_ppBizState.year);
    }
  }
  async function start(){
    if(!supabaseJs||!supabase||!supabaseJs.createClient||db)return;
    db=supabaseJs.createClient(SUPABASE_URL,SUPABASE_ANON_KEY,{auth:{storageKey:'hwm-session-v2',storage:sessionStorage,detectSessionInUrl:false}});
    const legacy=supabase.from.bind(supabase);
    supabase.from=table=>table.startsWith('hwm_')?db.from(table):legacy(table);
    supabase.channel=db.channel.bind(db);
    supabase.removeChannel=db.removeChannel.bind(db);
    db.auth.onAuthStateChange(event=>{
      if(event==='SIGNED_OUT'&&live){live=false;hwmPlans?.close();clearInterval(poll);location.reload();}
    });
    try{
      const old=JSON.parse(localStorage.getItem('HWM_USER_SETTINGS')||'{}');
      for(const u of Object.values(old)){delete u.pwd;delete u.password;}
      if(Object.keys(old).length)localStorage.setItem('HWM_USER_SETTINGS',JSON.stringify(old));
    }catch{}
    window.addEventListener('online',refresh);
    window.addEventListener('focus',refresh);
    try{if((await db.auth.getSession()).data.session)await enter();}
    catch{byId('pwdError').textContent='请重新登录以验证云端身份';}
  }
  async function exit(){
    ++epoch;live=false;clearInterval(poll);
    if(hwmPlans)hwmPlans.close();
    // Never re-enter legacy local storage during asynchronous sign-out.
    if(typeof _ppState!=='undefined'){_ppState.plan=null;_ppState.editCell=null;}
    if(typeof _wpCurrent!=='undefined'&&_wpCurrent)_wpCurrent.plan=null;
    byId('loginSubmit').disabled=true;byId('activationToggle').disabled=true;
    if(db)await Promise.race([db.auth.signOut({scope:'local'}).catch(()=>{}),new Promise(resolve=>setTimeout(resolve,5000))]);
    sessionStorage.removeItem('hwm-session-v2');location.reload();
  }
  async function pushUsers(){
    if(!live||baseline[hwmPlans.viewer]?.role!=='admin'){showToast('账号变更未保存，请联系管理员');return false;}
    const changes=[];
    for(const [uid,u] of Object.entries(USERS)){
      delete u.pwd;delete u.password;
      if(JSON.stringify(u)===JSON.stringify(baseline[uid]))continue;
      changes.push({uid,user_data:u,updated_at:new Date().toISOString()});
    }
    if(!changes.length)return true;
    const {error}=await db.from('hwm_users').upsert(changes,{onConflict:'uid'});
    if(error){showToast('账号资料未同步，请核对权限');return false;}
    for(const item of changes)baseline[item.uid]=JSON.parse(JSON.stringify(item.user_data));
    return true;
  }
  async function invite(id){
    if(!live||baseline[hwmPlans.viewer]?.role!=='admin'||!id)return;
    const code='A'+Array.from(crypto.getRandomValues(new Uint8Array(16)),v=>v.toString(16).padStart(2,'0')).join('');
    const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(code));
    const hex=Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join('');
    const {error}=await db.rpc('hwm_invite_v1',{account:id,digest_hex:hex});
    if(error)return showToast('无法签发，请确认账号尚未激活且已保存');
    window.prompt('请私下发给对应员工。旧激活码已失效。',code);
  }
  async function businessRead(y){
    const value=await db.rpc('hwm_biz_read_v1',{y});
    if(value.error)throw value.error;
    if(writes.has(y))return {data:[{payload:writes.get(y).doc}]};
    if(y===_ppBizState.year)versions.set(y,value.data?.version||null);
    return {data:[{payload:value.data?.payload}]};
  }
  async function businessSave(y,doc){
    if(!live||!versions.has(y))return showToast('经营指标尚未读取，未保存');
    const draft='hwm_biz_draft:'+encodeURIComponent(hwmPlans.viewer)+':'+y;
    const state=writes.get(y)||{writing:false};
    try{
      const existing=JSON.parse(localStorage.getItem(draft)||'null');
      if(existing&&!state.doc)localStorage.setItem(draft+':'+crypto.randomUUID(),JSON.stringify(existing));
      localStorage.setItem(draft,JSON.stringify({doc,expected:versions.get(y)}));
    }catch{showToast('本机空间不足，请保持页面打开直到云端确认');}
    state.doc=JSON.parse(JSON.stringify(doc));writes.set(y,state);
    if(state.writing)return;
    state.writing=true;
    try{
      while(state.doc&&live){
        const snapshot=state.doc;
        const {data,error}=await db.rpc('hwm_biz_save_v1',{y,expected:versions.get(y),doc:snapshot});
        if(error||!data?.version){
          showToast(data?.conflict?'其他人已修改经营数据，未覆盖，请核对后重试':'经营指标未同步，请检查网络');
          if(data?.conflict){writes.delete(y);if(_ppState.year===y)_ppBizRefresh(y);}
          return;
        }
        versions.set(y,data.version);
        if(state.doc===snapshot){writes.delete(y);localStorage.removeItem(draft);showToast('经营指标已同步');break;}
      }
    }catch{showToast('未收到云端确认，请核对经营指标');}finally{state.writing=false;}
  }
  async function notes(){return db.rpc('hwm_notes_v1');}
  async function saveNote(k,note_text,expected){
    const id='hwm_v2:'+encodeURIComponent(hwmPlans.viewer)+':note:'+crypto.randomUUID();
    try{
      localStorage.setItem(id,JSON.stringify({k,note_text,expected}));
      const r=await db.rpc('hwm_note_save_v1',{k,note_text,expected});
      if(!r.error&&r.data){localStorage.removeItem(id);return r.data;}
    }catch{}
    return null;
  }
  return {notes,saveNote,start,exit,verify,mode,invite,pushUsers,users,businessRead,businessSave,active:()=>live};
})();
// The sign-in form and all work-plan modules are above this script.
// The optional document libraries must not delay authentication.
if(document.getElementById('loginSubmit'))HwmSession.start();
else window.addEventListener('DOMContentLoaded',()=>HwmSession.start(),{once:true});

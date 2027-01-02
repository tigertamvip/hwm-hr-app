// Authenticated clients use a per-viewer, per-owner cache. Anonymous previews never construct a client.
function createPeriodCloud(db,viewer,directory,notify) {
  'use strict';
  const prefix='hwm_v2:'+encodeURIComponent(viewer)+':';
  const names=new Map(),modes=['year','quarter','month'];
  const weeks=new Set(),busy=new Map(),timers=new Map(),meta=new Map();
  let current=true,loading=false,queueVersion=0,alert='',lastError=false;
  for(const id of Object.keys(directory)){
    const name=directory[id].name;
    names.set(name,names.has(name)?null:id);
  }
  const owner=name=>name===directory[viewer].name?viewer:names.get(name);
  const ref=(id,k)=>encodeURIComponent(id)+'|'+k;
  const isWeek=k=>/^\d{4}-\d{2}-W/.test(k);
  const kind=k=>isWeek(k)?'week':k[5]==='Q'?'quarter':k[5]==='M'?'month':'year';
  const weekPrefix=prefix+'week:';
  const cache=(id,m)=>m==='week'?weekPrefix+directory[id]?.name:prefix+encodeURIComponent(id)+':'+m;
  const storageKey=(m,n)=>cache(owner(n)||'__unresolved__',m);
  function same(a,b){
    const stable=x=>JSON.stringify(x,(k,v)=>v&&typeof v==='object'&&!Array.isArray(v)?
      Object.fromEntries(Object.keys(v).sort().map(n=>[n,v[n]])):v);
    return stable(a)===stable(b);
  }
  function json(k,fallback){const raw=localStorage.getItem(k);return raw?JSON.parse(raw):fallback;}
  function put(k,data){localStorage.setItem(k,JSON.stringify(data));}
  function paint(){
    const msg=alert || (lastError?'同步未完成，请检查网络':busy.size||timers.size||jobs().length?'正在同步':loading?'正在读取':'云端已同步');
    notify(msg,!!alert||lastError);
  }
  function keep(id,k,local,reason){
    const address=prefix+'hold:'+ref(id,k);
    const old=json(address,null);
    if(!old||!same(old.local,local))put(old?address+':'+crypto.randomUUID():address,{local,reason,when:new Date().toISOString()});
    alert='有待核对的计划，已保留原件';
  }
  function setPlan(id,k,body){
    const address=cache(id,kind(k)),doc=json(address,{});
    if(body)doc[k]=body;else delete doc[k];
    put(address,doc);
    localStorage.removeItem('__hwm_backup__'+address);
  }
  function stamp(r){
    const tag=ref(r.uid,r.id);meta.set(tag,r.revision);
    localStorage.setItem(prefix+'version:'+tag,String(r.revision));
  }
  function jobkey(tag){return prefix+'pending:'+tag;}
  function jobs(){
    return Object.keys(localStorage).filter(k=>k.startsWith(prefix+'pending:')).map(k=>json(k,null)).filter(Boolean);
  }
  async function send(tag){
    if(!current||busy.has(tag))return;
    const job=json(jobkey(tag),null);
    if(!job)return;
    busy.set(tag,job);paint();
    let again=false;
    try{
      const {predecessor,delta,...body}=job;
      const resp=await db.rpc(isWeek(job.k)?'hwm_week_save_v1':'hwm_period_save_v1',body);
      if(resp.error?.code==='42501'){
        const local=json(jobkey(tag),job);
        keep(job.owner_id,job.k,local.doc,'权限或提交状态已改变');
        localStorage.removeItem(jobkey(tag));meta.set(tag,-1);return;
      }
      if(resp.error||!resp.data)throw Error('sync');
      if(!current)return;
      const latest=json(jobkey(tag),null);
      if(!latest)return;
      if(resp.data.conflict){
        keep(job.owner_id,job.k,latest.doc,'版本不同');
        localStorage.removeItem(jobkey(tag));
        meta.set(tag,-1);
        return;
      }
      if(!Number.isSafeInteger(resp.data.revision))throw Error('version');
      stamp({uid:job.owner_id,id:job.k,revision:resp.data.revision});
      if(latest.change_id===job.change_id){
        localStorage.removeItem(jobkey(tag));
        if(job.delta&&job.doc&&job.owner_id===viewer&&typeof _ppQueueCollabSync==='function'){
          _ppQueueCollabSync(job.doc,{edited:new Set(job.delta.edited),removed:new Set(job.delta.removed)});
        }
      }
      else if(latest.predecessor===job.change_id){
        latest.expected=resp.data.revision;
        delete latest.predecessor;
        put(jobkey(tag),latest);again=true;
      }
      lastError=false;
    }catch(e){lastError=true;}
    finally{
      busy.delete(tag);
      if(again)queue(tag,0);
      if(current)paint();
    }
  }
  function queue(tag,delay){
    clearTimeout(timers.get(tag));
    timers.set(tag,setTimeout(()=>{timers.delete(tag);send(tag);},delay));paint();
  }
  function save(plan,remove=false,changes=null,weekId=null){
    if(!current)return false;
    const id=owner(plan.name), k=weekId||makePPId(plan.mode,plan.year,plan.quarter,plan.month),tag=ref(id,k);
    const expected=meta.get(tag)||0;
    if(!id||(weekId&&!weeks.has(id))||expected<0||Number(localStorage.getItem(prefix+'version:'+tag)||0)!==expected){
      keep(id,k,plan,'版本或账号需核对');paint();return false;
    }
    queueVersion++;
    const job={owner_id:id,k,expected,doc:remove?null:plan,change_id:crypto.randomUUID()};
    const old=json(jobkey(tag),null);
    if(old?.predecessor)job.predecessor=old.predecessor;
    if(busy.has(tag))job.predecessor=busy.get(tag).change_id;
    if(!remove&&(changes||old?.delta)){
      const union=key=>Array.from(new Set([...(old?.delta?.[key]||[]),...(changes?.[key]||[])]));
      job.delta={edited:union('edited'),removed:union('removed')};
    }
    try{put(jobkey(tag),job);}catch(e){lastError=true;paint();return false;}
    queue(tag,300);return true;
  }
  // Only our own unambiguous historical name is eligible. The old browser namespace is left untouched.
  function migrate(remote,list=modes){
    const n=directory[viewer].name;
    for(const mode of list){
      const weekly=mode==='week';
      const perm=mode==='quarter'?'quarterly':mode==='month'?'monthly':'mbo';
      if(directory[viewer].permissions?.[perm]===false)continue;
      const key=weekly?'hwm_workplans_'+n:'hwm_plan_'+mode+'_'+n;
      let value;
      try{value=json(key,{})||{};}catch{alert='旧计划格式异常，保留原件待核对';continue;}
      for(const [k,plan] of Object.entries(value)){
        const tag=ref(viewer,k),marker=prefix+'legacy:'+tag;
        if(localStorage.getItem(marker)||localStorage.getItem(weekly?'hwm_wp_deleted_'+n+'_'+k:'hwm_plan_'+mode+'_deleted_'+n+'_'+k)==='1')continue;
        if(!plan||!Array.isArray(plan.tasks))continue;
        if(!plan.tasks.some(t=>t&&(t.work||t.supporters||t.expectResult||t.progressText||t.remarks||t.actualDate||t.bossFeedback))&&
           !['memo','achievements','improvements','nextActions','summary','submittedAt','risks','resourceNeeds','developmentPlans','reflections','innovation','supportRequests','strengths','expectations','summarySubmittedAt','bossEvaluated'].some(f=>plan[f]))continue;
        const other=remote.get(tag);
        if(names.get(n)!==viewer||plan.name!==n||(weekly?k!==makeWPId(plan.year,plan.month,plan.week):(mode!==plan.mode||k!==makePPId(mode,plan.year,plan.quarter,plan.month)))||
           plan.bossEvaluated||plan.tasks.some(t=>!t||t.bossFeedback)||plan.strengths||plan.expectations){
          keep(viewer,k,plan,'身份或上级评价需核对');
        }else if(other){
          if(!same(other.plan,plan))keep(viewer,k,plan,'云端已有该周期');
        }else if(!localStorage.getItem(jobkey(tag))){
          _ensureCollabTaskIds(plan);
          setPlan(viewer,k,plan);
          if(!save(plan,false,null,weekly?k:null))continue;
        }
        localStorage.setItem(marker,'1');
      }
    }
  }
  function applyShares(shares){
    const incoming=new Map();
    for(const s of shares){
      if(!directory[s.uid])continue;
      const key=s.mode==='week'?prefix+'share:week:'+s.uid:prefix+'share:'+s.mode+':'+directory[s.uid].name;
      incoming.set(key,{sharedTo:s.recipients.map(id=>directory[id]?.name).filter(Boolean)});
    }
    const prior=json(prefix+'shareKeys',[]);
    for(const k of prior)if(!incoming.has(k)&&(k.startsWith(prefix+'share:')||k.startsWith('hwm_wp_visibility_')))localStorage.removeItem(k);
    for(const [k,v] of incoming)put(k,v);
    put(prefix+'shareKeys',Array.from(incoming.keys()));
  }
  async function pull(first=false){
    if(!current||loading||busy.size||timers.size)return;
    const tick=queueVersion;
    loading=true;paint();
    try{
      const {data,error}=await db.rpc('hwm_period_pull_v1');
      if(error||data?.uid!==viewer||!Array.isArray(data.plans))throw Error('not ready');
      if(!current||tick!==queueVersion)return;
      const remote=new Map(data.plans.map(r=>[ref(r.uid,r.id),r]));
      const pending=new Set();
      for(const job of jobs()){
        if(isWeek(job.k))continue;
        const tag=ref(job.owner_id,job.k),r=remote.get(tag);
        if(r?.event===job.change_id)localStorage.removeItem(jobkey(tag));
        else if((r?.revision||0)!==job.expected && !(r&&job.predecessor&&r.event===job.predecessor)){
          keep(job.owner_id,job.k,job.doc,'其他设备有更新');localStorage.removeItem(jobkey(tag));
        }else{
          if(r && job.predecessor && r.event===job.predecessor){
            job.expected=r.revision;delete job.predecessor;put(jobkey(tag),job);
          }
          pending.add(tag);queue(tag,0);
        }
      }
      let changed=false;
      for(const r of data.plans){
        const tag=ref(r.uid,r.id);
        if(!pending.has(tag)&&(first||meta.get(tag)!==r.revision)){
          setPlan(r.uid,r.id,r.plan);changed=true;
        }
        stamp(r);
      }
      for(const record of json(prefix+'seen',[])){
        const tag=ref(record.uid,record.id);
        if(!remote.has(tag)&&!pending.has(tag)){
          setPlan(record.uid,record.id,null);meta.delete(tag);changed=true;
        }
      }
      put(prefix+'seen',data.plans.map(({uid,id})=>({uid,id})));
      applyShares(data.shares||[]);
      if(first)migrate(remote);
      if(Object.keys(localStorage).some(k=>k.startsWith(prefix+'hold:')))alert='有待核对的计划，已保留原件';
      lastError=false;
      if(changed&&!first&&typeof _ppState!=='undefined'&&_ppState.mode!=='week'&&_ppState.plan&&
        !_ppState.editCell&&!document.querySelector('dialog[open],#wpContent :focus:is(input,textarea)')&&
        !QuarterReview.pending(_ppState.plan))ppRenderView();
    }catch(e){lastError=true;if(first)throw e;}
    finally{loading=false;if(current)paint();}
  }
  async function share(m,people){
    const ids=people.map(x=>names.get(x));
    if(ids.some(id=>!id))throw Error('请核对重名员工');
    const {error}=await db.rpc('hwm_share_v1',{m,people:ids});
    if(error)throw Error('权限未保存，请稍后重试');
  }
  async function loadWeeks(n,adopt=false){
    const id=owner(n);
    if(!id||!current)return null;
    const tick=queueVersion;
    const {data,error}=await db.rpc('hwm_weeks_v1',{owner_id:id});
    if(error||!data||!current){if(current){lastError=true;paint();}return null;}
    if(tick!==queueVersion||busy.size)return null;
    const map=new Map(),fresh={};
    for(const [k,r] of Object.entries(data)){
      const tag=ref(id,k);
      map.set(tag,r);
      if(r.plan)fresh[k]=r.plan;
      stamp({uid:id,id:k,revision:r.revision});
    }
    for(const job of jobs()){
      if(!isWeek(job.k)||job.owner_id!==id)continue;
      const tag=ref(id,job.k),row=map.get(tag);
      if(row?.event===job.change_id){localStorage.removeItem(jobkey(tag));continue;}
      if((row?.revision||0)!==job.expected&&!(row&&job.predecessor&&row.event===job.predecessor)){
        keep(id,job.k,job.doc,'周计划存在其他版本');localStorage.removeItem(jobkey(tag));continue;
      }
      if(row&&job.predecessor===row.event){job.expected=row.revision;delete job.predecessor;put(jobkey(tag),job);}
      if(job.doc)fresh[job.k]=job.doc;else delete fresh[job.k];
      queue(tag,0);
    }
    weeks.add(id);
    put(cache(id,'week'),fresh);
    if(adopt&&id===viewer)migrate(map,['week']);
    paint();
    return json(cache(id,'week'),{});
  }
  async function flush(){
    for(let i=0;i<100&&current;i++){
      if(!busy.size&&!timers.size)return !jobs().length&&!lastError&&![...meta.values()].includes(-1);
      await new Promise(resolve=>setTimeout(resolve,50));
    }
    return false;
  }
  async function weekSave(n,k,doc){
    const id=owner(n),tag=ref(id,k);
    if(!id||!weeks.has(id)||(doc&&doc.name!==n)||!save(doc||{name:n},!doc,null,k))return false;
    const ok=await flush();
    return ok&&meta.get(tag)>0;
  }
  function close(){
    current=false;timers.forEach(clearTimeout);timers.clear();
  }
  return {weekSave,weekPrefix,loadWeeks,flush,pull,save,close,share,paint,storageKey,sharePrefix:m=>prefix+'share:'+m+':',viewer};
}

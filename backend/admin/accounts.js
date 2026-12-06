'use strict';

const adminRoleLabels={operator:'运营审核',verifier:'业务资质核验',superadmin:'超级管理员'};

function accountField(parent, label, control) {
  const field=cell('label',label);
  field.append(control);
  parent.append(field);
  return control;
}

function accountEditor(account, actorId) {
  const form=cell('form',null,'editor-form');
  const name=accountField(form,'显示姓名',cell('input'));
  name.required=true;name.minLength=2;name.maxLength=80;name.value=account?.displayName||'';
  const username=account?null:accountField(form,'管理员账号',cell('input'));
  if(username){username.required=true;username.maxLength=48;username.autocomplete='off';}
  const role=accountField(form,'职责',cell('select'));
  for(const [value,label] of Object.entries(adminRoleLabels)){
    const option=cell('option',label);option.value=value;role.append(option);
  }
  role.value=account?.role||'operator';role.disabled=account?.id===actorId;
  const grants=Object.entries({privacy:'隐私请求',evidence:'举报证据',charity:'公益项目管理',analytics:'数据中心',system:'系统状态'}).map(([value,label])=>{
    const input=accountField(form,label,cell('input'));input.type='checkbox';
    input.checked=(account?.grants||[]).includes(value);
    return [value,input];
  });
  const active=account?accountField(form,'启用账号',cell('input')):null;
  if(active){active.type='checkbox';active.checked=account.active;active.disabled=account.id===actorId;}
  const password=accountField(form,account?'新密码（留空保留当前密码）':'初始密码',cell('input'));
  password.type='password';password.autocomplete='new-password';password.required=!account;password.minLength=16;password.maxLength=128;
  const confirmation=accountField(form,'确认当前超级管理员密码',cell('input'));
  confirmation.type='password';confirmation.autocomplete='current-password';confirmation.required=true;confirmation.maxLength=128;
  const save=cell('button',account?'保存账号':'创建账号');save.type='submit';form.append(save);
  form.addEventListener('submit',async event=>{
    event.preventDefault();
    if(save.disabled)return;
    const input={displayName:name.value.trim(),role:role.value,
      grants:grants.filter(([,control])=>control.checked).map(([value])=>value),
      password:password.value,currentPassword:confirmation.value};
    password.value='';confirmation.value='';save.disabled=true;
    try{
      if(account)await api('/admin/api/accounts/'+account.id,'PUT',{...input,active:active.checked,revision:account.revision});
      else await api('/admin/api/accounts','POST',{...input,username:username.value.trim()});
      notify('管理员账号已保存');
      if(account?.id===actorId)await connected();else await loadAdminAccounts(actorId);
    }catch(error){notify(error.message);}finally{save.disabled=false;}
  });
  return form;
}

async function loadAdminAccounts(actorId) {
  const {items}=await api('/admin/api/accounts');
  const root=el('admin-accounts-body');
  if(el('admin-accounts').hidden||currentAdminAccount?.id!==actorId)return;
  const header=cell('div','','dash-card-head'),list=cell('div'),details=cell('div','','account-edit-pane');
  const form=cell('form','','task-filters'),keyword=accountField(form,'关键词',cell('input'));
  keyword.type='search';keyword.placeholder='账号或姓名';
  const role=accountField(form,'职责',cell('select')),status=accountField(form,'状态',cell('select'));
  role.append(new Option('全部职责',''),...Object.entries(adminRoleLabels).map(([key,label])=>new Option(label,key)));
  status.append(new Option('全部状态',''),new Option('启用','active'),new Option('停用','disabled'));
  const submit=cell('button','查询');submit.type='submit';form.append(submit);
  function edit(account){
   const bar=cell('div','','dash-card-head');
   bar.append(cell('h3',account?'编辑管理员 · '+account.displayName:'新增管理员'),
    button('关闭',()=>details.replaceChildren()));
   details.replaceChildren(bar,accountEditor(account,actorId));
   details.scrollIntoView({block:'nearest'});
  }
  header.append(cell('h2','管理员列表'),button('新增管理员',()=>edit(null)));
  root.replaceChildren(header,form,list,details);
  function render(){
   const key=keyword.value.trim().toLowerCase();
   const records=items.filter(x=>(!key||[x.username,x.displayName,adminRoleLabels[x.role]].some(value=>value?.toLowerCase().includes(key)))&&
    (!role.value||x.role===role.value)&&(!status.value||x.active===(status.value==='active')));
   list.replaceChildren();
   if(records.length)table(list,['姓名 / 账号','职责','附加授权','状态','操作'],records,x=>{
    const identity=cell('div','','queue-target');
    identity.append(cell('strong',x.displayName),cell('small',x.username,'muted'));
    return [identity,adminRoleLabels[x.role],x.grants?.length||0,stateChip(x.active?'启用':'停用',x.active?'good':'info'),button('编辑',()=>edit(x))];
   });
   else workspaceNotice(list,'暂无符合条件的管理员。');
   list.append(cell('p','共 '+records.length+' 条','table-total'));
  }
  form.addEventListener('submit',event=>{event.preventDefault();render();});
  render();
}

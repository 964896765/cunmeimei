const pageLayout=require('../../utils/page-layout');
const api=require('../../utils/api');
const tabs=require('../../utils/tab-bar');
const view=require('../../utils/message-view');
const nav=require('../../utils/navigation');
function contactTask(page,id){
 const owner=tabs.context(),uid=owner.split(':')[0],task={};page.contactTask=task;page.setData({contactBusyId:id,contactError:''});
 const active=()=>!page.disposed&&page.contactTask===task&&uid===tabs.context().split(':')[0];
 return {active,confirmed:()=>active()&&owner===tabs.context(),uid:uid||'guest',finish(){if(active()){page.contactTask=null;page.setData({contactBusyId:''});}}};
}
Page({
 onReady(){pageLayout.measure(this);},
 onResize(){pageLayout.measure(this);},
 headerMeasured(e){pageLayout.header(this,e);},

 data:{layoutStyle:'',listScrollTop:0,refreshing:false,tab:'contacts',items:[],contacts:[],visibleContacts:[],visibleNotices:[],pendingContacts:0,contactPage:0,contactsHasMore:false,contactsLoading:false,contactFilter:'all',noticeFilter:'all',linkedNoticeId:'',query:'',searchOpen:false,expandedId:'',unread:0,page:0,hasMore:false,loading:false,reading:false,error:'',contactBusyId:'',contactError:'',hasSession:api.hasSession()},
 onLoad(options={}){this.noticeLink(options.noticeId);},
 onShow(){require('../../utils/visit-tracking').record('pages/messages/index');
  pageLayout.show(this,{tabBar:true});this.disposed=false;require('../../utils/theme').apply(this);
  const entry=wx.getEnterOptionsSync?.();
  if(entry?.path==='pages/messages/index')this.noticeLink(entry.query?.noticeId);
  this.refresh();
 },
 onHide(){pageLayout.hide(this);},
 onUnload(){pageLayout.hide(this);this.disposed=true;this.version=(this.version||0)+1;},
 onPullDownRefresh(){return this.refresh().finally(()=>wx.stopPullDownRefresh());},
 onListScroll(e){this._messageOffsets=this._messageOffsets||{};this._messageOffsets[this.data.tab]=e.detail.scrollTop;},
 async refreshList(){this.setData({refreshing:true});try{await this.refresh();}finally{if(!this.disposed)this.setData({refreshing:false});}},
 async signin(){try{await api.login();return this.refresh();}catch(e){api.showError(e);}},
 noticeLink(id){
  if(typeof id!=='string'||!(/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i).test(id))return;
  id=id.toLowerCase();
  const owner=tabs.context().split(':')[0];
  if(this.lastNoticeLink?.id===id&&this.lastNoticeLink.owner===owner)return;
  this.lastNoticeLink={id,owner};
  this.noticeTarget=id;
  this.setData({tab:'notices',noticeFilter:'all',linkedNoticeId:'',subscriptionMessage:''});
 },
 async changeWechatNotice(e){
  const supported=typeof wx.requestSubscribeMessage==='function';
  const option=this.data.wechatSubscriptions?.find(item=>item.topic===e.currentTarget.dataset.topic);
  if(!option||this.subscriptionTask||!api.hasSession()||!supported)return;
  const owner=tabs.context(),uid=owner.split(':')[0],task={};
  const current=()=>!this.disposed&&owner===tabs.context()&&task===this.subscriptionTask;
  this.subscriptionTask=task;
  this.setData({subscriptionBusy:option.topic,subscriptionMessage:''});
  try{
   if(option.pending){
    await api.request('DELETE','/api/v1/me/notifications/wechat-subscription',{topic:option.topic},true,uid);
   }else{
    const result=await new Promise((resolve,reject)=>wx.requestSubscribeMessage({
     tmplIds:[option.templateId],success:resolve,fail:()=>reject(Error('微信订阅未完成，可稍后重试。')),
    }));
    if(!current())return;
    if(result[option.templateId]!=='accept'){
     this.setData({subscriptionMessage:'本次未授权。业务结果仍会显示在站内通知。'});
     return;
    }
    await api.grantWechatNotice(option,uid);
   }
   if(current()){
    this.setData({subscriptionMessage:option.pending?'已取消待发送的提醒。':'已订阅下一次'+option.label+'。'});
    await this.refresh();
   }
  }catch(error){if(current())this.setData({subscriptionMessage:error.message});}
  finally{
   if(this.subscriptionTask===task)this.subscriptionTask=null;
   if(!this.disposed&&owner===tabs.context())this.setData({subscriptionBusy:''});
  }
 },
 valid(version,owner){return !this.disposed&&version===this.version&&owner===tabs.context();},
 filter(){
  const {items,contacts,query,contactFilter,noticeFilter}=this.data;
  const unreadContacts=new Map();
  for(const item of items){
   if(item.targetKind==='contact'&&!item.readAt)unreadContacts.set(item.targetId,(unreadContacts.get(item.targetId)||0)+1);
  }
  this.setData({
   visibleContacts:view.filterContacts(contacts,query,contactFilter).map(item=>({...item,unreadCount:unreadContacts.get(item.id)||0})),
   visibleNotices:items.filter(item=>noticeFilter==='all'||item.category===noticeFilter)
  });
 },
 openNoticeShortcut(e){
  this.setData({noticeFilter:e.currentTarget.dataset.category==='booking'?'booking':'all'});
  this.switchTab('notices',true);
  this.filter();
 },
 openSaved(){nav.personalCenter('saved');},
 openEvents(){nav.discover('event');},
 async refresh(){
  const version=this.version=(this.version||0)+1,owner=tabs.context();
  if(this.owner!==owner){this._listPositionVersion=(this._listPositionVersion||0)+1;this._messageOffsets={};this.owner=owner;if(this.contactFocus?.owner!==owner)this.contactFocus=null;this.contactTask=null;this.contactResponse=null;this.subscriptionTask=null;this.setData({wechatSubscriptions:[],subscriptionBusy:'',subscriptionMessage:'',listScrollTop:0,contactPage:0,contactsHasMore:false,contactsLoading:false,items:[],contacts:[],visibleContacts:[],visibleNotices:[],unread:0,pendingContacts:0,expandedId:'',linkedNoticeId:'',query:'',searchOpen:false,page:0,hasMore:false,reading:false,contactBusyId:'',contactError:''});}
  if(!api.hasSession()){this.setData({contactPage:0,contactsHasMore:false,contactsLoading:false,hasSession:false,items:[],contacts:[],visibleContacts:[],visibleNotices:[],unread:0,pendingContacts:0,loading:false,error:'',page:0,hasMore:false});tabs.setUnread(0,this);return;}
  this.setData({hasSession:true,loading:true,error:'',noticeLoadError:'',contactLoadError:''});
  try{
   const [noticeResult,contactResult]=await Promise.allSettled([api.request('GET','/api/v1/me/notifications',null,true),api.request('GET','/api/v1/me/contacts',null,true)]);
   if(!this.valid(version,owner))return;
   const r=noticeResult.value,c=contactResult.value;
   if(!r&&!c)throw noticeResult.reason||contactResult.reason;
   const linkedOwner=this.lastNoticeLink?.owner;
   if(linkedOwner&&linkedOwner!==owner.split(':')[0])this.noticeTarget=null;
   const id=this.noticeTarget||this.data.linkedNoticeId;
   let linked=r&&id?r.items.find(item=>item.id===id):null;
   let missing=false;
   if(r&&id&&!linked){
    try {
     const result=await api.request('GET','/api/v1/me/notifications/'+encodeURIComponent(id),null,true,owner.split(':')[0]);
     if(!this.valid(version,owner))return;
     linked=result.item;
    }catch(error){
     if(!this.valid(version,owner))return;
     missing=error.code==='NOTICE_NOT_FOUND';
     if(!missing)this.noticeTarget=id;
     this.setData({subscriptionMessage:missing?'这条通知已不可查看，可查看其他站内通知。':'暂无法读取指定通知，可刷新后重试。'});
    }
   }
   if((linked||missing)&&this.noticeTarget===id)this.noticeTarget=null;
   const updated={loading:false,contactsLoading:false};
   if(r){
    const items=linked?[linked,...r.items.filter(item=>item.id!==linked.id)]:r.items;
    Object.assign(updated,{
     wechatSubscriptions:typeof wx.requestSubscribeMessage==='function'?r.wechatSubscriptions||[]:[],
     items:items.map(view.notice),linkedNoticeId:linked?.id||'',unread:r.unread,page:1,
     hasMore:typeof r.hasMore==='boolean'?r.hasMore:r.items.length===20,
    });
   }
   else updated.noticeLoadError=noticeResult.reason?.message||'通知暂未加载';
   if(c){
    const focus=this.contactFocus?.owner===owner?this.contactFocus:null;
    let pinned=focus&&c.items.find(item=>item.id===focus.id);
    if(focus&&!pinned){
     try{
      const answer=await api.request('GET','/api/v1/me/contacts/'+encodeURIComponent(focus.id),null,true,owner.split(':')[0]);
      if(!this.valid(version,owner))return;
      if(this.contactFocus===focus)pinned=answer.item;
     }catch(error){
      if(!this.valid(version,owner))return;
      if(this.contactFocus===focus){
       updated.contactLoadError=error.message;
       if(error.code==='CONTACT_NOT_FOUND'){this.contactFocus=null;updated.expandedId='';}
      }
     }
    }
    const rows=pinned&&this.contactFocus===focus?[pinned,...c.items.filter(item=>item.id!==pinned.id)]:c.items;
    if(pinned&&this.contactFocus===focus)updated.expandedId=pinned.id;
    const contacts=rows.map(view.contact);
    Object.assign(updated,{contacts,contactPage:1,contactsHasMore:!!c.hasMore,contactError:'',
     pendingContacts:Number.isInteger(c.pendingCount)?c.pendingCount:contacts.filter(item=>item.needsReply).length});
   }else updated.contactLoadError=contactResult.reason?.message||'会话暂未加载';
   this.setData(updated);
   this.filter();
   if(r)tabs.setUnread(r.unread,this,owner);
  }catch(e){if(this.valid(version,owner))this.setData({loading:false,error:e.message});}
 },
 tab(e){this.switchTab(e.currentTarget.dataset.tab);},
 switchTab(tab,fromStart=false){
  if(!['contacts','notices'].includes(tab)||(!fromStart&&tab===this.data.tab))return;
  const top=fromStart?0:this._messageOffsets?.[tab]||0,version=this._listPositionVersion=(this._listPositionVersion||0)+1;
  this.setData({tab,listScrollTop:top+1},()=>{if(!this.disposed&&this.data.tab===tab&&version===this._listPositionVersion)this.setData({listScrollTop:top});});
 },
 toggleSearch(){this.setData({searchOpen:!this.data.searchOpen,query:''});this.filter();},
 search(e){this.setData({query:String(e.detail.value||'').slice(0,100)});this.filter();},
 showPending(){this.setData({tab:'contacts',contactFilter:'pending'});this.filter();},
 showAllContacts(){this.setData({contactFilter:'all'});this.filter();},
 async moreContacts(){
  if(this.data.loading||this.data.contactsLoading||this.data.contactBusyId||!this.data.contactsHasMore)return;const owner=tabs.context(),version=this.version,page=this.data.contactPage+1;this.setData({contactsLoading:true,error:''});
  try{const result=await api.request('GET','/api/v1/me/contacts?page='+page,null,true);if(!this.valid(version,owner))return;const rows=new Map(this.data.contacts.map(x=>[x.id,x]));for(const item of result.items)rows.set(item.id,view.contact(item));this.setData({contacts:[...rows.values()],contactPage:page,contactsHasMore:!!result.hasMore});this.filter();}catch(e){if(this.valid(version,owner))this.setData({error:e.message});}finally{if(this.valid(version,owner))this.setData({contactsLoading:false});}
 },
 toggleContact(e){
  const id=e.currentTarget.dataset.id;
  if(!this.data.contacts.some(x=>x.id===id))return;
  this.contactFocus=null;
  this.setData({expandedId:this.data.expandedId===id?'':id});
 },
 contactImageFailed(e){
  const {id,src}=e.currentTarget.dataset;
  this.setData({contacts:this.data.contacts.map(item=>item.id===id&&item.cover===src?{...item,cover:''}:item)});
  this.filter();
 },
 filterNotices(e){
  const category=e.currentTarget.dataset.category;
  if(!['all','review','booking','business','merchant','points'].includes(category))return;
  this.setData({noticeFilter:this.data.noticeFilter===category?'all':category});this.filter();
 },
 async more(){
  if(this.data.loading||!this.data.hasMore||!api.hasSession())return;
  const version=this.version,owner=tabs.context();this.setData({loading:true,error:''});
  try{
   const page=this.data.page+1,r=await api.request('GET','/api/v1/me/notifications?page='+page,null,true);
   if(!this.valid(version,owner))return;
   const ids=new Set(this.data.items.map(x=>x.id));
   this.setData({items:[...this.data.items,...r.items.filter(x=>!ids.has(x.id)).map(view.notice)],page,hasMore:typeof r.hasMore==='boolean'?r.hasMore:r.items.length===20,loading:false});this.filter();
  }catch(e){if(this.valid(version,owner))this.setData({error:e.message,loading:false});}
 },
 async readAll(){
  if(this.data.reading||!this.data.unread||!api.hasSession())return;
  const owner=tabs.context();this.setData({reading:true});
  try{await api.request('POST','/api/v1/me/notifications/read',{id:null},true);if(!this.disposed&&owner===tabs.context())await this.refresh();}
  catch(e){if(owner===tabs.context())api.showError(e);}
  finally{if(!this.disposed&&owner===tabs.context())this.setData({reading:false});}
 },
 async open(e){
  const n=this.data.items.find(x=>x.id===e.currentTarget.dataset.id);if(!n||this.opening)return;
  this.opening=true;
  const owner=tabs.context();
  try{
   await api.request('POST','/api/v1/me/notifications/read',{id:n.id},true);
   if(this.disposed||owner!==tabs.context())return;
   if(this.data.linkedNoticeId===n.id){
    this.noticeTarget=null;
    this.setData({linkedNoticeId:''});
   }
   this.setData({items:this.data.items.map(x=>x.id===n.id?{...x,readAt:x.readAt||new Date().toISOString()}:x),unread:Math.max(0,this.data.unread-(n.readAt?0:1))});this.filter();tabs.setUnread(this.data.unread,this,owner);
   if(['points-appeal','points-ledger','points-reward'].includes(n.targetKind)){getApp().globalData.openPoints=true;getApp().globalData.pointsTarget={view:n.targetKind==='points-appeal'?'appeals':n.targetKind==='points-ledger'?'ledger':'rewards',id:n.targetId};wx.switchTab({url:'/pages/me/index'});return;}
   if(n.targetKind==='trust-appeal'){wx.navigateTo({url:'/pages/verification/index?appealId='+encodeURIComponent(n.targetId)});return;}
   if(n.targetKind==='trust-action'){wx.navigateTo({url:'/pages/verification/index?actionId='+encodeURIComponent(n.targetId)});return;}
   if(n.targetKind==='privacy'){getApp().globalData.openPrivacy={id:n.targetId,owner};wx.switchTab({url:'/pages/me/index'});return;}
   if(n.targetKind==='report-record'||n.targetKind==='report-history'){
    require('../../utils/report-navigation').open(n.targetKind==='report-record'?n.targetId:undefined);return;
   }
   if(n.targetKind==='home-report'){wx.navigateTo({url:'/pages/information/index?reportId='+encodeURIComponent(n.targetId)});return;}
   if(['commerce','promotion','promotion-advertiser'].includes(n.targetKind)){
    const tab=n.targetKind==='commerce'?'orders':'promotion';
    wx.navigateTo({url:'/pages/commerce/index?tab='+tab+'&focusId='+encodeURIComponent(n.targetId)+(n.targetKind==='promotion-advertiser'?'&focusKind=advertiser':'')});return;
   }
   if(n.targetKind==='businesscase'){wx.navigateTo({url:'/pages/business/index?id='+encodeURIComponent(n.targetId)});return;}
   if(n.targetKind==='memorial-comment'){wx.navigateTo({url:'/pages/memorial/index?mode=comments&commentId='+encodeURIComponent(n.targetId)});return;}
   if(n.targetKind==='memorial-record'){wx.navigateTo({url:'/pages/memorial/index?own='+encodeURIComponent(n.targetId)});return;}
   if(['charity','charity-donation','charity-volunteer'].includes(n.targetKind)){
    const tab=n.targetKind==='charity-donation'?'donations':n.targetKind==='charity-volunteer'?'volunteer':'requests';
    wx.navigateTo({url:'/charity/index?tab='+tab+'&recordId='+encodeURIComponent(n.targetId)});return;
   }
   if(n.targetKind==='industry'){wx.navigateTo({url:'/pages/industry/index?target='+encodeURIComponent(n.targetId)});return;}
   if(['publication-expiry','publication-record'].includes(n.targetKind)){wx.navigateTo({url:'/pages/my-posts/index?id='+encodeURIComponent(n.targetId)});return;}
   if(n.targetKind==='contact'){
    this.contactFocus={id:n.targetId,owner};
    this.setData({contactFilter:'all',query:'',searchOpen:false,expandedId:n.targetId});
    this.switchTab('contacts',true);
    this.filter();
    await this.refresh();
    return;
   }
   if(n.targetKind==='announcement'){
    wx.showModal({title:n.title,content:n.body,showCancel:false,confirmText:'知道了'});
    return;
   }
   if(n.targetKind==='merchant'){wx.navigateTo({url:'/pages/merchant/index?applicationId='+encodeURIComponent(n.targetId)});return;}
   if(n.targetKind==='booking'){wx.navigateTo({url:'/pages/my-bookings/index?id='+encodeURIComponent(n.targetId)});return;}
   if(n.targetKind==='merchant-booking-record'){wx.navigateTo({url:'/pages/merchant-bookings/index?id='+encodeURIComponent(n.targetId)});return;}
   if(n.targetKind==='merchant-service'){wx.navigateTo({url:'/pages/merchant-services/index?serviceId='+encodeURIComponent(n.targetId)});return;}
   if(n.targetKind==='merchant-booking'){wx.navigateTo({url:'/pages/merchant-bookings/index?merchantId='+encodeURIComponent(n.targetId)});return;}
   try{await api.request('GET','/api/v1/items/'+encodeURIComponent(n.targetId));if(owner===tabs.context()&&!this.disposed)wx.navigateTo({url:'/pages/detail/index?id='+encodeURIComponent(n.targetId)});}
   catch{if(owner===tabs.context()&&!this.disposed)wx.navigateTo({url:'/pages/my-posts/index'});}
  }catch(e){if(owner===tabs.context())api.showError(e);}
  finally{this.opening=false;}
 },
 block(e){
  if(this.disposed||this.data.contactBusyId||this.data.loading)return;
  const id=e.currentTarget.dataset.id,item=this.data.contacts.find(x=>x.id===id);if(!item||item.outgoing)return;
  const blocked=item.blocked,a=contactTask(this,id);
  wx.showModal({title:blocked?'解除屏蔽？':'屏蔽此申请者？',content:blocked?'对方可以重新发起申请，已经拒绝的申请不会自动恢复。':'屏蔽后，对方不能再向你发起新的联系申请。现有待处理申请将不予接受。',success:async r=>{
   const current=this.data.contacts.find(x=>x.id===id);if(!r.confirm||!a.confirmed()||!current||current.outgoing||current.blocked!==blocked){a.finish();return;}
   try{await api.request(blocked?'DELETE':'POST','/api/v1/me/contacts/'+id+'/block',{},true,a.uid);if(a.active()){wx.showToast({title:blocked?'已解除屏蔽':'已屏蔽'});await this.refresh();}}catch(e){if(a.active())this.setData({contactError:e.message});}finally{a.finish();}
  },fail:()=>a.finish()});
 },
 openBusiness(e){const row=this.data.contacts.find(x=>x.id===e.currentTarget.dataset.id);if(!row)return;wx.navigateTo({url:'/pages/business/index?'+(row.businessCaseId?'id='+encodeURIComponent(row.businessCaseId):'sourceKind=contact&sourceId='+encodeURIComponent(row.id))});},
 openChat(e){const item=this.data.contacts.find(x=>x.id===e.currentTarget.dataset.id);if(item?.status==='accepted')wx.navigateTo({url:'/pages/chat/index?id='+encodeURIComponent(item.id)});},
 openPoints(){getApp().globalData.openPoints=true;getApp().globalData.pointsTarget={view:'rewards'};wx.switchTab({url:'/pages/me/index'});},
 contactAction(e){
  if(this.disposed||this.data.contactBusyId||this.data.loading)return;
  const id=e.currentTarget.dataset.id,action=e.currentTarget.dataset.action,item=this.data.contacts.find(x=>x.id===id);
  if(!item||item.status!=='pending'||item.endedAt||!['accept','reject','withdraw'].includes(action)||((action==='withdraw')!==!!item.outgoing)||(action==='accept'&&item.blocked))return;
  const a=contactTask(this,id),saved=this.contactResponse,prefill=saved?.uid===a.uid&&saved.id===id&&saved.action===action?saved.body:'';
  wx.showModal({title:action==='accept'?'回复并同意联系':action==='withdraw'?'撤回联系申请？':'不接受本次联系？',content:action==='accept'?prefill:'对方不会获得新的联系方式。',editable:action==='accept',placeholderText:'填写问候（选填），勿填写电话或外部链接',success:async r=>{
   const current=this.data.contacts.find(x=>x.id===id);
   if(!r.confirm||!a.confirmed()||!current||current.status!=='pending'||current.endedAt||((action==='withdraw')!==!!current.outgoing)||(action==='accept'&&current.blocked)){a.finish();return;}
   this.contactResponse={uid:a.uid,id,action,body:r.content||''};
   try{await api.request('POST','/api/v1/me/contacts/'+id,{action,response:r.content||'已接受联系，可以开始站内聊天'},true,a.uid);if(a.active()){this.contactResponse=null;await this.refresh();}}catch(e){if(a.active())this.setData({contactError:e.message});}finally{a.finish();}
  },fail:()=>a.finish()});
 }
});

const api=require('../../utils/api'),flow=require('../../utils/workflow-client');
const tabs=['offers','orders','promotion'];
const receiptPaths={order:'benefit-orders',campaign:'promotions',advertiser:'advertisers'};
const uuid=value=>typeof value==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
const commerceRequest=url=>typeof url==='string'&&['/api/v1/benefit-orders','/api/v1/promotions'].some(base=>url===base||url.startsWith(base+'/'));
const campaign=row=>({...row,statusText:flow.status(row.status),startText:flow.date(row.starts_at),endText:flow.date(row.ends_at),
 canCancel:['pending','approved'].includes(row.status)||['scheduled','paused'].includes(row.status)&&new Date(row.starts_at)>new Date()});
const order=row=>({...row,statusText:flow.status(row.status),deadline:flow.date(row.expires_at)});
const advertiser=row=>({...row,statusText:row.status==='verified'&&new Date(row.valid_until)<=new Date()?'核验已到期':flow.status(row.status),
 validUntil:flow.date(row.valid_until)});
const clearPrivate={account:null,orders:[],campaigns:[],advertisers:[],verifiedAdvertisers:[],targets:[],images:[],slots:[],
 targetNames:[],advertiserNames:[],imageNames:[],slotNames:[],receiptAdvertiser:null,hasMore:false,offset:0};
Page({
 data:{...clearPrivate,privateLocked:false,tab:'offers',busy:false,loading:false,error:'',receiptError:'',pending:null,otherPending:false,
  focusId:'',offers:[],targetIndex:0,advertiserIndex:0,imageIndex:0,slotIndex:0,title:'',subject:'',reference:''},
 onLoad(o={}){
  this.initialTab=tabs.includes(o.tab)?o.tab:'offers';
  if(uuid(o.focusId)&&this.initialTab!=='offers'){
   const kind=this.initialTab==='orders'?'order':o.focusKind==='advertiser'?'advertiser':'campaign';
   this.focus={kind,id:o.focusId.toLowerCase(),legacy:kind==='campaign'&&o.focusKind!=='campaign'};
  }
 },
 onShow(){require('../../utils/visit-tracking').record('pages/commerce/index');
  this.disposed=false;this.version=(this.version||0)+1;
  require('../../utils/theme').apply(this);
  const uid=flow.owner(),locked=!api.hasSession();
  if(this.ownerUid!==undefined&&this.ownerUid!==uid)
   this.setData({...clearPrivate,offers:[],targetIndex:0,advertiserIndex:0,imageIndex:0,slotIndex:0,title:'',subject:'',reference:'',error:'',receiptError:''});
  this.ownerUid=uid;
  this.setData({tab:this.initialTab||this.data.tab,busy:false,privateLocked:locked,focusId:this.focus?.id||'',...this.pendingState(),
   ...(locked?clearPrivate:{})});
  this.initialTab='';
  if(locked&&require('../../utils/auth-intent').isReturning(this.route)){this.setData({loading:false,error:''});return;}
  return this.load();
 },
 pendingState(){
  const pending=flow.pending(),own=commerceRequest(pending?.url);
  return {pending:own?pending:null,otherPending:!!pending&&!own};
 },
 async signin(){try{await flow.login();if(!this.disposed)return this.load();}catch(error){if(!this.disposed)this.setData({error:error.message});}},
 onAuthResumed(){return this.load();},
 onHide(){this.version=(this.version||0)+1;},
 onUnload(){this.disposed=true;this.version=(this.version||0)+1;},
 async readReceipt(focus,owner){
  const read=async kind=>(await api.request('GET','/api/v1/me/'+receiptPaths[kind]+'/'+encodeURIComponent(focus.id),null,true,owner)).item;
  try{return {kind:focus.kind,row:await read(focus.kind)};}
  catch(error){
   if(!focus.legacy||error.code!=='NOT_FOUND')throw error;
   return {kind:'advertiser',row:await read('advertiser')};
  }
 },
 slotOptions(slots){
  const chosen=this.data.slots[this.data.slotIndex]?.id;
  return {slots,slotIndex:Math.max(0,slots.findIndex(row=>row.id===chosen)),
   slotNames:slots.map(row=>row.region+' '+flow.date(row.starts_at)+' · '+row.points_cost+'分 · 余'+row.remaining)};
 },
 async load(mode=false){
  const more=mode===true,version=this.version,request=this.readVersion=(this.readVersion||0)+1;
  let uid;
  const live=()=>request===this.readVersion&&flow.alive(this,uid,version);
  try{
   uid=await flow.login();
   if(!live())return;
   this.ownerUid=uid;
   this.setData({privateLocked:false,loading:true,error:'',receiptError:'',...this.pendingState(),apiBase:require('../../utils/runtime').apiBaseUrl});
   const tab=this.data.tab,offset=more?this.data.offset+20:0;
   if(this.focus){
    const selected=await this.readReceipt(this.focus,uid);
    if(!live())return;
    const {row,kind}=selected;
    this.setData({orders:kind==='order'?[order(row)]:[],campaigns:kind==='campaign'?[campaign(row)]:[],
     receiptAdvertiser:kind==='advertiser'?advertiser(row):null,hasMore:false,...this.slotOptions([])});
    if(kind==='campaign'&&row.status==='approved'){
     try{
      const context=await api.request('GET','/api/v1/promotions/context',null,true,uid);
      if(live())this.setData(this.slotOptions(context.slots));
     }catch(error){if(live())this.setData({error:'排期暂不可读，可刷新后重试。'});}
    }
    return;
   }
   const accountRequest=api.request('GET','/api/v1/points/account',null,true,uid);
   let update;
   if(tab==='offers'){
    const [account,r]=await Promise.all([accountRequest,api.request('GET','/api/v1/benefits')]);
    update={account,offers:r.items};
   }else if(tab==='orders'){
    const [account,r]=await Promise.all([accountRequest,api.request('GET','/api/v1/me/benefit-orders?offset='+offset,null,true,uid)]);
    update={account,orders:[...(more?this.data.orders:[]),...r.items.map(order)],offset,hasMore:r.hasMore};
   }else{
    const [account,context,r]=await Promise.all([accountRequest,api.request('GET','/api/v1/promotions/context',null,true,uid),
     api.request('GET','/api/v1/me/promotions?offset='+offset,null,true,uid)]);
    const verified=context.advertisers.filter(row=>row.status==='verified'&&new Date(row.valid_until)>new Date());
    update={account,advertisers:context.advertisers.map(advertiser),verifiedAdvertisers:verified,advertiserNames:verified.map(row=>row.name),
     targets:context.targets,targetNames:context.targets.map(row=>row.title),...this.slotOptions(context.slots),
     campaigns:[...(more?this.data.campaigns:[]),...r.items.map(campaign)],hasMore:r.hasMore,offset};
   }
   if(live()){this.setData(update);this.syncImages();}
  }catch(error){
   if(!this.disposed&&request===this.readVersion&&version===this.version&&(!uid||uid===flow.owner())){
    if(this.focus&&error.code==='NOT_FOUND')this.setData({orders:[],campaigns:[],receiptAdvertiser:null,receiptError:'此账号下找不到该记录，可查看全部本人记录。'});
    else this.setData({error:error.message});
   }
  }finally{if(!this.disposed&&request===this.readVersion&&version===this.version)this.setData({loading:false});}
 },
 tab(e){
  const tab=e.currentTarget.dataset.tab;
  if(this.data.busy||!tabs.includes(tab)||tab===this.data.tab&&!this.focus)return;
  this.focus=null;this.version++;
  this.setData({tab,focusId:'',receiptError:'',receiptAdvertiser:null,orders:[],campaigns:[],hasMore:false,offset:0});
  return this.load();
 },
 showAll(){return this.tab({currentTarget:{dataset:{tab:this.data.tab}}});},
 showReceipt(kind,id){
  if(!Object.hasOwn(receiptPaths,kind)||!uuid(id))return;
  this.focus={kind,id};
  this.setData({tab:kind==='order'?'orders':'promotion',focusId:id,receiptError:'',receiptAdvertiser:null,
   account:null,orders:[],campaigns:[],hasMore:false,offset:0,...this.slotOptions([])});
 },
 useReceipt(url,result){
  if(url==='/api/v1/benefit-orders')this.showReceipt('order',result.order?.id);
  if(url==='/api/v1/promotions')this.showReceipt('campaign',result.id);
  if(url==='/api/v1/promotions/advertisers')this.showReceipt('advertiser',result.id);
 },
 openReceipt(e){this.showReceipt(e.currentTarget.dataset.kind,e.currentTarget.dataset.id);return this.load();},
 copyRecord(e){
  const id=e.currentTarget.dataset.id;
  if(uuid(id)&&[...this.data.orders,...this.data.campaigns,...this.data.advertisers,this.data.receiptAdvertiser].some(row=>row?.id===id))
   wx.setClipboardData({data:id});
 },
 field(e){const k=e.currentTarget.dataset.field;if(['title','subject','reference'].includes(k))this.setData({[k]:e.detail.value});},
 pick(e){const key=e.currentTarget.dataset.key;if(['targetIndex','advertiserIndex','imageIndex','slotIndex'].includes(key)){this.setData({[key]:Number(e.detail.value)});if(key==='targetIndex')this.syncImages();}},
 syncImages(){const target=this.data.targets[this.data.targetIndex],images=target?.image_ids||[];this.setData({images,imageNames:images.map((x,i)=>'已审核图片 '+(i+1)),imageIndex:Math.min(this.data.imageIndex,Math.max(0,images.length-1))});},
 async act(method,url,body,keyed=false){
  try{
   const r=await flow.write(this,method,url,body,{keyed});
   if(r.live){this.useReceipt(url,r.result);await this.load();wx.showToast({title:'处理记录已更新',icon:'none'});}
  }catch(error){api.showError(error);}
 },
 async redeem(e){const offer=this.data.offers.find(x=>x.id===e.currentTarget.dataset.id);if(!offer||!await flow.confirm('兑换“'+offer.title+'”将冻结 '+offer.points_cost+' 积分，72小时内核销。核销前可取消；实际交付后消费积分。\n'+offer.terms))return;return this.act('POST','/api/v1/benefit-orders',{offerId:offer.id,offerRevision:offer.revision,expectedCost:offer.points_cost},true);},
 async cancelOrder(e){const o=this.data.orders.find(x=>x.id===e.currentTarget.dataset.id);if(o&&await flow.confirm('取消未核销兑换并退还原冻结积分？'))return this.act('POST','/api/v1/benefit-orders/'+o.id+'/cancel',{revision:o.revision});},
 async applyAdvertiser(){if(await flow.confirm('提交实际主体名称和材料工单引用，进入独立业务核验。不要填写证件号。'))return this.act('POST','/api/v1/promotions/advertisers',{name:this.data.subject,reference:this.data.reference},true);},
 async submitPromotion(){const target=this.data.targets[this.data.targetIndex],advertiser=this.data.verifiedAdvertisers?.[this.data.advertiserIndex],imageId=this.data.images[this.data.imageIndex];if(!target||!advertiser||!imageId){api.showError(Error('请选择本人已审核信息、图片和已核验主体'));return;}if(await flow.confirm('提交推广素材审核，当前不扣积分。通过后再选择排期并确认价格。'))return this.act('POST','/api/v1/promotions',{publicationId:target.id,imageId,advertiserId:advertiser.id,title:this.data.title},true);},
 async purchase(e){const c=this.data.campaigns.find(x=>x.id===e.currentTarget.dataset.id),slot=this.data.slots[this.data.slotIndex];if(!c||!slot){api.showError(Error('请先选择可用排期'));return;}if(await flow.confirm('本次排期 '+flow.date(slot.starts_at)+' 至 '+flow.date(slot.ends_at)+'，消费 '+slot.points_cost+' 积分。开始前取消全额退还；开始后停止展示不自动退分。'))return this.act('POST','/api/v1/promotions/'+c.id+'/purchase',{slotId:slot.id,slotRevision:slot.revision,expectedCost:slot.points_cost});},
 async cancelPromotion(e){const c=this.data.campaigns.find(x=>x.id===e.currentTarget.dataset.id);if(c&&await flow.confirm('取消本次推广申请或未开始排期？已扣积分将按原消费全额冲正。'))return this.act('POST','/api/v1/promotions/'+c.id+'/cancel',{revision:c.revision,reason:'本人主动取消尚未开始的推广申请或排期'});},
 async displayStatus(e){const c=this.data.campaigns.find(x=>x.id===e.currentTarget.dataset.id),status=e.currentTarget.dataset.status;if(c&&await flow.confirm(status==='paused'?'停止展示仍保留原排期库存；开始后不自动退分。':'恢复原排期展示？仍会检查主体、素材与有效期。'))return this.act('POST','/api/v1/promotions/'+c.id+'/status',{status,revision:c.revision});},
 async resume(){
  const pending=flow.pending();
  if(!commerceRequest(pending?.url))return;
  try{
   const r=await flow.resume(this);
   if(r?.live){this.useReceipt(pending.url,r.result);await this.load();}
  }catch(error){api.showError(error);}
 },
 async clearPending(){
  const pending=flow.pending();
  if(!commerceRequest(pending?.url)||!await flow.confirm('请先刷新记录核对原结果。确认已核对，并清除本机待核对标记？'))return;
  if(JSON.stringify(flow.pending())!==JSON.stringify(pending))return;
  flow.abandon();this.setData({pending:null});return this.load();
 },
 more(){if(!this.data.loading&&!this.data.busy&&!this.focus&&this.data.hasMore)return this.load(true);},back(){wx.navigateBack({fail:()=>wx.switchTab({url:'/pages/me/index'})});}
});

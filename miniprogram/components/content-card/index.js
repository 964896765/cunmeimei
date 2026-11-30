const {iconPalettes}=require('../../utils/palettes');
Component({
 properties:{item:Object,layout:{type:String,value:'card'},compact:{type:Boolean,value:false},theme:{type:String,value:'prism'},iconPalette:{type:String,value:'prism'}},
 data:{placeholderIcon:'/assets/icons/type-service-prism.png',coverFailed:false},
 observers:{'item, iconPalette'(item,iconPalette){
  const match=/^\/assets\/icons\/type-(merchant|job|housing|used|service|community)\.png$/.exec(item?.icon||'');
  const type=item?.kind==='merchant'?'merchant':item?.type;
  const name=match?.[1]||(['merchant','job','housing','used','service','community'].includes(type)?type:'community');
  const cover=item?.cover||item?.images?.[0]||'';
  const sameCover=cover===this.data.cover&&item?.id===this.cardId;
  this.cardId=item?.id;
  const attributes=item?.attributes||{};
  const project=require('../../utils/classification').find(attributes.categoryId);
  const listingCategory=project?.categoryName||project?.name||item?.category||'';
  const fields=attributes.industryFields||attributes;
  const benefits=item?.type==='job'&&typeof fields.benefits==='string'
   ? fields.benefits.split(/[、，,；;]+/).map(value=>value.trim()).filter(value=>value&&value.length<=12)
   : [];
  const listingTags=[...new Set([attributes.goodsIntent,...benefits,fields.employment,attributes.intent,attributes.layout,attributes.condition,attributes.brand].filter(Boolean))].slice(0,3);
  const min=Number(fields.salaryMin),max=Number(fields.salaryMax);
  const salary=item?.type==='job'&&min>0&&max>=min ? '¥'+(min===max?min:min+'–'+max)+'/月' : '';
  const published=Date.parse(item?.createdAt);
  const minutes=Math.floor((Date.now()-published)/60000);
  let publicationTime=item?.dateText||'';
  if(Number.isFinite(published)&&minutes>=0&&minutes<60)publicationTime=minutes===0?'刚刚':minutes+'分钟前';
  else if(Number.isFinite(published)&&minutes>=60&&minutes<1440)publicationTime=Math.floor(minutes/60)+'小时前';
  const distanceText=Number.isFinite(item?.distanceKm)?'距您 '+item.distanceKm.toFixed(1)+'km':'';
  const listingLocation=[item?.district||item?.locationText,distanceText].filter(Boolean).join(' · ');
  const listingFootnote=[listingLocation,publicationTime].filter(Boolean).join(' · ');
  this.setData({placeholderIcon:'/assets/icons/type-'+name+'-'+(iconPalettes[iconPalette]?iconPalette:'prism')+'.png',cover,coverFailed:sameCover&&!!this.data.coverFailed,distanceText,listingLocation,listingFootnote,listingCategory,listingTags,salary,publicationTime});
 }},
 methods:{open(){this.triggerEvent('open',{id:this.data.item.id});},favorite(){this.triggerEvent('favorite',{id:this.data.item.id});},imageError(e){if(e.currentTarget.dataset.cover===this.data.cover)this.setData({coverFailed:true});},preview(){
  const images=this.data.item.images||[];
  const urls=images.length?images:[this.data.cover].filter(Boolean);
  if(urls.length)wx.previewImage({current:urls[0],urls});
 }}
});

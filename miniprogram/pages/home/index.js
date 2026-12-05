const pageLayout=require('../../utils/page-layout');
const nav = require('../../utils/navigation');
const api = require('../../utils/api');
const shortcuts = require('../../utils/shortcuts');
const cache = require('../../utils/public-cache');
const present = require('../../utils/presentation');
const {feedUrl} = require('../../utils/feed-query');
const geo = require('../../utils/geo-context');

Page({
 onReady(){pageLayout.measure(this);},
 onResize(){pageLayout.measure(this);},
 headerMeasured(e){pageLayout.header(this,e);},
 onPageScroll(e){pageLayout.scroll(this,e);},

  data: {
    brandName:'青方睐村美美',brandLogo:'/assets/brand-butterfly-transparent.png',layoutStyle:'',pageCompact:false,region:'选择城市', areas:[], quickItems:[], quickPages:[], quickPage:0,
    loading:true, error:'', platformNotice:'', news:[], banners:[], bannerIndex:0, feed:[], featured:[],
    dockPanel:'', recentMerchants:[], merchantLoading:false, merchantStatus:'',
    feedTab:'recommended', failedGuidePhotos:{},
    feedTabs:[{id:'recommended',label:'精选推荐'},{id:'latest',label:'最新发布'},{id:'nearby',label:'附近信息'},{id:'merchant',label:'本地商家'}],
    guides:[
      {id:'nearby', title:'发现襄阳', summary:'本地生活 · 一站式信息平台', action:'去发现', photo:'/assets/home-banners/xiangyang-night.jpg'},
      {id:'service', title:'先了解服务，再选择时间', summary:'查看服务说明，提交预约申请', action:'了解服务', photo:'/assets/home-banners/xiangyang-city-wall.jpg'},
      {id:'share', title:'让有用的信息被看见', summary:'免费发布，审核通过后公开展示', action:'去发布', photo:'/assets/home-banners/xiangyang-han-river.jpg'}
    ]
  },
  onShow() {require('../../utils/visit-tracking').record('pages/home/index');
    this.visible = true;
    if(api.online())api.request('GET','/api/v1/brand').then(brand=>{
     if(this.visible&&brand.name)this.setData({brandName:brand.name,brandLogo:brand.customLogo?api.brandLogo(brand.revision):'/assets/brand-butterfly-transparent.png'});
    }).catch(()=>{});
    pageLayout.show(this,{tabBar:true,threshold:8,dock:'.feed-tabs'});
    require('../../utils/theme').apply(this);
    const list = shortcuts.items(shortcuts.load().slice(0,shortcuts.max));
    const city = geo.current();
    this.setData({
      quickItems:list, quickPages:shortcuts.pages(list), quickPage:0, region:city.label,dockPanel:''
    });
    return this.load();
  },
  changeQuickPage(event) {
    const current = Number(event.detail.current);
    if (Number.isInteger(current) && current >= 0 && current < this.data.quickPages.length) this.setData({quickPage:current});
  },
  onPullDownRefresh() { return this.load().finally(() => wx.stopPullDownRefresh()); },
  onHide() {
    pageLayout.hide(this);this.visible = false;
    this.version = (this.version || 0) + 1;
    clearTimeout(this.refreshTimer);
  },
  onUnload() { this.onHide(); },
  context() {
    const city = geo.current();
    const context = [city.cityCode, wx.getStorageSync('city_life_user_id'), api.hasSession(), !!wx.getStorageSync('city_life_acceptance_mode'), this.data.feedTab];
    if (this.data.feedTab==='nearby') context.push(city.districtCode);
    return JSON.stringify(context);
  },
  bannerState(banners) {
    const currentItems = this.data.banners.length ? this.data.banners : this.data.guides;
    const incomingItems = banners.length ? banners : this.data.guides;
    const activeId = currentItems[this.data.bannerIndex]?.id;
    const nextIndex = Math.max(0, incomingItems.findIndex(item => item.id === activeId));
    return nextIndex === this.data.bannerIndex ? {banners} : {banners, bannerIndex:nextIndex};
  },
  async load() {
    const version = this.version = (this.version || 0) + 1;
    const context = this.context();
    const city = geo.current();
    const tab = this.data.feedTab;
    const needsCity = tab==='nearby' && !city.cityCode;
    clearTimeout(this.refreshTimer);
    const stored = cache.read('home:' + context, wx) || {};
    const savedFeed = cache.read('home-feed:' + context, wx);
    const sameContext = context === this.contentContext;
    this.contentContext = context;
    const valid = item => item && item.id && Date.parse(item.endsAt) > Date.now() && (!item.startsAt || Date.parse(item.startsAt) <= Date.now());
    const bannersFrom = items => (Array.isArray(items) ? items : []).filter(valid).map(item => ({...item, cover:item.imageId ? present.media('/api/v1/media/' + item.imageId) : ''}));
    const newsFrom = items => (Array.isArray(items) ? items : []).filter(valid).map(item => ({...item, dateText:Number.isFinite(Date.parse(item.createdAt || item.startsAt)) ? new Date(Date.parse(item.createdAt || item.startsAt) + 8*3600e3).toISOString().slice(0,10) : ''}));
    const cachedHome = sameContext ? this.data : stored;
    this.setData({
      loading:true, error:'', cached:false,
      ...this.bannerState(bannersFrom(cachedHome.banners)), news:newsFrom(cachedHome.news),
      ...(!sameContext ? {feed:(Array.isArray(savedFeed?.items) ? savedFeed.items : []).map(item => ({...present.item(item),isSaved:false,favoriteKnown:!api.hasSession()})), featured:[]} : {}),
      nearbyNeedsCity:needsCity
    });
    const results = await Promise.allSettled([
      api.request('GET','/api/v1/config'),
      api.request('GET','/api/v1/home?cityCode=' + encodeURIComponent(city.cityCode || '')),
      needsCity ? Promise.resolve({items:[]}) : api.request('GET',feedUrl({
        cityCode:city.cityCode || '', districtCode:tab==='nearby' ? city.districtCode : '',
        sort:tab==='merchant' || tab==='nearby' ? 'recommended' : tab,
        channel:tab==='merchant' ? 'merchant' : '', pageSize:6
      }))
    ]);
    if (version !== this.version || context !== this.context()) return;
    const home = results[1].status === 'fulfilled' ? results[1].value : {banners:this.data.banners, news:this.data.news};
    const banners = bannersFrom(home.banners);
    const news = newsFrom(home.news);
    const feedResponse = results[2];
    const feed = (feedResponse.status === 'fulfilled' ? (feedResponse.value.items || []).map(item => {
      const previous = sameContext && this.data.featured.find(record => record.id === item.id);
      return {...present.item(item), isSaved:previous?.isSaved || false, favoriteKnown:previous?.favoriteKnown ?? !api.hasSession()};
    }) : this.data.feed).filter(item => !item.expiresAt || Date.parse(item.expiresAt) > Date.now());
    if (results[1].status === 'fulfilled') cache.write('home:' + context, {banners:home.banners || [], news:home.news || []}, wx);
    if (feedResponse.status === 'fulfilled') cache.write('home-feed:' + context, {items:feedResponse.value.items || []}, wx);
    this.setData({
      platformNotice:results[0].status === 'fulfilled' ? results[0].value.platform?.homeNotice || '' : '',
      areas:results[0].status === 'fulfilled' ? results[0].value.areas || [] : [],
      region:city.label, ...this.bannerState(banners), news, feed, featured:feed, loading:false,
      cached:results.some(result => result.status === 'rejected') && !!(banners.length || news.length || feed.length),
      error:[...new Set(results.filter(result => result.status === 'rejected').map(result => result.reason.message || '首页暂未更新'))].join('；')
    });
    if (api.hasSession()) this.hydrateSaved(feed, version, context);
    if (this.visible && typeof setTimeout === 'function') {
      const next = Math.min(60000, ...[...banners,...news].map(item => Math.max(1000,Date.parse(item.endsAt) - Date.now())));
      this.refreshTimer = setTimeout(() => { if (this.visible) this.load(); },next);
    }
  },
  changeBanner(event) {
    const index = Number(event.detail.current);
    const length = this.data.banners.length || this.data.guides.length;
    if (Number.isInteger(index) && index >= 0 && index < length && index !== this.data.bannerIndex) {
      this.setData({bannerIndex:index});
    }
  },
  guideImageError(event) {
    const id = event.currentTarget.dataset.id;
    this.setData({failedGuidePhotos:{...this.data.failedGuidePhotos,[id]:true}});
  },
  changeFeed(event) {
    const id = event.currentTarget.dataset.id;
    if (!this.data.feedTabs.some(item => item.id === id) || id === this.data.feedTab) return;
    this.setData({feedTab:id});
    return this.load();
  },
  openMerchant() { wx.navigateTo({url:'/pages/merchant/index'}); },
  toggleDock(e) {
    const panel=e.currentTarget.dataset.panel;
    if(!['news','merchant'].includes(panel))return;
    const dockPanel=panel===this.data.dockPanel?'':panel;
    this.setData({dockPanel});
    if(dockPanel==='merchant')return this.loadRecentMerchants();
  },
  async loadRecentMerchants() {
    const cityCode=geo.current().cityCode;
    if(!cityCode){this.setData({recentMerchants:[],merchantLoading:false,merchantStatus:'选择城市后可查看近期入驻商家'});return;}
    const saved=this.recentMerchantCache;
    if(saved?.cityCode===cityCode&&saved.until>Date.now()){
      this.setData({recentMerchants:saved.items,merchantLoading:false,merchantStatus:''});
      return;
    }
    const attempt=this.merchantRequest=(this.merchantRequest||0)+1;
    const current=()=>this.visible&&attempt===this.merchantRequest&&cityCode===geo.current().cityCode;
    this.setData({recentMerchants:[],merchantLoading:true,merchantStatus:''});
    try{
      const response=await api.request('GET',feedUrl({type:'merchant',cityCode,sort:'latest',days:30,pageSize:6}));
      if(!current())return;
      const items=(response.items||[]).filter(item=>item.kind==='merchant').map(({id,title})=>({id,title}));
      this.recentMerchantCache={cityCode,items,until:Date.now()+60000};
      this.setData({recentMerchants:items,merchantLoading:false});
    }catch{
      if(current())this.setData({merchantLoading:false,merchantStatus:'暂时无法读取入驻消息，收起后可重试'});
    }
  },
  bannerImageError(event) {
    const id = event.currentTarget.dataset.id;
    this.setData({banners:this.data.banners.map(item => item.id === id ? {...item, cover:''} : item)});
  },
  async openBanner(event) {
    const context = this.context();
    if (this.opening) return;
    this.opening = true;
    try {
      const {item} = await api.request('GET','/api/v1/home/content/' + encodeURIComponent(event.currentTarget.dataset.id));
      if (context !== this.context() || !this.visible) return;
      if (item.targetId) nav.detail(item.targetId);
    } catch (error) {
      api.showError(error);
      this.load();
    } finally { this.opening = false; }
  },
  openFeatured(event) { nav.detail(event.detail?.id || event.currentTarget.dataset.id); },
  async hydrateSaved(items, version, context, includePending = false) {
    const ids = items.map(item => item.id);
    if (!ids.length) return true;
    this.savedVersions = this.savedVersions || {};
    const tickets = Object.fromEntries(ids.map(id => [id, this.savedVersions[id] || 0]));
    try {
      const result = await api.request('GET', '/api/v1/me/saved-state?ids=' + ids.map(encodeURIComponent).join(','), null, true);
      if (!this.visible || version !== this.version || context !== this.context() || !Array.isArray(result.savedIds)) return false;
      const saved = new Set(result.savedIds);
      const featured = this.data.featured.map(item => {
        if (!ids.includes(item.id) || (!includePending && this.favoritePending?.has(item.id)) || (this.savedVersions[item.id] || 0) !== tickets[item.id]) return item;
        return {...item, isSaved:saved.has(item.id), favoriteKnown:true};
      });
      this.setData({featured, feed:featured});
      return true;
    } catch { return false; }
  },
  async toggleSaved(event) {
    const id = event.detail.id;
    if (!this.visible || !this.data.featured.some(item => item.id === id) || this.favoritePending?.has(id)) return;
    const beforeLogin = this.context();
    const hadSession = api.hasSession();
    this.favoritePending = this.favoritePending || new Set();
    this.favoritePending.add(id);
    let context = beforeLogin;
    let mutating = false;
    try {
      if (!hadSession) await api.login();
      if (!this.visible || (hadSession && beforeLogin !== this.context())) return;
      context = this.context();
      // Reload public content in the newly authenticated account scope.
      if (!hadSession) await this.load();
      if (context !== this.context()) return;
      let item = this.data.featured.find(record => record.id === id);
      if (!item) return;
      if (item.favoriteKnown === false) {
        const hydrated = await this.hydrateSaved([item], this.version, context, true);
        if (!hydrated) throw Error('收藏状态暂未核对，请重试。');
        item = this.data.featured.find(record => record.id === id);
      }
      if (!this.visible || context !== this.context() || !item) return;
      this.savedVersions = this.savedVersions || {};
      this.savedVersions[id] = (this.savedVersions[id] || 0) + 1;
      mutating = true;
      const result = await api.request(item.isSaved ? 'DELETE' : 'PUT', '/api/v1/items/' + encodeURIComponent(id) + '/saved', {}, true);
      if (!this.visible || context !== this.context()) return;
      const featured = this.data.featured.map(record => record.id === id ? {...record,isSaved:result.saved,favoriteKnown:true} : record);
      this.setData({featured, feed:featured});
      wx.showToast({title:result.saved ? '已收藏' : '已取消收藏',icon:'none'});
    } catch (error) {
      if (!this.visible || context !== this.context()) return;
      if (mutating) {
        const featured = this.data.featured.map(item => item.id === id ? {...item,favoriteKnown:false} : item);
        this.setData({featured,feed:featured});
      }
      api.showError(error);
    } finally {
      if (mutating) this.savedVersions[id]++;
      this.favoritePending.delete(id);
    }
  },
  openNews(event) { wx.navigateTo({url:'/pages/information/index?id=' + encodeURIComponent(event.currentTarget.dataset.id)}); },
  moreNews() { wx.navigateTo({url:'/pages/information/index?cityCode=' + encodeURIComponent(geo.current().cityCode || '')}); },
  showArea() { wx.navigateTo({url:'/pages/regions/index'}); },
  goSearch() { nav.search(); },
  goDiscover() { nav.discover('all'); },
  openGuide(event) {
    const id = event.currentTarget.dataset.id;
    if (!['nearby','service','share'].includes(id)) return;
    if (id === 'share') wx.switchTab({url:'/pages/publish/index'});
    else nav.discover(id === 'service' ? 'service' : 'all');
  },
  editShortcuts() { nav.categories(true); },
  openQuick(event) {
    const id = event.currentTarget.dataset.id;
    if (id === 'more') { nav.categories(); return; }
    if (this.data.quickItems.some(item => item.id === id && !item.empty)) nav.discoverIndustry(id);
  }
});

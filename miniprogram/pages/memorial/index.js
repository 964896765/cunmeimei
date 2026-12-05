const api = require("../../utils/api");
const flow = require("../../utils/workflow-client");
const policy = require("../../utils/memorial-policy");
const memorialApi = "/api/v1/memorial";
const participationModes = {
  shared: { path: "/me/shared", title: "受邀纪念馆" },
  comments: { path: "/me/comments", title: "我的纪念馆留言" },
};
const commentStates = { pending: "待审核", approved: "已通过", rejected: "未通过", removed: "已撤下" };
const blank = () => ({
  name: "",
  birthDate: "",
  deathDate: "",
  biography: "",
  memories: "",
  portraitImageId: null,
});
Page({
  workflowNamespace: "memorial",
  data: {
    mode: "loading",
    pageTitle: "时光纪念馆",
    loading: true,
    busy: false,
    error: "",
    publicEnabled: false,
    participationEnabled: false,
    memberDetail: false,
    memberOpen: false,
    memberItems: [],
    inviteItems: [],
    inviteToken: "",
    sharedToken: "",
    comments: [],
    commentBody: "",
    commentStatus: "",
    commentError: "",
    commentsLoading: false,
    commentPage: 1,
    commentHasMore: false,
    today: new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10),
    privateLocked: false,
    form: blank(),
    hall: null,
    items: [],
    reports: [],
    portrait: "",
    proofId: "",
    proofReady: false,
    relationship: "",
    statement: "",
    agreed: false,
    publicRequested: false,
    blessings: policy.blessings,
    query: "",
    page: 1,
    hasMore: false,
    pending: null,
    reportOpen: false,
    reportKinds: [
      "冒用身份或虚假纪念",
      "涉及隐私侵权",
      "近亲属相关权利请求",
      "其他事项",
    ],
    reportIndex: 0,
    reportReason: "",
    tributeFeedback: "",
  },
  onLoad(options) {
    this.options = options || {};
    if (!this.options.mode && !this.options.id && !this.options.own) {
      this.setData({ mode: "portal" });
    }
  },
  onShow() {require('../../utils/visit-tracking').record('pages/memorial/index');
    this.disposed = false;
    this.version = (this.version || 0) + 1;
    require("../../utils/theme").apply(this);
    const uid = flow.owner();
    if (this.owner && this.owner !== uid) {
      this.formLoaded = false;
      this.options = {};
      this.setData({
        hall: null,
        items: [],
        reports: [],
        form: blank(),
        portrait: "",
        proofId: "",
        proofReady: false,
        statement: "",
        relationship: "",
        agreed: false,
        publicRequested: false,
        memberDetail: false,
        memberOpen: false,
        memberItems: [],
        inviteItems: [],
        inviteToken: "",
        sharedToken: "",
        comments: [],
        commentBody: "",
        commentStatus: "",
        mode: "portal",
      });
    }
    this.owner = uid;
    if (this.formLoaded && this.data.mode === "form") return this.loadPolicy();
    return this.load();
  },
  onAuthResumed() {
    this.formLoaded = false;
    return this.load();
  },
  onHide() {
    this.version = (this.version || 0) + 1;
  },
  onUnload() {
    this.disposed = true;
    this.version = (this.version || 0) + 1;
  },
  onPullDownRefresh() {
    return this.load().finally(() => wx.stopPullDownRefresh());
  },
  async load() {
    const version = this.version;
    this.setData({ loading: true, error: "", commentsLoading: false, pending: flow.pending(this) });
    if (this.options.sharedId) this.setData({ hall: null, comments: [] });
    try {
      const config = await api.request("GET", "/api/v1/config");
      if (this.disposed || version !== this.version) return;
      const participationEnabled = config.features?.memorialParticipation === true;
      this.setData({ publicEnabled: config.features?.memorialPublic === true, participationEnabled });
      const participation = participationModes[this.options.mode];
      if (this.options.sharedId || participation) {
        if (!participationEnabled) throw Error("此功能尚未开放");
        if (!api.hasSession()) {
          this.setData({ privateLocked: true });
          await api.login();
          return;
        }
        const uid = flow.owner();
        if (participation) {
          const record = this.options.mode === "comments" && this.options.commentId;
          const list = await api.request("GET", memorialApi + participation.path + (record ? "/" + encodeURIComponent(record) : ""), null, true, uid);
          if (flow.alive(this, uid, version)) this.setData({
            mode: this.options.mode, pageTitle: participation.title, items: this.formatParticipation(record ? [list.item] : list.items),
            page: 1, hasMore: !record && list.hasMore, privateLocked: false
          });
          return;
        }
        const result = await api.request("GET", memorialApi + "/me/shared/" + encodeURIComponent(this.options.sharedId), null, true, uid);
        if (!flow.alive(this, uid, version)) return;
        this.setData({ mode: "detail", pageTitle: "受邀纪念馆", hall: result.hall, memberDetail: true, portrait: "", reportOpen: false, privateLocked: false });
        await this.loadComments();
        return;
      }
      if (this.options.id) {
        const result = await api.request(
          "GET",
          "/api/v1/memorial/halls/" + encodeURIComponent(this.options.id),
        );
        if (this.disposed || version !== this.version) return;
        this.setData({
          mode: "detail",
          pageTitle: "追思纪念",
          hall: result.hall,
          portrait: require("../../utils/presentation").media(
            result.hall.portraitUrl,
          ),
          reportOpen: false,
          memberDetail: false,
          tributeFeedback: "",
        });
        if (participationEnabled) await this.loadComments();
        return;
      }
      if (
        this.options.own ||
        ["create", "manage", "memories"].includes(this.options.mode)
      ) {
        if (!api.hasSession()) {
          this.setData({ privateLocked: true });
          await api.login();
          return;
        }
        this.owner = flow.owner();
        this.setData({ privateLocked: false });
        if (this.options.own) {
          const result = await api.request(
            "GET",
            "/api/v1/memorial/me/halls/" + encodeURIComponent(this.options.own),
            null,
            true,
            this.owner,
          );
          if (!flow.alive(this, this.owner, version)) return;
          const hall = result.hall;
          this.setData({
            mode: "form",
            pageTitle: "纪念馆管理",
            hall,
            form: { ...blank(), ...hall.payload },
            portrait: "",
            proofId: hall.authorization?.proofId || "",
            proofReady: !!hall.authorization?.proofId,
            relationship: hall.authorization?.relationship || "",
            statement: hall.authorization?.statement || "",
            agreed: false,
            publicRequested: !!hall.requested_public,
            statusText: policy.statusLabel(hall),
          });
          this.formLoaded = true;
          this.clean = JSON.stringify(this.data.form);
          await this.loadPolicy();
          if (hall.portrait_image_id) {
            const portrait = await api.privateImage(hall.portrait_image_id);
            if (flow.alive(this, this.owner, version))
              this.setData({ portrait });
          }
        } else if (this.options.mode === "create") {
          if (!this.formLoaded) {
            this.setData({
              mode: "form",
              pageTitle: "创建纪念馆",
              form: blank(),
              hall: null,
              portrait: "",
              proofId: "",
              proofReady: false,
              relationship: "",
              statement: "",
              agreed: false,
              publicRequested: false,
              clientKey: "memorial_" + flow.ticket(),
              statusText: "草稿",
            });
            this.formLoaded = true;
            this.clean = JSON.stringify(this.data.form);
          }
        } else {
          const memories = this.options.mode === "memories";
          const [list, reports] = await Promise.all([
            api.request(
              "GET",
              "/api/v1/memorial/me/halls",
              null,
              true,
              this.owner,
            ),
            memories ? { items: [] } : api.request(
              "GET",
              "/api/v1/memorial/me/reports",
              null,
              true,
              this.owner,
            ),
          ]);
          if (flow.alive(this, this.owner, version))
            this.setData({
              mode: memories ? "memories" : "manage",
              pageTitle: memories ? "时光回忆" : "我的纪念馆",
              items: list.items.filter((item) => !memories || item.status !== "deleted").map((item) => ({
                ...item,
                name: item.payload?.name || "未命名纪念馆",
                statusText: policy.statusLabel(item),
              })),
              reports: reports.items,
              hasMore: list.hasMore,
              page: 1,
            });
        }
        return;
      }
      if (this.options.mode === "browse") {
        const result = await api.request(
          "GET",
          "/api/v1/memorial/halls?q=" + encodeURIComponent(this.data.query),
        );
        if (!this.disposed && version === this.version)
          this.setData({
            mode: "browse",
            pageTitle: "寻找纪念馆",
            items: result.items,
            hasMore: result.hasMore,
            page: 1,
          });
        return;
      }
      this.setData({ mode: "portal", pageTitle: "时光纪念馆" });
    } catch (error) {
      if (!this.disposed && version === this.version)
        this.setData({ error: error.message });
    } finally {
      if (!this.disposed && version === this.version)
        this.setData({ loading: false });
    }
  },
  async more() {
    if (
      this.data.loading ||
      !this.data.hasMore ||
      !["browse", "manage", "memories", "shared", "comments"].includes(this.data.mode)
    )
      return;
    const version = this.version,
      uid = flow.owner(),
      page = this.data.page + 1;
    this.setData({ loading: true });
    try {
      const participation = participationModes[this.data.mode];
      if (participation) {
        const result = await api.request("GET",memorialApi + participation.path + "?page=" + page,null,true,uid);
        if (flow.alive(this,uid,version)) this.setData({items:[...this.data.items,...this.formatParticipation(result.items)],page,hasMore:result.hasMore});
        return;
      }
      const result = await api.request(
        "GET",
        this.data.mode === "browse"
          ? "/api/v1/memorial/halls?q=" +
              encodeURIComponent(this.data.query) +
              "&page=" +
              page
          : "/api/v1/memorial/me/halls?page=" + page,
        null,
        this.data.mode !== "browse",
        uid || undefined,
      );
      if (!this.disposed && version === this.version && uid === flow.owner())
        this.setData({
          items: [
            ...this.data.items,
            ...result.items.filter((item) => this.data.mode !== "memories" || item.status !== "deleted").map((item) => ({
              ...item,
              name: item.name || item.payload?.name || "未命名纪念馆",
              statusText: policy.statusLabel(item),
            })),
          ],
          page,
          hasMore: result.hasMore,
        });
    } catch (error) {
      if (!this.disposed) this.setData({ error: error.message });
    } finally {
      if (!this.disposed) this.setData({ loading: false });
    }
  },
  async signin() {
    try {
      await api.login();
      this.setData({ privateLocked: false });
      return this.load();
    } catch (error) {
      this.setData({ error: error.message });
    }
  },
  formatParticipation(items) {
    return items.map(item => ({ ...item, commentStatusText: commentStates[item.status] || "" }));
  },
  openShared() {
    wx.navigateTo({url:"/pages/memorial/index?mode=shared"});
  },
  openSharedHall(event) {
    wx.navigateTo({url:"/pages/memorial/index?sharedId="+encodeURIComponent(event.currentTarget.dataset.id)});
  },
  openOwnComments() {
    wx.navigateTo({url:"/pages/memorial/index?mode=comments"});
  },
  async withParticipation(action) {
    if (this.data.busy) return;
    this.setData({busy:true});
    try {
      return await action();
    } catch (error) {
      if (!this.disposed) api.showError(error);
    } finally {
      if (!this.disposed) this.setData({busy:false});
    }
  },
  acceptInvite() {
    return this.withParticipation(async()=>{
      const uid=flow.owner(),version=this.version;
      const token=this.data.sharedToken.trim();
      if (!token) throw Error("请输入邀请凭证");
      const {hallId}=await api.request("POST",memorialApi+"/me/invitations/accept",{token},true,uid);
      if(!flow.alive(this,uid,version))return;
      this.setData({sharedToken:""});
      wx.navigateTo({url:"/pages/memorial/index?sharedId="+encodeURIComponent(hallId)});
    });
  },
  memberPath() {
    return memorialApi+"/me/halls/"+encodeURIComponent(this.data.hall.id);
  },
  async loadMembers() {
    const uid=flow.owner(),version=this.version,id=this.data.hall.id;
    const data=await api.request("GET",this.memberPath()+"/members",null,true,uid);
    if(flow.alive(this,uid,version)&&this.data.hall?.id===id)
      this.setData({memberItems:data.members.map(item=>({...item,shortId:item.id.slice(-8)})),inviteItems:data.invites});
  },
  toggleMembers() {
    if (this.data.memberOpen) {
      this.setData({memberOpen:false,inviteToken:""});
      return;
    }
    return this.withParticipation(async()=>{
      const version=this.version;
      await this.loadMembers();
      if(!this.disposed&&this.version===version)this.setData({memberOpen:true});
    });
  },
  createInvite() {
    return this.withParticipation(async()=>{
      const uid=flow.owner(),version=this.version;
      const allowed=await flow.confirm("成员可在授权有效期间阅读已审核的生平文字和成员留言。请确认已有权向受邀亲友分享这些资料。");
      if(!allowed||!flow.alive(this,uid,version))return;
      const {token}=await api.request("POST",this.memberPath()+"/members",{},true,uid);
      if(!flow.alive(this,uid,version))return;
      this.setData({inviteToken:token});
      await this.loadMembers();
    });
  },
  copyInvite() {
    if(this.data.inviteToken)wx.setClipboardData({data:this.data.inviteToken});
  },
  revokeAccess(event) {
    const {id,type}=event.currentTarget.dataset;
    return this.withParticipation(async()=>{
      const uid=flow.owner(),version=this.version;
      const answer=await new Promise(resolve=>wx.showModal({title:"撤销访问",content:"撤销后，此成员或邀请凭证将无法访问纪念馆。",success:resolve,fail:()=>resolve({confirm:false})}));
      if(!answer.confirm||!flow.alive(this,uid,version))return;
      await api.request("DELETE",this.memberPath()+"/"+type+"/"+encodeURIComponent(id),null,true,uid);
      if(!flow.alive(this,uid,version))return;
      this.setData({inviteToken:""});
      await this.loadMembers();
    });
  },
  commentPath() {
    return memorialApi+(this.data.memberDetail?"/me/shared/":"/halls/")+encodeURIComponent(this.data.hall.id)+"/comments";
  },
  async loadComments(event) {
    if(!this.data.hall||this.data.commentsLoading)return;
    const more=event?.currentTarget?.dataset?.more;
    const page=more?this.data.commentPage+1:1,version=this.version,uid=flow.owner(),id=this.data.hall.id;
    const current=()=>!this.disposed&&this.version===version&&flow.owner()===uid&&this.data.hall?.id===id;
    this.setData({commentsLoading:true,commentError:""});
    try{
      const result=await api.request("GET",this.commentPath()+"?page="+page,null,this.data.memberDetail,uid);
      if(current())
        this.setData({comments:[...(more?this.data.comments:[]),...result.items],commentPage:page,commentHasMore:result.hasMore});
    }catch(error){
      if(current())this.setData({commentError:error.message,comments:more?this.data.comments:[]});
    }finally{
      if(current())this.setData({commentsLoading:false});
    }
  },
  submitComment() {
    return this.withParticipation(async()=>{
      const body=this.data.commentBody.trim();
      if(body.length<2)throw Error("请至少填写两个字");
      if(!api.hasSession()){
        await api.login();
        return;
      }
      const uid=flow.owner(),version=this.version;
      const path=this.commentPath(),saved=this.commentRequest;
      const clientKey=saved?.body===body&&saved.path===path&&saved.uid===uid?saved.clientKey:"memorial_comment_"+flow.ticket();
      this.commentRequest={body,path,uid,clientKey};
      await api.request("POST",path,{body,clientKey},true,uid);
      if(!flow.alive(this,uid,version))return;
      this.commentRequest=null;
      this.setData({commentBody:"",commentStatus:"留言已提交，审核结果可在我的留言查看。"});
    });
  },
  openCreate() {
    wx.navigateTo({ url: "/pages/memorial/index?mode=create" });
  },
  openManage() {
    wx.navigateTo({ url: "/pages/memorial/index?mode=manage" });
  },
  openBrowse() {
    wx.navigateTo({ url: "/pages/memorial/index?mode=browse" });
  },
  openMemories() {
    wx.navigateTo({ url: "/pages/memorial/index?mode=memories" });
  },
  openOwn(event) {
    wx.navigateTo({
      url: "/pages/memorial/index?own=" + event.currentTarget.dataset.id,
    });
  },
  openHall(event) {
    wx.navigateTo({
      url: "/pages/memorial/index?id=" + event.currentTarget.dataset.id,
    });
  },
  input(event) {
    if (this.data.busy) return;
    const key = event.currentTarget.dataset.key;
    if (
      ["name", "birthDate", "deathDate", "biography", "memories"].includes(key)
    ) {
      this.setData({ ["form." + key]: event.detail.value, agreed: false });
      this.dirtyChanged();
    } else if (
      ["relationship", "statement", "query", "reportReason", "sharedToken", "commentBody"].includes(key)
    )
      this.setData({ [key]: event.detail.value });
  },
  dirtyChanged() {
    this.setData({ agreed: false });
    if (JSON.stringify(this.data.form) !== this.clean)
      wx.enableAlertBeforeUnload?.({
        message: "纪念资料尚未保存，请先保存草稿。",
      });
    else wx.disableAlertBeforeUnload?.();
  },
  async choosePortrait() {
    if (this.data.busy) return;
    try {
      await api.login();
      const uid = flow.owner(),
        version = this.version;
      const selection = await new Promise((resolve, reject) =>
        require("../../utils/image-picker").chooseImages({
          count: 1,
          success: resolve,
          fail: reject,
        }),
      );
      if (!flow.alive(this, uid, version)) return;
      this.setData({ busy: true });
      const file = selection.tempFiles?.[0];
      if (!file) return;
      const image = await api.uploadImage(
        file.tempFilePath,
        uid + ":" + wx.getStorageSync("city_life_v2_auth_token"),
      );
      if (flow.alive(this, uid, version)) {
        this.setData({
          "form.portraitImageId": image.id,
          portrait: file.tempFilePath,
        });
        this.dirtyChanged();
      }
    } catch (error) {
      api.showError(error);
    } finally {
      if (!this.disposed) this.setData({ busy: false });
    }
  },
  removePortrait() {
    if (!this.data.busy) {
      this.setData({ "form.portraitImageId": null, portrait: "" });
      this.dirtyChanged();
    }
  },
  async write(method, url, input) {
    try {
      const result = await flow.write(this, method, url, input);
      if (!result.live) return null;
      return result.result;
    } catch (error) {
      if (!this.disposed) {
        if (error.code === "MEMORIAL_CONSENT_REQUIRED") {
          this.setData({ agreed: false, noticeVersion: "" });
          await this.loadPolicy();
        }
        this.setData({ error: error.message, pending: flow.pending(this) });
      }
      return null;
    }
  },
  async saveDraft() {
    if (this.data.busy) return false;
    const hall = this.data.hall;
    const result = await this.write(
      hall ? "PUT" : "POST",
      "/api/v1/memorial/halls" + (hall ? "/" + hall.id : ""),
      {
        clientKey: hall?.client_key || this.data.clientKey,
        payload: this.data.form,
        ...(hall ? { revision: hall.revision } : {}),
      },
    );
    if (!result?.hall) return false;
    this.options = { own: result.hall.id };
    this.setData({
      hall: result.hall,
      statusText: policy.statusLabel(result.hall),
    });
    this.clean = JSON.stringify(this.data.form);
    wx.disableAlertBeforeUnload?.();
    this.formLoaded = false;
    await this.load();
    wx.showToast({ title: "草稿已保存", icon: "success" });
    return true;
  },
  async uploadProof() {
    if (this.data.busy) return;
    if (!this.data.hall || JSON.stringify(this.data.form) !== this.clean) {
      this.setData({ error: "请先保存当前纪念资料，再提交授权材料。" });
      return;
    }
    try {
      const uid = flow.owner(),
        version = this.version,
        selection = await new Promise((resolve, reject) =>
          require("../../utils/image-picker").chooseImages({
            count: 1,
            success: resolve,
            fail: reject,
          }),
        );
      if (!flow.alive(this, uid, version)) return;
      this.setData({ busy: true, error: "" });
      const file = selection.tempFiles?.[0];
      if (!file) return;
      const proof = await api.uploadMemorialProof(
        this.data.hall.id,
        file.tempFilePath,
      );
      if (flow.alive(this, uid, version))
        this.setData({ proofId: proof.id, proofReady: true });
    } catch (error) {
      api.showError(error);
    } finally {
      if (!this.disposed) this.setData({ busy: false });
    }
  },
  async viewProof() {
    try {
      if (!this.data.proofId) return;
      const file = await api.privateMemorialProof(this.data.proofId);
      wx.previewImage({ urls: [file] });
    } catch (error) {
      api.showError(error);
    }
  },
  async authorize() {
    if (!this.data.hall || this.data.busy) return;
    if (JSON.stringify(this.data.form) !== this.clean) {
      this.setData({ error: "请先保存资料修改，再提交授权核验。" });
      return;
    }
    const result = await this.write(
      "POST",
      "/api/v1/memorial/halls/" + this.data.hall.id + "/authorization",
      {
        revision: this.data.hall.revision,
        relationship: this.data.relationship,
        statement: this.data.statement,
        proofId: this.data.proofId,
      },
    );
    if (result) {
      this.formLoaded = false;
      await this.load();
    }
  },
  async loadPolicy() {
    const version=this.version;
    try {
      const document=await api.request("GET","/api/v1/memorial/policy");
      if (!this.disposed && version === this.version && document.version !== this.data.noticeVersion)
        this.setData({noticeVersion:document.version,agreed:false,policyError:""});
      else if(!this.disposed && version === this.version)this.setData({policyError:""});
    } catch(error) {
      if (!this.disposed && version === this.version)
        this.setData({noticeVersion:"",agreed:false,policyError:error.message});
    }
  },
  consentChanged(event) {
    this.setData({ agreed: event.detail.value.includes("agree") });
  },
  publicChanged(event) {
    this.setData({ publicRequested: !!event.detail.value, agreed: false });
  },
  readPolicy() {
    wx.navigateTo({ url: "/pages/legal/index?kind=memorial" });
  },
  async submit() {
    const hall = this.data.hall;
    if (!hall || this.data.busy) return;
    if (!this.data.noticeVersion || !this.data.agreed || JSON.stringify(this.data.form) !== this.clean) {
      this.setData({ error: "请先保存资料，并确认授权及本次公开范围。" });
      return;
    }
    const result = await this.write(
      "POST",
      "/api/v1/memorial/halls/" + hall.id + "/submit",
      {
        revision: hall.revision,
        consent: {
          accepted: true,
          version: this.data.noticeVersion,
          publicRequested: this.data.publicRequested,
        },
      },
    );
    if (result) {
      this.formLoaded = false;
      await this.load();
      wx.showToast({ title: "已提交审核", icon: "none" });
    }
  },
  async ownerAction(event) {
    const action = event.currentTarget.dataset.action,
      hall = this.data.hall;
    if (!hall || this.data.busy) return;
    if (
      !(await flow.confirm(
        action === "delete"
          ? "确认删除本纪念馆？公开页面和照片访问会停止，必要审核及核验记录按规则处理。"
          : "确认隐藏本纪念馆？隐藏后停止公开查询和照片访问。",
      ))
    )
      return;
    const result = await this.write(
      "POST",
      "/api/v1/memorial/halls/" + hall.id + "/action",
      { revision: hall.revision, action },
    );
    if (result) {
      this.formLoaded = false;
      this.options =
        action === "delete" ? { mode: "manage" } : { own: hall.id };
      await this.load();
    }
  },
  async tribute(event) {
    if (this.data.busy) return;
    const kind = event.currentTarget.dataset.kind,
      blessingCode = event.currentTarget.dataset.code;
    const result = await this.write(
      "POST",
      "/api/v1/memorial/halls/" + this.data.hall.id + "/tributes",
      { kind, ...(blessingCode ? { blessingCode } : {}) },
    );
    if (result)
      this.setData({
        tributeFeedback: result.alreadySent
          ? "今天的这份心意已经寄达。"
          : "心意已寄达，思念长存。",
      });
  },
  toggleReport() {
    this.setData({ reportOpen: !this.data.reportOpen });
  },
  reportType(event) {
    this.setData({ reportIndex: Number(event.detail.value) });
  },
  async sendReport() {
    const result = await this.write(
      "POST",
      "/api/v1/memorial/halls/" + this.data.hall.id + "/reports",
      {
        kind: ["impersonation", "privacy", "rights", "other"][
          this.data.reportIndex
        ],
        reason: this.data.reportReason,
      },
    );
    if (result) this.showReportReceipt(result.id);
  },
  showReportReceipt(id) {
    this.setData({ reportOpen: false, reportReason: "" });
    const { context } = require("../../utils/tab-bar");
    const account = context();
    wx.showModal({
      title: "核查请求已提交",
      content: "处理答复可在「举报与答复」查看。",
      confirmText: "查看进度",
      cancelText: "留在此页",
      success: ({ confirm }) => {
        if (confirm && !this.disposed && account === context())
          require("../../utils/report-navigation").open(id);
      },
    });
  },
  search() {
    this.options = { mode: "browse" };
    return this.load();
  },
  async resume() {
    const pending = flow.pending(this);
    try {
      const result = await flow.resume(this);
      if (result?.live) {
        if (pending?.url.endsWith("/reports"))
          return this.showReportReceipt(result.result.id);
        if (result.result.hall) this.options = { own: result.result.hall.id };
        this.formLoaded = false;
        await this.load();
      }
    } catch (error) {
      this.setData({ error: error.message });
    }
  },
  async clearPending() {
    if (
      await flow.confirm("请先核对上次提交结果。确认结果后清除本机待核对请求？")
    ) {
      flow.abandon(this);
      this.setData({ pending: null });
    }
  },
  back() {
    if (this.data.busy) return;
    if (
      this.data.mode === "form" &&
      JSON.stringify(this.data.form) !== this.clean
    ) {
      wx.showActionSheet({
        itemList: ["保存草稿并返回", "放弃修改并返回", "继续编辑"],
        success: async (result) => {
          if (result.tapIndex === 0) {
            if (await this.saveDraft()) this.leave();
          } else if (result.tapIndex === 1) this.leave();
        },
      });
      return;
    }
    this.leave();
  },
  leave() {
    wx.disableAlertBeforeUnload?.();
    wx.navigateBack({
      fail: () => wx.switchTab({ url: "/pages/publish/index" }),
    });
  },
});

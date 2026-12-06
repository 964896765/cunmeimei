"use strict";
let memorialPage = 1;
function memorialReason(root) {
  const label = cell("label", "核查依据与处理答复"),
    input = document.createElement("textarea");
  input.maxLength = 1000;
  input.placeholder = "说明实际完成的核查与处理，至少8字";
  label.append(input);
  root.append(label);
  return () => input.value;
}
function memorialChecks(root, labels) {
  const inputs = {};
  for (const [key, label] of labels) {
    const row = cell("label", label),
      input = document.createElement("input");
    input.type = "checkbox";
    row.prepend(input);
    root.append(row);
    inputs[key] = input;
  }
  return () =>
    Object.fromEntries(
      Object.entries(inputs).map(([key, input]) => [key, input.checked]),
    );
}
async function memorialDetail(root, id, qualification, after=loadMemorialConsole) {
  const session=csrf,version=(root.memorialRead||0)+1;
  root.memorialRead=version;
  const live=()=>session===csrf&&root.memorialRead===version&&root.isConnected;
  if(!live())return;
  const base = qualification ? "authorizations" : "halls",
    result = await api("/admin/api/memorial/" + base + "/" + id),
    item = result.item;
  if(!live())return;
  root.replaceChildren();
  root.append(
    cell(
      "h3",
      qualification ? "家属授权核验" : item.payload?.name || "纪念馆记录",
    ),
  );
  if (qualification) {
    root.append(
      cell(
        "p",
        "对应逝者：" +
          item.subject.name +
          " · " +
          (item.subject.birthDate || "未填写出生日期") +
          " — " +
          (item.subject.deathDate || "未填写逝世日期"),
      ),
    );
    root.append(
      cell("p", "实际提交关系：" + item.relationship),
      cell("p", item.statement),
    );
    const link = cell("a", "读取私有核验材料（访问留痕）");
    link.href = "/admin/api/memorial/proofs/" + item.proof_id;
    link.target = "_blank";
    link.rel = "noopener";
    root.append(link);
    const reason = memorialReason(root),
      read = memorialChecks(root, [
        [
          "manuallyVerified",
          "已实际核查家属关系、授权范围、资料使用权和对应逝者身份",
        ],
      ]);
    for (const [status, label] of [
      ["verified", "记录核验通过"],
      ["rejected", "要求补充或不予通过"],
      ["revoked", "撤销原核验"],
    ])
      root.append(
        button(label, async () => {
          if(status==='revoked'&&!await adminConfirm('确认撤销家属授权并停止相关公开展示和成员访问？'))return;
          if(!live())return;
          await api("/admin/api/memorial/authorizations/" + id, "POST", {
            revision: item.revision,
            status,
            response: reason(),
            ...read(),
          });
          await after();
        }),
      );
  } else {
    root.append(
      cell(
        "p",
        "状态 " +
          (recordStates[item.status]||"待核对") +
          " · 内容版本 " +
          item.revision +
          " · 申请范围 " +
          (item.requested_public ? "允许公开" : "本人管理"),
      ),
    );
    root.append(
      cell("p", "当前授权 " + (item.authorization?.current===false?'资料已变更，需重新核验':
       memorialAuthorizationNames[item.authorization?.status]||"待提交")),
    );
    for (const key of [
      "name",
      "birthDate",
      "deathDate",
      "biography",
      "memories",
    ])
      if (item.payload?.[key]) root.append(cell("p", item.payload[key]));
    if (item.portrait_image_id) {
      const image = document.createElement("img");
      image.src = "/admin/api/memorial/halls/" + id + "/portrait";
      image.className = "content-preview";
      image.alt = "本纪念馆待审核照片";
      root.append(image);
    }
    const decisions=item.status==='pending_review'?[['published','通过内容核查'],['rejected','退回修改'],['hidden','停止展示']]:
     item.status==='published'?[['hidden','停止展示']]:[];
    if(decisions.length){
      const editor=cell('details');
      editor.append(cell('summary','办理内容审核与展示'));
      editor.open=item.status==='pending_review';
      const reason=memorialReason(editor);
      const read=item.status==='pending_review'?memorialChecks(editor,[
        ['textReviewed','已逐项核查生平与追思文字'],
        ['portraitReviewed','已查看纪念照片及其使用范围'],
        ['rightsReviewed','已核对有效授权状态与本次公开范围']
      ]):()=>({});
      for(const [status,label] of decisions)editor.append(button(label,async()=>{
        if(status==='hidden'&&!await adminConfirm('确认停止公开展示和成员访问，并通知馆主？'))return;
        if(!live())return;
        await api('/admin/api/memorial/halls/'+id,'POST',{status,revision:item.revision,response:reason(),...read()});
        if(live())await after();
      }));
      root.append(editor);
    }
    if(item.public_review_state==='pending'){
      const publicPanel=cell('section','','card');
      publicPanel.append(cell('h4','独立公开审核'),
        cell('p','内容核查已通过。复核家属授权、公开范围和展示字段后再处理。','muted'));
      const response=memorialReason(publicPanel);
      const checks=memorialChecks(publicPanel,[['confirmed','已核查公开授权、访问范围与公开字段']]);
      for(const [status,label] of [['approved','准予公开'],['rejected','保留为本人管理']]){
        publicPanel.append(button(label,async()=>{
          if(status==='approved'&&!await adminConfirm('通过后该纪念馆将在公开专区展示。确认公开范围和授权仍有效？'))return;
          if(!live())return;
          await api('/admin/api/memorial/halls/'+id+'/public-review','POST',{status,revision:item.revision,response:response(),...checks()});
          await after();
        }));
      }
      root.append(publicPanel);
    }
    const history=cell('details'),submissions=cell('details');
    history.append(cell('summary','馆务处理记录'));
    submissions.append(cell('summary','提交确认记录'));
    policyTable(history,['时间','事项','资料版本','处理人','办理说明'],(item.history||[]).map(record=>[
     directoryTime(record.created_at),memorialEventNames[record.action]||'馆务操作',record.revision,record.adminName||memorialEventActor(record.action),record.reason
    ]),'暂无处理记录。');
    policyTable(submissions,['时间','资料版本','确认说明版本','申请范围'],(item.submissions||[]).map(record=>[
     directoryTime(record.confirmed_at),record.revision,record.notice_version,record.public_requested?'申请公开':'仅授权查看'
    ]),'暂无提交确认。');
    root.append(history,submissions);
    if(item.receipts?.length){
     const receipts=cell('details'),system=canAdmin('system');
     receipts.append(cell('summary','馆主通知回执'));
     policyTable(receipts,['时间','通知','阅读状态',...(system?['操作']:[])],item.receipts.map(record=>[
      shortDate(record.createdAt),record.body,stateChip(record.readAt?'已读':'未读',record.readAt?'good':'wait'),
      ...(system?[button('核对投递',()=>openMessageReceipt(record.id))]:[])
     ]));
     root.append(receipts);
    }
  }
}
const memorialAuthorizationNames={pending:'待核验',verified:'已核验',rejected:'需补充',revoked:'已撤销'};
const memorialEventNames={
 draft_saved:'保存资料',submitted:'提交审核',authorization_requested:'提交家属授权',
 authorization_verified:'授权已核验',authorization_rejected:'授权退回',authorization_revoked:'撤销授权',
 review_published:'内容审核通过',review_rejected:'内容退回',review_hidden:'平台停止展示',
 public_review_approved:'公开审核通过',public_review_rejected:'不予公开',
 report_hidden:'核查后暂停展示',report_resolved:'争议已处理',report_rejected:'争议未采纳',
 hide:'馆主撤回展示',delete:'馆主删除',member_invite_created:'生成成员邀请',
 member_invite_accepted:'成员接受邀请',member_revoked:'撤销成员访问',member_invite_revoked:'撤销邀请',
 comment_submitted:'提交追思留言',comment_approved:'留言审核通过',comment_rejected:'留言未通过',comment_removed:'撤下留言'
};
const memorialEventActor=action=>/^(review_|public_review_|report_|authorization_(verified|rejected|revoked)|comment_(approved|rejected|removed))/.test(action)?'平台或历史记录':'相关用户';
function memorialReportActions(root,report,after){
 const session=csrf;
 const actions=[['resolved','记录核查答复',false],['rejected','记录不予处理说明',false]];
 if(Number.isInteger(report.targetRevision)&&report.targetStatus!=='hidden')
  actions.push(['resolved','核实后隐藏并答复',true]);
 for(const [status,label,hide] of actions)root.append(button(label,async()=>{
  const response=await adminPrompt('填写实际核查结果及给举报人的答复（至少8字）');
  if(!response||session!==csrf||!root.isConnected)return;
  if(hide&&!await adminConfirm('隐藏后停止公开展示和成员访问，并向馆主发送单独通知。确认处理当前资料版本？'))return;
  if(session!==csrf||!root.isConnected)return;
  try{
   await api('/admin/api/memorial/reports/'+report.id,'POST',{status,revision:report.revision,response,hide,
    ...(hide?{hallRevision:report.targetRevision}:{})});
  }catch(error){if(error.status===409&&session===csrf&&root.isConnected)await after();throw error;}
  if(session===csrf&&root.isConnected){notify('核查结果已保存');await after();}
 },hide));
}
function renderMemorialReport(root,report,after=loadMemorialConsole){
 const card=row(root,'纪念馆核查请求',report.hall_id,(reportKinds[report.kind]||'异议')+' · '+report.reason);
 if(Number.isInteger(report.targetRevision)){
  card.append(cell('p','当前资料版本 '+report.targetRevision,'muted'),
   button('查看关联纪念馆',()=>openReceiptRecord({type:'memorial',id:report.hall_id})));
 }
 memorialReportActions(card,report,after);
}
async function loadMemorialConsole() {
  const root = document.getElementById("memorial-console-body");
  root.replaceChildren();
  try {
    const qualification = canAdmin("qualification") && !canAdmin("operations");
    const data = await api(
      "/admin/api/memorial/queue?scope=" +
        (qualification ? "authorization" : "content") +
        "&page=" +
        memorialPage,
    );
    const render = (items, qualify) => {
      for (const item of items.slice(0, 20)) {
        const card = row(
          root,
          item.name || item.payload?.name || "纪念馆记录",
          item.id + " · " + item.status,
        );
        const detail = cell("div");
        card.append(
          button(
            qualify ? "读取授权材料与核验记录" : "读取资料与审核记录",
            () => memorialDetail(detail, item.id, qualify),
          ),
          detail,
        );
      }
    };
    render(
      qualification ? data.authorizations || [] : data.halls || [],
      qualification,
    );
    if (canAdmin("qualification") && canAdmin("operations")) {
      const authorizations = await api(
        "/admin/api/memorial/queue?scope=authorization&page=" + memorialPage,
      );
      root.append(cell("h3", "授权核验"));
      render(authorizations.authorizations || [], true);
    }
    for (const report of data.reports || []) renderMemorialReport(root,report);
    const paging = cell("div", "", "actions");
    if (memorialPage > 1)
      paging.append(
        button("上一页", () => {
          memorialPage--;
          return loadMemorialConsole();
        }),
      );
    const list = qualification ? data.authorizations : data.halls;
    if (list?.length > 20)
      paging.append(
        button("下一页", () => {
          memorialPage++;
          return loadMemorialConsole();
        }),
      );
    root.append(paging);
  } catch (error) {
    root.append(cell("p", "纪念馆工作区读取失败：" + error.message));
  }
}

let memorialCommentPage=1,memorialCommentGeneration=0;
const memorialCommentStates={pending:'待审核',approved:'已通过',rejected:'未通过',removed:'已撤下'};
function renderMemorialComment(root,item,after=loadMemorialComments){
 const session=csrf;
 const card=row(root,memorialCommentStates[item.status],(item.audience==='public'?'公开范围':'仅授权成员')+' · '+clock.format(new Date(item.createdAt)),item.body);
 card.append(cell('p','纪念馆编号 · '+item.hallId,'muted'));
 if(item.response)card.append(cell('p',item.response));
 const options={pending:[['approved','核查后通过'],['rejected','退回留言']],approved:[['removed','撤下留言']]}[item.status]||[];
 const detail=cell('div');
 card.append(button('查看关联纪念馆',()=>memorialDetail(detail,item.hallId,false,after)),detail);
 for(const [status,label] of options)card.append(button(label,async()=>{
  const reason=await adminPrompt('填写已核查的事实和审核答复（至少8字，用户可见）');
  if(!reason)return;
  const confirmed=status==='approved'&&await adminConfirm('已核对留言、隐私及访问授权，确认在指定范围展示？');
  if(status==='approved'&&!confirmed||session!==csrf||!card.isConnected)return;
  await api('/admin/api/memorial/comments/'+item.id,'POST',{status,revision:item.revision,response:reason,confirmed});
  notify('留言处理结果已保存');
  await after();
 },status==='removed'));
}
async function loadMemorialComments(page=memorialCommentPage){
 if(!canAdmin('operations'))return;
 const session=csrf,generation=++memorialCommentGeneration,root=el('memorial-comment-list');
 memorialCommentPage=page;
 workspaceNotice(root,'正在读取纪念馆留言…');
 try{
  const data=await api('/admin/api/memorial/comments?status='+el('memorial-comment-status').value+'&page='+page);
  if(session!==csrf||generation!==memorialCommentGeneration)return;
  if(!data.items.length&&page>1)return loadMemorialComments(page-1);
  root.replaceChildren();
  for(const item of data.items)renderMemorialComment(root,item);
  if(!data.items.length)workspaceNotice(root,'暂无符合条件的纪念馆留言。');
  followupPages(root,page,data.hasMore,loadMemorialComments);
 }catch(error){if(session===csrf&&generation===memorialCommentGeneration)workspaceNotice(root,error.message,()=>loadMemorialComments(page));}
}

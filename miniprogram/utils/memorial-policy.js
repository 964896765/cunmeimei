"use strict";
const noticeVersion = "memorial-1.0-20261114";
const blessings = [
  { code: "remember", text: "音容宛在，永远怀念。" },
  { code: "peace", text: "愿您安息，思念长存。" },
  { code: "warmth", text: "那些温暖的时光，会一直留在心里。" },
];
const statusNames = {
  draft: "草稿",
  pending_review: "待审核",
  published: "已审核",
  hidden: "已隐藏",
  rejected: "待修改",
  deleted: "已删除",
};
function statusLabel(hall){
  if(hall.status==='published'){
    if(hall.public_allowed)return '已通过公开审核';
    if(hall.public_review_state==='pending')return '内容通过 · 公开审核中';
    if(hall.public_review_state==='rejected')return '公开未通过 · 本人管理';
    return '内容通过 · 本人管理';
  }
  return statusNames[hall.status];
}
module.exports = { noticeVersion, blessings, statusNames, statusLabel };

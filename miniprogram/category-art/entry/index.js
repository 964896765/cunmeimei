'use strict';

Page({
 onShow(){require('../../utils/visit-tracking').record('category-art/entry/index');},
  onLoad() {
    wx.switchTab({ url: '/pages/publish/index' });
  }
});

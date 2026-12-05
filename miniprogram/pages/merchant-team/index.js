Page({
 onShow(){require('../../utils/visit-tracking').record('pages/merchant-team/index');require('../../utils/theme').apply(this);},
 openMerchant(){wx.redirectTo({url:'/pages/merchant/index'});}
});

Page({
 onShow(){require('../../utils/theme').apply(this);},
 openMerchant(){wx.redirectTo({url:'/pages/merchant/index'});}
});

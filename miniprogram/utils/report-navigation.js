'use strict';
function open(id){
 const path='/pages/reports/index';
 wx.navigateTo({url:/^[0-9a-f-]{36}$/i.test(id||'')?path+'?id='+encodeURIComponent(id):path});
}
module.exports={open};

'use strict';
// A directory or an official-source contribution never becomes an advertisement
// merely by obtaining a generic advertiser record.
function promotionClause(alias='p'){
 if(!/^[a-z]+$/.test(alias))throw Error('Invalid internal table alias');
 const communityIds=require('../../miniprogram/utils/product-scope').forumProjectIds.map(id=>"'"+id+"'").join(',');
 return `(${require('./public-information-policy').eligibilitySql(alias)}) AND coalesce(${alias}.attributes->>'industryProjectId','') NOT IN (${communityIds}) AND (NOT EXISTS(SELECT 1 FROM industry_entries ie WHERE ie.id=${alias}.id) OR EXISTS(SELECT 1 FROM industry_entries ie JOIN industry_public_eligibility ok ON ok.id=ie.id WHERE ie.id=${alias}.id AND ie.policy IN ('MERCHANT','MERCHANT_SERVICE','PROPERTY','PROPERTY_BIZ','JOB','JOB_FILTER','EVENT','EVENT_BIZ','COMMUNITY')))`;
}
module.exports={promotionClause};

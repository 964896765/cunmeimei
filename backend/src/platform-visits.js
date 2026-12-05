'use strict';
const {createHash}=require('node:crypto');
const {ApiError,uuid}=require('./rules');
const geography=require('./geography');
const {pages}=require('../../miniprogram/utils/visit-pages');
const hash=(kind,value)=>createHash('sha256').update(kind+':'+value).digest('hex');
const validRegion=code=>code===''||code===geography.serviceCity.code||geography.findDistrict(code)?.cityCode===geography.serviceCity.code;
const reportDay="(now() AT TIME ZONE 'Asia/Shanghai')::date";
const invalid=()=>new ApiError(400,'INVALID_VISIT','访问统计参数不正确');

function attach(repo,pool){
 repo.recordVisit=async(input,uid)=>{
  if(!uuid(input.id)||!/^[a-f0-9]{32}$/.test(input.visitor||'')||!pages.includes(input.page)||typeof input.region!=='string'||!validRegion(input.region))throw invalid();
  await pool.query('INSERT INTO platform_visit_events(id,visitor,account,page,region) VALUES($1,$2,$3,$4,$5) ON CONFLICT(id) DO NOTHING',
   [input.id,hash('visitor',input.visitor),uid?hash('account',uid):null,input.page,input.region]);
 };
 repo.visitHeadline=async()=>(await pool.query(
  'SELECT count(*)::int AS pv,count(DISTINCT visitor)::int AS uv FROM platform_visit_events WHERE visited_on BETWEEN '+reportDay+'-6 AND '+reportDay
 )).rows[0];
 repo.visitStats=async(days,page,region)=>{
  if(![7,30,90,365].includes(days)||page&&!pages.includes(page)||!validRegion(region))throw invalid();
  const filters="visited_on BETWEEN "+reportDay+"-($1::int-1) AND "+reportDay+" AND ($2='' OR page=$2) AND ($3='' OR region=$3)";
  const metrics='count(*)::int AS pv,count(DISTINCT visitor)::int AS uv,count(DISTINCT account)::int AS active';
  const args=[days,page,region];
  const [totals,trend,breakdown,regions,retention]=await Promise.all([
   pool.query('SELECT '+metrics+' FROM platform_visit_events WHERE '+filters,args),
   pool.query('SELECT visited_on::text AS day,'+metrics+' FROM platform_visit_events WHERE '+filters+' GROUP BY visited_on ORDER BY visited_on',args),
   pool.query('SELECT page,'+metrics+' FROM platform_visit_events WHERE '+filters+' GROUP BY page ORDER BY pv DESC,page',args),
   pool.query('SELECT region,'+metrics+' FROM platform_visit_events WHERE '+filters+' GROUP BY region ORDER BY pv DESC,region',args),
   pool.query(`WITH visits AS (SELECT DISTINCT visitor,visited_on FROM platform_visit_events WHERE ${filters}),
    cohort AS (SELECT visitor,min(visited_on) AS day FROM visits GROUP BY visitor)
    SELECT day::text AS day,count(*)::int AS visitors,count(v.visitor)::int AS returned
    FROM cohort LEFT JOIN visits v ON v.visitor=cohort.visitor AND v.visited_on=cohort.day+1
    WHERE cohort.day<${reportDay} GROUP BY cohort.day ORDER BY cohort.day`,args)
  ]);
  return {totals:totals.rows[0],trend:trend.rows,pages:breakdown.rows,
   regions:regions.rows.map(r=>({...r,label:geography.findCity(r.region)?.name||geography.findDistrict(r.region)?.name||'未知地区'})),
   retention:retention.rows,filters:{pages,regions:[geography.serviceCity,...geography.serviceCity.districts].map(({code,name})=>({code,name}))}};
 };
 repo.purgeVisits=()=>pool.query(`DELETE FROM platform_visit_events WHERE id IN
  (SELECT id FROM platform_visit_events WHERE visited_on<${reportDay}-400 ORDER BY visited_on LIMIT 2000)`);
}
module.exports={attach};

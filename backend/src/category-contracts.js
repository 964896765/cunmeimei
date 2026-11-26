'use strict';

const catalog = require('../../miniprogram/utils/classification-contract');
const art = require('../../miniprogram/utils/category-art');
const schemas = require('../../miniprogram/utils/publication-schemas');
const {workflow} = require('../../miniprogram/utils/industry-workflows');
const {journey} = require('../../miniprogram/utils/project-journeys');

const modes = {
  USED:'goods', SERVICE_PAIR:'services', MERCHANT_SERVICE:'services', LICENSED_PROVIDER:'services',
  PROPERTY:'property', JOB:'employment', JOB_FILTER:'employment', EVENT:'events', EVENT_BIZ:'events',
  PROPERTY_BIZ:'information', MERCHANT:'information', COMMUNITY:'information',
  CURATED_INFO:'information', OFFICIAL_DIRECTORY:'information', LICENSED_DIRECTORY:'information'
};
const version = 'v1.0';
const modeFor = policy => modes[policy] || null;

function residentIntent(p, kind, name, setting) {
  const schema = schemas.get(kind);
  const attributes = {categoryId:p.id,templateVersion:schemas.currentVersion(kind),...setting};
  const fields = schemas.fieldsFor(kind,attributes).map(field=>({
    ...field,required:field.label.endsWith(' *'),visibility:'public_after_review'
  }));
  return {
    name,engine:'resident',schema: schema.businessCode,version:attributes.templateVersion,
    templateAttributes:setting,fields,
    imageRequirement:kind==='used'&&setting.goodsIntent!=='求购'?'required':'optional',
    priceRequirement:kind==='community'?'not_applicable':setting.goodsIntent==='交换'?'optional':'amount_or_negotiable',
    publisherRoles:catalog.publicationFor(p.id).publisherRoles
  };
}

function intentOptions(p, j, definition) {
  if(j.route==='closed')return [];
  if(j.route==='industry'){
    const operation = definition.editorial||definition.directory?'维护信息或来源':
      definition.response==='job'?'发布岗位':definition.response==='event'?'组织活动':'展示供给信息';
    return [{name:operation,engine:'industry',schema:definition.policy,
      fields:definition.fields.map(field=>({...field})),credentialRequired:!!definition.credential}];
  }
  return j.legacyKinds.flatMap(kind=>{
    if(kind==='used')return schemas.goodsIntents.map(goodsIntent=>residentIntent(p,kind,goodsIntent,{goodsIntent}));
    if(kind==='housing')return ['出租','求租'].map(intent=>residentIntent(p,kind,intent,{intent}));
    return [residentIntent(p,kind,kind==='service'?'寻找服务':'发布实用信息',{})];
  });
}

function contract(id) {
  const p = catalog.find(id);
  if(!p?.groupId)return null;
  const j = journey(id), closed = j.route==='closed';
  const definition = j.route==='industry'?workflow(id):null;
  const publication = catalog.publicationFor(id);
  return {
    projectId:id,name:p.name,groupId:p.groupId,categoryId:p.categoryId,group:p.group,category:p.categoryName,
    aliases:p.aliases,catalogVersion:catalog.source.version,contractVersion:version,illustration:art.describe(id).displayPath,
    policy:p.publication.policy,mode:modeFor(p.publication.policy),engine:j.route,
    intents:intentOptions(p,j,definition),
    closedReason:closed?'论坛型发布及公开浏览已关闭':null,
    eligibility:{publisherRoles:publication.publisherRoles,requiresQualification:!!definition?.credential||publication.capabilities.qualificationRequired,
      reviewPolicy:publication.reviewPolicy,reviewRule:definition?.reviewRule||null,
      regionCondition:'applicable_enabled_region',production:closed?'N/A':'EXTERNAL_PENDING'},
    projection:{afterReview:!closed,feedAndSearch:!closed,detail:!closed,map:'when_authorized_public_location_exists',
      hideOn:['closed','expired','disqualified']},
    interaction:{privateContact:!j.informationOnly,booking:j.bookable,
      application:definition?.response==='job',event:definition?.response==='event',
      progress:!j.informationOnly,report:!closed,sourceCorrection:!closed&&j.informationOnly},
    lifecycle:j.steps,
    evidence:{test:'backend/tests/project-journeys-integration.test.js',projectCase:id}
  };
}

function validate(entries) {
  const errors = [];
  const unique = new Set(entries.map(x=>x.projectId));
  const groups = new Set(entries.map(x=>x.groupId));
  const categories = new Set(entries.map(x=>x.categoryId));
  const policies = new Set(entries.map(x=>x.policy));
  const modesRepresented = new Set(entries.map(x=>x.mode));
  if(entries.length!==418||unique.size!==418||groups.size!==83||categories.size!==27||policies.size!==15||modesRepresented.size!==6) {
    errors.push({code:'CATALOG_COUNTS_MISMATCH'});
  }
  for(const entry of entries) {
    const closed = entry.engine==='closed';
    if(!entry.mode||closed!==!!entry.closedReason||closed!==(entry.intents.length===0)) {
      errors.push({projectId:entry.projectId,code:'INTENT_OR_CLOSURE_MISSING'});
    }
    if(entry.interaction.booking&&(closed||entry.engine!=='industry'||!entry.interaction.progress)) {
      errors.push({projectId:entry.projectId,code:'INCONSISTENT_BOOKING'});
    }
    for(const intent of entry.intents) {
      const fields = intent.fields.map(field=>field.key);
      if(new Set(fields).size!==fields.length||intent.fields.some(field=>!field.key||!field.type)) {
        errors.push({projectId:entry.projectId,intent:intent.name,code:'INVALID_FORM_FIELDS'});
      }
    }
  }
  return {ok:errors.length===0,counts:{projects:unique.size,groups:groups.size,categories:categories.size,
    policies:policies.size,modes:modesRepresented.size,closed:entries.filter(x=>x.engine==='closed').length},errors};
}

module.exports = {contract,modeFor,validate,version};

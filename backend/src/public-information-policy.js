'use strict';

const scope = require('../../miniprogram/utils/product-scope');

function eligibilitySql(alias) {
  if (!/^[a-z][a-z0-9_]*$/i.test(alias)) throw Error('Invalid publication table alias');
  const practical = scope.practicalInformationProjectIds.map(id => "'" + id + "'").join(',');
  const forums = scope.forumProjectIds.map(id => "'" + id + "'").join(',');
  const category = alias + ".attributes->>'categoryId'";
  const project = alias + ".attributes->>'industryProjectId'";
  const reviewRequired = `coalesce(${category},'') IN (${forums}) OR coalesce(${project},'') IN (${forums})`;
  const reviewedCommunity = `${alias}.type='community' AND ${category} IN (${forums}) AND ${project}=${category}
    AND ${alias}.attributes->>'communityModeration'='${scope.communityModerationVersion}'`;
  const existingInformation = `${alias}.type <> 'community' OR ${category} IN (${practical}) OR ${project} IS NOT NULL`;
  return `(CASE WHEN ${reviewRequired} THEN (${reviewedCommunity}) ELSE (${existingInformation}) END)`;
}

module.exports = { eligibilitySql };

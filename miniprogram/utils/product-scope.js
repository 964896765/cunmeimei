'use strict';

const forumProjectIds = Object.freeze(['C08G01S03', 'C08G02S05', 'C08G03S04']);
const communityModerationVersion = 'structured-v1';
const practicalInformationProjectIds = Object.freeze(['C08G01S01', 'C08G01S02']);

function isForumProject(id) {
  return forumProjectIds.includes(id);
}

function isPublicInformation(item) {
  const attributes = item.attributes || {};
  const references = [attributes.categoryId, attributes.industryProjectId, item.projectId, item.project_id, item.categoryId];
  if (references.some(isForumProject)) {
    const id = attributes.industryProjectId;
    return isForumProject(id) && attributes.categoryId === id && references.every(value => !value || value === id) &&
      ['community', 'public'].includes(item.type) && attributes.communityModeration === communityModerationVersion;
  }
  if (item.type !== 'community') return true;
  return practicalInformationProjectIds.includes(attributes.categoryId) ||
    (!!attributes.industryProjectId && !isForumProject(attributes.industryProjectId));
}

module.exports = {
  forumProjectIds,
  communityModerationVersion,
  practicalInformationProjectIds,
  isForumProject,
  isPublicInformation,
  publicInteractions: false,
  benefitMode: 'points_only'
};

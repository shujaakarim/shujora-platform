'use strict';

const ROLES = ['owner', 'research_admin', 'project_lead', 'collaborator', 'member'];
const ROLE_LABELS = {
  owner: 'Super Administrator / Owner',
  research_admin: 'Research Administrator',
  project_lead: 'Project Lead',
  collaborator: 'Research Collaborator',
  member: 'Member',
};
const STATUS_LABELS = {
  pending_verification: 'Pending verification',
  pending_approval: 'Pending approval',
  approved: 'Approved',
  rejected: 'Rejected',
  suspended: 'Suspended',
  deactivated: 'Deactivated',
};

// Global permission matrix. Project-scoped rights (project lead of a given project)
// are checked separately in workspace routes.
const MATRIX = {
  'admin.access':           ['owner', 'research_admin'],
  'members.review':         ['owner', 'research_admin'],
  'members.suspend':        ['owner', 'research_admin'],
  'members.delete':         ['owner'],
  'roles.assign':           ['owner'],
  'projects.create':        ['owner', 'research_admin'],
  'projects.manage_any':    ['owner', 'research_admin'],
  'opportunities.manage':   ['owner', 'research_admin'],
  'applications.review':    ['owner', 'research_admin'],
  'publications.manage':    ['owner', 'research_admin'],
  'publications.submit':    ['owner', 'research_admin', 'project_lead', 'collaborator', 'member'],
  'documents.manage':       ['owner', 'research_admin'],
  'access.review':          ['owner', 'research_admin'],
  'moderation':             ['owner', 'research_admin'],
  'messages.view':          ['owner', 'research_admin'],
  'github.manage':          ['owner', 'research_admin'],
  'content.manage':         ['owner'],
  'settings.manage':        ['owner'],
  'audit.view':             ['owner'],
  'notifications.broadcast':['owner', 'research_admin'],
  'directory.view':         ['owner', 'research_admin', 'project_lead', 'collaborator', 'member'],
  'opportunities.apply':    ['owner', 'research_admin', 'project_lead', 'collaborator', 'member'],
};

function can(user, perm) {
  if (!user || user.status !== 'approved') return false;
  const allowed = MATRIX[perm];
  if (!allowed) throw new Error(`Unknown permission: ${perm}`);
  return allowed.includes(user.role);
}

// Can `actor` change the account of `target` (status/role/delete)?
// Owner account is never modifiable through ordinary admin actions.
// Research admins cannot act on other admins.
function canManageUser(actor, target) {
  if (!actor || !target) return false;
  if (target.is_owner) return false;
  if (actor.id === target.id) return false;
  if (actor.role === 'owner') return true;
  if (actor.role === 'research_admin') return !['owner', 'research_admin'].includes(target.role);
  return false;
}

module.exports = { ROLES, ROLE_LABELS, STATUS_LABELS, MATRIX, can, canManageUser };

CREATE UNIQUE INDEX merchant_members_one_active_owner
 ON merchant_members(merchant_id) WHERE role='owner' AND status='active';

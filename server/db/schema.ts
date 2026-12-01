import { sqliteTable, integer, text, uniqueIndex, primaryKey, index } from 'drizzle-orm/sqlite-core';
import { sql } from 'drizzle-orm';
export const vault = sqliteTable('vault', {
  id: integer('id').primaryKey(), pinSalt: text('pin_salt').notNull(), pinHash: text('pin_hash').notNull(),
  generation: integer('generation').notNull(), version: integer('version').notNull(), objectKey: text('object_key'),
  failures: integer('failures').notNull(), blockedUntil: integer('blocked_until').notNull(),
  lease: text('lease'), leaseUntil: integer('lease_until').notNull(),
  usersEnabled:integer('users_enabled').notNull().default(0),workspaceKeyCipher:text('workspace_key_cipher'),ownerUserId:text('owner_user_id')
});
export const sessions = sqliteTable('sessions', {
  tokenHash: text('token_hash').primaryKey(), tokenCipher:text('token_cipher'), generation: integer('generation').notNull(),
  expiresAt: integer('expires_at').notNull(), activeAt: integer('active_at').notNull(),userId:text('user_id'),userVersion:integer('user_version').notNull().default(0),createdAt:integer('created_at')
},table=>[uniqueIndex('sessions_one_account').on(table.userId).where(sql`${table.userId} IS NOT NULL`)]);
export const users = sqliteTable('users', {
  id:text('id').primaryKey(),nameHash:text('name_hash').notNull().unique(),nameCipher:text('name_cipher').notNull(),role:text('role').notNull(),
  pinSalt:text('pin_salt').notNull(),pinHash:text('pin_hash').notNull(),codeVersion:integer('code_version').notNull().default(1),
  disabledAt:integer('disabled_at'),createdAt:integer('created_at').notNull(),updatedAt:integer('updated_at').notNull(),lastLogin:integer('last_login'),
  credentialPending:integer('credential_pending').notNull().default(0),inviteHash:text('invite_hash'),inviteExpiresAt:integer('invite_expires_at'),
  pinLookup:text('pin_lookup'),otpSecretCipher:text('otp_secret_cipher'),otpPendingCipher:text('otp_pending_cipher'),otpPendingUntil:integer('otp_pending_until'),otpLastStep:integer('otp_last_step').notNull().default(-1),otpRecoveryCipher:text('otp_recovery_cipher'),
  permissionsCipher:text('permissions_cipher'),permissionRevision:integer('permission_revision').notNull().default(1)
},table=>[index('users_pin_lookup_index').on(table.pinLookup)]);
export const userInvitations = sqliteTable('user_invitations', {
  id:text('id').primaryKey(),ticketHash:text('ticket_hash').notNull().unique(),
  createdAt:integer('created_at').notNull(),expiresAt:integer('expires_at').notNull(),permissionsCipher:text('permissions_cipher')
});
export const permissionAudit=sqliteTable('permission_audit',{
  id:text('id').primaryKey(),createdAt:integer('created_at').notNull(),detailsCipher:text('details_cipher').notNull()
});
export const rotations = sqliteTable('rotations', {
  tokenHash: text('token_hash').primaryKey(), pinSalt: text('pin_salt').notNull(), pinHash: text('pin_hash').notNull(),
  generation: integer('generation').notNull(), version: integer('version').notNull(), expiresAt: integer('expires_at').notNull()
});
export const accessConnections = sqliteTable('access_connections', {
  tokenHash:text('token_hash').primaryKey(),id:text('id').notNull().unique(),createdAt:integer('created_at').notNull(),
  ipHash:text('ip_hash'),ipCipher:text('ip_cipher'),deviceCipher:text('device_cipher').notNull()
});
export const accessBlocks = sqliteTable('access_blocks', {
  id:text('id').primaryKey(),ipHash:text('ip_hash').notNull().unique(),ipCipher:text('ip_cipher').notNull(),createdAt:integer('created_at').notNull()
});
export const scanAgents = sqliteTable('scan_agents', {
  id: text('id').primaryKey(), nameCipher: text('name_cipher').notNull(), tokenHash: text('token_hash').notNull().unique(),
  generation: integer('generation').notNull(), createdAt: integer('created_at').notNull(), lastSeen: integer('last_seen').notNull(), revokedAt: integer('revoked_at'), restricted:integer('restricted').notNull().default(0)
});
export const scanPairings = sqliteTable('scan_pairings', {
  tokenHash: text('token_hash').primaryKey(), generation: integer('generation').notNull(), expiresAt: integer('expires_at').notNull()
});
export const scanEnrollRequests = sqliteTable('scan_enroll_requests', {
  id: text('id').primaryKey(), pollHash: text('poll_hash').notNull(), userCode: text('user_code').notNull(), name: text('name').notNull(),
  platform: text('platform').notNull(), ip: text('ip'), generation: integer('generation').notNull(), status: text('status').notNull(),
  agentId: text('agent_id'), tokenCipher: text('token_cipher'), createdAt: integer('created_at').notNull(), expiresAt: integer('expires_at').notNull()
});
export const siteHits = sqliteTable('site_hits', {
  day: text('day').notNull(), path: text('path').notNull(), ref: text('ref').notNull(), country: text('country').notNull(), hits: integer('hits').notNull()
}, table => [primaryKey({columns: [table.day, table.path, table.ref, table.country]})]);
export const siteOrigins = sqliteTable('site_origins', {
  origin: text('origin').primaryKey(), createdAt: integer('created_at').notNull()
});
export const scanIntelligence=sqliteTable('scan_intelligence',{
  jobId:text('job_id').primaryKey(),reportRevision:integer('report_revision').notNull(),resultCipher:text('result_cipher').notNull(),checkedAt:integer('checked_at').notNull()
});
export const scanJobs = sqliteTable('scan_jobs', {
  id: text('id').primaryKey(), agentId: text('agent_id').notNull(), generation: integer('generation').notNull(), strategy: text('strategy').notNull(),
  status: text('status').notNull(), specCipher: text('spec_cipher').notNull(), resultCipher: text('result_cipher'),
  createdAt: integer('created_at').notNull(), updatedAt: integer('updated_at').notNull(), expiresAt: integer('expires_at').notNull(),
  revision: integer('revision').notNull(), completed: integer('completed').notNull(), total: integer('total').notNull(),
  leaseHash: text('lease_hash'), leaseUntil: integer('lease_until').notNull(),createdBy:text('created_by')
},table=>[uniqueIndex('scan_jobs_one_active_agent').on(table.agentId).where(sql`${table.status} IN ('queued','running')`)]);
export const remoteSessions = sqliteTable('remote_sessions', {
  id:text('id').primaryKey(),agentId:text('agent_id').notNull(),generation:integer('generation').notNull(),ownerHash:text('owner_hash').notNull(),status:text('status').notNull(),
  createdAt:integer('created_at').notNull(),expiresAt:integer('expires_at').notNull(),viewerUntil:integer('viewer_until').notNull(),agentUntil:integer('agent_until').notNull(),
  leaseHash:text('lease_hash'),frameRevision:integer('frame_revision').notNull().default(0),inputSeq:integer('input_seq').notNull().default(0),inputAck:integer('input_ack').notNull().default(0),messageCipher:text('message_cipher'),mode:text('mode').notNull().default('desktop'),terminalCipher:text('terminal_cipher'),transferSeq:integer('transfer_seq').notNull().default(0)
},table=>[uniqueIndex('remote_one_active_agent').on(table.agentId).where(sql`${table.status} IN ('requested','preparing','active')`)]);
export const remoteInputs = sqliteTable('remote_inputs', {
  sessionId:text('session_id').notNull(),seq:integer('seq').notNull(),createdAt:integer('created_at').notNull(),inputCipher:text('input_cipher').notNull()
},table=>[primaryKey({columns:[table.sessionId,table.seq]})]);
export const remoteFileCommands=sqliteTable('remote_file_commands',{
  sessionId:text('session_id').notNull(),seq:integer('seq').notNull(),status:text('status').notNull(),createdAt:integer('created_at').notNull(),specCipher:text('spec_cipher').notNull(),resultCipher:text('result_cipher')
},table=>[primaryKey({columns:[table.sessionId,table.seq]}),uniqueIndex('remote_files_one_pending').on(table.sessionId).where(sql`${table.status} IN ('queued','running')`)]);
export const terminalCommands=sqliteTable('terminal_commands',{
  sessionId:text('session_id').notNull(),seq:integer('seq').notNull(),createdAt:integer('created_at').notNull(),status:text('status').notNull(),specCipher:text('spec_cipher').notNull(),resultCipher:text('result_cipher'),revision:integer('revision').notNull().default(0),cancelRequested:integer('cancel_requested').notNull().default(0)
},table=>[primaryKey({columns:[table.sessionId,table.seq]}),uniqueIndex('terminal_one_pending_command').on(table.sessionId).where(sql`${table.status} IN ('queued','running')`)]);

export const aiJobs=sqliteTable('ai_jobs',{
 id:text('id').primaryKey(),agentId:text('agent_id').notNull(),userId:text('user_id').notNull(),userVersion:integer('user_version').notNull(),sessionHash:text('session_hash').notNull(),generation:integer('generation').notNull(),status:text('status').notNull(),requestCipher:text('request_cipher').notNull(),resultCipher:text('result_cipher'),leaseHash:text('lease_hash'),createdAt:integer('created_at').notNull(),expiresAt:integer('expires_at').notNull()
},table=>[uniqueIndex('ai_jobs_one_active_agent').on(table.agentId).where(sql`${table.status} IN ('queued','running')`)]);

export const chatHistoryState=sqliteTable('chat_history_state',{
  id:integer('id').primaryKey(),epoch:integer('epoch').notNull().default(0)
});
export const chatConversations=sqliteTable('chat_conversations',{
  id:text('id').primaryKey(),userId:text('user_id').notNull().references(()=>users.id,{onDelete:'cascade'}),epoch:integer('epoch').notNull(),revision:integer('revision').notNull(),titleCipher:text('title_cipher').notNull(),contentCipher:text('content_cipher').notNull(),updatedAt:integer('updated_at').notNull()
},table=>[index('chat_conversations_user_updated').on(table.userId,table.updatedAt)]);

export const chatApiConfig=sqliteTable('chat_api_config',{
  id:integer('id').primaryKey(),keyCipher:text('key_cipher'),revision:integer('revision').notNull().default(0)
});
export const chatApiUsage=sqliteTable('chat_api_usage',{
  userId:text('user_id').primaryKey().references(()=>users.id,{onDelete:'cascade'}),windowStart:integer('window_start').notNull(),requests:integer('requests').notNull(),lease:text('lease').notNull(),leaseUntil:integer('lease_until').notNull()
});

export const endpointStates=sqliteTable('endpoint_states',{
 agentId:text('agent_id').primaryKey().references(()=>scanAgents.id,{onDelete:'cascade'}),generation:integer('generation').notNull(),collectedAt:integer('collected_at').notNull(),receivedAt:integer('received_at').notNull(),snapshotCipher:text('snapshot_cipher').notNull()
});
export const endpointSoftware=sqliteTable('endpoint_software',{
 agentId:text('agent_id').primaryKey().references(()=>scanAgents.id,{onDelete:'cascade'}),generation:integer('generation').notNull(),collectedAt:integer('collected_at').notNull(),receivedAt:integer('received_at').notNull(),fingerprint:text('fingerprint').notNull(),softwareCipher:text('software_cipher').notNull()
});
export const endpointVulnerabilities=sqliteTable('endpoint_vulnerabilities',{
 agentId:text('agent_id').primaryKey().references(()=>scanAgents.id,{onDelete:'cascade'}),fingerprint:text('fingerprint').notNull(),checkedAt:integer('checked_at').notNull(),resultCipher:text('result_cipher').notNull()
});
export const endpointIgnoreRules=sqliteTable('endpoint_ignore_rules',{
 id:text('id').primaryKey(),agentId:text('agent_id').notNull(),fingerprint:text('fingerprint').notNull(),labelCipher:text('label_cipher').notNull(),createdBy:text('created_by').notNull(),createdAt:integer('created_at').notNull()
},table=>[uniqueIndex('endpoint_ignore_rules_unique').on(table.agentId,table.fingerprint)]);
export const endpointGlobalPolicy=sqliteTable('endpoint_global_policy',{
 id:integer('id').primaryKey(),revision:integer('revision').notNull(),policyCipher:text('policy_cipher').notNull(),updatedBy:text('updated_by').notNull(),updatedAt:integer('updated_at').notNull()
});
export const endpointPolicies=sqliteTable('endpoint_policies',{
 agentId:text('agent_id').primaryKey().references(()=>scanAgents.id,{onDelete:'cascade'}),revision:integer('revision').notNull(),policyCipher:text('policy_cipher').notNull(),updatedBy:text('updated_by').notNull(),updatedAt:integer('updated_at').notNull()
});
export const endpointEvents=sqliteTable('endpoint_events',{
 agentId:text('agent_id').notNull().references(()=>scanAgents.id,{onDelete:'cascade'}),eventKey:text('event_key').notNull(),occurredAt:integer('occurred_at').notNull(),receivedAt:integer('received_at').notNull(),status:text('status').notNull(),severity:text('severity').notNull(),eventCipher:text('event_cipher').notNull(),acknowledgedAt:integer('acknowledged_at'),acknowledgedBy:text('acknowledged_by')
},table=>[primaryKey({columns:[table.agentId,table.eventKey]}),index('endpoint_events_agent_time').on(table.agentId,table.occurredAt),index('endpoint_events_open').on(table.agentId,table.status,table.acknowledgedAt)]);
export const endpointCommands=sqliteTable('endpoint_commands',{
 id:text('id').primaryKey(),agentId:text('agent_id').notNull().references(()=>scanAgents.id,{onDelete:'cascade'}),generation:integer('generation').notNull(),requestedBy:text('requested_by').notNull(),userVersion:integer('user_version').notNull(),action:text('action').notNull(),status:text('status').notNull(),createdAt:integer('created_at').notNull(),updatedAt:integer('updated_at').notNull(),expiresAt:integer('expires_at').notNull(),leaseHash:text('lease_hash'),resultCipher:text('result_cipher')
},table=>[index('endpoint_commands_agent_status').on(table.agentId,table.status)]);

export const fleetGroups=sqliteTable('fleet_groups',{
  id:integer('id').primaryKey(),generation:integer('generation').notNull(),revision:integer('revision').notNull(),configCipher:text('config_cipher').notNull(),updatedAt:integer('updated_at').notNull()
});

export const accessGroups=sqliteTable('access_groups',{
  id:integer('id').primaryKey(),generation:integer('generation').notNull(),revision:integer('revision').notNull(),configCipher:text('config_cipher').notNull(),updatedAt:integer('updated_at').notNull()
});

// Failed code attempts are counted per keyed IP hash, never globally.
export const loginThrottle=sqliteTable('login_throttle',{
  key:text('key').primaryKey(),failures:integer('failures').notNull().default(0),blockedUntil:integer('blocked_until').notNull().default(0),
  lease:text('lease'),leaseUntil:integer('lease_until').notNull().default(0),updatedAt:integer('updated_at').notNull()
});
// One-time secret links: ciphertext only, deleted when opened or expired.
export const sharedSecrets=sqliteTable('shared_secrets',{
  idHash:text('id_hash').primaryKey(),cipher:text('cipher').notNull(),createdBy:text('created_by').notNull(),createdAt:integer('created_at').notNull(),expiresAt:integer('expires_at').notNull()
},table=>[index('shared_secrets_owner').on(table.createdBy,table.expiresAt),index('shared_secrets_expiry').on(table.expiresAt)]);
// Application journal shown in Settings, kept 30 days.
export const appLogs=sqliteTable('app_logs',{
  id:text('id').primaryKey(),createdAt:integer('created_at').notNull(),level:text('level').notNull(),kind:text('kind').notNull(),detailsCipher:text('details_cipher').notNull()
},table=>[index('app_logs_time').on(table.createdAt)]);
// Object storage kept in D1 (used when no R2 bucket is bound). Ciphertext only; each object is
// stored as base64 chunks under a revision so a replacement is never half-visible.
export const objects=sqliteTable('objects',{
  key:text('key').primaryKey(),rev:text('rev').notNull(),size:integer('size').notNull(),metaJson:text('meta_json').notNull(),createdAt:integer('created_at').notNull()
},table=>[index('objects_created').on(table.createdAt)]);
export const vaultJournal=sqliteTable('vault_journal',{
  version:integer('version').primaryKey(),baseKey:text('base_key').notNull(),data:text('data').notNull(),bytes:integer('bytes').notNull(),createdAt:integer('created_at').notNull()
},table=>[index('vault_journal_base').on(table.baseKey,table.version)]);
export const objectChunks=sqliteTable('object_chunks',{
  key:text('key').notNull(),rev:text('rev').notNull(),idx:integer('idx').notNull(),data:text('data').notNull()
},table=>[primaryKey({columns:[table.key,table.rev,table.idx]})]);

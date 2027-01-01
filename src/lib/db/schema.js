// ⚠️ AGENT/DEV: Bump this by +1 EVERY TIME you change the schema below
// (add/remove/alter a table, column, or index in TABLES). It drives the
// pre-change safety backup in migrate.js: when the stored version is lower,
// one lightweight DB backup is taken before applying schema changes. Forgetting
// to bump only skips that backup — it does NOT break the additive auto-sync.
export const SCHEMA_VERSION = 14;

export const PRAGMA_SQL = `
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA temp_store = MEMORY;
PRAGMA mmap_size = 30000000;
PRAGMA cache_size = -64000;
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;
`;

// Declarative current schema. Used by syncSchemaFromTables() to
// auto-add missing tables/columns/indexes after versioned migrations.
// For destructive changes (drop/rename/type-change), write a migration file.
export const TABLES = {
  _meta: {
    columns: {
      key: "TEXT PRIMARY KEY",
      value: "TEXT NOT NULL",
    },
  },
  settings: {
    columns: {
      id: "INTEGER PRIMARY KEY CHECK (id = 1)",
      data: "TEXT NOT NULL",
    },
  },
  providerConnections: {
    columns: {
      id: "TEXT PRIMARY KEY",
      provider: "TEXT NOT NULL",
      authType: "TEXT NOT NULL",
      name: "TEXT",
      email: "TEXT",
      priority: "INTEGER",
      isActive: "INTEGER DEFAULT 1",
      data: "TEXT NOT NULL",
      createdAt: "TEXT NOT NULL",
      updatedAt: "TEXT NOT NULL",
    },
    indexes: [
      "CREATE INDEX IF NOT EXISTS idx_pc_provider ON providerConnections(provider)",
      "CREATE INDEX IF NOT EXISTS idx_pc_provider_active ON providerConnections(provider, isActive)",
      "CREATE INDEX IF NOT EXISTS idx_pc_priority ON providerConnections(provider, priority)",
    ],
  },
  providerNodes: {
    columns: {
      id: "TEXT PRIMARY KEY",
      type: "TEXT",
      name: "TEXT",
      data: "TEXT NOT NULL",
      createdAt: "TEXT NOT NULL",
      updatedAt: "TEXT NOT NULL",
    },
    indexes: ["CREATE INDEX IF NOT EXISTS idx_pn_type ON providerNodes(type)"],
  },
  proxyPools: {
    columns: {
      id: "TEXT PRIMARY KEY",
      isActive: "INTEGER DEFAULT 1",
      testStatus: "TEXT",
      data: "TEXT NOT NULL",
      createdAt: "TEXT NOT NULL",
      updatedAt: "TEXT NOT NULL",
    },
    indexes: [
      "CREATE INDEX IF NOT EXISTS idx_pp_active ON proxyPools(isActive)",
      "CREATE INDEX IF NOT EXISTS idx_pp_status ON proxyPools(testStatus)",
    ],
  },
  apiKeys: {
    columns: {
      id: "TEXT PRIMARY KEY",
      key: "TEXT UNIQUE NOT NULL",
      name: "TEXT",
      machineId: "TEXT",
      isActive: "INTEGER DEFAULT 1",
      createdAt: "TEXT NOT NULL",
      forceModel: "TEXT",
      forceThinking: "TEXT",
      forceRules: "TEXT",
      ownerUserId: "TEXT",
      // Per-key access control. Additive columns, picked up by
      // syncSchemaFromTables() on boot; existing rows read as unrestricted (0).
      accessRestricted: "INTEGER DEFAULT 0",
      accessAllow: "TEXT",
      // Per-key system instruction, injected after the global custom prompt.
      customPrompt: "TEXT",
      // Requests per minute. NULL means no request rate limit.
      requestLimit: "INTEGER",
    },
    indexes: [
      "CREATE INDEX IF NOT EXISTS idx_ak_key ON apiKeys(key)",
      "CREATE INDEX IF NOT EXISTS idx_ak_owner ON apiKeys(ownerUserId)",
    ],
  },
  plans: {
    columns: {
      id: "TEXT PRIMARY KEY",
      name: "TEXT NOT NULL UNIQUE",
      tokenLimit: "INTEGER",
      providerLimits: "TEXT NOT NULL",
      // Spend limit template JSON (rules, blocked, allowOnly). Legacy token
      // columns stay for old rows but are no longer used for enforcement.
      limits: "TEXT",
      createdAt: "TEXT NOT NULL",
      updatedAt: "TEXT NOT NULL",
    },
  },
  users: {
    columns: {
      id: "TEXT PRIMARY KEY",
      username: "TEXT NOT NULL UNIQUE",
      passwordHash: "TEXT NOT NULL",
      role: "TEXT NOT NULL",
      // An operator is stored as role "user" plus this flag: a version that does
      // not know the role treats the login as a plain user, never as an admin.
      operator: "INTEGER DEFAULT 0",
      planId: "TEXT",
      isActive: "INTEGER DEFAULT 1",
      tokenLimit: "INTEGER",
      providerLimits: "TEXT",
      // Account (person) fields. loginEnabled=0 means dashboard login is off;
      // passwordHash then holds an unusable random hash.
      displayName: "TEXT",
      note: "TEXT",
      loginEnabled: "INTEGER DEFAULT 0",
      limits: "TEXT",
      discordId: "TEXT",
      lastLoginAt: "TEXT",
      sessionVersion: "INTEGER DEFAULT 0",
      createdAt: "TEXT NOT NULL",
      updatedAt: "TEXT NOT NULL",
    },
    indexes: [
      "CREATE INDEX IF NOT EXISTS idx_users_username ON users(username)",
      "CREATE UNIQUE INDEX IF NOT EXISTS idx_users_discordId ON users(discordId)",
    ],
  },
  access_audit: {
    columns: {
      id: "INTEGER PRIMARY KEY AUTOINCREMENT",
      at: "TEXT NOT NULL",
      actorUserId: "TEXT",
      actorUsername: "TEXT",
      targetUserId: "TEXT",
      targetUsername: "TEXT",
      action: "TEXT NOT NULL",
      detail: "TEXT",
    },
    indexes: ["CREATE INDEX IF NOT EXISTS idx_access_audit_id ON access_audit(id DESC)"],
  },
  combos: {
    columns: {
      id: "TEXT PRIMARY KEY",
      name: "TEXT UNIQUE NOT NULL",
      kind: "TEXT",
      models: "TEXT NOT NULL",
      steps: "TEXT",
      createdAt: "TEXT NOT NULL",
      updatedAt: "TEXT NOT NULL",
    },
    indexes: ["CREATE INDEX IF NOT EXISTS idx_combo_name ON combos(name)"],
  },
  kv: {
    columns: {
      scope: "TEXT NOT NULL",
      key: "TEXT NOT NULL",
      value: "TEXT NOT NULL",
    },
    primaryKey: "PRIMARY KEY (scope, key)",
    indexes: ["CREATE INDEX IF NOT EXISTS idx_kv_scope ON kv(scope)"],
  },
  usageHistory: {
    columns: {
      id: "INTEGER PRIMARY KEY AUTOINCREMENT",
      timestamp: "TEXT NOT NULL",
      provider: "TEXT",
      model: "TEXT",
      connectionId: "TEXT",
      apiKey: "TEXT",
      endpoint: "TEXT",
      promptTokens: "INTEGER DEFAULT 0",
      completionTokens: "INTEGER DEFAULT 0",
      cost: "REAL DEFAULT 0",
      status: "TEXT",
      tokens: "TEXT",
      meta: "TEXT",
      clientIp: "TEXT",
    },
    indexes: [
      "CREATE INDEX IF NOT EXISTS idx_uh_ts ON usageHistory(timestamp DESC)",
      "CREATE INDEX IF NOT EXISTS idx_uh_provider ON usageHistory(provider)",
      "CREATE INDEX IF NOT EXISTS idx_uh_model ON usageHistory(model)",
      "CREATE INDEX IF NOT EXISTS idx_uh_ts_provider_cost ON usageHistory(timestamp, provider, cost)",
      "CREATE INDEX IF NOT EXISTS idx_uh_ts_model_provider_cost ON usageHistory(timestamp, model, provider, cost)",
      "CREATE INDEX IF NOT EXISTS idx_uh_conn ON usageHistory(connectionId)",
      "CREATE INDEX IF NOT EXISTS idx_uh_apikey ON usageHistory(apiKey)",
      "CREATE INDEX IF NOT EXISTS idx_uh_clientip ON usageHistory(clientIp)",
    ],
  },
  usageDaily: {
    columns: {
      dateKey: "TEXT PRIMARY KEY",
      data: "TEXT NOT NULL",
    },
  },
  share_links: {
    columns: {
      id: "TEXT PRIMARY KEY",
      apiKeyId: "TEXT NOT NULL",
      secretHash: "TEXT NOT NULL",
      // Encrypted copy of the secret so an admin can show the link again. Never
      // used to authenticate; cleared when the link is revoked.
      secretEnc: "TEXT",
      createdAt: "TEXT NOT NULL",
      createdBy: "TEXT",
      expiresAt: "TEXT",
      revokedAt: "TEXT",
      lastUsedAt: "TEXT",
    },
    indexes: ["CREATE INDEX IF NOT EXISTS idx_share_links_apiKeyId ON share_links(apiKeyId)"],
  },
  // Live sessions (one row per conversation, metrics only, no content).
  // Written from memory every few seconds by open-sse/services/liveSessions.js.
  sessions: {
    columns: {
      id: "TEXT PRIMARY KEY",
      lastSeenAt: "INTEGER NOT NULL",
      data: "TEXT NOT NULL",
    },
    indexes: ["CREATE INDEX IF NOT EXISTS idx_sessions_seen ON sessions(lastSeenAt DESC)"],
  },
  // Operator messages to one session or to all ("*"), with the position each
  // session received them at, so they replay byte-identically.
  sessionInstructions: {
    columns: {
      id: "TEXT PRIMARY KEY",
      createdAt: "INTEGER NOT NULL",
      data: "TEXT NOT NULL",
    },
    indexes: ["CREATE INDEX IF NOT EXISTS idx_si_created ON sessionInstructions(createdAt DESC)"],
  },
  hybridClsPolicies: {
    columns: {
      connectionId: "TEXT PRIMARY KEY REFERENCES providerConnections(id) ON DELETE CASCADE",
      endpoint: "TEXT NOT NULL",
      model: "TEXT",
      enabled: "INTEGER NOT NULL",
      policy: "TEXT NOT NULL",
    },
  },
  hybridClsRollup: {
    columns: {
      bucket: "INTEGER NOT NULL",
      connectionId: "TEXT NOT NULL",
      model: "TEXT NOT NULL",
      reason: "TEXT NOT NULL",
      requests: "INTEGER NOT NULL",
      cls: "INTEGER NOT NULL",
      standard: "INTEGER NOT NULL",
      hits: "INTEGER NOT NULL",
      diffs: "INTEGER NOT NULL",
      spills: "INTEGER NOT NULL",
      contextTokens: "INTEGER NOT NULL",
      queryTokens: "INTEGER NOT NULL",
      hippocampusTokens: "INTEGER NOT NULL",
      tttStepsRun: "INTEGER NOT NULL DEFAULT 0",
      retainedSpans: "INTEGER NOT NULL DEFAULT 0",
      evictedCandidates: "INTEGER NOT NULL DEFAULT 0",
      peakAdapterBytes: "INTEGER",
      prefillMs: "REAL NOT NULL",
      queryMs: "REAL NOT NULL",
      peakRegisterBytes: "INTEGER",
      peakKvBytes: "INTEGER",
      peakSessions: "INTEGER",
    },
    primaryKey: "PRIMARY KEY (bucket, connectionId, model, reason)",
  },
  requestDetails: {
    columns: {
      id: "TEXT PRIMARY KEY",
      timestamp: "TEXT NOT NULL",
      provider: "TEXT",
      model: "TEXT",
      connectionId: "TEXT",
      status: "TEXT",
      data: "TEXT NOT NULL",
    },
    indexes: [
      "CREATE INDEX IF NOT EXISTS idx_rd_ts ON requestDetails(timestamp DESC)",
      "CREATE INDEX IF NOT EXISTS idx_rd_provider ON requestDetails(provider)",
      "CREATE INDEX IF NOT EXISTS idx_rd_model ON requestDetails(model)",
      "CREATE INDEX IF NOT EXISTS idx_rd_conn ON requestDetails(connectionId)",
    ],
  },
  // One row per failed upstream attempt (see repos/requestErrorsRepo.js). Added
  // through the additive sync without a SCHEMA_VERSION bump: nothing existing
  // changes, so the full safety backup on boot is not needed.
  requestErrors: {
    columns: {
      id: "INTEGER PRIMARY KEY AUTOINCREMENT",
      timestamp: "TEXT NOT NULL",
      provider: "TEXT NOT NULL",
      model: "TEXT NOT NULL",
      requestedModel: "TEXT",
      connectionId: "TEXT NOT NULL DEFAULT ''",
      keyHash: "TEXT",
      clientTool: "TEXT",
      status: "INTEGER NOT NULL",
      message: "TEXT",
      durationMs: "INTEGER",
    },
    indexes: [
      "CREATE INDEX IF NOT EXISTS idx_re_ts_dims ON requestErrors(timestamp, status, provider, model, connectionId)",
    ],
  },
  // Admin-managed probe tasks. revision is written to probes.promptVersion and
  // bumps whenever old speeds stop being comparable.
  // Limit resets and reset tokens (see repos/eventsRepo.js).
  events: {
    columns: {
      id: "INTEGER PRIMARY KEY AUTOINCREMENT",
      timestamp: "TEXT NOT NULL",
      type: "TEXT NOT NULL",
      provider: "TEXT NOT NULL",
      connectionId: "TEXT NOT NULL",
      accountName: "TEXT NOT NULL DEFAULT ''",
      title: "TEXT NOT NULL",
      detail: "TEXT",
      dedupeKey: "TEXT NOT NULL UNIQUE",
    },
    indexes: ["CREATE INDEX IF NOT EXISTS idx_events_ts ON events(timestamp DESC)"],
  },
  probeTasks: {
    columns: {
      id: "TEXT PRIMARY KEY",
      name: "TEXT NOT NULL",
      enabled: "INTEGER NOT NULL DEFAULT 1",
      provider: "TEXT NOT NULL",
      connectionId: "TEXT",
      model: "TEXT",
      prompt: "TEXT NOT NULL",
      maxTokens: "INTEGER NOT NULL",
      intervalSec: "INTEGER NOT NULL",
      timeoutSec: "INTEGER NOT NULL",
      revision: "INTEGER NOT NULL DEFAULT 1",
      lastRunAt: "TEXT",
      // Set while a run is active, so the other container of a deploy waits.
      leaseUntil: "TEXT",
      createdAt: "TEXT NOT NULL",
      updatedAt: "TEXT NOT NULL",
    },
  },
  probes: {
    columns: {
      id: "TEXT PRIMARY KEY",
      timestamp: "TEXT NOT NULL",
      connectionId: "TEXT NOT NULL",
      accountName: "TEXT NOT NULL DEFAULT ''",
      model: "TEXT NOT NULL",
      promptVersion: "INTEGER NOT NULL DEFAULT 1",
      ok: "INTEGER NOT NULL DEFAULT 0",
      ttftMs: "INTEGER",
      genMs: "INTEGER",
      totalMs: "INTEGER",
      outputTokens: "INTEGER",
      reasoningTokens: "INTEGER",
      tps: "REAL",
      status: "TEXT NOT NULL DEFAULT 'ok'",
      error: "TEXT",
      taskId: "TEXT",
    },
    indexes: [
      "CREATE INDEX IF NOT EXISTS idx_probes_task_ts ON probes(taskId, timestamp DESC)",
      "CREATE INDEX IF NOT EXISTS idx_probes_ts ON probes(timestamp DESC)",
      "CREATE INDEX IF NOT EXISTS idx_probes_conn_ts ON probes(connectionId, timestamp DESC)",
    ],
  },
  // Speed of every streamed answer, for the Limits page. Created by the additive
  // sync, no SCHEMA_VERSION bump: nothing existing changes.
  requestSpeed: {
    columns: {
      id: "INTEGER PRIMARY KEY AUTOINCREMENT",
      timestamp: "TEXT NOT NULL",
      provider: "TEXT NOT NULL",
      connectionId: "TEXT NOT NULL DEFAULT ''",
      model: "TEXT NOT NULL",
      ttftMs: "INTEGER NOT NULL",
      genMs: "INTEGER NOT NULL",
      outputTokens: "INTEGER NOT NULL",
      contextTokens: "INTEGER NOT NULL DEFAULT 0",
    },
    indexes: ["CREATE INDEX IF NOT EXISTS idx_request_speed_ts ON requestSpeed(timestamp)"],
  },
};


export function buildCreateTableSql(name, def) {
  const cols = Object.entries(def.columns).map(([k, v]) => `${k} ${v}`);
  if (def.primaryKey) cols.push(def.primaryKey);
  return `CREATE TABLE IF NOT EXISTS ${name} (${cols.join(", ")})`;
}

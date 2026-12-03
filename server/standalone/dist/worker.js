var __defProp = Object.defineProperty;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });
var __esm = (fn, res, err) => function __init() {
  if (err) throw err[0];
  try {
    return fn && (res = (0, fn[__getOwnPropNames(fn)[0]])(fn = 0)), res;
  } catch (e) {
    throw err = [e], e;
  }
};
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};

// ../lib/wolfguard/retention.mjs
async function retainRecentLogs(env, now) {
  const previous = runs.get(env.DB);
  if (previous && now >= previous.at && now - previous.at < 36e5) return previous.work;
  const cutoff = now - LOG_RETENTION_MS;
  const work = env.DB.batch([
    env.DB.prepare("DELETE FROM endpoint_events WHERE occurred_at<?").bind(cutoff),
    env.DB.prepare("DELETE FROM endpoint_commands WHERE updated_at<? AND status NOT IN ('queued','running')").bind(
      cutoff
    ),
    env.DB.prepare("DELETE FROM scan_jobs WHERE updated_at<? AND status NOT IN ('queued','running')").bind(cutoff),
    env.DB.prepare(
      "DELETE FROM scan_intelligence WHERE NOT EXISTS(SELECT 1 FROM scan_jobs WHERE scan_jobs.id=scan_intelligence.job_id)"
    ),
    env.DB.prepare("DELETE FROM permission_audit WHERE created_at<?").bind(cutoff),
    env.DB.prepare("DELETE FROM app_logs WHERE created_at<?").bind(cutoff),
    env.DB.prepare("DELETE FROM shared_secrets WHERE expires_at<=?").bind(now),
    // Throttle rows of addresses that have been quiet for a day.
    env.DB.prepare("DELETE FROM login_throttle WHERE blocked_until<? AND lease_until<? AND updated_at<?").bind(
      now,
      now,
      now - 864e5
    )
  ]).catch((error) => {
    runs.delete(env.DB);
    throw error;
  });
  runs.set(env.DB, { at: now, work });
  await work;
}
var LOG_RETENTION_MS, runs;
var init_retention = __esm({
  "../lib/wolfguard/retention.mjs"() {
    LOG_RETENTION_MS = 30 * 864e5;
    runs = /* @__PURE__ */ new WeakMap();
    __name(retainRecentLogs, "retainRecentLogs");
  }
});

// ../lib/wolfguard/permissions.mjs
function profilePolicy(id = "guest") {
  if (id === "full") id = "admin";
  if (id === "none") return { ...profilePolicy("guest"), profile: id };
  if (id === "reader") {
    const policy = profilePolicy("observer");
    policy.profile = id;
    policy.sections.users = "deny";
    policy.sections.access = "deny";
    return policy;
  }
  if (id === "endpoint-manager") {
    const policy = profilePolicy("none");
    policy.profile = id;
    policy.sections.agents = "write";
    policy.sections.edr = "write";
    policy.sections.tools = "write";
    return policy;
  }
  const profile = PERMISSION_PROFILES.find((p) => p.id === id);
  if (!profile) throw new Error("Profil inconnu.");
  if (profile.legacy)
    return normalizePolicy({
      version: 1,
      profile: "legacy",
      grants: PERMISSION_KEYS.filter(
        (key2) => !key2.startsWith("users.") && !key2.startsWith("access.") && !key2.startsWith("ai.") && !["agents.pair", "agents.revoke", "edr.manage", "edr.acknowledge", "remote.files"].includes(key2)
      ),
      agents: null,
      scopes: { library: { mode: "all", folders: {}, items: {} }, vault: { mode: "all", folders: {}, items: {} } },
      expiresAt: null
    });
  const sections = profile.sections ? { ...profile.sections } : Object.fromEntries(SECTION_IDS.map((section) => [section, profile.admin ? "write" : "deny"]));
  return normalizePolicy({ version: 2, admin: profile.admin, sections, expiresAt: null, profile: id });
}
function normalizePolicy(input) {
  if (input?.version === 1) {
    if (!Array.isArray(input.grants) || input.grants.some((key2) => !PERMISSION_KEYS.includes(key2) && key2 !== "vault.all"))
      throw new Error("Droits h\xE9rit\xE9s invalides.");
    const sections2 = Object.fromEntries(
      SECTION_IDS.map((id) => [
        id,
        input.grants.some(
          (key2) => key2.startsWith(id + ".") && !["read", "secrets", "export", "use"].includes(key2.slice(id.length + 1))
        ) ? "write" : input.grants.some((key2) => key2.startsWith(id + ".")) ? "read" : "deny"
      ])
    );
    input = {
      ...input,
      version: 2,
      admin: false,
      sections: sections2,
      legacyGrants: input.grants.filter((key2) => key2 !== "vault.all")
    };
  }
  if (!input || input.version !== 2 || typeof input.admin !== "boolean") throw new Error("Liste de droits invalide.");
  const sections = {};
  for (const section of SECTION_IDS) {
    const level = ["data", "website"].includes(section) && !own(input.sections || {}, section) ? "deny" : input.sections?.[section];
    if (!["read", "write", "deny"].includes(level)) throw new Error("Niveau de section invalide : " + section);
    sections[section] = level;
  }
  const expiry = input.expiresAt ?? null;
  if (expiry !== null && (!Number.isSafeInteger(expiry) || expiry < 1 || expiry > 864e13))
    throw new Error("Date de fin invalide.");
  if (input.agents !== void 0 && input.agents !== null && (!Array.isArray(input.agents) || input.agents.length > 200 || input.agents.some((id) => !/^[a-f0-9]{32}$/.test(id))))
    throw new Error("Liste de postes invalide.");
  const agents = input.agents === void 0 || input.agents === null ? null : [...new Set(input.agents)];
  let individual = {};
  if (input.agentLevels !== void 0) {
    const levels = input.agentLevels;
    if (!levels || typeof levels !== "object" || Array.isArray(levels) || Object.keys(levels).length > 200 || Object.entries(levels).some(
      ([id, level]) => !/^[a-f0-9]{32}$/.test(id) || !["read", "write", "deny"].includes(level)
    ))
      throw new Error("Droits par poste invalides.");
    individual = { agentLevels: Object.fromEntries(Object.entries(levels)) };
  }
  if (input.groupLevels !== void 0) {
    const levels = input.groupLevels;
    if (!levels || typeof levels !== "object" || Array.isArray(levels) || Object.keys(levels).length > 250 || Object.entries(levels).some(
      ([id, level]) => !validId(id) || id.length > 100 || ["__proto__", "constructor", "prototype"].includes(id) || !["read", "write", "deny"].includes(level)
    ))
      throw new Error("Droits par groupe invalides.");
    individual = { groupLevels: Object.fromEntries(Object.entries(levels)) };
  }
  let compatibility = {};
  if (input.legacyGrants) {
    if (!Array.isArray(input.legacyGrants) || input.legacyGrants.some((key2) => !PERMISSION_KEYS.includes(key2)))
      throw new Error("Droits h\xE9rit\xE9s invalides.");
    const scopes = {};
    for (const section of ["library", "vault"]) {
      const scope = input.scopes?.[section] || { mode: "all", folders: {}, items: {} };
      if (!["all", "selected"].includes(scope.mode)) throw new Error("P\xE9rim\xE8tre invalide.");
      scopes[section] = { mode: scope.mode };
      for (const kind of ["folders", "items"]) {
        const rules = scope[kind];
        if (!rules || typeof rules !== "object" || Array.isArray(rules) || Object.keys(rules).length > 2e3)
          throw new Error("R\xE8gles invalides.");
        scopes[section][kind] = {};
        for (const [id, level] of Object.entries(rules)) {
          if (!validId(id) || ["__proto__", "prototype", "constructor"].includes(id) || !["deny", "read", "write"].includes(level))
            throw new Error("R\xE8gle invalide.");
          scopes[section][kind][id] = level;
        }
      }
    }
    compatibility = { legacyGrants: [...new Set(input.legacyGrants)], scopes };
  }
  let actions = {};
  if (input.actionRules !== void 0) {
    const rules = input.actionRules;
    if (!rules || typeof rules !== "object" || Array.isArray(rules) || Object.entries(rules).some(([key2, value]) => !PERMISSION_KEYS.includes(key2) || !["allow", "deny"].includes(value)))
      throw new Error("Autorisations d\xE9taill\xE9es invalides.");
    if (Object.keys(rules).length) actions = { actionRules: Object.fromEntries(Object.entries(rules)) };
  }
  return {
    ...compatibility,
    ...individual,
    ...actions,
    version: 2,
    profile: typeof input.profile === "string" ? input.profile : "custom",
    admin: !!input.admin,
    sections,
    agents,
    expiresAt: expiry
  };
}
function grantsOf(policy) {
  const grants = new Set(policy.admin ? PERMISSION_KEYS : policy.legacyGrants || policy.grants || []);
  for (const [section, level] of Object.entries(policy.legacyGrants || policy.grants ? {} : policy.sections || {})) {
    if (level === "deny") continue;
    const keys = level === "write" ? LEVEL_ACTIONS.write[section] || [] : LEVEL_ACTIONS.read[section] || [];
    for (const key2 of keys) grants.add(key2);
  }
  for (const [key2, rule] of Object.entries(policy.actionRules || {})) if (rule === "allow") grants.add(key2);
  for (const section of ["users", "access"])
    if (grants.has(section + ".manage")) {
      for (const action of GROUP_ACTIONS[section])
        if (action !== "read" && action !== "permissions") grants.add(section + "." + action);
    }
  for (const [key2, rule] of Object.entries(policy.actionRules || {})) if (rule === "deny") grants.delete(key2);
  return [...grants];
}
function can(user, key2, now = Date.now()) {
  if (key2 === "vault.all") return false;
  if (user?.role === "admin") return true;
  const policy = user?.permissions;
  if (!policy) return false;
  if (policy.expiresAt !== null && policy.expiresAt <= now) return false;
  if (policy.actionRules?.[key2] === "deny") return false;
  if (policy.actionRules?.[key2] === "allow") return true;
  if (Object.keys(policy.actionRules || {}).length || policy.legacyGrants || policy.grants) {
    const grants = grantsOf(policy);
    if (key2.endsWith(".write")) {
      const section2 = key2.slice(0, -6);
      return grants.some(
        (grant) => grant.startsWith(section2 + ".") && !["read", "secrets", "export", "use"].includes(grant.split(".").at(-1))
      ) || !GROUP_ACTIONS[section2]?.some((action) => !["read", "secrets", "export", "use"].includes(action)) && (policy.admin || policy.sections?.[section2] === "write") && grants.some((grant) => grant.startsWith(section2 + "."));
    }
    return grants.includes(key2) || SECTION_IDS.includes(key2) && grants.some((grant) => grant.startsWith(key2 + "."));
  }
  if (policy.admin) return true;
  const section = SECTION_IDS.find((id) => key2 === id || key2.startsWith(id + "."));
  if (!section) return false;
  const level = policy.sections?.[section];
  if (level === "write") return true;
  if (level !== "read") return false;
  const readKeys = LEVEL_ACTIONS.read[section] || [];
  return key2 === section || key2 === section + ".read" || readKeys.includes(key2);
}
function canAgent(user, id, now = Date.now(), action = "agents.read") {
  if (!can(user, "agents.read", now) || !can(user, action, now)) return false;
  const policy = user?.permissions;
  if (user?.role === "admin" || policy?.admin) return true;
  if (policy?.groupLevels === void 0 && policy?.agents != null && !policy.agents.includes(id)) return false;
  const level = policy?.groupLevels !== void 0 ? policy.groupLevels[policy.agentGroups?.[id]] ?? "deny" : policy?.agentLevels?.[id] ?? "write";
  if (level === "deny") return false;
  return level === "write" || AGENT_SECTIONS.includes(action) || AGENT_SECTIONS.some((section) => [section + ".read", section + ".export"].includes(action));
}
function recordSection(record, kind = "items") {
  return kind === "folders" ? record.section === "vault" ? "vault" : "library" : record.type === "vault" ? "vault" : "library";
}
function folderById(folders, id) {
  if (!Array.isArray(folders) || !id) return void 0;
  const build = /* @__PURE__ */ __name(() => {
    const positions = /* @__PURE__ */ new Map();
    folders.forEach((row, position2) => row && !positions.has(row.id) && positions.set(row.id, position2));
    const value = { length: folders.length, positions };
    folderIndexes.set(folders, value);
    return value;
  }, "build");
  let index = folderIndexes.get(folders);
  if (!index || index.length !== folders.length) index = build();
  let position = index.positions.get(id);
  if (position !== void 0 && folders[position]?.id === id) return folders[position];
  position = build().positions.get(id);
  return position === void 0 ? void 0 : folders[position];
}
function isInPersonalVault(user, record, kind, folders) {
  if (!user?.id) return false;
  const home = vaultHomeId(user.id);
  if (kind === "folders" && record.id === home) return true;
  let id = kind === "folders" ? record.parentId : record.folderId;
  const seen = /* @__PURE__ */ new Set();
  while (id) {
    if (id === home) return true;
    if (seen.has(id)) return false;
    seen.add(id);
    const folder = folderById(folders, id);
    if (!folder || recordSection(folder, "folders") !== "vault" || isVaultHome(id)) return false;
    id = folder.parentId;
  }
  return false;
}
function recordLevel(user, record, kind, folders, now = Date.now()) {
  const section = recordSection(record, kind);
  if (section === "vault" && user?.id && !isInPersonalVault(user, record, kind, folders)) return "deny";
  if (!can(user, section + ".read", now)) return "deny";
  const scope = user?.permissions?.scopes?.[section];
  let scoped = "write";
  if (scope) {
    const rules = kind === "items" ? scope.items : scope.folders;
    if (own(rules || {}, record.id)) scoped = rules[record.id];
    else {
      let id = kind === "items" ? record.folderId : record.parentId;
      const seen = /* @__PURE__ */ new Set();
      scoped = scope.mode === "all" ? "write" : "deny";
      while (id) {
        if (seen.has(id)) return "deny";
        seen.add(id);
        if (own(scope.folders || {}, id)) {
          scoped = scope.folders[id];
          break;
        }
        id = folderById(folders, id)?.parentId;
      }
    }
  }
  if (scoped === "deny") return "deny";
  if (user.permissions?.resourcePolicies) {
    const levels = user.permissions.resourcePolicies.map(
      (policy) => recordLevel({ ...user, role: "member", permissions: policy }, record, kind, folders, now)
    );
    scoped = levels.includes("write") ? "write" : levels.includes("read") ? "read" : "deny";
    if (scoped === "deny") return "deny";
  }
  return scoped === "write" && can(user, section + ".write", now) ? "write" : "read";
}
function canRecord(user, record, kind, folders, action, now = Date.now()) {
  const section = recordSection(record, kind);
  if (!can(user, section + "." + action, now)) return false;
  const level = recordLevel(user, record, kind, folders, now);
  if (level === "deny" || !["read", "export", "secrets"].includes(action) && level !== "write") return false;
  return !user.permissions?.resourcePolicies || user.permissions.resourcePolicies.some(
    (policy) => canRecord({ ...user, role: "member", permissions: policy }, record, kind, folders, action, now)
  );
}
function requirePermission(user, key2, fail2, now) {
  if (!can(user, key2, now))
    fail2(403, "Ton compte ne dispose pas du droit \xAB " + key2 + " \xBB.", { code: "PERMISSION_DENIED" });
}
function canManagePolicy(actor, target, now = Date.now()) {
  if (actor?.role === "admin") return true;
  const ownPolicy = actor?.permissions;
  if (!ownPolicy) return false;
  if (ownPolicy.expiresAt !== null && (ownPolicy.expiresAt <= now || target.expiresAt === null || target.expiresAt > ownPolicy.expiresAt))
    return false;
  if (grantsOf(target).some((key2) => !can(actor, key2, now))) return false;
  if (ownPolicy.admin) return !target.admin || PERMISSION_KEYS.every((key2) => can(actor, key2, now));
  if (target.admin) return false;
  if (ownPolicy.groupLevels !== void 0) {
    if (target.groupLevels === void 0) return false;
    for (const [id, level] of Object.entries(target.groupLevels))
      if (LEVEL_ORDER[level] > LEVEL_ORDER[ownPolicy.groupLevels[id] ?? "deny"]) return false;
  }
  if (ownPolicy.agents != null && (target.agents == null || target.agents.some((id) => !ownPolicy.agents.includes(id))))
    return false;
  const affected = /* @__PURE__ */ new Set([...Object.keys(ownPolicy.agentLevels || {}), ...Object.keys(target.agentLevels || {})]);
  const targetUser = { role: "member", permissions: target };
  for (const id of affected)
    for (const action of [
      ...PERMISSION_KEYS.filter((key2) => AGENT_SECTIONS.some((section) => key2.startsWith(section + "."))),
      "tools.write"
    ]) {
      if (canAgent(targetUser, id, now, action) && !canAgent(actor, id, now, action)) return false;
    }
  const unrestricted = /* @__PURE__ */ __name((scope) => !scope || scope.mode === "all" && !Object.keys(scope.folders || {}).length && !Object.keys(scope.items || {}).length, "unrestricted");
  for (const key2 of grantsOf(target).filter((key3) => key3.startsWith("library.") || key3.startsWith("vault."))) {
    const section = key2.split(".")[0], sources = (ownPolicy.resourcePolicies || [ownPolicy]).filter(
      (policy) => can({ role: "member", permissions: policy }, key2, now)
    );
    if (!sources.some(
      (policy) => unrestricted(policy.scopes?.[section]) || JSON.stringify(policy.scopes?.[section]) === JSON.stringify(target.scopes?.[section])
    ))
      return false;
  }
  for (const section of ownPolicy.legacyGrants || Object.keys(ownPolicy.actionRules || {}).length ? [] : SECTION_IDS) {
    if (LEVEL_ORDER[target.sections[section]] > LEVEL_ORDER[ownPolicy.sections[section]]) return false;
  }
  if (ownPolicy.expiresAt !== null && (target.expiresAt === null || target.expiresAt > ownPolicy.expiresAt))
    return false;
  return true;
}
var PERMISSION_SECTIONS, SECTION_LEVELS, AGENT_SECTIONS, SECTION_IDS, GROUP_ACTIONS, PERMISSION_KEYS, ACTION_LABELS, PERMISSION_ACTIONS, LEVEL_ACTIONS, PERMISSION_PROFILES, own, validId, LEVEL_ORDER, folderIndexes, vaultHomeId, isVaultHome;
var init_permissions = __esm({
  "../lib/wolfguard/permissions.mjs"() {
    PERMISSION_SECTIONS = [
      ["library", "M\xE9mo"],
      ["vault", "Coffre-fort"],
      ["scan.passive", "Scan passif"],
      ["scan.active", "Scan actif"],
      ["scan.map", "Cartographie"],
      ["scan.vulnerability", "Vuln\xE9rabilit\xE9s"],
      ["remote", "Prise en main"],
      ["agents", "Agents"],
      ["edr", "EDR"],
      ["tools", "Outils"],
      ["users", "Utilisateurs et droits"],
      ["access", "Connexions"],
      ["data", "Donn\xE9es des espaces"],
      ["website", "Site web"]
    ];
    SECTION_LEVELS = [
      ["read", "Lecture"],
      ["write", "\xC9criture"],
      ["deny", "Invisible"]
    ];
    AGENT_SECTIONS = [
      "agents",
      "scan.passive",
      "scan.active",
      "scan.map",
      "scan.vulnerability",
      "edr",
      "remote"
    ];
    SECTION_IDS = PERMISSION_SECTIONS.map(([id]) => id);
    GROUP_ACTIONS = {
      library: ["read", "create", "edit", "delete", "export"],
      vault: ["read", "secrets", "create", "edit", "delete", "export"],
      "scan.passive": ["read", "run", "cancel", "delete", "export"],
      "scan.active": ["read", "run", "cancel", "delete", "export"],
      "scan.map": ["read", "run", "cancel", "delete", "export"],
      "scan.vulnerability": ["read", "run", "cancel", "delete", "export"],
      remote: ["read", "desktop", "terminal", "files"],
      agents: ["read", "pair", "revoke"],
      edr: ["read", "acknowledge", "manage"],
      ai: ["use"],
      tools: ["use"],
      users: ["read", "manage", "create", "edit", "disable", "delete", "reset", "sessions", "mfa", "permissions"],
      access: ["read", "manage", "disconnect", "block", "unblock"],
      data: ["read"],
      website: ["read", "edit", "publish"]
    };
    PERMISSION_KEYS = Object.entries(GROUP_ACTIONS).flatMap(
      ([group, actions]) => actions.map((action) => group + "." + action)
    );
    ACTION_LABELS = {
      read: "Consulter",
      create: "Cr\xE9er",
      edit: "Modifier",
      delete: "Supprimer",
      export: "Exporter",
      secrets: "Consulter les secrets",
      run: "Lancer une analyse",
      cancel: "Arr\xEAter une analyse",
      desktop: "Bureau \xE0 distance",
      terminal: "Terminal distant",
      files: "Transf\xE9rer des fichiers",
      pair: "Associer un poste",
      revoke: "R\xE9voquer un poste",
      acknowledge: "Acquitter les alertes",
      manage: "Administrer",
      permissions: "G\xE9rer les groupes et les droits",
      use: "Utiliser",
      disable: "Activer ou d\xE9sactiver les comptes",
      reset: "R\xE9initialiser les codes",
      sessions: "D\xE9connecter les comptes",
      mfa: "R\xE9initialiser Authenticator",
      publish: "Publier le site",
      disconnect: "D\xE9connecter une session",
      block: "Bloquer une adresse IP",
      unblock: "D\xE9bloquer une adresse IP"
    };
    PERMISSION_ACTIONS = PERMISSION_SECTIONS.flatMap(
      ([section, label]) => (GROUP_ACTIONS[section] || []).map((action) => [section + "." + action, ACTION_LABELS[action], section, label])
    );
    LEVEL_ACTIONS = { read: {}, write: {} };
    for (const [group, actions] of Object.entries(GROUP_ACTIONS)) {
      LEVEL_ACTIONS.write[group] = actions.map((action) => group + "." + action);
      LEVEL_ACTIONS.read[group] = actions.filter((action) => ["read", "use", "secrets", "export"].includes(action)).map((action) => group + "." + action);
    }
    PERMISSION_PROFILES = [
      {
        id: "admin",
        name: "Administrateur",
        description: "\xC9criture partout, droits et acc\xE8s compris.",
        sections: null,
        admin: true
      },
      {
        id: "editor",
        name: "\xC9diteur",
        description: "\xC9criture partout, sauf la gestion des utilisateurs et des droits.",
        sections: Object.fromEntries(SECTION_IDS.map((id) => [id, id === "users" ? "read" : "write"])),
        admin: false
      },
      {
        id: "observer",
        name: "Observateur",
        description: "Lecture partout, aucune modification.",
        sections: Object.fromEntries(SECTION_IDS.map((id) => [id, "read"])),
        admin: false
      },
      {
        id: "guest",
        name: "Invit\xE9",
        description: "Tout est invisible. R\xF4le des nouveaux comptes.",
        sections: Object.fromEntries(SECTION_IDS.map((id) => [id, "deny"])),
        admin: false
      },
      {
        id: "legacy",
        name: "Acc\xE8s existants",
        description: "Droits h\xE9rit\xE9s de la gestion avanc\xE9e pr\xE9c\xE9dente.",
        sections: null,
        admin: false,
        legacy: true
      }
    ];
    __name(profilePolicy, "profilePolicy");
    own = /* @__PURE__ */ __name((obj, key2) => Object.prototype.hasOwnProperty.call(obj, key2), "own");
    validId = /* @__PURE__ */ __name((id) => typeof id === "string" && /^[A-Za-z0-9_-]{1,200}$/.test(id), "validId");
    __name(normalizePolicy, "normalizePolicy");
    __name(grantsOf, "grantsOf");
    __name(can, "can");
    __name(canAgent, "canAgent");
    LEVEL_ORDER = { deny: 0, read: 1, write: 2 };
    __name(recordSection, "recordSection");
    folderIndexes = /* @__PURE__ */ new WeakMap();
    __name(folderById, "folderById");
    vaultHomeId = /* @__PURE__ */ __name((id) => "vault-user-" + id, "vaultHomeId");
    isVaultHome = /* @__PURE__ */ __name((id) => typeof id === "string" && /^vault-user-[a-f0-9]{32}$/.test(id), "isVaultHome");
    __name(isInPersonalVault, "isInPersonalVault");
    __name(recordLevel, "recordLevel");
    __name(canRecord, "canRecord");
    __name(requirePermission, "requirePermission");
    __name(canManagePolicy, "canManagePolicy");
  }
});

// ../lib/wolfguard/agent-access.mjs
async function accessibleAgent(env, user, id, now, action = "agents.read") {
  if (!canAgent(user, id, now, action)) return false;
  const agent = await env.DB.prepare("SELECT restricted FROM scan_agents WHERE id=?").bind(id).first();
  return !agent?.restricted || user?.permissions?.groupLevels !== void 0 || administrator(user, now);
}
var administrator;
var init_agent_access = __esm({
  "../lib/wolfguard/agent-access.mjs"() {
    init_permissions();
    administrator = /* @__PURE__ */ __name((user, now = Date.now()) => user?.role === "admin" || !!(user?.permissions?.admin && can(user, "agents.read", now)), "administrator");
    __name(accessibleAgent, "accessibleAgent");
  }
});

// ../lib/wolfguard/remote-spec.mjs
function desktopInput(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("Action de contr\xF4le invalide.");
  if (raw.type === "release") return { type: "release" };
  if (raw.type === "text") {
    if (typeof raw.text !== "string" || !raw.text || raw.text.length > 500 || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(raw.text))
      throw new Error("Texte invalide.");
    return { type: "text", text: raw.text.replace(/\r\n?/g, "\n") };
  }
  if (raw.type === "key") {
    if (typeof raw.down !== "boolean" || typeof raw.key !== "string" || !(named.has(raw.key) || /^(?:Key[A-Z]|Digit[0-9]|Space|Minus|Equal|BracketLeft|BracketRight|Backslash|Semicolon|Quote|Comma|Period|Slash|Backquote)$/.test(
      raw.key
    )))
      throw new Error("Touche invalide.");
    return { type: "key", key: raw.key, down: raw.down };
  }
  if (["move", "button", "wheel"].includes(raw.type)) {
    if (!Number.isFinite(raw.x) || !Number.isFinite(raw.y) || raw.x < 0 || raw.x > 1 || raw.y < 0 || raw.y > 1)
      throw new Error("Position invalide.");
    const event2 = { type: raw.type, x: raw.x, y: raw.y };
    if (raw.type === "button") {
      if (![0, 1, 2].includes(raw.button) || typeof raw.down !== "boolean") throw new Error("Bouton invalide.");
      return { ...event2, button: raw.button, down: raw.down };
    }
    if (raw.type === "wheel") {
      if (!Number.isInteger(raw.delta) || Math.abs(raw.delta) > 5 || !raw.delta)
        throw new Error("D\xE9filement invalide.");
      return { ...event2, delta: raw.delta };
    }
    return event2;
  }
  throw new Error("Action de contr\xF4le inconnue.");
}
function desktopFrame(raw) {
  if (!raw || !Number.isInteger(raw.width) || !Number.isInteger(raw.height) || raw.width < 1 || raw.height < 1 || raw.width > 8192 || raw.height > 8192 || typeof raw.jpeg !== "string" || raw.jpeg.length > 64e4 || !/^\/9j\/[a-zA-Z0-9+/]*={0,2}$/.test(raw.jpeg))
    throw new Error("Image de bureau invalide.");
  const frame = { width: raw.width, height: raw.height, jpeg: raw.jpeg };
  if (Array.isArray(raw.screens) && raw.screens.length > 1 && raw.screens.length <= 8) {
    const screens = raw.screens.map((screen) => ({ x: screen?.x, y: screen?.y, w: screen?.w, h: screen?.h }));
    const inside = screens.every(
      (s) => [s.x, s.y, s.w, s.h].every(Number.isInteger) && s.x >= 0 && s.y >= 0 && s.w > 0 && s.h > 0 && s.x + s.w <= raw.width && s.y + s.h <= raw.height
    );
    if (inside) frame.screens = screens;
  }
  return frame;
}
var REMOTE_LIVE, named;
var init_remote_spec = __esm({
  "../lib/wolfguard/remote-spec.mjs"() {
    REMOTE_LIVE = ["requested", "preparing", "active"];
    named = /* @__PURE__ */ new Set([
      "Enter",
      "Escape",
      "Tab",
      "Backspace",
      "Delete",
      "Insert",
      "Home",
      "End",
      "PageUp",
      "PageDown",
      "ArrowLeft",
      "ArrowRight",
      "ArrowUp",
      "ArrowDown",
      "Control",
      "Alt",
      "Shift",
      "Meta",
      "CapsLock",
      "ContextMenu",
      ...Array.from({ length: 12 }, (_, index) => "F" + (index + 1))
    ]);
    __name(desktopInput, "desktopInput");
    __name(desktopFrame, "desktopFrame");
  }
});

// ../lib/wolfguard/terminal-spec.mjs
function terminalCommand(value) {
  if (typeof value !== "string" || !value.trim() || value.length > TERMINAL_COMMAND || value.includes("\0"))
    throw new Error("Commande vide, invalide ou trop longue (8 000 caract\xE8res maximum).");
  return value;
}
function terminalResult(value) {
  if (!value || !Number.isSafeInteger(value.seq) || value.seq < 1 || !Number.isSafeInteger(value.revision) || value.revision < 1 || !["running", "completed", "failed", "cancelled"].includes(value.status) || typeof value.stdout !== "string" || typeof value.stderr !== "string" || value.stdout.length + value.stderr.length > TERMINAL_OUTPUT || typeof value.cwd !== "string" || value.cwd.length > 4096 || value.exitCode !== null && !Number.isSafeInteger(value.exitCode) || !["", "interrupted", "timeout", "output-limit"].includes(value.reason))
    throw new Error("R\xE9sultat du terminal invalide.");
  return {
    seq: value.seq,
    revision: value.revision,
    status: value.status,
    stdout: value.stdout,
    stderr: value.stderr,
    cwd: value.cwd,
    exitCode: value.exitCode,
    reason: value.reason
  };
}
var TERMINAL_OUTPUT, TERMINAL_COMMAND;
var init_terminal_spec = __esm({
  "../lib/wolfguard/terminal-spec.mjs"() {
    TERMINAL_OUTPUT = 65536;
    TERMINAL_COMMAND = 8e3;
    __name(terminalCommand, "terminalCommand");
    __name(terminalResult, "terminalResult");
  }
});

// ../lib/wolfguard/terminal.mjs
async function terminalView(env, row, h) {
  const rows = await env.DB.prepare("SELECT * FROM terminal_commands WHERE session_id=? ORDER BY seq DESC LIMIT 20").bind(row.id).all();
  const commands = [];
  for (const item of rows.results.reverse())
    commands.push({
      seq: item.seq,
      command: await h.open(item.spec_cipher, row.id + ":terminal-command:" + item.seq),
      status: item.status,
      cancelRequested: !!item.cancel_requested,
      ...await h.open(item.result_cipher, row.id + ":terminal-result:" + item.seq)
    });
  return {
    mode: "terminal",
    info: await h.open(row.terminal_cipher, row.id + ":terminal-info"),
    sequence: row.input_seq,
    commands
  };
}
async function handleTerminalAPI(path2, data, env, row, now, h) {
  const { fail: fail2, json: json2, seal: seal2, open: open2, closeRemote: closeRemote2 } = h;
  if (row.mode !== "terminal") fail2(409, "Ouvre une session Terminal pour ex\xE9cuter une commande.");
  if (path2 === "/api/remote/terminal/command") {
    if (row.status !== "active") fail2(409, "Le terminal n\u2019est pas connect\xE9.");
    let command;
    try {
      command = terminalCommand(data.command);
    } catch (error) {
      fail2(400, error.message);
    }
    if (!Number.isSafeInteger(data.seq) || data.seq < 1) fail2(400, "Num\xE9ro de commande invalide.");
    if (data.seq <= row.input_seq) return json2({ accepted: false });
    if (data.seq !== row.input_seq + 1) fail2(409, "Ordre des commandes interrompu. Reconnecte le terminal.");
    const cipher = await seal2(command, row.id + ":terminal-command:" + data.seq);
    const [inserted] = await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO terminal_commands(session_id,seq,created_at,status,spec_cipher,revision,cancel_requested) SELECT ?,?,?,'queued',?,0,0 WHERE EXISTS(SELECT 1 FROM remote_sessions WHERE id=? AND status='active' AND input_seq=?) AND NOT EXISTS(SELECT 1 FROM terminal_commands WHERE session_id=? AND status IN ('queued','running')) ON CONFLICT DO NOTHING"
      ).bind(row.id, data.seq, now, cipher, row.id, data.seq - 1, row.id),
      env.DB.prepare(
        "UPDATE remote_sessions SET input_seq=?,viewer_until=? WHERE id=? AND status='active' AND input_seq=? AND EXISTS(SELECT 1 FROM terminal_commands WHERE session_id=? AND seq=?)"
      ).bind(data.seq, now + 12e4, row.id, data.seq - 1, row.id, data.seq)
    ]);
    if (!Number(inserted?.meta?.changes)) fail2(409, "Une commande est d\xE9j\xE0 en cours. Attends sa fin ou interromps-la.");
    await env.DB.prepare("DELETE FROM terminal_commands WHERE session_id=? AND seq<?").bind(row.id, Math.max(1, data.seq - 19)).run();
    return json2({ accepted: true }, 201);
  }
  if (path2 === "/api/remote/terminal/cancel") {
    if (!Number.isSafeInteger(data.seq) || data.seq < 1) fail2(400, "Num\xE9ro de commande invalide.");
    await env.DB.prepare(
      "UPDATE terminal_commands SET cancel_requested=1,status=CASE WHEN status='queued' THEN 'cancelled' ELSE status END WHERE session_id=? AND seq=? AND status IN ('queued','running')"
    ).bind(row.id, data.seq).run();
    return json2({ ok: true });
  }
  if (path2 === "/api/agent/remote/terminal/exchange") {
    if (!["preparing", "active"].includes(row.status)) return json2({ status: row.status, command: null });
    if (!["active", "closed", "error"].includes(data.status)) fail2(400, "\xC9tat du terminal invalide.");
    if (data.status !== "active") {
      await closeRemote2(env, row.id, data.status, now, "Terminal ferm\xE9 sur le poste distant.", h);
      return json2({ status: data.status, command: null });
    }
    if (data.info !== void 0) {
      if (!data.info || !["PowerShell", "sh"].includes(data.info.shell) || typeof data.info.cwd !== "string" || data.info.cwd.length > 4096)
        fail2(400, "Terminal invalide.");
      await env.DB.prepare("UPDATE remote_sessions SET terminal_cipher=? WHERE id=? AND status IN " + liveSQL).bind(await seal2({ shell: data.info.shell, cwd: data.info.cwd }, row.id + ":terminal-info"), row.id).run();
    }
    if (data.result) {
      let result;
      try {
        result = terminalResult(data.result);
      } catch (error) {
        fail2(400, error.message);
      }
      if (result.seq > row.input_seq) fail2(400, "Commande non attribu\xE9e \xE0 cet agent.");
      await env.DB.prepare(
        "UPDATE terminal_commands SET result_cipher=?,status=?,revision=? WHERE session_id=? AND seq=? AND revision<? AND status IN ('queued','running')"
      ).bind(
        await seal2(result, row.id + ":terminal-result:" + result.seq),
        result.status,
        result.revision,
        row.id,
        result.seq,
        result.revision
      ).run();
    }
    const updated = await env.DB.prepare(
      "UPDATE remote_sessions SET status='active',agent_until=? WHERE id=? AND status IN " + liveSQL + " AND viewer_until>? AND expires_at>? RETURNING id"
    ).bind(now + 15e3, row.id, now, now).first();
    if (!updated) return json2({ status: "closed", command: null });
    const pending2 = await env.DB.prepare(
      "SELECT * FROM terminal_commands WHERE session_id=? AND status IN ('queued','running') ORDER BY seq LIMIT 1"
    ).bind(row.id).first();
    if (pending2?.status === "queued" && pending2.created_at < now - 15e3) {
      await env.DB.prepare(
        "UPDATE terminal_commands SET status='cancelled',cancel_requested=1 WHERE session_id=? AND seq=? AND status='queued'"
      ).bind(row.id, pending2.seq).run();
      return json2({ status: "active", command: null });
    }
    return json2({
      status: "active",
      command: pending2 ? {
        seq: pending2.seq,
        command: await open2(pending2.spec_cipher, row.id + ":terminal-command:" + pending2.seq),
        cancel: !!pending2.cancel_requested
      } : null
    });
  }
  fail2(404, "Adresse de terminal inconnue.");
}
var liveSQL;
var init_terminal = __esm({
  "../lib/wolfguard/terminal.mjs"() {
    init_terminal_spec();
    liveSQL = "('requested','preparing','active')";
    __name(terminalView, "terminalView");
    __name(handleTerminalAPI, "handleTerminalAPI");
  }
});

// ../lib/wolfguard/files-spec.mjs
function fileCommand(raw) {
  if (!raw || typeof raw !== "object") bad();
  if (raw.action === "list" || raw.action === "download") return { action: raw.action, path: path(raw.path) };
  if (raw.action === "upload")
    return { action: raw.action, path: path(raw.path), total: number(raw.total, FILE_LIMIT) };
  if (raw.action === "read")
    return { action: raw.action, handle: handle(raw.handle), offset: number(raw.offset, FILE_LIMIT) };
  if (raw.action === "finish" || raw.action === "close") return { action: raw.action, handle: handle(raw.handle) };
  if (raw.action === "write") {
    if (typeof raw.data !== "string" || raw.data.length > Math.ceil(FILE_CHUNK / 3) * 4 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(raw.data))
      bad();
    if (atob(raw.data).length > FILE_CHUNK) bad();
    return { action: raw.action, handle: handle(raw.handle), offset: number(raw.offset, FILE_LIMIT), data: raw.data };
  }
  bad();
}
function fileResult(raw) {
  if (!raw || typeof raw.ok !== "boolean" || JSON.stringify(raw).length > 6e5) bad();
  return JSON.parse(JSON.stringify(raw));
}
var FILE_CHUNK, FILE_LIMIT, bad, path, handle, number;
var init_files_spec = __esm({
  "../lib/wolfguard/files-spec.mjs"() {
    FILE_CHUNK = 128 * 1024;
    FILE_LIMIT = 64 * 1024 * 1024;
    bad = /* @__PURE__ */ __name(() => {
      throw new Error("Transfert invalide.");
    }, "bad");
    path = /* @__PURE__ */ __name((value) => {
      if (typeof value !== "string" || value.length > 1024 || /[\x00-\x1f]/.test(value) || value.replace(/\\/g, "/").split("/").some((part) => part === ".." || part === "." || part.includes(":") && !/^[A-Za-z]:$/.test(part)))
        bad();
      return value;
    }, "path");
    handle = /* @__PURE__ */ __name((value) => typeof value === "string" && /^[a-f0-9]{32}$/.test(value) ? value : bad(), "handle");
    number = /* @__PURE__ */ __name((value, max) => Number.isSafeInteger(value) && value >= 0 && value <= max ? value : bad(), "number");
    __name(fileCommand, "fileCommand");
    __name(fileResult, "fileResult");
  }
});

// ../lib/wolfguard/files.mjs
async function clearFileCommands(env, id) {
  await env.DB.prepare("DELETE FROM remote_file_commands WHERE session_id=?").bind(id).run();
}
async function handleFileAPI(path2, data, env, row, now, h) {
  const { fail: fail2, json: json2, seal: seal2, open: open2 } = h;
  if (row.mode !== "files") fail2(409, "Ouvre le mode Fichiers.");
  if (path2 === "/api/remote/files/command") {
    if (row.status !== "active") fail2(409, "Le poste n\u2019est pas connect\xE9.");
    let command;
    try {
      command = fileCommand(data.command);
    } catch (error) {
      fail2(400, error.message);
    }
    const seq = row.transfer_seq + 1;
    const result = await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO remote_file_commands(session_id,seq,status,created_at,spec_cipher) SELECT ?,?,'queued',?,? WHERE EXISTS(SELECT 1 FROM remote_sessions WHERE id=? AND status='active' AND transfer_seq=?) AND NOT EXISTS(SELECT 1 FROM remote_file_commands WHERE session_id=? AND status IN ('queued','running')) ON CONFLICT DO NOTHING"
      ).bind(row.id, seq, now, await seal2(command, row.id + ":file-command:" + seq), row.id, seq - 1, row.id),
      env.DB.prepare(
        "UPDATE remote_sessions SET transfer_seq=?,viewer_until=? WHERE id=? AND transfer_seq=? AND EXISTS(SELECT 1 FROM remote_file_commands WHERE session_id=? AND seq=?)"
      ).bind(seq, now + 12e4, row.id, seq - 1, row.id, seq)
    ]);
    if (!result[0]?.meta?.changes) fail2(409, "Un transfert est d\xE9j\xE0 en cours.");
    await env.DB.prepare("DELETE FROM remote_file_commands WHERE session_id=? AND seq<?").bind(row.id, seq - 1).run();
    return json2({ seq }, 201);
  }
  if (path2 === "/api/remote/files/result") {
    const seq = Number(data.seq);
    if (!Number.isSafeInteger(seq) || seq < 1) fail2(400, "Transfert invalide.");
    const command = await env.DB.prepare("SELECT * FROM remote_file_commands WHERE session_id=? AND seq=?").bind(row.id, seq).first();
    if (!command) fail2(404, "Transfert introuvable.");
    if (["queued", "running"].includes(command.status) && now - command.created_at > 6e4)
      fail2(504, "Le poste ne r\xE9pond pas. Reconnecte la session.");
    await env.DB.prepare("UPDATE remote_sessions SET viewer_until=? WHERE id=? AND status IN " + live).bind(now + 12e4, row.id).run();
    return json2({
      seq,
      status: command.status,
      result: command.result_cipher ? await open2(command.result_cipher, row.id + ":file-result:" + seq) : null
    });
  }
  if (path2 === "/api/agent/remote/files/exchange") {
    if (!["preparing", "active"].includes(row.status)) return json2({ status: row.status });
    if (data.result !== void 0) {
      if (!Number.isSafeInteger(data.seq) || data.seq < 1) fail2(400, "Transfert invalide.");
      let result;
      try {
        result = fileResult(data.result);
      } catch (error) {
        fail2(400, error.message);
      }
      await env.DB.prepare(
        "UPDATE remote_file_commands SET status='done',result_cipher=? WHERE session_id=? AND seq=? AND status='running'"
      ).bind(await seal2(result, row.id + ":file-result:" + data.seq), row.id, data.seq).run();
    }
    const updated = await env.DB.prepare(
      "UPDATE remote_sessions SET status='active',agent_until=? WHERE id=? AND status IN " + live + " AND viewer_until>? AND expires_at>? RETURNING id"
    ).bind(now + 15e3, row.id, now, now).first();
    if (!updated) return json2({ status: "closed" });
    const command = await env.DB.prepare(
      "UPDATE remote_file_commands SET status='running' WHERE session_id=? AND seq=(SELECT MIN(seq) FROM remote_file_commands WHERE session_id=? AND status='queued') AND status='queued' RETURNING *"
    ).bind(row.id, row.id).first();
    return json2({
      status: "active",
      command: command ? { seq: command.seq, spec: await open2(command.spec_cipher, row.id + ":file-command:" + command.seq) } : null
    });
  }
  fail2(404, "Adresse de transfert inconnue.");
}
var live;
var init_files = __esm({
  "../lib/wolfguard/files.mjs"() {
    init_files_spec();
    live = "('preparing','active')";
    __name(clearFileCommands, "clearFileCommands");
    __name(handleFileAPI, "handleFileAPI");
  }
});

// ../lib/wolfguard/group-membership.mjs
function directGroupIds(state3, userId) {
  return Array.isArray(state3.memberships?.[userId]) ? state3.memberships[userId] : typeof state3.members?.[userId] === "string" && state3.members[userId] !== "default" ? [state3.members[userId]] : [];
}
function groupClosure(state3, ids) {
  const known = new Set(state3.groups.map((group) => group.id)), result = new Set(ids.filter((id) => known.has(id))), pending2 = [...result], parents = /* @__PURE__ */ new Map();
  for (const group of state3.groups)
    for (const child of group.includedGroupIds || []) {
      if (!parents.has(child)) parents.set(child, []);
      parents.get(child).push(group.id);
    }
  while (pending2.length)
    for (const parent of parents.get(pending2.pop()) || [])
      if (!result.has(parent)) {
        result.add(parent);
        pending2.push(parent);
      }
  return [...result];
}
function validateGroupNesting(state3) {
  const groups = new Map(state3.groups.map((group) => [group.id, group])), visiting = /* @__PURE__ */ new Set(), done = /* @__PURE__ */ new Map();
  function visit(id) {
    if (visiting.has(id)) throw new Error("Un groupe ne peut pas devenir membre de lui-m\xEAme, m\xEAme indirectement.");
    if (done.has(id)) return done.get(id);
    const group = groups.get(id);
    if (!group) throw new Error("Un groupe inclus est introuvable.");
    const children = group.includedGroupIds || [];
    if (!Array.isArray(children) || children.length > 256 || new Set(children).size !== children.length)
      throw new Error("Liste de groupes inclus invalide.");
    visiting.add(id);
    const depth = 1 + Math.max(0, ...children.map(visit));
    visiting.delete(id);
    if (depth > 32) throw new Error("Maximum 32 niveaux de groupes imbriqu\xE9s.");
    done.set(id, depth);
    return depth;
  }
  __name(visit, "visit");
  for (const id of groups.keys()) visit(id);
}
var effectiveGroupIds;
var init_group_membership = __esm({
  "../lib/wolfguard/group-membership.mjs"() {
    __name(directGroupIds, "directGroupIds");
    __name(groupClosure, "groupClosure");
    effectiveGroupIds = /* @__PURE__ */ __name((state3, userId) => groupClosure(state3, directGroupIds(state3, userId)), "effectiveGroupIds");
    __name(validateGroupNesting, "validateGroupNesting");
  }
});

// ../lib/wolfguard/otp.mjs
function encodeSecret(bytes5) {
  let bits = 0, value = 0, out = "";
  for (const byte of bytes5) {
    value = value << 8 | byte;
    bits += 8;
    while (bits >= 5) {
      out += alphabet[value >>> bits - 5 & 31];
      bits -= 5;
    }
  }
  if (bits) out += alphabet[value << 5 - bits & 31];
  return out;
}
function decodeSecret(secret) {
  let bits = 0, value = 0, out = [];
  for (const char of secret) {
    const n = alphabet.indexOf(char);
    if (n < 0) throw new Error("Invalid OTP secret");
    value = value << 5 | n;
    bits += 5;
    if (bits >= 8) {
      out.push(value >>> bits - 8 & 255);
      bits -= 8;
    }
  }
  return new Uint8Array(out);
}
async function otpAt(secret, step) {
  const key2 = await crypto.subtle.importKey("raw", decodeSecret(secret), { name: "HMAC", hash: "SHA-1" }, false, [
    "sign"
  ]);
  const counter = new Uint8Array(8);
  new DataView(counter.buffer).setBigUint64(0, BigInt(step));
  const hash = new Uint8Array(await crypto.subtle.sign("HMAC", key2, counter)), offset = hash[hash.length - 1] & 15;
  return String((new DataView(hash.buffer).getUint32(offset) & 2147483647) % 1e6).padStart(6, "0");
}
async function matchingStep(secret, code, now, last = -1) {
  if (typeof code !== "string" || !/^\d{6}$/.test(code)) return null;
  const current = Math.floor(now / 3e4);
  for (const step of [current, current - 1, current + 1])
    if (step > last && await otpAt(secret, step) === code) return step;
  return null;
}
async function prepareOTPEnrollment(user, env, now) {
  const secret = encodeSecret(crypto.getRandomValues(new Uint8Array(20))), cipher = await seal(secret, context(user.id), env);
  const updated = await env.DB.prepare(
    "UPDATE users SET otp_pending_cipher=?,otp_pending_until=? WHERE id=? AND code_version=? AND otp_secret_cipher IS NULL AND disabled_at IS NULL AND credential_pending=0 RETURNING id"
  ).bind(cipher, now + 6e5, user.id, user.code_version).first();
  if (!updated) throw new Error("La configuration du compte a chang\xE9. Reconnecte-toi.");
  const username = await open(user.name_cipher, "WolfGuard users v1:name:" + user.id, env);
  return {
    secret,
    uri: "otpauth://totp/" + encodeURIComponent("WolfGuard:" + username) + "?secret=" + secret + "&issuer=WolfGuard&algorithm=SHA1&digits=6&period=30"
  };
}
async function confirmOTPEnrollment(user, code, env, now) {
  if (!user.otp_pending_cipher || user.otp_pending_until <= now || user.otp_secret_cipher) return null;
  const step = await matchingStep(await open(user.otp_pending_cipher, context(user.id), env), code, now);
  if (step === null) return null;
  const recoveryCodes = Array.from(
    { length: 8 },
    () => Array.from(crypto.getRandomValues(new Uint8Array(8)), (n) => n.toString(16).padStart(2, "0")).join("")
  );
  const recovery = await seal(await Promise.all(recoveryCodes.map(recoveryHash)), recoveryContext(user.id), env);
  const changed = await env.DB.prepare(
    "UPDATE users SET otp_secret_cipher=otp_pending_cipher,otp_pending_cipher=NULL,otp_pending_until=NULL,otp_last_step=?,otp_recovery_cipher=? WHERE id=? AND otp_pending_cipher=? AND otp_pending_until>? AND otp_secret_cipher IS NULL AND code_version=? AND disabled_at IS NULL AND credential_pending=0 RETURNING *"
  ).bind(step, recovery, user.id, user.otp_pending_cipher, now, user.code_version).first();
  return changed ? { user: changed, recoveryCodes } : null;
}
async function matchesOTP(user, code, env, now) {
  if (!user.otp_secret_cipher || user.disabled_at !== null || user.credential_pending) return false;
  if (typeof code === "string" && /^[a-f0-9]{16}$/.test(code) && user.otp_recovery_cipher)
    return (await open(user.otp_recovery_cipher, recoveryContext(user.id), env)).includes(await recoveryHash(code));
  return await matchingStep(await open(user.otp_secret_cipher, context(user.id), env), code, now, user.otp_last_step) !== null;
}
async function consumeOTP(user, code, env, now) {
  if (!user.otp_secret_cipher) return true;
  if (typeof code === "string" && /^[a-f0-9]{16}$/.test(code) && user.otp_recovery_cipher) {
    const hashes = await open(user.otp_recovery_cipher, recoveryContext(user.id), env), hash = await recoveryHash(code);
    if (!hashes.includes(hash)) return false;
    return !!await env.DB.prepare(
      "UPDATE users SET otp_recovery_cipher=? WHERE id=? AND otp_recovery_cipher=? AND otp_secret_cipher=? AND code_version=? AND disabled_at IS NULL AND credential_pending=0 RETURNING id"
    ).bind(
      await seal(
        hashes.filter((value) => value !== hash),
        recoveryContext(user.id),
        env
      ),
      user.id,
      user.otp_recovery_cipher,
      user.otp_secret_cipher,
      user.code_version
    ).first();
  }
  const step = await matchingStep(
    await open(user.otp_secret_cipher, context(user.id), env),
    code,
    now,
    user.otp_last_step
  );
  if (step === null) return false;
  return !!await env.DB.prepare(
    "UPDATE users SET otp_last_step=? WHERE id=? AND otp_secret_cipher=? AND otp_last_step<? AND code_version=? AND disabled_at IS NULL AND credential_pending=0 RETURNING id"
  ).bind(step, user.id, user.otp_secret_cipher, step, user.code_version).first();
}
async function handleOTP(request, env, now, session, h) {
  const { fail: fail2, json: json2, body, verifyPIN: verifyPIN2 } = h, path2 = new URL(request.url).pathname;
  const user = await env.DB.prepare("SELECT * FROM users WHERE id=?").bind(session.user.id).first();
  if (!user) fail2(401, "Reconnecte-toi.");
  if (path2 === "/api/users/otp" && request.method === "GET")
    return json2({ enabled: !!user.otp_secret_cipher, required: requiresMFA(env), canReplace: true });
  if (request.method !== "POST") fail2(404, "Adresse inconnue.");
  const data = await body();
  if (path2 === "/api/users/otp/replace") {
    if (!user.otp_secret_cipher) fail2(409, "Configure d\u2019abord Authenticator.");
    await verifyPIN2(data.code, env, now, () => consumeOTP(user, data.otp, env, now), user);
    const secret = encodeSecret(crypto.getRandomValues(new Uint8Array(20))), ticket = Array.from(crypto.getRandomValues(new Uint8Array(32)), (n) => n.toString(16).padStart(2, "0")).join("");
    const pending2 = {
      secret,
      ticket: await recoveryHash(ticket),
      replaces: await recoveryHash(user.otp_secret_cipher),
      version: user.code_version,
      session: session.hash
    };
    const cipher = await seal(pending2, context(user.id), env);
    const updated = await env.DB.prepare(
      "UPDATE users SET otp_pending_cipher=?,otp_pending_until=? WHERE id=? AND otp_secret_cipher=? AND code_version=? AND disabled_at IS NULL AND credential_pending=0 AND EXISTS(SELECT 1 FROM sessions WHERE token_hash=? AND expires_at>?) RETURNING id"
    ).bind(cipher, now + 6e5, user.id, user.otp_secret_cipher, user.code_version, session.hash, now).first();
    if (!updated) fail2(409, "Le compte a chang\xE9. Recommence le changement de t\xE9l\xE9phone.");
    return json2({
      secret,
      ticket,
      expiresAt: now + 6e5,
      uri: "otpauth://totp/" + encodeURIComponent("WolfGuard:" + session.user.username) + "?secret=" + secret + "&issuer=WolfGuard&algorithm=SHA1&digits=6&period=30"
    });
  }
  if (path2 === "/api/users/otp/replace/confirm" || path2 === "/api/users/otp/replace/cancel") {
    const pending2 = user.otp_pending_cipher ? await open(user.otp_pending_cipher, context(user.id), env) : null;
    const valid = typeof pending2 === "object" && pending2 !== null && user.otp_secret_cipher && user.otp_pending_until > now && typeof data.ticket === "string" && /^[a-f0-9]{64}$/.test(data.ticket) && pending2.ticket === await recoveryHash(data.ticket) && pending2.replaces === await recoveryHash(user.otp_secret_cipher) && pending2.version === user.code_version && pending2.session === session.hash;
    if (path2.endsWith("/cancel")) {
      if (valid)
        await env.DB.prepare(
          "UPDATE users SET otp_pending_cipher=NULL,otp_pending_until=NULL WHERE id=? AND otp_pending_cipher=? AND otp_secret_cipher=? AND code_version=?"
        ).bind(user.id, user.otp_pending_cipher, user.otp_secret_cipher, user.code_version).run();
      return json2({ ok: true });
    }
    if (!valid) fail2(409, "Ce changement de t\xE9l\xE9phone a expir\xE9 ou a \xE9t\xE9 remplac\xE9. Recommence depuis les param\xE8tres.");
    let recoveryCodes, replacementUser;
    await verifyPIN2(
      data.code,
      env,
      now,
      async () => {
        const step = await matchingStep(pending2.secret, data.otp, now);
        if (step === null) return false;
        recoveryCodes = Array.from(
          { length: 8 },
          () => Array.from(crypto.getRandomValues(new Uint8Array(8)), (n) => n.toString(16).padStart(2, "0")).join("")
        );
        const cipher = await seal(pending2.secret, context(user.id), env), recovery = await seal(await Promise.all(recoveryCodes.map(recoveryHash)), recoveryContext(user.id), env);
        replacementUser = await env.DB.prepare(
          "UPDATE users SET otp_secret_cipher=?,otp_pending_cipher=NULL,otp_pending_until=NULL,otp_last_step=?,otp_recovery_cipher=?,code_version=code_version+1 WHERE id=? AND otp_pending_cipher=? AND otp_pending_until>? AND otp_secret_cipher=? AND code_version=? AND disabled_at IS NULL AND credential_pending=0 AND EXISTS(SELECT 1 FROM sessions WHERE token_hash=? AND expires_at>?) RETURNING *"
        ).bind(
          cipher,
          step,
          recovery,
          user.id,
          user.otp_pending_cipher,
          now,
          user.otp_secret_cipher,
          user.code_version,
          session.hash,
          now
        ).first();
        return !!replacementUser;
      },
      user
    );
    const token2 = await h.issueSession(env, session.generation, now, request, replacementUser);
    return json2({ enabled: true, recoveryCodes, token: token2 });
  }
  if (path2 === "/api/users/otp/setup") {
    await verifyPIN2(data.code, env, now, user);
    if (user.otp_secret_cipher) fail2(409, "Authenticator est d\xE9j\xE0 activ\xE9.");
    const secret = encodeSecret(crypto.getRandomValues(new Uint8Array(20))), cipher = await seal(secret, context(user.id), env);
    const updated = await env.DB.prepare(
      "UPDATE users SET otp_pending_cipher=?,otp_pending_until=? WHERE id=? AND code_version=? AND otp_secret_cipher IS NULL RETURNING id"
    ).bind(cipher, now + 6e5, user.id, user.code_version).first();
    if (!updated) fail2(409, "Ce compte a chang\xE9. Recharge les param\xE8tres.");
    return json2({
      secret,
      uri: "otpauth://totp/" + encodeURIComponent("WolfGuard:" + session.user.username) + "?secret=" + secret + "&issuer=WolfGuard&algorithm=SHA1&digits=6&period=30"
    });
  }
  if (path2 === "/api/users/otp/enable") {
    const recoveryCodes = Array.from(
      { length: 8 },
      () => Array.from(crypto.getRandomValues(new Uint8Array(8)), (n) => n.toString(16).padStart(2, "0")).join("")
    );
    const recovery = await seal(await Promise.all(recoveryCodes.map(recoveryHash)), recoveryContext(user.id), env);
    const result = await verifyPIN2(
      data.code,
      env,
      now,
      async () => {
        if (!user.otp_pending_cipher || user.otp_pending_until <= now || user.otp_secret_cipher) return false;
        const step = await matchingStep(await open(user.otp_pending_cipher, context(user.id), env), data.otp, now);
        if (step === null) return false;
        return !!await env.DB.prepare(
          "UPDATE users SET otp_secret_cipher=otp_pending_cipher,otp_pending_cipher=NULL,otp_pending_until=NULL,otp_last_step=?,otp_recovery_cipher=? WHERE id=? AND otp_pending_cipher=? AND otp_pending_until>? AND otp_secret_cipher IS NULL AND code_version=? RETURNING id"
        ).bind(step, recovery, user.id, user.otp_pending_cipher, now, user.code_version).first();
      },
      user
    );
    if (result) await h.revokeOthers(env, user.id, session.hash, now);
    return json2({ enabled: true, recoveryCodes });
  }
  if (path2 === "/api/users/otp/disable") {
    if (requiresMFA(env)) fail2(409, "Authenticator est obligatoire pour chaque compte. Il ne peut pas \xEAtre d\xE9sactiv\xE9.");
    await verifyPIN2(data.code, env, now, () => consumeOTP(user, data.otp, env, now), user);
    const changed = await env.DB.prepare(
      "UPDATE users SET otp_secret_cipher=NULL,otp_pending_cipher=NULL,otp_pending_until=NULL,otp_last_step=-1,otp_recovery_cipher=NULL WHERE id=? AND otp_secret_cipher=? AND code_version=? RETURNING id"
    ).bind(user.id, user.otp_secret_cipher, user.code_version).first();
    if (!changed) fail2(409, "Ce compte a chang\xE9. Recharge les param\xE8tres.");
    await h.revokeOthers(env, user.id, session.hash, now);
    return json2({ enabled: false });
  }
  fail2(404, "Adresse inconnue.");
}
var alphabet, context, recoveryContext, recoveryHash, requiresMFA;
var init_otp = __esm({
  "../lib/wolfguard/otp.mjs"() {
    init_access();
    alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
    __name(encodeSecret, "encodeSecret");
    __name(decodeSecret, "decodeSecret");
    __name(otpAt, "otpAt");
    __name(matchingStep, "matchingStep");
    context = /* @__PURE__ */ __name((id) => "WolfGuard OTP v1:" + id, "context");
    recoveryContext = /* @__PURE__ */ __name((id) => "WolfGuard OTP recovery v1:" + id, "recoveryContext");
    recoveryHash = /* @__PURE__ */ __name(async (value) => Array.from(
      new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))),
      (n) => n.toString(16).padStart(2, "0")
    ).join(""), "recoveryHash");
    requiresMFA = /* @__PURE__ */ __name((env) => env.MFA_REQUIRED === "1", "requiresMFA");
    __name(prepareOTPEnrollment, "prepareOTPEnrollment");
    __name(confirmOTPEnrollment, "confirmOTPEnrollment");
    __name(matchesOTP, "matchesOTP");
    __name(consumeOTP, "consumeOTP");
    __name(handleOTP, "handleOTP");
  }
});

// ../lib/wolfguard/personal-vault.mjs
function vaultHome(user) {
  return {
    id: vaultHomeId(user.id),
    name: user.username,
    section: "vault",
    parentId: null,
    ownerUserId: user.id,
    systemVaultHome: true
  };
}
async function allVaultHomes(env) {
  const rows = await env.DB.prepare(
    "SELECT id,name_cipher FROM users ORDER BY CASE WHEN role='admin' THEN 0 ELSE 1 END,created_at,id"
  ).all();
  return Promise.all(
    rows.results.map(
      async (row) => vaultHome({ id: row.id, username: await open(row.name_cipher, "WolfGuard users v1:name:" + row.id, env) })
    )
  );
}
async function addVaultIdentity(user) {
  if (!user.id) return user;
  user.vaultHome = vaultHome(user);
  user.vaultFolders = [user.vaultHome];
  return user;
}
function withVaultHomes(payload, homes) {
  const valid = new Set(homes.map((home) => home.id)), removed = new Set(
    payload.folders.filter((folder) => /^vault-user-[a-f0-9]{32}$/.test(folder.id) && !valid.has(folder.id)).map((folder) => folder.id)
  );
  let changed = true;
  while (changed) {
    changed = false;
    for (const folder of payload.folders)
      if (removed.has(folder.parentId) && !removed.has(folder.id)) {
        removed.add(folder.id);
        changed = true;
      }
  }
  const deleted = new Set(payload.items.filter((item) => removed.has(item.folderId)).map((item) => item.id));
  const map = new Map(payload.folders.filter((folder) => !removed.has(folder.id)).map((folder) => [folder.id, folder]));
  for (const home of homes) map.set(home.id, structuredClone(home));
  const owner = homes[0];
  if (owner) {
    for (const folder of map.values())
      if (folder.section === "vault" && !folder.parentId && !valid.has(folder.id))
        map.set(folder.id, { ...folder, parentId: owner.id });
  }
  return {
    ...payload,
    items: payload.items.filter((item) => !deleted.has(item.id)).map((item) => item.type === "vault" && !item.folderId && owner ? { ...item, folderId: owner.id } : item),
    activity: payload.activity.filter((event2) => !deleted.has(event2.itemId)),
    folders: [...map.values()]
  };
}
var init_personal_vault = __esm({
  "../lib/wolfguard/personal-vault.mjs"() {
    init_access();
    init_permissions();
    __name(vaultHome, "vaultHome");
    __name(allVaultHomes, "allVaultHomes");
    __name(addVaultIdentity, "addVaultIdentity");
    __name(withVaultHomes, "withVaultHomes");
  }
});

// ../lib/wolfguard/workspace-key.mjs
function material(value) {
  try {
    if (value && typeof value.key === "string" && typeof value.salt === "string" && atob(value.key).length === 32 && atob(value.salt).length === 16 && btoa(atob(value.key)) === value.key && btoa(atob(value.salt)) === value.salt)
      return { key: value.key, salt: value.salt };
  } catch {
  }
  throw new Error("Cl\xE9 de partage invalide.");
}
async function wrappingKey(env) {
  const value = env.WORKSPACE_KEY_ENCRYPTION_KEY;
  if (!/^[a-f0-9]{64}$/.test(value || "") || value === env.STORAGE_KEY || value === env.AUTH_PEPPER)
    throw new Error("Protection des cl\xE9s de partage indisponible.");
  const bytes5 = fromHex(value);
  try {
    return await crypto.subtle.importKey("raw", bytes5, "AES-GCM", false, ["encrypt", "decrypt"]);
  } finally {
    bytes5.fill(0);
  }
}
async function sealWorkspaceKey(value, env) {
  const key2 = await wrappingKey(env), iv = crypto.getRandomValues(new Uint8Array(12)), plain = encoder.encode(JSON.stringify(material(value)));
  try {
    const encrypted = new Uint8Array(
      await crypto.subtle.encrypt(
        { name: "AES-GCM", iv, additionalData: encoder.encode(context2), tagLength: 128 },
        key2,
        plain
      )
    );
    return "wgkey2:" + hex(iv) + ":" + btoa(String.fromCharCode(...encrypted));
  } finally {
    plain.fill(0);
  }
}
async function openWorkspaceKey(row, env, attempt = 0) {
  const key2 = await wrappingKey(env), value = row.workspace_key_cipher;
  if (typeof value !== "string") throw new Error("Cl\xE9 de partage absente.");
  if (value.startsWith("wgkey2:")) {
    const parts = value.split(":");
    if (parts.length !== 3 || !/^[a-f0-9]{24}$/.test(parts[1]) || !/^[A-Za-z0-9+/]+={0,2}$/.test(parts[2]) || parts[2].length > 1024)
      throw new Error("Cl\xE9 de partage alt\xE9r\xE9e.");
    const plain = new Uint8Array(
      await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: fromHex(parts[1]), additionalData: encoder.encode(context2), tagLength: 128 },
        key2,
        Uint8Array.from(atob(parts[2]), (c) => c.charCodeAt(0))
      )
    );
    try {
      return material(JSON.parse(decoder.decode(plain)));
    } finally {
      plain.fill(0);
    }
  }
  const clear = material(await open(value, "WolfGuard users v1:workspace-key", env));
  const encrypted = await sealWorkspaceKey(clear, env);
  const result = await env.DB.prepare("UPDATE vault SET workspace_key_cipher=? WHERE id=1 AND workspace_key_cipher=?").bind(encrypted, value).run();
  if (Number(result?.meta?.changes) === 1) {
    row.workspace_key_cipher = encrypted;
    return clear;
  }
  if (attempt >= 2) throw new Error("La cl\xE9 de partage a chang\xE9. Reconnecte-toi.");
  const current = await env.DB.prepare("SELECT workspace_key_cipher FROM vault WHERE id=1").first();
  if (!current) throw new Error("Cl\xE9 de partage absente.");
  return openWorkspaceKey(current, env, attempt + 1);
}
var context2, encoder, decoder, hex, fromHex;
var init_workspace_key = __esm({
  "../lib/wolfguard/workspace-key.mjs"() {
    init_access();
    context2 = "WolfGuard workspace key wrapping v2";
    encoder = new TextEncoder();
    decoder = new TextDecoder("utf-8", { fatal: true });
    hex = /* @__PURE__ */ __name((value) => Array.from(value, (n) => n.toString(16).padStart(2, "0")).join(""), "hex");
    fromHex = /* @__PURE__ */ __name((value) => Uint8Array.from(value.match(/../g) || [], (n) => parseInt(n, 16)), "fromHex");
    __name(material, "material");
    __name(wrappingKey, "wrappingKey");
    __name(sealWorkspaceKey, "sealWorkspaceKey");
    __name(openWorkspaceKey, "openWorkspaceKey");
  }
});

// ../lib/wolfguard/workspace-access.mjs
async function canonicalMaterial(row, env) {
  return openWorkspaceKey(row, env);
}
async function deliveryMaterial(row, user, env) {
  const material2 = await canonicalMaterial(row, env);
  if (!user) return material2;
  const raw = await crypto.subtle.importKey("raw", from64(material2.key), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign"
  ]);
  const derive = /* @__PURE__ */ __name((label) => crypto.subtle.sign(
    "HMAC",
    raw,
    encoder2.encode("WolfGuard scoped workspace v1:" + user.id + ":" + (user.permission_revision || 1) + ":" + label)
  ), "derive");
  return { key: to64(await derive("key")), salt: to64(new Uint8Array(await derive("salt")).slice(0, 16)) };
}
async function openEnvelope(envelope, material2) {
  if (!envelope || envelope.format !== "wolfguard-workspace" || ![2, 3].includes(envelope.version) || envelope.cipher !== "AES-256-GCM" || envelope.kdf !== "PBKDF2-SHA256" || envelope.salt !== material2.salt || !Number.isSafeInteger(envelope.revision) || envelope.revision < 1 || from64(envelope.iv).length !== 12)
    throw new Error("Copie chiffr\xE9e invalide.");
  const bytes5 = new Uint8Array(
    await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: from64(envelope.iv), additionalData: aad(envelope) },
      await keyFor(material2),
      from64(envelope.data)
    )
  );
  try {
    return JSON.parse(decoder2.decode(bytes5));
  } finally {
    bytes5.fill(0);
  }
}
async function sealEnvelope(payload, material2, revision) {
  const envelope = {
    format: "wolfguard-workspace",
    version: 3,
    cipher: "AES-256-GCM",
    kdf: "PBKDF2-SHA256",
    iterations: 6e5,
    revision,
    salt: material2.salt,
    iv: to64(crypto.getRandomValues(new Uint8Array(12)))
  };
  const bytes5 = encoder2.encode(JSON.stringify(payload));
  try {
    return {
      ...envelope,
      data: to64(
        await crypto.subtle.encrypt(
          { name: "AES-GCM", iv: from64(envelope.iv), additionalData: aad(envelope) },
          await keyFor(material2),
          bytes5
        )
      )
    };
  } finally {
    bytes5.fill(0);
  }
}
async function rewrap(blob, from, to, stable2 = false) {
  if (!blob) return blob;
  const plain = new Uint8Array(
    await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: new Uint8Array(blob.iv) },
      await keyFor(from),
      new Uint8Array(blob.data)
    )
  );
  try {
    const hmac = stable2 ? await crypto.subtle.importKey("raw", from64(to.key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]) : null;
    const iv = stable2 ? new Uint8Array(
      await crypto.subtle.sign(
        "HMAC",
        hmac,
        encoder2.encode("WolfGuard nested projection v1:" + JSON.stringify(blob))
      )
    ).slice(0, 12) : crypto.getRandomValues(new Uint8Array(12));
    return {
      iv: [...iv],
      data: [...new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await keyFor(to), plain))]
    };
  } finally {
    plain.fill(0);
  }
}
function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.keys(value).sort().map((key2) => [key2, stable(value[key2])])
    );
  return value;
}
function validateWorkspace(payload) {
  if (!payload || payload.version !== 2 || !["items", "folders", "settings", "activity"].every((k) => Array.isArray(payload[k])))
    throw new Error("Le propri\xE9taire doit mettre \xE0 jour cette copie de WolfGuard.");
  for (const collection of ["items", "folders", "activity"]) {
    const seen = /* @__PURE__ */ new Set();
    for (const row of payload[collection]) {
      if (!row || typeof row !== "object" || typeof row.id !== "string" || !/^[A-Za-z0-9_-]{1,200}$/.test(row.id) || seen.has(row.id))
        throw new Error("Identifiant de donn\xE9e invalide.");
      seen.add(row.id);
    }
  }
  return payload;
}
function diffWorkspace(before, after) {
  const patch = { version: 2, patch: 1 };
  for (const [name, field] of PATCH_COLLECTIONS) {
    const old = new Map(before[name].map((row) => [row[field], row])), seen = /* @__PURE__ */ new Set(), puts = [];
    for (const row of after[name]) {
      seen.add(row[field]);
      const previous = old.get(row[field]);
      if (previous !== row && !same(previous, row)) puts.push(row);
    }
    patch[name] = puts;
    patch[name + "Delete"] = [...old.keys()].filter((id) => !seen.has(id));
  }
  return patch;
}
function applyWorkspacePatch(visible, patch) {
  if (!patch || patch.patch !== 1 || patch.version !== 2) throw new Error("Correctif invalide.");
  const result = { ...visible };
  for (const [name, field] of PATCH_COLLECTIONS) {
    const puts = patch[name], deletions = patch[name + "Delete"];
    if (!Array.isArray(puts) || !Array.isArray(deletions) || puts.length > 1e5 || deletions.length > 1e5)
      throw new Error("Correctif invalide.");
    const replaced = /* @__PURE__ */ new Map();
    for (const row of puts) {
      if (!row || typeof row !== "object" || typeof row[field] !== "string" || replaced.has(row[field]))
        throw new Error("Correctif invalide.");
      replaced.set(row[field], row);
    }
    const removed = /* @__PURE__ */ new Set();
    for (const id of deletions) {
      if (typeof id !== "string" || replaced.has(id)) throw new Error("Correctif invalide.");
      removed.add(id);
    }
    const kept = [], seen = /* @__PURE__ */ new Set();
    for (const row of visible[name]) {
      seen.add(row[field]);
      if (removed.has(row[field])) continue;
      kept.push(replaced.has(row[field]) ? replaced.get(row[field]) : row);
    }
    for (const [id, row] of replaced) if (!seen.has(id)) kept.push(row);
    result[name] = kept;
  }
  return result;
}
async function projectWorkspace(source, user, master, delivery, now) {
  validateWorkspace(source);
  const folders = source.folders.filter((row) => recordLevel(user, row, "folders", source.folders, now) !== "deny").map((row) => structuredClone(row)), folderIds = new Set(folders.map((row) => row.id));
  const items = source.items.filter((row) => recordLevel(user, row, "items", source.folders, now) !== "deny").map((row) => structuredClone(row)), itemIds = new Set(items.map((row) => row.id));
  for (const row of folders) {
    row.accessLevel = recordLevel(user, row, "folders", source.folders, now);
    if (row.parentId && !folderIds.has(row.parentId)) row.parentId = null;
  }
  for (const row of items) {
    row.accessLevel = recordLevel(user, row, "items", source.folders, now);
    if (row.folderId && !folderIds.has(row.folderId)) row.folderId = null;
    if (row.linkedItemIds) row.linkedItemIds = row.linkedItemIds.filter((id) => itemIds.has(id));
    if (row.type === "vault") {
      if (!canRecord(user, row, "items", source.folders, "secrets", now)) {
        for (const field of secretFields) delete row[field];
        row.secretsRestricted = true;
      } else {
        if (row.vaultBlobEnc) row.vaultBlobEnc = await rewrap(row.vaultBlobEnc, master, delivery, true);
        if (row.passwordEnc) row.passwordEnc = await rewrap(row.passwordEnc, master, delivery, true);
      }
    }
  }
  return {
    version: 2,
    items,
    folders,
    settings: source.settings.filter(
      (row) => user.role === "admin" || /^(?:memo-[a-z-]+-version|procedure-[a-z-]+-version|autoLockMinutes|theme|fontSize|density)$/.test(row.key)
    ).map((row) => structuredClone(row)),
    activity: source.activity.filter((row) => row.itemId && itemIds.has(row.itemId)).map((row) => structuredClone(row))
  };
}
function denied(fail2) {
  fail2(403, "Cette modification d\xE9passe les droits accord\xE9s \xE0 ton compte.", { code: "PERMISSION_DENIED" });
}
async function mergeScopedWorkspace(source, visible, wanted, user, master, delivery, now, fail2) {
  try {
    validateWorkspace(wanted);
  } catch (error) {
    fail2(400, error.message);
  }
  const output = { ...source, items: [...source.items], folders: [...source.folders], activity: [...source.activity] };
  const visibleIds = new Set(visible.items.map((row) => row.id));
  const allowedTargets = /* @__PURE__ */ new Set([...visibleIds, ...wanted.items.map((row) => row.id)]);
  for (const collection of ["folders", "items"]) {
    const oldMap = new Map(visible[collection].map((row) => [row.id, row])), newMap = new Map(wanted[collection].map((row) => [row.id, row])), canonical = new Map(source[collection].map((row) => [row.id, row]));
    for (const id of /* @__PURE__ */ new Set([...oldMap.keys(), ...newMap.keys()])) {
      const before = oldMap.get(id), after = newMap.get(id);
      if (same(before, after)) continue;
      if (isVaultHome(id)) denied(fail2);
      if (after && ["systemVaultHome", "ownerUserId"].some((field) => !same(before?.[field], after[field]))) denied(fail2);
      if (!before && canonical.has(id)) denied(fail2);
      const section = recordSection(before || after, collection);
      if (before && after && recordSection(after, collection) !== section) denied(fail2);
      const action = !before ? "create" : !after || !!before.deletedAt !== !!after.deletedAt ? "delete" : "edit";
      if (before && !canRecord(user, canonical.get(id), collection, source.folders, action, now) || after && !canRecord(user, after, collection, wanted.folders, action, now))
        denied(fail2);
      const parentField = collection === "folders" ? "parentId" : "folderId";
      if (after?.[parentField] && after[parentField] !== before?.[parentField]) {
        const destination = wanted.folders.find((row) => row.id === after[parentField]);
        if (!destination || !can(user, section + ".write", now) || recordLevel(user, destination, "folders", wanted.folders, now) !== "write" || recordSection(destination, "folders") !== section)
          denied(fail2);
      }
      if (collection === "folders" && before && (!after || before.parentId !== after.parentId || !!before.deletedAt !== !!after.deletedAt)) {
        for (const [kind, rows] of [
          ["folders", source.folders],
          ["items", source.items]
        ])
          for (const row of rows) {
            let parent = kind === "folders" ? row.parentId : row.folderId;
            const seen = /* @__PURE__ */ new Set();
            while (parent && !seen.has(parent)) {
              if (parent === id) {
                if (!canRecord(user, row, kind, source.folders, action === "delete" ? "delete" : "edit", now))
                  denied(fail2);
                break;
              }
              seen.add(parent);
              parent = folderById(source.folders, parent)?.parentId;
            }
          }
      }
      const index = output[collection].findIndex((row) => row.id === id);
      if (!after) {
        output[collection].splice(index, 1);
        continue;
      }
      const next = structuredClone(after), original = canonical.get(id);
      delete next.accessLevel;
      delete next.secretsRestricted;
      if (before && after[collection === "items" ? "folderId" : "parentId"] === before[collection === "items" ? "folderId" : "parentId"]) {
        const field = collection === "items" ? "folderId" : "parentId";
        if (original?.[field] && !before[field]) next[field] = original[field];
      }
      if (collection === "items") {
        if (after.linkedItemIds)
          next.linkedItemIds = [
            .../* @__PURE__ */ new Set([
              ...after.linkedItemIds.filter((target) => allowedTargets.has(target)),
              ...(original?.linkedItemIds || []).filter((target) => !visibleIds.has(target))
            ])
          ];
        if (section === "vault")
          for (const field of secretFields) {
            if (same(before?.[field], after[field])) {
              if (original && field in original) next[field] = original[field];
              else delete next[field];
            } else {
              if (!canRecord(user, after, "items", wanted.folders, "secrets", now)) denied(fail2);
              if (["vaultBlobEnc", "passwordEnc"].includes(field) && after[field]) {
                try {
                  next[field] = await rewrap(after[field], delivery, master);
                } catch {
                  fail2(400, "Secret chiffr\xE9 invalide.");
                }
              }
            }
          }
      }
      if (index < 0) output[collection].push(next);
      else output[collection][index] = next;
    }
  }
  if (user.role === "admin") output.settings = structuredClone(wanted.settings);
  const knownActivity = new Set(source.activity.map((row) => row.id)), createdIds = new Set(wanted.items.filter((row) => !visibleIds.has(row.id) && output.items.some((item) => item.id === row.id)).map((row) => row.id));
  output.activity.push(
    ...wanted.activity.filter((row) => !knownActivity.has(row.id) && (visibleIds.has(row.itemId) || createdIds.has(row.itemId))).map((row) => structuredClone(row))
  );
  const folderMap = new Map(output.folders.map((row) => [row.id, row]));
  for (const folder of output.folders) {
    let id = folder.parentId;
    const seen = /* @__PURE__ */ new Set([folder.id]);
    while (id) {
      if (seen.has(id) || !folderMap.has(id) || recordSection(folderMap.get(id), "folders") !== recordSection(folder, "folders"))
        fail2(400, "Hi\xE9rarchie de dossiers invalide.");
      seen.add(id);
      id = folderMap.get(id).parentId;
    }
  }
  for (const row of output.items)
    if (row.folderId && (!folderMap.has(row.folderId) || recordSection(folderMap.get(row.folderId), "folders") !== recordSection(row)))
      fail2(400, "Dossier de destination invalide.");
  return output;
}
var encoder2, decoder2, from64, to64, keyFor, aad, secretFields, same, PATCH_COLLECTIONS;
var init_workspace_access = __esm({
  "../lib/wolfguard/workspace-access.mjs"() {
    init_workspace_key();
    init_permissions();
    encoder2 = new TextEncoder();
    decoder2 = new TextDecoder("utf-8", { fatal: true });
    from64 = /* @__PURE__ */ __name((value) => {
      if (typeof Uint8Array.fromBase64 === "function") return Uint8Array.fromBase64(value);
      const text3 = atob(value), bytes5 = new Uint8Array(text3.length);
      for (let index = 0; index < text3.length; index++) bytes5[index] = text3.charCodeAt(index);
      return bytes5;
    }, "from64");
    to64 = /* @__PURE__ */ __name((value) => {
      const bytes5 = new Uint8Array(value);
      if (typeof bytes5.toBase64 === "function") return bytes5.toBase64();
      let text3 = "";
      for (let i = 0; i < bytes5.length; i += 8192) text3 += String.fromCharCode.apply(null, bytes5.subarray(i, i + 8192));
      return btoa(text3);
    }, "to64");
    keyFor = /* @__PURE__ */ __name((material2) => crypto.subtle.importKey("raw", from64(material2.key), "AES-GCM", false, ["encrypt", "decrypt"]), "keyFor");
    aad = /* @__PURE__ */ __name((env) => encoder2.encode(
      env.version === 3 ? JSON.stringify([env.format, env.version, env.cipher, env.kdf, env.iterations, env.revision, env.salt, env.iv]) : `${env.format}|${env.version}|AES-256-GCM|PBKDF2-SHA256`
    ), "aad");
    __name(canonicalMaterial, "canonicalMaterial");
    __name(deliveryMaterial, "deliveryMaterial");
    __name(openEnvelope, "openEnvelope");
    __name(sealEnvelope, "sealEnvelope");
    __name(rewrap, "rewrap");
    secretFields = ["vaultBlobEnc", "passwordEnc", "username", "password", "url", "host", "notes", "custom"];
    same = /* @__PURE__ */ __name((a, b) => a === b || JSON.stringify(stable(a)) === JSON.stringify(stable(b)), "same");
    __name(stable, "stable");
    __name(validateWorkspace, "validateWorkspace");
    PATCH_COLLECTIONS = [
      ["items", "id"],
      ["folders", "id"],
      ["activity", "id"],
      ["settings", "key"]
    ];
    __name(diffWorkspace, "diffWorkspace");
    __name(applyWorkspacePatch, "applyWorkspacePatch");
    __name(projectWorkspace, "projectWorkspace");
    __name(denied, "denied");
    __name(mergeScopedWorkspace, "mergeScopedWorkspace");
  }
});

// ../lib/wolfguard/users.mjs
async function ownerEmail(env) {
  const configured = normalizeUsername(env.OWNER_EMAIL || "");
  if (configured) return configured;
  const row = await env.DB.prepare("SELECT u.id,u.name_cipher FROM users u JOIN vault v ON v.id=1 AND v.owner_user_id=u.id").first();
  return row ? open(row.name_cipher, "WolfGuard users v1:name:" + row.id, env) : null;
}
function normalizeUsername(value) {
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase(), parts = email.split("@");
  if (email.length > 254 || parts.length !== 2) return null;
  const [local, domain] = parts;
  return local.length > 0 && local.length <= 64 && /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/.test(local) && !local.startsWith(".") && !local.endsWith(".") && !local.includes("..") && domain.includes(".") && domain.split(".").every((label) => label.length <= 63 && /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label)) ? email : null;
}
async function provisionOwnerAccount(env, now) {
  const vault = await env.DB.prepare("SELECT * FROM vault WHERE id=1").first();
  if (!vault || vault.users_enabled || vault.owner_user_id || !vault.object_key) return;
  const OWNER_EMAIL = await ownerEmail(env);
  if (!OWNER_EMAIL) return;
  const id = hex2(crypto.getRandomValues(new Uint8Array(16))), nameHash = await usernameHash(OWNER_EMAIL, env);
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO users(id,name_hash,name_cipher,role,pin_salt,pin_hash,created_at,updated_at) SELECT ?,?,?,'admin',pin_salt,pin_hash,?,? FROM vault WHERE id=1 AND users_enabled=0 AND owner_user_id IS NULL ON CONFLICT(name_hash) DO NOTHING"
    ).bind(id, nameHash, await seal(OWNER_EMAIL, "WolfGuard users v1:name:" + id, env), now, now),
    env.DB.prepare(
      "UPDATE vault SET owner_user_id=(SELECT id FROM users WHERE name_hash=?) WHERE id=1 AND users_enabled=0 AND owner_user_id IS NULL"
    ).bind(nameHash)
  ]);
}
async function ensureOwnerAccount(env, now) {
  if (ownerBound.has(env.DB)) return;
  const vault = await env.DB.prepare("SELECT users_enabled,owner_user_id FROM vault WHERE id=1").first();
  if (vault?.users_enabled && vault.owner_user_id) ownerBound.add(env.DB);
  if (!vault?.users_enabled || vault.owner_user_id) return;
  const OWNER_EMAIL = await ownerEmail(env);
  if (!OWNER_EMAIL) throw new Error("Owner account unavailable");
  const nameHash = await usernameHash(OWNER_EMAIL, env);
  const owner = await env.DB.prepare(
    "SELECT id FROM users WHERE name_hash=? OR role='admin' ORDER BY CASE WHEN name_hash=? THEN 0 ELSE 1 END,created_at,id LIMIT 1"
  ).bind(nameHash, nameHash).first();
  if (!owner) throw new Error("Owner account unavailable");
  const former = await env.DB.prepare("SELECT id FROM users WHERE role='admin' AND id<>?").bind(owner.id).all();
  await env.DB.batch([
    env.DB.prepare(
      "UPDATE users SET name_hash=?,name_cipher=?,role='admin',disabled_at=NULL,updated_at=? WHERE id=? AND EXISTS(SELECT 1 FROM vault WHERE id=1 AND owner_user_id IS NULL)"
    ).bind(nameHash, await seal(OWNER_EMAIL, "WolfGuard users v1:name:" + owner.id, env), now, owner.id),
    env.DB.prepare(
      "UPDATE users SET role='member',updated_at=? WHERE id<>? AND role='admin' AND EXISTS(SELECT 1 FROM vault WHERE id=1 AND owner_user_id IS NULL)"
    ).bind(now, owner.id),
    env.DB.prepare("UPDATE vault SET owner_user_id=? WHERE id=1 AND owner_user_id IS NULL").bind(owner.id)
  ]);
  for (const user of former.results) await revokeUserSessions(env, user.id, now);
}
async function usernameHash(name, env) {
  const key2 = await crypto.subtle.importKey("raw", bytes(env.AUTH_PEPPER), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign"
  ]);
  return hex2(await crypto.subtle.sign("HMAC", key2, encoder3.encode("WolfGuard username v1:" + name)));
}
async function findUser(name, env) {
  const normalized = normalizeUsername(name);
  return normalized ? env.DB.prepare("SELECT * FROM users WHERE name_hash=?").bind(await usernameHash(normalized, env)).first() : null;
}
async function codeLookup(code, env) {
  return usernameHash("personal-code-v1:" + code, env);
}
async function usersMatchingCode(code, env, pinHash2) {
  const lookup = await codeLookup(code, env), rows = await env.DB.prepare(
    "SELECT * FROM users WHERE credential_pending=0 AND (pin_lookup=? OR pin_lookup IS NULL)"
  ).bind(lookup).all(), matches = [];
  for (const row of rows.results) if (await pinHash2(code, row.pin_salt, env) === row.pin_hash) matches.push(row);
  return { lookup, matches };
}
async function availableCode(code, id, env) {
  return codeLookup(code, env);
}
async function publicUser(row, env) {
  const username = await open(row.name_cipher, "WolfGuard users v1:name:" + row.id, env);
  const base = {
    id: row.id,
    username,
    vaultHome: vaultHome({ id: row.id, username }),
    role: row.role,
    permissions: await userPolicy(row, env),
    permission_revision: row.permission_revision || 1,
    disabled: row.disabled_at !== null,
    credentialPending: !!row.credential_pending,
    inviteExpiresAt: row.invite_expires_at,
    createdAt: row.created_at,
    lastLogin: row.last_login,
    mfa: { authenticator: !!row.otp_secret_cipher, complete: !!row.otp_secret_cipher, required: requiresMFA(env) }
  };
  return base;
}
async function handleAccountAPI(request, env, now, h) {
  const { fail: fail2, json: json2, body, digest: digest2, pinHash: pinHash2, random: random4 } = h, path2 = new URL(request.url).pathname;
  if (request.method !== "POST" || !["/api/account/inspect", "/api/account/complete"].includes(path2))
    fail2(404, "Adresse inconnue.");
  const data = await body();
  if (!data || typeof data !== "object") fail2(400, "Requ\xEAte invalide.");
  if (typeof data.ticket !== "string" || !/^[a-f0-9]{64}$/.test(data.ticket))
    fail2(410, "Ce lien n\u2019est plus valide. Demande un nouveau lien \xE0 l\u2019administrateur.");
  const hash = await digest2(data.ticket);
  const invitation = await env.DB.prepare(
    "SELECT * FROM user_invitations WHERE ticket_hash=? AND expires_at>? AND (SELECT users_enabled FROM vault WHERE id=1)=1"
  ).bind(hash, now).first();
  if (invitation) {
    if (path2.endsWith("/inspect")) return json2({ expiresAt: invitation.expires_at });
    if (!codeOK(data.code)) fail2(400, "Choisis un code personnel de 8 chiffres.");
    const name2 = normalizeUsername(data.username);
    if (!name2) fail2(400, "V\xE9rifie ton adresse e-mail.");
    const id = random4(16), salt2 = random4(16), nameHash = await usernameHash(name2, env), lookup2 = await availableCode(data.code, null, env, pinHash2, fail2);
    const invitedPolicy = invitation.permissions_cipher ? await open(invitation.permissions_cipher, "WolfGuard invitation permissions v1:" + invitation.id, env) : profilePolicy("guest");
    const result = await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO users(id,name_hash,name_cipher,role,pin_salt,pin_hash,created_at,updated_at,pin_lookup,permissions_cipher) SELECT ?,?,?,'member',?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM user_invitations WHERE ticket_hash=? AND expires_at>?) AND (SELECT users_enabled FROM vault WHERE id=1)=1 AND (SELECT COUNT(*) FROM users)<100 ON CONFLICT DO NOTHING"
      ).bind(
        id,
        nameHash,
        await seal(name2, "WolfGuard users v1:name:" + id, env),
        salt2,
        await pinHash2(data.code, salt2, env),
        now,
        now,
        lookup2,
        await policyCipher(invitedPolicy, id, env),
        hash,
        now
      ),
      env.DB.prepare(
        "DELETE FROM user_invitations WHERE ticket_hash=? AND EXISTS(SELECT 1 FROM users WHERE id=?)"
      ).bind(hash, id)
    ]);
    if (Number(result[0]?.meta?.changes) !== 1) {
      const valid = await env.DB.prepare("SELECT id FROM user_invitations WHERE ticket_hash=? AND expires_at>?").bind(hash, now).first();
      if (valid)
        fail2(409, "Cette adresse e-mail ou ce code est d\xE9j\xE0 utilis\xE9, ou la limite de 100 comptes est atteinte.");
      fail2(410, "Ce lien n\u2019est plus valide. Demande un nouveau lien \xE0 l\u2019administrateur.");
    }
    return json2({ ok: true });
  }
  const user = await env.DB.prepare(
    "SELECT * FROM users WHERE invite_hash=? AND invite_expires_at>? AND credential_pending=1 AND disabled_at IS NULL AND (SELECT users_enabled FROM vault WHERE id=1)=1"
  ).bind(hash, now).first();
  if (!user) fail2(410, "Ce lien n\u2019est plus valide. Demande un nouveau lien \xE0 l\u2019administrateur.");
  if (path2.endsWith("/inspect")) return json2({ expiresAt: user.invite_expires_at });
  if (!codeOK(data.code)) fail2(400, "Choisis un code personnel de 8 chiffres.");
  const name = normalizeUsername(data.username);
  if (!name || await usernameHash(name, env) !== user.name_hash) fail2(400, "V\xE9rifie ton adresse e-mail.");
  const lookup = await availableCode(data.code, user.id, env, pinHash2, fail2);
  const salt = random4(16), changed = await env.DB.prepare(
    "UPDATE users SET pin_salt=?,pin_hash=?,pin_lookup=?,code_version=code_version+1,credential_pending=0,invite_hash=NULL,invite_expires_at=NULL,updated_at=? WHERE id=? AND invite_hash=? AND invite_expires_at>? AND credential_pending=1 AND disabled_at IS NULL AND code_version=? RETURNING id"
  ).bind(salt, await pinHash2(data.code, salt, env), lookup, now, user.id, hash, now, user.code_version).first();
  if (!changed) fail2(410, "Ce lien n\u2019est plus valide. Demande un nouveau lien \xE0 l\u2019administrateur.");
  return json2({ ok: true });
}
async function revokeUserSessions(env, id, now) {
  const rows = await env.DB.prepare("DELETE FROM sessions WHERE user_id=? RETURNING token_hash").bind(id).all();
  await stopRemoteOwners(env, rows.results, now);
  await env.DB.prepare(
    "UPDATE scan_jobs SET status='cancelled',updated_at=?,revision=revision+1 WHERE created_by=? AND status IN ('queued','running')"
  ).bind(now, id).run();
  await env.DB.prepare(
    "DELETE FROM access_connections WHERE NOT EXISTS(SELECT 1 FROM sessions WHERE sessions.token_hash=access_connections.token_hash)"
  ).run();
}
async function revokeOthers(env, id, keep, now) {
  const rows = await env.DB.prepare("DELETE FROM sessions WHERE user_id=? AND token_hash<>? RETURNING token_hash").bind(id, keep).all();
  await stopRemoteOwners(env, rows.results, now);
  await env.DB.prepare(
    "DELETE FROM access_connections WHERE NOT EXISTS(SELECT 1 FROM sessions WHERE sessions.token_hash=access_connections.token_hash)"
  ).run();
}
function validMaterial(value) {
  try {
    return value && typeof value.key === "string" && typeof value.salt === "string" && btoa(atob(value.key)) === value.key && atob(value.key).length === 32 && btoa(atob(value.salt)) === value.salt && atob(value.salt).length === 16;
  } catch {
    return false;
  }
}
async function handleUsersAPI(request, env, now, session, h) {
  const { fail: fail2, json: json2, body, random: random4, pinHash: pinHash2, verifyPIN: verifyPIN2, digest: digest2 } = h, path2 = new URL(request.url).pathname;
  const vault = await env.DB.prepare("SELECT * FROM vault WHERE id=1").first();
  if (path2 === "/api/me" && request.method === "GET")
    return json2({
      user: session.user,
      usersEnabled: !!vault.users_enabled,
      ...vault.users_enabled && new URL(request.url).searchParams.get("workspace") === "1" ? { workspace: await deliveryMaterial(vault, session.user, env) } : {}
    });
  if (path2 === "/api/users/initialize" && request.method === "POST") {
    if (vault.users_enabled) fail2(409, "Les utilisateurs sont d\xE9j\xE0 configur\xE9s. Recharge la connexion.");
    const data2 = await body(), OWNER_EMAIL2 = await ownerEmail(env), name = normalizeUsername(data2.username) || OWNER_EMAIL2;
    if (!OWNER_EMAIL2) fail2(409, OWNER_MISSING);
    if (name !== OWNER_EMAIL2) fail2(400, "Le compte administrateur est r\xE9serv\xE9 au compte propri\xE9taire.");
    if (!codeOK(data2.code) || !vault.owner_user_id && data2.code === data2.oldCode)
      fail2(400, "Choisis un nouveau code administrateur de 8 chiffres, diff\xE9rent de l\u2019ancien code commun.");
    if (!validMaterial(data2.workspace) || data2.version !== vault.version || !vault.object_key)
      fail2(409, "La copie partag\xE9e a chang\xE9. Recharge la connexion pour configurer les utilisateurs.");
    await verifyPIN2(data2.oldCode, env, now);
    const id = vault.owner_user_id || random4(16), salt = random4(16), nameHash = await usernameHash(name, env), nameCipher = await seal(name, "WolfGuard users v1:name:" + id, env), keyCipher = await sealWorkspaceKey(data2.workspace, env), codeHash = await pinHash2(data2.code, salt, env);
    const result = await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO users (id,name_hash,name_cipher,role,pin_salt,pin_hash,code_version,created_at,updated_at,last_login) SELECT ?,?,?,'admin',?,?,1,?,?,? WHERE EXISTS(SELECT 1 FROM vault WHERE id=1 AND users_enabled=0 AND owner_user_id IS NULL AND version=? AND generation=?) AND EXISTS(SELECT 1 FROM sessions WHERE token_hash=?)"
      ).bind(id, nameHash, nameCipher, salt, codeHash, now, now, now, data2.version, session.generation, session.hash),
      env.DB.prepare(
        "UPDATE vault SET users_enabled=1,workspace_key_cipher=?,owner_user_id=? WHERE id=1 AND users_enabled=0 AND version=? AND generation=? AND EXISTS(SELECT 1 FROM users WHERE id=? AND name_hash=?) AND EXISTS(SELECT 1 FROM sessions WHERE token_hash=?)"
      ).bind(keyCipher, id, data2.version, session.generation, id, nameHash, session.hash),
      env.DB.prepare(
        "UPDATE users SET pin_salt=?,pin_hash=?,pin_lookup=?,last_login=?,updated_at=? WHERE id=? AND EXISTS(SELECT 1 FROM vault WHERE workspace_key_cipher=?)"
      ).bind(salt, codeHash, await codeLookup(data2.code, env), now, now, id, keyCipher),
      env.DB.prepare(
        "UPDATE sessions SET user_id=?,user_version=1 WHERE token_hash=? AND EXISTS(SELECT 1 FROM vault WHERE workspace_key_cipher=?)"
      ).bind(id, session.hash, keyCipher),
      env.DB.prepare(
        "DELETE FROM sessions WHERE token_hash<>? AND EXISTS(SELECT 1 FROM vault WHERE workspace_key_cipher=?)"
      ).bind(session.hash, keyCipher)
    ]);
    if (Number(result[1]?.meta?.changes) !== 1) fail2(409, "La configuration a chang\xE9. Recharge la connexion.");
    const orphaned = await env.DB.prepare(
      "SELECT DISTINCT owner_hash AS token_hash FROM remote_sessions WHERE status IN ('requested','preparing','active') AND NOT EXISTS(SELECT 1 FROM sessions WHERE token_hash=owner_hash)"
    ).all();
    await stopRemoteOwners(env, orphaned.results, now);
    return json2({ user: { id, username: name, role: "admin" }, usersEnabled: true });
  }
  if (!vault.users_enabled) fail2(409, "Cr\xE9e d\u2019abord le compte administrateur \xE0 la connexion.");
  if (path2 === "/api/users/otp" || path2.startsWith("/api/users/otp/"))
    return handleOTP(request, env, now, session, { ...h, revokeOthers });
  if (path2 === "/api/users/change-code" && request.method === "POST") {
    const data2 = await body(), row = await env.DB.prepare("SELECT * FROM users WHERE id=?").bind(session.user.id).first();
    if (!codeOK(data2.code)) fail2(400, "Le nouveau code doit contenir 8 chiffres.");
    await verifyPIN2(data2.oldCode, env, now, row);
    const lookup = await availableCode(data2.code, row.id, env, pinHash2, fail2);
    const salt = random4(16), changed = await env.DB.prepare(
      "UPDATE users SET pin_salt=?,pin_hash=?,pin_lookup=?,code_version=code_version+1,updated_at=? WHERE id=? AND code_version=? AND disabled_at IS NULL RETURNING *"
    ).bind(salt, await pinHash2(data2.code, salt, env), lookup, now, row.id, row.code_version).first();
    if (!changed) fail2(409, "Ce compte a chang\xE9. Reconnecte-toi.");
    await revokeUserSessions(env, row.id, now);
    const token2 = await h.issueSession(env, session.generation, now, request, changed);
    return json2({
      token: token2,
      user: await addVaultIdentity(await publicUser(changed, env, session.user), env, now),
      usersEnabled: true
    });
  }
  if (path2 === "/api/users/verify-code" && request.method === "POST") {
    const data2 = await body(), row = await env.DB.prepare("SELECT * FROM users WHERE id=?").bind(session.user.id).first();
    await verifyPIN2(data2.code, env, now, row);
    return json2({ ok: true });
  }
  if (path2 === "/api/users/groups" || path2.startsWith("/api/users/groups/"))
    return accessGroupAPI(request, env, now, session, { ...h, revokeUserSessions });
  if (path2 === "/api/users/permissions" || path2.startsWith("/api/users/permissions/"))
    return permissionAPI(path2, request, env, now, session, vault, { ...h, revokeUserSessions });
  const operationPermission = {
    create: "create",
    invite: "create",
    "revoke-invitation": "create",
    update: "read",
    "reset-code": "reset",
    "reset-otp": "mfa",
    disconnect: "sessions",
    delete: "delete"
  };
  requirePermission(
    session.user,
    request.method === "GET" ? "users.read" : "users." + (operationPermission[path2.slice("/api/users/".length)] || "manage"),
    fail2,
    now
  );
  if (path2 === "/api/users" && request.method === "GET") {
    const rows = await env.DB.prepare(
      `SELECT u.*,
      (SELECT COUNT(*) FROM sessions s WHERE s.user_id=u.id AND s.user_version=u.code_version AND s.active_at IS NOT NULL AND s.generation=?) AS session_count
      FROM users u ORDER BY u.created_at,u.id`
    ).bind(session.generation).all(), users = [];
    for (const row of rows.results)
      users.push({
        ...await publicUser(row, env, session.user),
        current: row.id === session.user.id,
        sessions: row.session_count
      });
    const invitations = await env.DB.prepare(
      "SELECT id,created_at AS createdAt,expires_at AS expiresAt FROM user_invitations WHERE expires_at>? ORDER BY created_at DESC,id"
    ).bind(now).all();
    return json2({ users, invitations: invitations.results });
  }
  if (request.method !== "POST") fail2(404, "Adresse utilisateur inconnue.");
  const data = await body(), OWNER_EMAIL = await ownerEmail(env);
  let initialPolicy = profilePolicy("guest");
  if (["/api/users/create", "/api/users/invite"].includes(path2) && data.profile !== void 0) {
    try {
      initialPolicy = profilePolicy(data.profile);
    } catch (error) {
      fail2(400, error.message);
    }
    if (data.profile !== "none") {
      requirePermission(session.user, "users.permissions", fail2, now);
      if (!canManagePolicy(session.user, initialPolicy, now)) fail2(403, "Ce profil d\xE9passe tes propres droits.");
    }
  }
  if (path2 === "/api/users/invite") {
    const id = random4(16), ticket = random4(32), expiresAt = now + 24 * 60 * 6e4;
    await env.DB.prepare("DELETE FROM user_invitations WHERE expires_at<=?").bind(now).run();
    const added = await env.DB.prepare(
      "INSERT INTO user_invitations(id,ticket_hash,created_at,expires_at,permissions_cipher) SELECT ?,?,?,?,? WHERE (SELECT COUNT(*) FROM users)+(SELECT COUNT(*) FROM user_invitations)<100 RETURNING id"
    ).bind(
      id,
      await digest2(ticket),
      now,
      expiresAt,
      await seal(initialPolicy, "WolfGuard invitation permissions v1:" + id, env)
    ).first();
    if (!added) fail2(409, "La limite de 100 comptes et invitations en attente est atteinte.");
    return json2({ invitation: { id, ticket, expiresAt } }, 201);
  }
  if (path2 === "/api/users/revoke-invitation") {
    if (typeof data.id !== "string" || !/^[a-f0-9]{32}$/.test(data.id)) fail2(400, "Invitation invalide.");
    await env.DB.prepare("DELETE FROM user_invitations WHERE id=?").bind(data.id).run();
    return json2({ ok: true });
  }
  if (path2 === "/api/users/create") {
    const name = normalizeUsername(data.username), role = "member";
    if (data.role !== void 0 && data.role !== "member") fail2(403, "Seul le compte propri\xE9taire est administrateur.");
    if (name === OWNER_EMAIL) fail2(409, "Cette adresse est r\xE9serv\xE9e au compte administrateur.");
    if (!name) fail2(400, "V\xE9rifie l\u2019adresse mail.");
    if (data.code !== void 0) fail2(400, "Le code doit \xEAtre choisi par l\u2019utilisateur \xE0 sa premi\xE8re connexion.");
    if (await findUser(name, env)) fail2(409, "Ce nom d\u2019utilisateur est d\xE9j\xE0 utilis\xE9.");
    const id = random4(16), ticket = random4(32), expiresAt = now + 24 * 60 * 6e4;
    const added = await env.DB.prepare(
      "INSERT INTO users (id,name_hash,name_cipher,role,pin_salt,pin_hash,created_at,updated_at,credential_pending,invite_hash,invite_expires_at,permissions_cipher) SELECT ?,?,?,?,?,?,?,?,1,?,?,? WHERE (SELECT COUNT(*) FROM users)<100 ON CONFLICT(name_hash) DO NOTHING RETURNING *"
    ).bind(
      id,
      await usernameHash(name, env),
      await seal(name, "WolfGuard users v1:name:" + id, env),
      role,
      random4(16),
      random4(32),
      now,
      now,
      await digest2(ticket),
      expiresAt,
      await policyCipher(initialPolicy, id, env)
    ).first();
    if (!added) fail2(409, "Ce nom est d\xE9j\xE0 utilis\xE9 ou la limite de 100 comptes est atteinte.");
    return json2({ user: await publicUser(added, env, session.user), invitation: { ticket, expiresAt } }, 201);
  }
  if (typeof data.id !== "string" || !/^[a-f0-9]{32}$/.test(data.id)) fail2(400, "Utilisateur invalide.");
  const target = await env.DB.prepare("SELECT * FROM users WHERE id=?").bind(data.id).first();
  if (!target) fail2(404, "Utilisateur introuvable.");
  const isOwner = target.id === vault.owner_user_id;
  if (session.user.role !== "admin" && (isOwner || target.id === session.user.id))
    fail2(403, "Un gestionnaire ne peut pas modifier son propre compte ni le propri\xE9taire.");
  if (!canManagePolicy(session.user, await userPolicy(target, env), now))
    fail2(403, "Un gestionnaire peut uniquement g\xE9rer les membres dont les droits restent dans son propre p\xE9rim\xE8tre.");
  if (path2 === "/api/users/update") {
    const name = normalizeUsername(data.username), role = isOwner ? "admin" : "member", disabled = data.disabled;
    if (!name || typeof disabled !== "boolean") fail2(400, "V\xE9rifie l\u2019adresse mail et les param\xE8tres du compte.");
    const oldName = await open(target.name_cipher, "WolfGuard users v1:name:" + target.id, env);
    if (name !== oldName) requirePermission(session.user, "users.edit", fail2, now);
    if (disabled !== (target.disabled_at !== null)) requirePermission(session.user, "users.disable", fail2, now);
    if (isOwner && (name !== OWNER_EMAIL || disabled || data.role !== void 0 && data.role !== "admin"))
      fail2(409, "Le compte propri\xE9taire est prot\xE9g\xE9.");
    if (!isOwner && (name === OWNER_EMAIL || data.role !== void 0 && data.role !== "member"))
      fail2(403, "Seul le compte propri\xE9taire est administrateur.");
    const duplicate = await findUser(name, env);
    if (duplicate && duplicate.id !== target.id) fail2(409, "Ce nom d\u2019utilisateur est d\xE9j\xE0 utilis\xE9.");
    const updated = await env.DB.prepare(
      "UPDATE users SET name_hash=?,name_cipher=?,role=?,disabled_at=?,updated_at=? WHERE id=? RETURNING *"
    ).bind(
      await usernameHash(name, env),
      await seal(name, "WolfGuard users v1:name:" + target.id, env),
      role,
      disabled ? now : null,
      now,
      target.id
    ).first();
    if (!updated) fail2(409, "Il faut conserver au moins un administrateur actif.");
    if (disabled || target.role !== role) await revokeUserSessions(env, target.id, now);
    return json2({
      user: await publicUser(updated, env, session.user),
      reconnect: target.id === session.user.id && (disabled || target.role !== role)
    });
  }
  if (path2 === "/api/users/reset-code") {
    if (target.id === session.user.id)
      fail2(409, "Pour ton propre compte, modifie ton code dans les param\xE8tres de s\xE9curit\xE9.");
    if (data.code !== void 0) fail2(400, "Le nouveau code doit \xEAtre choisi par l\u2019utilisateur.");
    const ticket = random4(32), expiresAt = now + 24 * 60 * 6e4;
    await env.DB.prepare(
      "UPDATE users SET pin_salt=?,pin_hash=?,pin_lookup=NULL,code_version=code_version+1,credential_pending=1,invite_hash=?,invite_expires_at=?,updated_at=? WHERE id=?"
    ).bind(random4(16), random4(32), await digest2(ticket), expiresAt, now, target.id).run();
    await revokeUserSessions(env, target.id, now);
    return json2({ ok: true, invitation: { ticket, expiresAt } });
  }
  if (path2 === "/api/users/reset-otp") {
    if (isOwner) fail2(409, "D\xE9sactive ton Authenticator dans S\xE9curit\xE9 avec ton code OTP.");
    await env.DB.prepare(
      "UPDATE users SET otp_secret_cipher=NULL,otp_pending_cipher=NULL,otp_pending_until=NULL,otp_last_step=-1,otp_recovery_cipher=NULL,code_version=code_version+1 WHERE id=?"
    ).bind(target.id).run();
    await revokeUserSessions(env, target.id, now);
    return json2({ ok: true });
  }
  if (path2 === "/api/users/disconnect") {
    await revokeUserSessions(env, target.id, now);
    return json2({ ok: true, reconnect: target.id === session.user.id });
  }
  if (path2 === "/api/users/delete") {
    if (isOwner) fail2(409, "Le compte propri\xE9taire est prot\xE9g\xE9.");
    await revokeUserSessions(env, target.id, now);
    await h.purgeVault(target.id);
    const removed = await env.DB.prepare(
      "DELETE FROM users WHERE id=? AND id<>(SELECT owner_user_id FROM vault WHERE id=1) RETURNING id"
    ).bind(target.id).first();
    if (!removed) fail2(409, "Il faut conserver au moins un administrateur actif.");
    await revokeUserSessions(env, target.id, now);
    return json2({ ok: true, reconnect: target.id === session.user.id, purgeVaultHome: "vault-user-" + target.id });
  }
  fail2(404, "Adresse utilisateur inconnue.");
}
var encoder3, codeOK, bytes, hex2, OWNER_MISSING, ownerBound;
var init_users = __esm({
  "../lib/wolfguard/users.mjs"() {
    init_access_groups();
    init_access();
    init_otp();
    init_permission_store();
    init_permissions();
    init_personal_vault();
    init_workspace_access();
    init_workspace_key();
    encoder3 = new TextEncoder();
    codeOK = /* @__PURE__ */ __name((value) => typeof value === "string" && /^[0-9]{8}$/.test(value), "codeOK");
    bytes = /* @__PURE__ */ __name((value) => Uint8Array.from(value.match(/../g) || [], (n) => parseInt(n, 16)), "bytes");
    hex2 = /* @__PURE__ */ __name((value) => [...new Uint8Array(value)].map((n) => n.toString(16).padStart(2, "0")).join(""), "hex");
    __name(ownerEmail, "ownerEmail");
    OWNER_MISSING = "Adresse du compte propri\xE9taire inconnue : configure le secret OWNER_EMAIL du serveur.";
    __name(normalizeUsername, "normalizeUsername");
    __name(provisionOwnerAccount, "provisionOwnerAccount");
    ownerBound = /* @__PURE__ */ new WeakSet();
    __name(ensureOwnerAccount, "ensureOwnerAccount");
    __name(usernameHash, "usernameHash");
    __name(findUser, "findUser");
    __name(codeLookup, "codeLookup");
    __name(usersMatchingCode, "usersMatchingCode");
    __name(availableCode, "availableCode");
    __name(publicUser, "publicUser");
    __name(handleAccountAPI, "handleAccountAPI");
    __name(revokeUserSessions, "revokeUserSessions");
    __name(revokeOthers, "revokeOthers");
    __name(validMaterial, "validMaterial");
    __name(handleUsersAPI, "handleUsersAPI");
  }
});

// ../lib/wolfguard/fleet-groups.mjs
var fleet_groups_exports = {};
__export(fleet_groups_exports, {
  applyFleetPolicy: () => applyFleetPolicy,
  fleetGroupAPI: () => fleetGroupAPI,
  fleetState: () => fleetState,
  migrateFleet: () => migrateFleet,
  validGroup: () => validGroup
});
async function fleetState(env) {
  return env[stateCache] ??= loadState(env);
}
async function loadState(env) {
  const row = await env.DB.prepare(
    "SELECT f.* FROM fleet_groups f JOIN vault v ON v.id=1 AND v.generation=f.generation WHERE f.id=1"
  ).first();
  return row ? { ...await open(row.config_cipher, "WolfGuard fleet groups v1", env), revision: row.revision } : null;
}
async function applyFleetPolicy(policy, row, env) {
  const state3 = await fleetState(env);
  if (!state3) return policy;
  const existing = new Set(state3.groups.map((group) => group.id));
  const levels = Object.fromEntries(
    Object.entries(policy.groupLevels ?? state3.grants[row.id] ?? {}).filter(([id]) => existing.has(id))
  );
  const rows = await (env[agentsCache] ??= env.DB.prepare(
    "SELECT id FROM scan_agents WHERE revoked_at IS NULL AND generation=(SELECT generation FROM vault WHERE id=1)"
  ).all());
  const assignments = Object.fromEntries(
    rows.results.map((agent) => [agent.id, state3.assignments[agent.id] || "ungrouped"]).filter(([, group]) => (levels[group] ?? "deny") !== "deny")
  );
  return { ...policy, agents: null, agentLevels: void 0, groupLevels: levels, agentGroups: assignments };
}
function migrateFleet(legacy, agents, users) {
  const groups = [{ id: "ungrouped", name: "Sans groupe" }], assignments = {}, grants = {};
  const members = users.filter((user) => user.role !== "admin" && !user.policy.admin);
  for (const user of members) grants[user.id] = {};
  const defaults = members.map((user) => user.policy.agents === null ? "write" : "deny");
  const level = /* @__PURE__ */ __name((user, agent) => agent.restricted ? "deny" : user.policy.agents !== null && !user.policy.agents.includes(agent.id) ? "deny" : user.policy.agentLevels?.[agent.id] ?? "write", "level");
  const names = /* @__PURE__ */ new Map([["ungrouped", "Sans groupe"]]);
  for (const group of legacy?.groups || [])
    if (validGroup(group.id) && group.id !== "ungrouped" && typeof group.name === "string" && group.name.trim() && names.size < 51)
      names.set(group.id, group.name.trim().slice(0, 60));
  const variants = /* @__PURE__ */ new Map();
  function add(id, name, vector) {
    if (!groups.some((group) => group.id === id)) groups.push({ id, name });
    members.forEach((user, index) => {
      grants[user.id][id] = vector[index];
    });
  }
  __name(add, "add");
  add("ungrouped", "Sans groupe", defaults);
  variants.set("ungrouped:" + JSON.stringify(defaults), "ungrouped");
  for (const agent of agents) {
    const base = names.has(legacy?.assignments?.[agent.id]) ? legacy.assignments[agent.id] : "ungrouped", vector = members.map((user) => level(user, agent)), key2 = base + ":" + JSON.stringify(vector);
    let id = variants.get(key2);
    if (!id) {
      const used = [...variants.keys()].filter((value) => value.startsWith(base + ":")).length;
      id = base !== "ungrouped" && !used ? base : "group-" + crypto.randomUUID();
      add(id, names.get(base) + (used ? " \xB7 acc\xE8s conserv\xE9s " + (used + 1) : ""), vector);
      variants.set(key2, id);
    }
    assignments[agent.id] = id;
  }
  for (const [id, name] of names)
    if (!groups.some((group) => group.id === id))
      add(
        id,
        name,
        members.map(() => "deny")
      );
  return { groups, assignments, grants };
}
async function fleetGroupAPI(request, env, now, session, h) {
  const { fail: fail2, json: json2, body } = h, path2 = new URL(request.url).pathname;
  let state3 = await fleetState(env);
  const manage = admin(session.user, now);
  const snapshot = /* @__PURE__ */ __name(async () => {
    if (!state3) return { initialized: false, revision: 0, canManage: manage, groups: [], assignments: {} };
    const allowed = new Set(
      state3.groups.filter(
        (group2) => manage || can(session.user, "agents.read", now) && (session.user.permissions?.groupLevels?.[group2.id] ?? "deny") !== "deny"
      ).map((group2) => group2.id)
    );
    const active = (await env.DB.prepare("SELECT id FROM scan_agents WHERE generation=? AND revoked_at IS NULL").bind(session.generation).all()).results;
    return {
      initialized: true,
      revision: state3.revision,
      canManage: manage,
      groups: state3.groups.filter((group2) => allowed.has(group2.id)),
      assignments: Object.fromEntries(
        active.map((agent) => [agent.id, state3.assignments[agent.id] || "ungrouped"]).filter(([, group2]) => allowed.has(group2))
      )
    };
  }, "snapshot");
  if (request.method === "GET" && path2 === "/api/agents/groups") return json2(await snapshot());
  if (request.method !== "POST") fail2(404, "Action de groupe inconnue.");
  if (!manage) fail2(403, "La gestion des groupes et de leurs membres est r\xE9serv\xE9e aux administrateurs.");
  const data = await body(128e3), operation = path2.slice("/api/agents/groups/".length);
  if (operation === "bootstrap") {
    if (state3) return json2(await snapshot());
    if (session.user.role !== "admin") fail2(403, "Le propri\xE9taire doit initialiser les groupes.");
    const users = (await env.DB.prepare("SELECT id,role,permissions_cipher,permission_revision FROM users ORDER BY id").all()).results;
    for (const user of users)
      user.policy = user.permissions_cipher ? normalizePolicy(await open(user.permissions_cipher, "WolfGuard permissions v1:" + user.id, env)) : profilePolicy("legacy");
    const agents = (await env.DB.prepare(
      "SELECT id,restricted FROM scan_agents WHERE generation=? AND revoked_at IS NULL ORDER BY id"
    ).bind(session.generation).all()).results;
    if (data.legacy?.groups !== void 0 && !Array.isArray(data.legacy.groups)) fail2(400, "Groupes invalides.");
    const next2 = migrateFleet(data.legacy, agents, users);
    const signature = users.map((user) => user.id + ":" + user.permission_revision).join(",");
    const agentSignature = agents.map((agent) => agent.id + ":" + agent.restricted).join(",");
    const inserted = await env.DB.prepare(
      "INSERT INTO fleet_groups(id,generation,revision,config_cipher,updated_at) SELECT 1,?,1,?,? WHERE NOT EXISTS(SELECT 1 FROM fleet_groups WHERE id=1 AND generation=?) AND COALESCE((SELECT GROUP_CONCAT(signature,',') FROM (SELECT id||':'||permission_revision AS signature FROM users ORDER BY id)),'')=? AND COALESCE((SELECT GROUP_CONCAT(signature,',') FROM (SELECT id||':'||restricted AS signature FROM scan_agents WHERE generation=? AND revoked_at IS NULL ORDER BY id)),'')=? ON CONFLICT(id) DO UPDATE SET generation=excluded.generation,revision=1,config_cipher=excluded.config_cipher,updated_at=excluded.updated_at WHERE fleet_groups.generation<>excluded.generation"
    ).bind(
      session.generation,
      await seal(next2, "WolfGuard fleet groups v1", env),
      now,
      session.generation,
      signature,
      session.generation,
      agentSignature
    ).run();
    if (!inserted.meta?.changes) fail2(409, "Les droits ont chang\xE9 pendant la migration. Recharge les groupes.");
    delete env[stateCache];
    state3 = { ...next2, revision: 1 };
    for (const id of await reconcileFleetAccessGroups(env, state3, now)) await revokeUserSessions(env, id, now);
    return json2(await snapshot());
  }
  if (!state3) fail2(409, "Le propri\xE9taire doit initialiser les groupes.");
  if (data.revision !== state3.revision) fail2(409, "Les groupes ont chang\xE9. Recharge avant de r\xE9essayer.");
  const next = structuredClone(state3), group = next.groups.find((group2) => group2.id === data.id);
  const name = /* @__PURE__ */ __name(() => {
    const value = typeof data.name === "string" ? data.name.trim() : "";
    if (!value || value.length > 60) fail2(400, "Nom de groupe invalide.");
    if (next.groups.some(
      (group2) => (operation !== "rename" || group2.id !== data.id) && group2.name.toLocaleLowerCase() === value.toLocaleLowerCase()
    ))
      fail2(409, "Ce nom existe d\xE9j\xE0.");
    return value;
  }, "name");
  if (operation === "create" || operation === "duplicate") {
    if (next.groups.length >= 250) fail2(409, "Maximum 250 groupes.");
    if (operation === "duplicate" && !group) fail2(404, "Groupe introuvable.");
    const id = "group-" + crypto.randomUUID();
    next.groups.push({ id, name: name() });
    data.target = id;
  } else if (operation === "rename") {
    if (!group || group.id === "ungrouped") fail2(400, "Groupe invalide.");
    group.name = name();
  } else if (operation === "color") {
    if (!group || group.id === "ungrouped") fail2(400, "Section invalide.");
    if (data.color !== null && !/^#[a-f0-9]{6}$/i.test(data.color || "")) fail2(400, "Couleur invalide.");
    if (data.color === null) delete group.color;
    else group.color = data.color.toLowerCase();
  } else if (operation === "remove") {
    if (!group || group.id === "ungrouped") fail2(400, "Groupe invalide.");
    next.groups = next.groups.filter((row) => row.id !== group.id);
    for (const [id, value] of Object.entries(next.assignments))
      if (value === group.id) next.assignments[id] = "ungrouped";
    for (const grants of Object.values(next.grants)) delete grants[group.id];
  } else if (operation !== "move") fail2(404, "Action de groupe inconnue.");
  if (operation === "move" || operation === "create" && data.ids?.length) {
    const target = data.target;
    if (!next.groups.some((group2) => group2.id === target)) fail2(400, "Groupe de destination invalide.");
    if (!Array.isArray(data.ids) || !data.ids.length || data.ids.length > 200 || data.ids.some((id) => typeof id !== "string" || !/^[a-f0-9]{32}$/.test(id)))
      fail2(400, "S\xE9lection de postes invalide.");
    const active = new Set(
      (await env.DB.prepare("SELECT id FROM scan_agents WHERE generation=? AND revoked_at IS NULL").bind(session.generation).all()).results.map((row) => row.id)
    );
    if (data.ids.some((id) => !active.has(id))) fail2(409, "Un poste de la s\xE9lection a \xE9t\xE9 retir\xE9.");
    for (const id of data.ids) next.assignments[id] = target;
  }
  const auditId = h.random(16), details = {
    kind: "fleet-group",
    actorId: session.user.id,
    actor: session.user.username,
    user: "Groupes des postes",
    revision: state3.revision + 1,
    operation,
    name: operation === "create" ? next.groups.at(-1).name : group?.name || "",
    count: data.ids?.length || 0
  };
  const changed = await env.DB.batch([
    env.DB.prepare(
      "UPDATE fleet_groups SET config_cipher=?,revision=revision+1,updated_at=? WHERE id=1 AND generation=? AND revision=? AND EXISTS(SELECT 1 FROM sessions WHERE token_hash=?)"
    ).bind(await seal(next, "WolfGuard fleet groups v1", env), now, session.generation, state3.revision, session.hash),
    env.DB.prepare("INSERT INTO permission_audit(id,created_at,details_cipher) SELECT ?,?,? WHERE changes()=1").bind(
      auditId,
      now,
      await seal(details, "WolfGuard permissions audit v1:" + auditId, env)
    )
  ]);
  if (!changed[0]?.meta?.changes) fail2(409, "Les groupes ont chang\xE9. Recharge avant de r\xE9essayer.");
  delete env[stateCache];
  state3 = { ...next, revision: state3.revision + 1 };
  for (const id of await reconcileFleetAccessGroups(env, state3, now)) await revokeUserSessions(env, id, now);
  return json2(await snapshot());
}
var validGroup, admin, stateCache, agentsCache;
var init_fleet_groups = __esm({
  "../lib/wolfguard/fleet-groups.mjs"() {
    init_access();
    init_permissions();
    init_access_groups();
    init_users();
    validGroup = /* @__PURE__ */ __name((id) => typeof id === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(id) && !["__proto__", "constructor", "prototype"].includes(id), "validGroup");
    admin = /* @__PURE__ */ __name((user, now) => user?.role === "admin" || !!(user?.permissions?.admin && can(user, "users.permissions", now)), "admin");
    stateCache = /* @__PURE__ */ Symbol("fleet-state");
    agentsCache = /* @__PURE__ */ Symbol("fleet-agent-ids");
    __name(fleetState, "fleetState");
    __name(loadState, "loadState");
    __name(applyFleetPolicy, "applyFleetPolicy");
    __name(migrateFleet, "migrateFleet");
    __name(fleetGroupAPI, "fleetGroupAPI");
  }
});

// ../lib/wolfguard/access-groups.mjs
function token(value) {
  return String(value).normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "Sans_nom";
}
function preset(id, name, policy, kind, extra = {}) {
  return { id, name, policy: normalizePolicy(policy), preset: true, presetKind: kind, ...extra };
}
function accessPresets(fleet) {
  const groups = [], allFleet = Object.fromEntries(fleet.groups.map((section) => [section.id, "write"]));
  groups.push(
    preset(
      "preset-application-admin",
      "GG_Acces_Application_administrateur",
      { ...profilePolicy("admin"), groupLevels: allFleet },
      "admin"
    )
  );
  groups.push(preset("preset-default", "GG_Acces_Par_defaut", guest(), "default"));
  for (const [section, label] of PERMISSION_SECTIONS)
    for (const [level, suffix] of [
      ["read", "lecture"],
      ["write", "ecriture"]
    ]) {
      const policy = guest();
      policy.profile = "custom";
      policy.sections[section] = level;
      groups.push(
        preset(
          "preset-section-" + token(section) + "-" + level,
          "GG_Acces_" + token(label) + "_" + suffix,
          policy,
          "section",
          { section, level }
        )
      );
    }
  for (const section of fleet.groups)
    for (const [level, suffix] of [
      ["read", "lecture"],
      ["write", "ecriture"]
    ]) {
      const policy = guest();
      policy.profile = "custom";
      policy.groupLevels = { [section.id]: level };
      groups.push(
        preset(
          "preset-fleet-" + section.id + "-" + level,
          "GG_Acces_" + token(section.id === "ungrouped" ? "Sans section" : section.name) + "_" + suffix,
          policy,
          "fleet",
          { fleetSection: section.id, level }
        )
      );
    }
  for (const [action, label, section, sectionLabel] of PERMISSION_ACTIONS) {
    const policy = guest();
    policy.profile = "custom";
    policy.actionRules = { [action]: "allow" };
    if (PERMISSION_ACTIONS.some(([key2]) => key2 === section + ".read")) policy.actionRules[section + ".read"] = "allow";
    groups.push(
      preset(
        "preset-action-" + token(action),
        "GG_Acces_" + token(sectionLabel) + "_" + token(label),
        policy,
        "action",
        { action, actionLabel: label, section }
      )
    );
  }
  return groups;
}
function combinedPolicy(groups, now) {
  const active = groups.map((group) => normalizePolicy(group.policy)).filter((policy) => policy.expiresAt === null || policy.expiresAt > now), accessGroup = {
    ids: groups.map((group) => group.id),
    names: groups.map((group) => group.name),
    name: groups.length ? groups.map((group) => group.name).join(", ") : "Aucun groupe"
  };
  if (!active.length) return { ...normalizePolicy(guest()), accessGroup };
  if (active.length === 1) return { ...active[0], accessGroup };
  const sections = Object.fromEntries(PERMISSION_SECTIONS.map(([id]) => [id, "deny"])), groupLevels = {}, grants = /* @__PURE__ */ new Set(), actionRules = {};
  let admin2 = false;
  for (const policy of active) {
    admin2 ||= policy.admin;
    for (const id of Object.keys(sections)) sections[id] = maxLevel(sections[id], policy.sections[id]);
    for (const [id, level] of Object.entries(policy.groupLevels || {}))
      groupLevels[id] = maxLevel(groupLevels[id], level);
    for (const key2 of grantsOf(policy)) grants.add(key2);
    for (const [key2, rule] of Object.entries(policy.actionRules || {})) if (rule === "deny") actionRules[key2] = "deny";
  }
  const expiries = active.map((policy) => policy.expiresAt).filter((value) => value !== null), expiresAt = expiries.length ? Math.min(...expiries) : null;
  return {
    ...normalizePolicy({
      version: 2,
      profile: admin2 ? "admin" : "custom",
      admin: admin2,
      sections,
      groupLevels,
      expiresAt,
      legacyGrants: [...grants],
      actionRules
    }),
    resourcePolicies: active,
    accessGroup
  };
}
function normalizedState(config, revision) {
  return {
    ...config,
    memberships: config.memberships || Object.fromEntries(
      Object.entries(config.members || {}).map(([id, group]) => [id, group === "default" ? [] : [group]])
    ),
    revision
  };
}
async function accessGroupState(env) {
  return env[cache] ??= (async () => {
    const row = await env.DB.prepare(
      "SELECT a.* FROM access_groups a JOIN vault v ON v.id=1 AND v.generation=a.generation WHERE a.id=1"
    ).first();
    if (!row) return null;
    const state3 = normalizedState(await open(row.config_cipher, "WolfGuard access groups v1", env), row.revision), fleet = await (await fleetModule()).fleetState(env);
    if (fleet)
      for (const group of state3.groups)
        group.policy.groupLevels = Object.fromEntries(
          Object.entries(group.policy.groupLevels || {}).filter(
            ([id]) => fleet.groups.some((section) => section.id === id)
          )
        );
    return state3;
  })();
}
async function inheritedPolicy(row, env, fallback) {
  const state3 = await accessGroupState(env);
  if (!state3 || row.role === "admin" || row.id === state3.ownerId) return fallback;
  const directIds = membershipIds(state3, row.id), ids = new Set(effectiveGroupIds(state3, row.id)), groups = state3.groups.filter((group) => ids.has(group.id)), policy = combinedPolicy(groups, Date.now());
  policy.accessGroup.directIds = directIds;
  policy.accessGroup.inheritedIds = [...ids].filter((id) => !directIds.includes(id));
  policy.accessGroup.revision = state3.revision;
  return policy;
}
async function reconcileFleetAccessGroups(env, fleet, now) {
  const row = await env.DB.prepare(
    "SELECT * FROM access_groups WHERE id=1 AND generation=(SELECT generation FROM vault WHERE id=1)"
  ).first();
  if (!row) return [];
  const current = normalizedState(await open(row.config_cipher, "WolfGuard access groups v1", env), row.revision);
  if (current.model !== 2) return [];
  const desired = keepCustomizedPresets(accessPresets(fleet), current).map((group) => ({
    ...group,
    ...current.groups.find((row2) => row2.id === group.id)?.includedGroupIds ? { includedGroupIds: current.groups.find((row2) => row2.id === group.id).includedGroupIds } : {}
  })), custom = current.groups.filter((group) => !group.preset && group.id !== "default"), next = { ...current, groups: [...desired, ...custom], memberships: { ...current.memberships }, model: 2 };
  delete next.members;
  delete next.revision;
  const allowed = new Set(next.groups.map((group) => group.id)), affected = [];
  for (const group of next.groups)
    if (group.includedGroupIds) group.includedGroupIds = group.includedGroupIds.filter((id) => allowed.has(id));
  for (const [id, ids] of Object.entries(next.memberships)) {
    const filtered = ids.filter((groupId) => allowed.has(groupId));
    next.memberships[id] = filtered;
    if (JSON.stringify(effectiveGroupIds(current, id).sort()) !== JSON.stringify(effectiveGroupIds(next, id).sort()))
      affected.push(id);
  }
  const before = { ...current };
  delete before.revision;
  delete before.members;
  if (JSON.stringify(before) === JSON.stringify(next)) return [];
  const auditId = crypto.randomUUID().replace(/-/g, ""), details = {
    kind: "access-group",
    actor: "Syst\xE8me",
    user: "Groupes par section de postes",
    revision: row.revision + 1,
    operation: "reconcile",
    count: affected.length
  };
  const result = await env.DB.batch([
    env.DB.prepare(
      "UPDATE access_groups SET config_cipher=?,revision=revision+1,updated_at=? WHERE id=1 AND generation=? AND revision=?"
    ).bind(await seal(next, "WolfGuard access groups v1", env), now, row.generation, row.revision),
    env.DB.prepare("INSERT INTO permission_audit(id,created_at,details_cipher) SELECT ?,?,? WHERE changes()=1").bind(
      auditId,
      now,
      await seal(details, "WolfGuard permissions audit v1:" + auditId, env)
    ),
    env.DB.prepare(
      "UPDATE users SET permission_revision=permission_revision+1,code_version=code_version+1,updated_at=? WHERE id IN (SELECT value FROM json_each(?)) AND EXISTS(SELECT 1 FROM permission_audit WHERE id=?)"
    ).bind(now, JSON.stringify(affected), auditId)
  ]);
  if (!result[0]?.meta?.changes) throw new Error("Les groupes d\u2019acc\xE8s ont chang\xE9 pendant la synchronisation.");
  clearAccessGroups(env);
  return affected;
}
async function accessGroupAPI(request, env, now, session, h) {
  const { fail: fail2, json: json2, body, random: random4, revokeUserSessions: revokeUserSessions2 } = h, url = new URL(request.url), operation = url.pathname.slice("/api/users/groups".length).replace(/^\//, "");
  if (!can(session.user, "users.permissions", now))
    fail2(403, "La gestion des groupes n\xE9cessite le droit Utilisateurs et droits en \xE9criture.");
  await retainRecentLogs(env, now);
  let state3 = await accessGroupState(env), fleet = await (await fleetModule()).fleetState(env);
  const registered = (await env.DB.prepare("SELECT id,role FROM users").all()).results;
  if (state3)
    state3 = {
      ...state3,
      memberships: Object.fromEntries(
        Object.entries(state3.memberships || {}).filter(([id]) => registered.some((user) => user.id === id && user.role !== "admin")).map(([id, ids]) => [id, ids.filter((groupId) => state3.groups.some((group2) => group2.id === groupId))])
      )
    };
  const ready = /* @__PURE__ */ __name(() => !!state3 && state3.model === 2 && !!fleet && accessPresets(fleet).every(
    (preset2) => state3.groups.some((group2) => group2.id === preset2.id && group2.name === preset2.name)
  ), "ready");
  const snapshot = /* @__PURE__ */ __name(() => ({
    initialized: !!state3,
    prepared: ready(),
    revision: state3?.revision || 0,
    groups: (state3?.groups || []).filter(
      (group2) => groupClosure(state3, [group2.id]).every(
        (id) => canManagePolicy(session.user, state3.groups.find((row) => row.id === id).policy, now)
      )
    ).map((group2) => ({
      ...group2,
      includedGroupIds: group2.includedGroupIds || [],
      parentGroupIds: state3.groups.filter((row) => row.includedGroupIds?.includes(group2.id)).map((row) => row.id),
      policy: normalizePolicy(group2.policy),
      memberIds: registered.filter((user) => user.role !== "admin" && membershipIds(state3, user.id).includes(group2.id)).map((user) => user.id),
      effectiveMemberIds: registered.filter((user) => user.role !== "admin" && effectiveGroupIds(state3, user.id).includes(group2.id)).map((user) => user.id)
    }))
  }), "snapshot");
  if (request.method === "GET" && operation === "effective") {
    if (!state3) fail2(409, "Le propri\xE9taire doit initialiser les groupes.");
    const target = registered.find((row) => row.id === url.searchParams.get("userId"));
    if (!target) fail2(404, "Utilisateur introuvable.");
    const ids = target.role === "admin" ? [] : effectiveGroupIds(state3, target.id), sources = state3.groups.filter((group2) => ids.includes(group2.id));
    if (target.role !== "admin" && sources.some((group2) => !canManagePolicy(session.user, group2.policy, now)))
      fail2(403, "Ce compte d\xE9passe ton p\xE9rim\xE8tre de gestion.");
    if (target.role === "admin" && session.user.role !== "admin")
      fail2(403, "Le propri\xE9taire conserve tous les droits.");
    const policy = target.role === "admin" ? profilePolicy("admin") : combinedPolicy(sources, now), user = { ...target, permissions: policy };
    return json2({
      userId: target.id,
      owner: target.role === "admin",
      directIds: membershipIds(state3, target.id),
      groups: sources.map((group2) => ({
        id: group2.id,
        name: group2.name,
        direct: membershipIds(state3, target.id).includes(group2.id),
        expired: group2.policy.expiresAt !== null && group2.policy.expiresAt <= now
      })),
      actions: PERMISSION_ACTIONS.map(([key2, label, section, sectionLabel]) => ({
        key: key2,
        label,
        section,
        sectionLabel,
        allowed: can(user, key2, now),
        denied: sources.some(
          (group2) => group2.policy.actionRules?.[key2] === "deny" && (group2.policy.expiresAt === null || group2.policy.expiresAt > now)
        ),
        sources: sources.filter((group2) => group2.policy.expiresAt === null || group2.policy.expiresAt > now).filter(
          (group2) => group2.policy.actionRules?.[key2] === "deny" || can({ role: "member", permissions: group2.policy }, key2, now)
        ).map((group2) => ({
          id: group2.id,
          name: group2.name,
          effect: group2.policy.actionRules?.[key2] === "deny" ? "deny" : "allow"
        }))
      })),
      fleet: (fleet?.groups || []).map((group2) => ({
        id: group2.id,
        name: group2.name,
        level: policy.admin ? "write" : policy.groupLevels?.[group2.id] || "deny"
      }))
    });
  }
  if (request.method === "GET" && !operation) return json2(snapshot());
  if (request.method !== "POST") fail2(404, "Action de groupe inconnue.");
  const data = await body();
  if (operation === "bootstrap") {
    if (state3) return json2(snapshot());
    if (session.user.role !== "admin") fail2(403, "Le propri\xE9taire doit initialiser les groupes d\u2019autorisations.");
    if (!fleet) fail2(409, "Initialise les sections de postes avant les groupes d\u2019autorisations.");
    const users = (await env.DB.prepare("SELECT id,role,permissions_cipher,permission_revision FROM users ORDER BY id").all()).results, groups = accessPresets(fleet), memberships = {};
    for (const user of users) {
      if (user.role === "admin") continue;
      const old = user.permissions_cipher ? normalizePolicy(await open(user.permissions_cipher, "WolfGuard permissions v1:" + user.id, env)) : profilePolicy("legacy"), policy = normalizePolicy(await (await fleetModule()).applyFleetPolicy(old, user, env));
      if (JSON.stringify(policy) === JSON.stringify(normalizePolicy(guest()))) {
        memberships[user.id] = [];
        continue;
      }
      let group2 = groups.find((group3) => JSON.stringify(group3.policy) === JSON.stringify(policy));
      if (!group2) {
        let name2 = "GG_Acces_conserve", index = 2;
        while (groups.some((group3) => group3.name === name2)) name2 = "GG_Acces_conserve_" + index++;
        group2 = { id: "access-" + crypto.randomUUID(), name: name2, policy };
        groups.push(group2);
      }
      memberships[user.id] = [group2.id];
    }
    const next2 = { groups, memberships, ownerId: session.user.id, model: 2 }, signature = users.map((user) => user.id + ":" + user.permission_revision).join(","), encrypted = await encode2(next2);
    const result2 = await env.DB.prepare(
      "INSERT INTO access_groups(id,generation,revision,config_cipher,updated_at) SELECT 1,?,1,?,? WHERE NOT EXISTS(SELECT 1 FROM access_groups WHERE id=1 AND generation=?) AND COALESCE((SELECT GROUP_CONCAT(signature,',') FROM (SELECT id||':'||permission_revision AS signature FROM users ORDER BY id)),'')=? AND (SELECT revision FROM fleet_groups WHERE id=1 AND generation=?)=? ON CONFLICT(id) DO UPDATE SET generation=excluded.generation,revision=1,config_cipher=excluded.config_cipher,updated_at=excluded.updated_at WHERE access_groups.generation<>excluded.generation"
    ).bind(session.generation, encrypted, now, session.generation, signature, session.generation, fleet.revision).run();
    if (!result2.meta?.changes) fail2(409, "Les acc\xE8s ont chang\xE9 pendant la reprise. Recharge les groupes.");
    clearAccessGroups(env);
    state3 = { ...next2, revision: 1 };
    return json2(snapshot());
  }
  if (!state3) fail2(409, "Le propri\xE9taire doit initialiser les groupes.");
  if (data.revision !== state3.revision) fail2(409, "Les groupes ont chang\xE9. Recharge avant de r\xE9essayer.");
  const next = structuredClone(state3), group = next.groups.find((group2) => group2.id === data.id), affected = /* @__PURE__ */ new Set();
  delete next.members;
  const permit = /* @__PURE__ */ __name((policy) => {
    if (!canManagePolicy(session.user, policy, now)) fail2(403, "Ce changement d\xE9passe les droits de tes groupes.");
  }, "permit");
  const name = /* @__PURE__ */ __name(() => {
    const value = typeof data.name === "string" ? data.name.trim() : "";
    if (!value || value.length > 100) fail2(400, "Nom de groupe invalide.");
    if (next.groups.some(
      (row) => (operation !== "rename" || row.id !== data.id) && row.name.toLocaleLowerCase() === value.toLocaleLowerCase()
    ))
      fail2(409, "Ce nom existe d\xE9j\xE0.");
    return value;
  }, "name");
  const validUser = /* @__PURE__ */ __name((id) => {
    const user = registered.find((row) => row.id === id);
    if (!user || user.role === "admin") fail2(409, "Le propri\xE9taire ne peut pas \xEAtre affect\xE9 \xE0 un groupe.");
    return user;
  }, "validUser");
  if (operation === "prepare") {
    if (session.user.role !== "admin") fail2(403, "Le propri\xE9taire doit pr\xE9parer les groupes d\u2019acc\xE8s.");
    if (!fleet) fail2(409, "Initialise les sections de postes avant les groupes d\u2019acc\xE8s.");
    if (ready()) return json2(snapshot());
    const presets = keepCustomizedPresets(accessPresets(fleet), state3).map((group2) => ({
      ...group2,
      ...state3.groups.find((row) => row.id === group2.id)?.includedGroupIds ? { includedGroupIds: state3.groups.find((row) => row.id === group2.id).includedGroupIds } : {}
    })), used = new Set(presets.map((group2) => group2.name.toLocaleLowerCase()));
    for (const existing of next.groups.filter((group2) => !group2.preset && group2.id !== "default")) {
      let base = existing.name, index = 2;
      while (used.has(existing.name.toLocaleLowerCase())) existing.name = base + "_conserve_" + index++;
      used.add(existing.name.toLocaleLowerCase());
      presets.push(existing);
    }
    next.groups = presets;
    next.memberships = Object.fromEntries(
      registered.filter((user) => user.role !== "admin").map((user) => [user.id, membershipIds(state3, user.id).filter((id) => id !== "default")])
    );
    next.model = 2;
  } else if (operation === "memberships") {
    validUser(data.userId);
    if (!Array.isArray(data.groupIds) || data.groupIds.length > 256) fail2(400, "Liste de groupes invalide.");
    const ids = [...new Set(data.groupIds)];
    if (ids.some((id) => typeof id !== "string" || !next.groups.some((group2) => group2.id === id)))
      fail2(409, "Un groupe a chang\xE9. Recharge les droits.");
    for (const id of /* @__PURE__ */ new Set([...next.memberships[data.userId] || [], ...ids]))
      permit(next.groups.find((group2) => group2.id === id).policy);
    next.memberships[data.userId] = ids;
    affected.add(data.userId);
  } else if (operation === "create" || operation === "duplicate") {
    if (next.groups.length >= 512) fail2(409, "Maximum 512 groupes d\u2019autorisations.");
    if (operation === "duplicate" && !group) fail2(404, "Groupe introuvable.");
    const policy = operation === "duplicate" ? group.policy : guest();
    permit(policy);
    next.groups.push({ id: "access-" + crypto.randomUUID(), name: name(), policy });
  } else {
    if (!group) fail2(404, "Groupe introuvable.");
    permit(group.policy);
    if (operation === "assign" || operation === "unassign") {
      if (!Array.isArray(data.userIds) || !data.userIds.length || data.userIds.length > 100)
        fail2(400, "S\xE9lection de comptes invalide.");
      for (const id of new Set(data.userIds)) {
        validUser(id);
        const current = new Set(next.memberships[id] || []);
        if (operation === "assign") current.add(group.id);
        else current.delete(group.id);
        next.memberships[id] = [...current];
        affected.add(id);
      }
    } else if (operation === "nest" || operation === "unnest") {
      if (!Array.isArray(data.groupIds) || !data.groupIds.length || data.groupIds.length > 256 || data.groupIds.some((id) => typeof id !== "string" || !next.groups.some((row) => row.id === id)))
        fail2(400, "S\xE9lection de groupes invalide.");
      const children = new Set(group.includedGroupIds || []);
      for (const id of data.groupIds) {
        permit(next.groups.find((row) => row.id === id).policy);
        if (operation === "nest") children.add(id);
        else children.delete(id);
      }
      group.includedGroupIds = [...children];
    } else if (group.preset && !(operation === "policy" && group.presetKind === "admin"))
      fail2(409, "Ce groupe automatique suit sa section et ne peut pas \xEAtre modifi\xE9 manuellement.");
    else if (operation === "rename") group.name = name();
    else if (operation === "policy") {
      let policy;
      try {
        policy = normalizePolicy(data.policy);
      } catch (error) {
        fail2(400, error.message);
      }
      if (policy.groupLevels === void 0 || data.policy?.agentLevels !== void 0 || policy.agents !== null)
        fail2(400, "Les acc\xE8s aux postes doivent \xEAtre d\xE9finis par section.");
      if (Object.keys(policy.groupLevels).some((id) => !fleet.groups.some((section) => section.id === id)))
        fail2(409, "Une section de postes a chang\xE9. Recharge les droits.");
      permit(policy);
      group.policy = policy;
      if (group.presetKind === "admin") group.customized = true;
      for (const [id, ids] of Object.entries(next.memberships)) if (ids.includes(group.id)) affected.add(id);
    } else if (operation === "remove") {
      if (Object.values(next.memberships).some((ids) => ids.includes(group.id)) || group.includedGroupIds?.length || next.groups.some((row) => row.includedGroupIds?.includes(group.id)))
        fail2(409, "Retire les membres et les appartenances de ce groupe avant de le supprimer.");
      next.groups = next.groups.filter((row) => row.id !== group.id);
    } else fail2(404, "Action de groupe inconnue.");
  }
  try {
    validateGroupNesting(next);
  } catch (error) {
    fail2(400, error.message);
  }
  if (operation !== "prepare") {
    const touched = [
      ...new Set(
        [data.id, ...data.groupIds || [], ...data.userId ? membershipIds(state3, data.userId) : []].filter(Boolean)
      )
    ];
    for (const config of [state3, next])
      for (const id of groupClosure(config, touched)) permit(config.groups.find((row) => row.id === id).policy);
  }
  for (const user of registered.filter((row) => row.role !== "admin")) {
    const signature = /* @__PURE__ */ __name((config) => effectiveGroupIds(config, user.id).sort().map((id) => [id, config.groups.find((group2) => group2.id === id).policy]), "signature");
    if (JSON.stringify(signature(state3)) !== JSON.stringify(signature(next))) {
      for (const config of [state3, next]) {
        const ids = new Set(effectiveGroupIds(config, user.id));
        permit(
          combinedPolicy(
            config.groups.filter((group2) => ids.has(group2.id)),
            now
          )
        );
      }
      affected.add(user.id);
    }
  }
  const before = /* @__PURE__ */ __name((id) => membershipIds(state3, id), "before"), after = /* @__PURE__ */ __name((id) => next.memberships[id] || [], "after"), auditId = random4(16), details = {
    kind: "access-group",
    actor: session.user.username,
    user: operation === "prepare" ? "Groupes par section" : group?.name || data.userId || next.groups.at(-1)?.name || "",
    revision: state3.revision + 1,
    operation,
    count: affected.size,
    reason: typeof data.reason === "string" ? data.reason.trim().slice(0, 500) : "",
    ...operation === "policy" ? { beforePolicy: state3.groups.find((row) => row.id === data.id).policy, afterPolicy: group.policy } : {},
    ...["assign", "unassign", "memberships"].includes(operation) ? { members: [...affected].map((id) => ({ id, before: before(id), after: after(id) })) } : {}
  };
  const result = await env.DB.batch([
    env.DB.prepare(
      "UPDATE access_groups SET config_cipher=?,revision=revision+1,updated_at=? WHERE id=1 AND generation=? AND revision=? AND EXISTS(SELECT 1 FROM sessions WHERE token_hash=?)"
    ).bind(await encode2(next), now, session.generation, state3.revision, session.hash),
    env.DB.prepare("INSERT INTO permission_audit(id,created_at,details_cipher) SELECT ?,?,? WHERE changes()=1").bind(
      auditId,
      now,
      await seal(details, "WolfGuard permissions audit v1:" + auditId, env)
    ),
    env.DB.prepare(
      "UPDATE users SET permission_revision=permission_revision+1,code_version=code_version+1,updated_at=? WHERE id IN (SELECT value FROM json_each(?)) AND EXISTS(SELECT 1 FROM permission_audit WHERE id=?)"
    ).bind(now, JSON.stringify([...affected]), auditId)
  ]);
  if (!result[0]?.meta?.changes) fail2(409, "Les groupes ont chang\xE9. Recharge avant de r\xE9essayer.");
  clearAccessGroups(env);
  state3 = { ...next, revision: state3.revision + 1 };
  for (const id of affected) await revokeUserSessions2(env, id, now);
  return json2({ ...snapshot(), reconnect: affected.has(session.user.id) });
  async function encode2(config) {
    if (new TextEncoder().encode(JSON.stringify(config)).length > 1e6)
      fail2(413, "La configuration des groupes est trop volumineuse.");
    return seal(config, "WolfGuard access groups v1", env);
  }
  __name(encode2, "encode");
}
var cache, levelOrder, guest, fleetModule, membershipIds, maxLevel, keepCustomizedPresets, clearAccessGroups;
var init_access_groups = __esm({
  "../lib/wolfguard/access-groups.mjs"() {
    init_access();
    init_retention();
    init_permissions();
    init_group_membership();
    cache = /* @__PURE__ */ Symbol("access-groups");
    levelOrder = { deny: 0, read: 1, write: 2 };
    guest = /* @__PURE__ */ __name(() => ({ ...profilePolicy("guest"), groupLevels: {} }), "guest");
    fleetModule = /* @__PURE__ */ __name(() => Promise.resolve().then(() => (init_fleet_groups(), fleet_groups_exports)), "fleetModule");
    membershipIds = directGroupIds;
    maxLevel = /* @__PURE__ */ __name((left = "deny", right = "deny") => levelOrder[right] > levelOrder[left] ? right : left, "maxLevel");
    __name(token, "token");
    __name(preset, "preset");
    keepCustomizedPresets = /* @__PURE__ */ __name((desired, current) => desired.map((group) => {
      const stored = group.presetKind === "admin" ? current.groups.find((row) => row.id === group.id) : null;
      return stored?.customized ? { ...group, policy: stored.policy, customized: true } : group;
    }), "keepCustomizedPresets");
    __name(accessPresets, "accessPresets");
    __name(combinedPolicy, "combinedPolicy");
    __name(normalizedState, "normalizedState");
    clearAccessGroups = /* @__PURE__ */ __name((env) => {
      delete env[cache];
    }, "clearAccessGroups");
    __name(accessGroupState, "accessGroupState");
    __name(inheritedPolicy, "inheritedPolicy");
    __name(reconcileFleetAccessGroups, "reconcileFleetAccessGroups");
    __name(accessGroupAPI, "accessGroupAPI");
  }
});

// ../lib/wolfguard/permission-store.mjs
async function userPolicy(row, env) {
  const grouped = await inheritedPolicy(row, env, null);
  const policy = grouped ?? (row.permissions_cipher ? normalizePolicy(await open(row.permissions_cipher, "WolfGuard permissions v1:" + row.id, env)) : profilePolicy("legacy"));
  return applyFleetPolicy(policy, row, env);
}
async function policyCipher(policy, id, env) {
  return seal(normalizePolicy(policy), "WolfGuard permissions v1:" + id, env);
}
async function permissionAPI(path2, request, env, now, session, vault, h) {
  const { fail: fail2, json: json2, body, random: random4, revokeUserSessions: revokeUserSessions2 } = h;
  if (!can(session.user, "users.permissions", now)) fail2(403, "Ton profil ne permet pas d\u2019attribuer les droits.");
  await retainRecentLogs(env, now);
  if (request.method === "GET") {
    if (path2 === "/api/users/permissions")
      return json2({
        sections: PERMISSION_SECTIONS,
        actions: PERMISSION_ACTIONS,
        levels: SECTION_LEVELS,
        profiles: PERMISSION_PROFILES,
        defaultProfile: "guest",
        groupRights: true
      });
    if (path2 === "/api/users/permissions/audit") {
      const rows = await env.DB.prepare(
        "SELECT id,created_at,details_cipher FROM permission_audit ORDER BY created_at DESC,id DESC LIMIT 100"
      ).all(), events = [];
      for (const row of rows.results)
        events.push({
          id: row.id,
          createdAt: row.created_at,
          ...await open(row.details_cipher, "WolfGuard permissions audit v1:" + row.id, env)
        });
      return json2({ events });
    }
  }
  if (path2 !== "/api/users/permissions" || request.method !== "POST") fail2(404, "Adresse de droits inconnue.");
  if (await accessGroupState(env)) fail2(409, "Les droits sont d\xE9sormais d\xE9finis dans Param\xE8tres \u2192 Groupes.");
  const data = await body();
  if (typeof data.id !== "string" || !/^[a-f0-9]{32}$/.test(data.id)) fail2(400, "Compte invalide.");
  const target = await env.DB.prepare("SELECT * FROM users WHERE id=?").bind(data.id).first();
  if (!target) fail2(404, "Utilisateur introuvable.");
  if (target.id === vault.owner_user_id || target.role === "admin")
    fail2(409, "Le propri\xE9taire conserve tous les droits.");
  if (data.revision !== target.permission_revision)
    fail2(409, "Les droits ont chang\xE9. Recharge ce compte avant de r\xE9essayer.");
  let policy;
  try {
    policy = normalizePolicy(data.policy);
  } catch (error) {
    fail2(400, error.message);
  }
  const before = await userPolicy(target, env), id = random4(16), revision = target.permission_revision + 1;
  const groups = await fleetState(env);
  if (groups) {
    if (data.policy?.groupLevels === void 0 || data.policy?.agentLevels !== void 0 || data.policy?.agents != null)
      fail2(409, "Recharge cette page pour g\xE9rer les droits par groupe.");
    if (Object.keys(policy.groupLevels).some((id2) => !groups.groups.some((group) => group.id === id2)))
      fail2(409, "Un groupe a chang\xE9. Recharge les droits.");
  }
  if (!groups && before.agentLevels !== void 0 && data.policy?.agentLevels === void 0)
    fail2(409, "Recharge cette page avant de modifier les droits par poste.");
  if (!canManagePolicy(session.user, before, now) || !canManagePolicy(session.user, policy, now))
    fail2(403, "Ce changement d\xE9passe ton propre p\xE9rim\xE8tre de droits.");
  const details = {
    actorId: session.user.id,
    actor: session.user.username,
    userId: target.id,
    user: await open(target.name_cipher, "WolfGuard users v1:name:" + target.id, env),
    before,
    after: policy,
    revision,
    reason: typeof data.reason === "string" ? data.reason.trim().slice(0, 500) : ""
  };
  const result = await env.DB.batch([
    env.DB.prepare(
      "UPDATE users SET permissions_cipher=?,permission_revision=permission_revision+1,code_version=code_version+1,updated_at=? WHERE id=? AND permission_revision=? AND EXISTS(SELECT 1 FROM sessions WHERE token_hash=?) AND COALESCE((SELECT revision FROM fleet_groups WHERE id=1 AND generation=?),0)=? AND NOT EXISTS(SELECT 1 FROM access_groups WHERE id=1 AND generation=?)"
    ).bind(
      await policyCipher(policy, target.id, env),
      now,
      target.id,
      data.revision,
      session.hash,
      session.generation,
      groups?.revision ?? 0,
      session.generation
    ),
    env.DB.prepare(
      "INSERT INTO permission_audit(id,created_at,details_cipher) SELECT ?,?,? WHERE changes()=1 AND EXISTS(SELECT 1 FROM users WHERE id=? AND permission_revision=? AND updated_at=?)"
    ).bind(id, now, await seal(details, "WolfGuard permissions audit v1:" + id, env), target.id, revision, now)
  ]);
  if (Number(result[0]?.meta?.changes) !== 1) fail2(409, "Les droits ont chang\xE9. Recharge ce compte.");
  await revokeUserSessions2(env, target.id, now);
  await env.DB.prepare(
    "UPDATE scan_jobs SET status='cancelled',updated_at=?,revision=revision+1 WHERE created_by=? AND status IN ('queued','running')"
  ).bind(now, target.id).run();
  return json2({ ok: true, revision, sessionsRevoked: true, reconnect: target.id === session.user.id });
}
var init_permission_store = __esm({
  "../lib/wolfguard/permission-store.mjs"() {
    init_access_groups();
    init_fleet_groups();
    init_access();
    init_retention();
    init_permissions();
    __name(userPolicy, "userPolicy");
    __name(policyCipher, "policyCipher");
    __name(permissionAPI, "permissionAPI");
  }
});

// ../lib/wolfguard/presence.mjs
var AGENT_POLL_MS, MIN_POLL_SECONDS, pollIntervalSeconds, REACHABLE_MS, WAKE_MS, REPORT_FRESH_MS;
var init_presence = __esm({
  "../lib/wolfguard/presence.mjs"() {
    AGENT_POLL_MS = 15 * 60 * 1e3;
    MIN_POLL_SECONDS = 30;
    pollIntervalSeconds = /* @__PURE__ */ __name((agents) => Math.min(AGENT_POLL_MS / 1e3, Math.max(MIN_POLL_SECONDS, Math.ceil(Math.max(1, Number(agents) || 1) * 4.5))), "pollIntervalSeconds");
    REACHABLE_MS = AGENT_POLL_MS + 60 * 1e3;
    WAKE_MS = AGENT_POLL_MS + 5 * 60 * 1e3;
    REPORT_FRESH_MS = REACHABLE_MS + 60 * 1e3;
  }
});

// ../lib/wolfguard/remote.mjs
async function closeRemote(env, id, status, now, message, h) {
  await env.DB.prepare("UPDATE remote_sessions SET status=?,message_cipher=? WHERE id=? AND status IN " + liveSQL2).bind(status, await h.seal(String(message || "").slice(0, 500), id + ":remote-message"), id).run();
  await clearFileCommands(env, id);
  await env.DB.prepare("DELETE FROM remote_inputs WHERE session_id=?").bind(id).run();
  await env.DB.prepare("DELETE FROM terminal_commands WHERE session_id=?").bind(id).run();
  await env.BUCKET.delete(key(id));
}
async function expireRemote(env, now, h) {
  const scoped = await env.DB.prepare(
    "SELECT r.id,r.agent_id,r.mode,u.id AS user_id,u.role,u.permissions_cipher FROM remote_sessions r JOIN sessions s ON s.token_hash=r.owner_hash JOIN users u ON u.id=s.user_id WHERE r.status IN ('requested','preparing','active') AND u.role<>'admin'"
  ).all();
  for (const row of scoped.results) {
    const user = {
      id: row.user_id,
      role: row.role,
      permissions: await userPolicy({ id: row.user_id, permissions_cipher: row.permissions_cipher }, env)
    }, right = "remote." + (row.mode || "desktop");
    if (!await accessibleAgent(env, user, row.agent_id, now, right) || !can(user, right, now))
      await closeRemote(env, row.id, "closed", now, "Les droits de cette session ont expir\xE9.", h);
  }
  const stale = await env.DB.prepare(
    "SELECT id FROM remote_sessions WHERE status IN " + liveSQL2 + " AND ((status='requested' AND created_at<=?) OR expires_at<=? OR viewer_until<=? OR (status<>'requested' AND agent_until<=?) OR NOT EXISTS(SELECT 1 FROM sessions s WHERE s.token_hash=owner_hash AND s.expires_at>?) OR generation<>(SELECT generation FROM vault WHERE id=1) OR NOT EXISTS(SELECT 1 FROM scan_agents a WHERE a.id=agent_id AND a.revoked_at IS NULL))"
  ).bind(now - WAKE_MS, now, now, now, now).all();
  for (const row of stale.results)
    await closeRemote(env, row.id, "closed", now, "Session termin\xE9e : connexion interrompue ou dur\xE9e d\xE9pass\xE9e.", h);
  await env.DB.prepare("DELETE FROM remote_sessions WHERE status NOT IN " + liveSQL2 + " AND expires_at<?").bind(now - 864e5).run();
}
async function claimRemote(env, agent, now, h) {
  await expireRemote(env, now, h);
  const lease = h.random(32), candidate = await env.DB.prepare(
    "SELECT id FROM remote_sessions WHERE agent_id=? AND generation=? AND status='requested' AND viewer_until>? AND expires_at>? LIMIT 1"
  ).bind(agent.id, agent.generation, now, now).first();
  if (!candidate) return null;
  const row = await env.DB.prepare(
    "UPDATE remote_sessions SET status='preparing',lease_hash=?,agent_until=?,expires_at=? WHERE id=? AND status='requested' RETURNING id,expires_at,mode"
  ).bind(await h.digest(lease), now + 15e3, now + 20 * 6e4, candidate.id).first();
  return row ? { id: row.id, lease, expiresAt: row.expires_at, ...row.mode !== "desktop" ? { mode: row.mode } : {} } : null;
}
async function handleRemoteAPI(request, env, now, h) {
  const { fail: fail2, json: json2, body, seal: seal2, open: open2 } = h, path2 = new URL(request.url).pathname;
  const agentRoute = path2.startsWith("/api/agent/remote/"), auth = agentRoute ? await h.agentAuth() : await h.authorize(request, env, now);
  await expireRemote(env, now, h);
  if (path2 === "/api/remote/start" && request.method === "POST") {
    const { agentId, mode = "desktop" } = await body();
    if (!validId2(agentId) || !["desktop", "terminal", "files"].includes(mode)) fail2(400, "Poste ou mode invalide.");
    requirePermission(auth.user, "remote." + mode, fail2, now);
    if (!await accessibleAgent(env, auth.user, agentId, now, "remote." + mode))
      fail2(403, "Ce poste ne fait pas partie de tes acc\xE8s.");
    const agent = await env.DB.prepare("SELECT * FROM scan_agents WHERE id=? AND generation=? AND revoked_at IS NULL").bind(agentId, auth.generation).first();
    if (!agent) fail2(404, "Poste introuvable.");
    if (agent.last_seen <= now - REACHABLE_MS) fail2(409, "D\xE9marre l\u2019agent sur le poste distant.");
    const metadata = await open2(agent.name_cipher, agent.id + ":name");
    if (!metadata.capabilities?.includes("remote-consent-v1") || !metadata.capabilities?.includes(
      mode === "files" ? "remote-files-v1" : mode === "terminal" ? "remote-terminal-v1" : "remote-desktop-v1"
    ))
      fail2(409, "Mets \xE0 jour l\u2019agent pour demander l\u2019accord obligatoire sur le poste distant.");
    const id = h.random(16);
    if (await env.DB.prepare(
      "SELECT id FROM ai_jobs WHERE agent_id=? AND status IN ('queued','running') AND expires_at>?"
    ).bind(agent.id, now).first())
      fail2(409, "Une r\xE9ponse IA est en cours sur ce poste. Attends sa fin.");
    const inserted = await env.DB.prepare(
      "INSERT INTO remote_sessions(id,agent_id,generation,owner_hash,status,created_at,expires_at,viewer_until,agent_until,mode,transfer_seq) SELECT ?,?,?,?,'requested',?,?,?,0,?,0 WHERE NOT EXISTS(SELECT 1 FROM scan_jobs WHERE agent_id=? AND status IN ('queued','running')) ON CONFLICT DO NOTHING RETURNING id"
    ).bind(id, agent.id, auth.generation, auth.hash, now, now + WAKE_MS, now + 12e4, mode, agent.id).first();
    if (!inserted)
      fail2(409, "Le poste ex\xE9cute d\xE9j\xE0 un scan ou une prise en main. Termine cette op\xE9ration avant de te connecter.");
    return json2({ id, status: "requested", expiresAt: now + 20 * 6e4 }, 201);
  }
  const data = request.method === "POST" ? await body(path2.endsWith("/exchange") ? 7e5 : path2.includes("/files/") ? 6e5 : 64e3) : Object.fromEntries(new URL(request.url).searchParams);
  if (!validId2(data.id)) fail2(400, "Session invalide.");
  let row = await env.DB.prepare("SELECT * FROM remote_sessions WHERE id=? AND generation=?").bind(data.id, auth.generation).first();
  if (!row || agentRoute && row.agent_id !== auth.id || !agentRoute && row.owner_hash !== auth.hash)
    fail2(404, "Session introuvable.");
  if (!agentRoute && (!await accessibleAgent(env, auth.user, row.agent_id, now, "remote." + (row.mode || "desktop")) || !can(auth.user, "remote." + (row.mode || "desktop"), now))) {
    await closeRemote(env, row.id, "closed", now, "Les droits de cette session ont expir\xE9.", h);
    fail2(403, "Tes droits de prise en main ont expir\xE9.", { code: "PERMISSION_DENIED" });
  }
  if (agentRoute && (!/^[a-f0-9]{64}$/.test(data.lease || "") || row.lease_hash !== await h.digest(data.lease)))
    fail2(403, "Session non attribu\xE9e \xE0 cet agent.");
  const describe = /* @__PURE__ */ __name(async (value) => ({
    id: value.id,
    status: value.status,
    revision: value.frame_revision,
    expiresAt: value.expires_at,
    message: await open2(value.message_cipher, value.id + ":remote-message") || ""
  }), "describe");
  if (path2 === "/api/remote/session" && request.method === "GET") {
    if (REMOTE_LIVE.includes(row.status))
      await env.DB.prepare("UPDATE remote_sessions SET viewer_until=? WHERE id=? AND status IN " + liveSQL2).bind(now + 12e4, row.id).run();
    if (row.mode === "terminal") return json2({ ...await describe(row), ...await terminalView(env, row, h) });
    const have = Number(data.have), object = row.status === "active" && !(Number.isSafeInteger(have) && have === row.frame_revision) ? await env.BUCKET.get(key(row.id)) : null;
    return json2({
      ...await describe(row),
      frame: object ? await open2(await object.text(), row.id + ":remote-frame") : null
    });
  }
  if (path2 === "/api/remote/stop" && request.method === "POST") {
    await closeRemote(env, row.id, "closed", now, "Session termin\xE9e depuis WolfGuard.", h);
    return json2({ ok: true });
  }
  if (path2 === "/api/agent/remote/consent" && request.method === "POST") {
    if (!["preparing", "accepted", "denied"].includes(data.status)) fail2(400, "Accord invalide.");
    if (row.status !== "preparing") return json2({ status: row.status });
    if (data.status === "denied") {
      await closeRemote(
        env,
        row.id,
        "denied",
        now,
        "L\u2019utilisateur du poste a refus\xE9 la demande ou n\u2019a pas r\xE9pondu.",
        h
      );
      return json2({ status: "denied" });
    }
    const status = data.status === "accepted" ? "active" : "preparing";
    const updated = await env.DB.prepare(
      "UPDATE remote_sessions SET status=?,agent_until=? WHERE id=? AND status='preparing' AND viewer_until>? AND expires_at>? RETURNING status"
    ).bind(status, now + 15e3, row.id, now, now).first();
    return json2({ status: updated?.status || "closed" });
  }
  if (agentRoute && row.status === "preparing" && path2.endsWith("/exchange"))
    fail2(409, "L\u2019accord de l\u2019utilisateur du poste est obligatoire.");
  if (path2.includes("/terminal/") && request.method === "POST")
    return handleTerminalAPI(path2, data, env, row, now, { ...h, closeRemote });
  if (path2.includes("/remote/files/")) return handleFileAPI(path2, data, env, row, now, h);
  if (row.mode !== "desktop") fail2(409, "Ouvre une session Bureau pour utiliser le contr\xF4le du bureau.");
  if (path2 === "/api/remote/input" && request.method === "POST") {
    if (row.status !== "active") fail2(409, "La session n\u2019est pas active.");
    if (!Number.isSafeInteger(data.seq) || data.seq < 1 || !Array.isArray(data.events) || !data.events.length || data.events.length > 32)
      fail2(400, "Lot de contr\xF4le invalide.");
    let events;
    try {
      events = data.events.map(desktopInput);
    } catch (error) {
      fail2(400, error.message);
    }
    if (data.seq <= row.input_seq) return json2({ ok: true, accepted: false });
    if (data.seq !== row.input_seq + 1) fail2(409, "Ordre des actions interrompu. Reconnecte la session.");
    const cipher = await seal2(events, row.id + ":remote-input:" + data.seq);
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO remote_inputs(session_id,seq,created_at,input_cipher) SELECT ?,?,?,? WHERE EXISTS(SELECT 1 FROM remote_sessions WHERE id=? AND status='active' AND input_seq=?) ON CONFLICT DO NOTHING"
      ).bind(row.id, data.seq, now, cipher, row.id, data.seq - 1),
      env.DB.prepare(
        "UPDATE remote_sessions SET input_seq=?,viewer_until=? WHERE id=? AND status='active' AND input_seq=?"
      ).bind(data.seq, now + 12e4, row.id, data.seq - 1)
    ]);
    return json2({ ok: true, accepted: true });
  }
  if (path2 === "/api/agent/remote/exchange" && request.method === "POST") {
    if (!REMOTE_LIVE.includes(row.status)) return json2({ ...await describe(row), inputs: [] });
    if (!["preparing", "active", "denied", "closed", "error"].includes(data.status))
      fail2(400, "\xC9tat de bureau invalide.");
    if (["denied", "closed", "error"].includes(data.status)) {
      await closeRemote(env, row.id, data.status, now, data.message || "Session termin\xE9e sur le poste distant.", h);
      return json2({ status: data.status, inputs: [] });
    }
    if (row.status === "requested") fail2(409, "Session non d\xE9marr\xE9e.");
    if (row.status === "active" && data.status !== "active") fail2(409, "\xC9tat de session obsol\xE8te.");
    if (!Number.isSafeInteger(data.ack) || data.ack < row.input_ack || data.ack > row.input_seq)
      fail2(400, "Accus\xE9 de contr\xF4le invalide.");
    const pending2 = await env.DB.prepare(
      "SELECT * FROM remote_inputs WHERE session_id=? AND seq>? ORDER BY seq LIMIT 8"
    ).bind(row.id, data.ack).all();
    if (pending2.results.some((value) => value.created_at < now - 4e3)) {
      await closeRemote(
        env,
        row.id,
        "closed",
        now,
        "La connexion est trop lente : contr\xF4le arr\xEAt\xE9 pour \xE9viter des actions retard\xE9es.",
        h
      );
      return json2({ status: "closed", inputs: [] });
    }
    if (data.frame) {
      if (data.status !== "active") fail2(409, "Le partage d\u2019\xE9cran n\u2019est pas encore accept\xE9.");
      let frame;
      try {
        frame = desktopFrame(data.frame);
      } catch (error) {
        fail2(400, error.message);
      }
      await env.BUCKET.put(key(row.id), await seal2(frame, row.id + ":remote-frame"));
    }
    const updated = await env.DB.prepare(
      "UPDATE remote_sessions SET status=?,agent_until=?,input_ack=?,frame_revision=frame_revision+? WHERE id=? AND status IN " + liveSQL2 + " AND viewer_until>? AND expires_at>? RETURNING *"
    ).bind(data.status, now + 15e3, data.ack, data.frame ? 1 : 0, row.id, now, now).first();
    if (!updated) {
      await env.BUCKET.delete(key(row.id));
      return json2({ status: "closed", inputs: [] });
    }
    await env.DB.prepare("DELETE FROM remote_inputs WHERE session_id=? AND seq<=?").bind(row.id, data.ack).run();
    const inputs = [];
    for (const value of pending2.results)
      inputs.push({ seq: value.seq, events: await open2(value.input_cipher, row.id + ":remote-input:" + value.seq) });
    return json2({ ...await describe(updated), inputs });
  }
  fail2(404, "Adresse de prise en main inconnue.");
}
var liveSQL2, validId2, key;
var init_remote = __esm({
  "../lib/wolfguard/remote.mjs"() {
    init_agent_access();
    init_remote_spec();
    init_terminal();
    init_files();
    init_permission_store();
    init_presence();
    init_permissions();
    liveSQL2 = "('requested','preparing','active')";
    validId2 = /* @__PURE__ */ __name((value) => typeof value === "string" && /^[a-f0-9]{32}$/.test(value), "validId");
    key = /* @__PURE__ */ __name((id) => "remote/" + id + "/frame", "key");
    __name(closeRemote, "closeRemote");
    __name(expireRemote, "expireRemote");
    __name(claimRemote, "claimRemote");
    __name(handleRemoteAPI, "handleRemoteAPI");
  }
});

// ../lib/wolfguard/threat-seed.mjs
var THREAT_SEED, threat_seed_default;
var init_threat_seed = __esm({
  "../lib/wolfguard/threat-seed.mjs"() {
    THREAT_SEED = { "sources": [{ "url": "https://www.spamhaus.org/drop/drop_v4.json", "timestamp": 1795683404, "copyright": "(c) 2026 The Spamhaus Project SLU", "networks": [{ "cidr": "1.10.16.0/20", "sblid": "SBL256894" }, { "cidr": "1.19.0.0/16", "sblid": "SBL434604" }, { "cidr": "1.32.128.0/18", "sblid": "SBL286275" }, { "cidr": "2.26.75.0/24", "sblid": "SBL698389" }, { "cidr": "2.27.5.0/24", "sblid": "SBL698390" }, { "cidr": "2.27.62.0/24", "sblid": "SBL699649" }, { "cidr": "2.56.192.0/22", "sblid": "SBL459831" }, { "cidr": "2.57.122.0/24", "sblid": "SBL636050" }, { "cidr": "2.57.232.0/23", "sblid": "SBL538946" }, { "cidr": "2.57.234.0/23", "sblid": "SBL538947" }, { "cidr": "2.58.56.0/24", "sblid": "SBL696366" }, { "cidr": "2.59.152.0/24", "sblid": "SBL697455" }, { "cidr": "2.59.153.0/24", "sblid": "SBL697501" }, { "cidr": "5.42.92.0/24", "sblid": "SBL625300" }, { "cidr": "5.101.86.0/24", "sblid": "SBL694579" }, { "cidr": "5.105.220.0/24", "sblid": "SBL627956" }, { "cidr": "5.175.169.0/24", "sblid": "SBL699722" }, { "cidr": "5.175.182.0/24", "sblid": "SBL700511" }, { "cidr": "5.175.189.0/24", "sblid": "SBL699033" }, { "cidr": "5.175.253.0/24", "sblid": "SBL701126" }, { "cidr": "5.183.60.0/22", "sblid": "SBL463004" }, { "cidr": "5.188.236.0/23", "sblid": "SBL544034" }, { "cidr": "5.230.201.0/24", "sblid": "SBL698393" }, { "cidr": "5.231.63.0/24", "sblid": "SBL699034" }, { "cidr": "14.128.32.0/20", "sblid": "SBL657011" }, { "cidr": "14.128.48.0/21", "sblid": "SBL656501" }, { "cidr": "14.152.94.0/24", "sblid": "SBL656012" }, { "cidr": "19.200.0.0/16", "sblid": "SBL698680" }, { "cidr": "23.94.145.0/24", "sblid": "SBL701223" }, { "cidr": "23.94.252.0/24", "sblid": "SBL699757" }, { "cidr": "23.128.48.0/24", "sblid": "SBL699695" }, { "cidr": "23.129.252.0/23", "sblid": "SBL630797" }, { "cidr": "23.132.164.0/24", "sblid": "SBL688228" }, { "cidr": "23.142.16.0/24", "sblid": "SBL699696" }, { "cidr": "23.143.16.0/24", "sblid": "SBL698941" }, { "cidr": "23.146.240.0/24", "sblid": "SBL680468" }, { "cidr": "23.146.241.0/24", "sblid": "SBL681852" }, { "cidr": "23.146.242.0/24", "sblid": "SBL679712" }, { "cidr": "23.147.52.0/24", "sblid": "SBL689777" }, { "cidr": "23.147.148.0/24", "sblid": "SBL689966" }, { "cidr": "23.147.156.0/24", "sblid": "SBL689967" }, { "cidr": "23.147.164.0/24", "sblid": "SBL689968" }, { "cidr": "23.148.144.0/24", "sblid": "SBL680469" }, { "cidr": "23.164.152.0/24", "sblid": "SBL680302" }, { "cidr": "23.164.153.0/24", "sblid": "SBL680303" }, { "cidr": "23.172.112.0/24", "sblid": "SBL655002" }, { "cidr": "23.176.184.0/24", "sblid": "SBL688276" }, { "cidr": "23.235.128.0/19", "sblid": "SBL226494" }, { "cidr": "23.247.176.0/22", "sblid": "SBL694690" }, { "cidr": "24.137.16.0/20", "sblid": "SBL502541" }, { "cidr": "24.170.208.0/20", "sblid": "SBL502917" }, { "cidr": "24.233.0.0/19", "sblid": "SBL210084" }, { "cidr": "24.236.0.0/19", "sblid": "SBL502928" }, { "cidr": "27.50.63.0/24", "sblid": "SBL613485" }, { "cidr": "27.99.128.0/17", "sblid": "SBL677409" }, { "cidr": "27.100.28.0/22", "sblid": "SBL124545" }, { "cidr": "27.112.32.0/19", "sblid": "SBL237955" }, { "cidr": "27.122.32.0/20", "sblid": "SBL682162" }, { "cidr": "27.123.208.0/22", "sblid": "SBL137265" }, { "cidr": "27.124.0.0/18", "sblid": "SBL668364" }, { "cidr": "27.124.17.0/24", "sblid": "SBL613430" }, { "cidr": "27.124.41.0/24", "sblid": "SBL613196" }, { "cidr": "27.126.160.0/20", "sblid": "SBL257064" }, { "cidr": "27.146.0.0/16", "sblid": "SBL326434" }, { "cidr": "31.40.204.0/24", "sblid": "SBL701049" }, { "cidr": "31.43.185.0/24", "sblid": "SBL699431" }, { "cidr": "31.56.19.0/24", "sblid": "SBL700257" }, { "cidr": "31.56.52.0/23", "sblid": "SBL699585" }, { "cidr": "31.56.209.0/24", "sblid": "SBL695375" }, { "cidr": "31.57.37.0/24", "sblid": "SBL701221" }, { "cidr": "31.57.184.0/24", "sblid": "SBL694577" }, { "cidr": "31.57.185.0/24", "sblid": "SBL700870" }, { "cidr": "31.57.216.0/24", "sblid": "SBL694576" }, { "cidr": "31.59.163.0/24", "sblid": "SBL701038" }, { "cidr": "31.76.32.0/24", "sblid": "SBL698391" }, { "cidr": "31.129.49.0/24", "sblid": "SBL680605" }, { "cidr": "31.217.252.0/24", "sblid": "SBL618813" }, { "cidr": "31.222.236.0/24", "sblid": "SBL618814" }, { "cidr": "36.0.8.0/21", "sblid": "SBL225949" }, { "cidr": "36.0.128.0/17", "sblid": "SBL677404" }, { "cidr": "36.37.48.0/20", "sblid": "SBL258006" }, { "cidr": "36.116.0.0/16", "sblid": "SBL303895" }, { "cidr": "36.119.0.0/16", "sblid": "SBL303894" }, { "cidr": "36.255.97.0/24", "sblid": "SBL693107" }, { "cidr": "36.255.98.0/24", "sblid": "SBL688268" }, { "cidr": "36.255.216.0/22", "sblid": "SBL395331" }, { "cidr": "36.255.236.0/22", "sblid": "SBL395332" }, { "cidr": "37.49.148.0/24", "sblid": "SBL675012" }, { "cidr": "37.72.140.0/24", "sblid": "SBL693418" }, { "cidr": "37.77.150.0/24", "sblid": "SBL692136" }, { "cidr": "37.140.251.0/24", "sblid": "SBL618815" }, { "cidr": "37.156.64.0/23", "sblid": "SBL493556" }, { "cidr": "38.107.120.0/21", "sblid": "SBL693166" }, { "cidr": "38.133.213.0/24", "sblid": "SBL700494" }, { "cidr": "38.134.3.0/24", "sblid": "SBL700495" }, { "cidr": "40.183.136.0/22", "sblid": "SBL697037" }, { "cidr": "41.71.128.0/17", "sblid": "SBL647149" }, { "cidr": "41.71.150.0/24", "sblid": "SBL647138" }, { "cidr": "41.71.222.0/24", "sblid": "SBL647139" }, { "cidr": "41.71.223.0/24", "sblid": "SBL647140" }, { "cidr": "41.71.224.0/24", "sblid": "SBL647141" }, { "cidr": "41.71.225.0/24", "sblid": "SBL647142" }, { "cidr": "41.71.226.0/24", "sblid": "SBL647143" }, { "cidr": "41.71.229.0/24", "sblid": "SBL647144" }, { "cidr": "41.71.230.0/24", "sblid": "SBL647145" }, { "cidr": "41.71.240.0/24", "sblid": "SBL647146" }, { "cidr": "41.79.219.0/24", "sblid": "SBL216949" }, { "cidr": "41.138.192.0/18", "sblid": "SBL699037" }, { "cidr": "42.0.32.0/19", "sblid": "SBL265729" }, { "cidr": "42.0.128.0/17", "sblid": "SBL677405" }, { "cidr": "42.128.0.0/12", "sblid": "SBL262062" }, { "cidr": "42.160.0.0/12", "sblid": "SBL262364" }, { "cidr": "42.208.0.0/12", "sblid": "SBL283229" }, { "cidr": "43.228.156.0/22", "sblid": "SBL697584" }, { "cidr": "43.228.157.0/24", "sblid": "SBL692930" }, { "cidr": "43.229.52.0/22", "sblid": "SBL256092" }, { "cidr": "43.229.240.0/22", "sblid": "SBL287973" }, { "cidr": "43.229.244.0/22", "sblid": "SBL261014" }, { "cidr": "43.231.220.0/22", "sblid": "SBL501564" }, { "cidr": "43.236.0.0/16", "sblid": "SBL240624" }, { "cidr": "43.239.104.0/22", "sblid": "SBL480922" }, { "cidr": "43.240.12.0/22", "sblid": "SBL693192" }, { "cidr": "43.248.40.0/22", "sblid": "SBL287975" }, { "cidr": "43.249.92.0/22", "sblid": "SBL655250" }, { "cidr": "45.3.62.0/24", "sblid": "SBL692224" }, { "cidr": "45.9.168.0/24", "sblid": "SBL655464" }, { "cidr": "45.11.76.0/22", "sblid": "SBL695649" }, { "cidr": "45.13.37.0/24", "sblid": "SBL682859" }, { "cidr": "45.13.213.0/24", "sblid": "SBL682860" }, { "cidr": "45.15.21.0/24", "sblid": "SBL689965" }, { "cidr": "45.42.80.0/20", "sblid": "SBL696146" }, { "cidr": "45.56.192.0/23", "sblid": "SBL700030" }, { "cidr": "45.56.194.0/24", "sblid": "SBL700031" }, { "cidr": "45.56.200.0/22", "sblid": "SBL700021" }, { "cidr": "45.64.52.0/22", "sblid": "SBL676674" }, { "cidr": "45.64.74.0/23", "sblid": "SBL675893" }, { "cidr": "45.65.32.0/22", "sblid": "SBL462997" }, { "cidr": "45.66.118.0/24", "sblid": "SBL693981" }, { "cidr": "45.74.0.0/18", "sblid": "SBL690740" }, { "cidr": "45.74.3.0/24", "sblid": "SBL699754" }, { "cidr": "45.74.7.0/24", "sblid": "SBL696401" }, { "cidr": "45.74.10.0/24", "sblid": "SBL682262" }, { "cidr": "45.74.16.0/24", "sblid": "SBL677596" }, { "cidr": "45.74.21.0/24", "sblid": "SBL699814" }, { "cidr": "45.74.40.0/24", "sblid": "SBL692243" }, { "cidr": "45.74.47.0/24", "sblid": "SBL692150" }, { "cidr": "45.74.52.0/24", "sblid": "SBL700857" }, { "cidr": "45.74.59.0/24", "sblid": "SBL697035" }, { "cidr": "45.74.252.0/23", "sblid": "SBL697484" }, { "cidr": "45.80.37.0/24", "sblid": "SBL690077" }, { "cidr": "45.80.158.0/24", "sblid": "SBL696368" }, { "cidr": "45.80.248.0/23", "sblid": "SBL494022" }, { "cidr": "45.81.154.0/24", "sblid": "SBL700455" }, { "cidr": "45.83.28.0/24", "sblid": "SBL696369" }, { "cidr": "45.83.31.0/24", "sblid": "SBL697646" }, { "cidr": "45.88.186.0/24", "sblid": "SBL682998" }, { "cidr": "45.91.227.0/24", "sblid": "SBL508101" }, { "cidr": "45.92.1.0/24", "sblid": "SBL696370" }, { "cidr": "45.93.20.0/24", "sblid": "SBL690072" }, { "cidr": "45.94.31.0/24", "sblid": "SBL696372" }, { "cidr": "45.95.82.0/24", "sblid": "SBL692989" }, { "cidr": "45.113.4.0/22", "sblid": "SBL265059" }, { "cidr": "45.114.184.0/22", "sblid": "SBL265063" }, { "cidr": "45.114.200.0/22", "sblid": "SBL679559" }, { "cidr": "45.115.26.0/24", "sblid": "SBL701266" }, { "cidr": "45.116.76.0/22", "sblid": "SBL697966" }, { "cidr": "45.116.224.0/22", "sblid": "SBL261016" }, { "cidr": "45.117.140.0/22", "sblid": "SBL265068" }, { "cidr": "45.121.204.0/22", "sblid": "SBL283285" }, { "cidr": "45.125.12.0/22", "sblid": "SBL692280" }, { "cidr": "45.125.32.0/22", "sblid": "SBL692453" }, { "cidr": "45.125.33.0/24", "sblid": "SBL687352" }, { "cidr": "45.125.66.0/24", "sblid": "SBL625544" }, { "cidr": "45.129.187.0/24", "sblid": "SBL692448" }, { "cidr": "45.133.73.0/24", "sblid": "SBL692432" }, { "cidr": "45.133.246.0/24", "sblid": "SBL639581" }, { "cidr": "45.135.48.0/22", "sblid": "SBL645086" }, { "cidr": "45.135.193.0/24", "sblid": "SBL679273" }, { "cidr": "45.135.194.0/24", "sblid": "SBL679271" }, { "cidr": "45.136.5.0/24", "sblid": "SBL694282" }, { "cidr": "45.137.201.0/24", "sblid": "SBL692437" }, { "cidr": "45.138.12.0/24", "sblid": "SBL700608" }, { "cidr": "45.138.16.0/24", "sblid": "SBL687508" }, { "cidr": "45.139.104.0/24", "sblid": "SBL636771" }, { "cidr": "45.141.12.0/22", "sblid": "SBL692272" }, { "cidr": "45.141.56.0/24", "sblid": "SBL635065" }, { "cidr": "45.141.58.0/23", "sblid": "SBL632422" }, { "cidr": "45.141.84.0/22", "sblid": "SBL680524" }, { "cidr": "45.141.148.0/24", "sblid": "SBL701050" }, { "cidr": "45.141.215.0/24", "sblid": "SBL682999" }, { "cidr": "45.142.152.0/22", "sblid": "SBL691440" }, { "cidr": "45.142.155.0/24", "sblid": "SBL640405" }, { "cidr": "45.142.193.0/24", "sblid": "SBL671783" }, { "cidr": "45.144.212.0/24", "sblid": "SBL673344" }, { "cidr": "45.144.212.0/22", "sblid": "SBL687164" }, { "cidr": "45.148.10.0/24", "sblid": "SBL678435" }, { "cidr": "45.150.212.0/22", "sblid": "SBL698531" }, { "cidr": "45.152.149.0/24", "sblid": "SBL687509" }, { "cidr": "45.153.34.0/24", "sblid": "SBL679667" }, { "cidr": "45.154.98.0/24", "sblid": "SBL687510" }, { "cidr": "45.156.87.0/24", "sblid": "SBL688017" }, { "cidr": "45.192.178.0/23", "sblid": "SBL498361" }, { "cidr": "45.192.211.0/24", "sblid": "SBL699311" }, { "cidr": "45.194.92.0/24", "sblid": "SBL690638" }, { "cidr": "45.197.176.0/24", "sblid": "SBL697075" }, { "cidr": "45.197.177.0/24", "sblid": "SBL697073" }, { "cidr": "45.197.178.0/24", "sblid": "SBL697072" }, { "cidr": "45.197.179.0/24", "sblid": "SBL697074" }, { "cidr": "45.198.224.0/24", "sblid": "SBL701300" }, { "cidr": "45.221.116.0/22", "sblid": "SBL698397" }, { "cidr": "45.230.66.0/24", "sblid": "SBL681084" }, { "cidr": "45.248.88.0/22", "sblid": "SBL677713" }, { "cidr": "46.29.26.0/24", "sblid": "SBL701057" }, { "cidr": "46.151.182.0/24", "sblid": "SBL692140" }, { "cidr": "46.151.183.0/24", "sblid": "SBL693860" }, { "cidr": "46.173.240.0/20", "sblid": "SBL266465" }, { "cidr": "46.174.204.0/22", "sblid": "SBL463014" }, { "cidr": "49.89.240.0/22", "sblid": "SBL641952" }, { "cidr": "49.156.160.0/19", "sblid": "SBL169202" }, { "cidr": "49.238.64.0/18", "sblid": "SBL286276" }, { "cidr": "57.14.0.0/15", "sblid": "SBL688338" }, { "cidr": "57.37.0.0/16", "sblid": "SBL679050" }, { "cidr": "58.2.0.0/17", "sblid": "SBL249532" }, { "cidr": "58.147.0.0/17", "sblid": "SBL695321" }, { "cidr": "59.153.204.0/22", "sblid": "SBL304780" }, { "cidr": "59.155.0.0/16", "sblid": "SBL677406" }, { "cidr": "60.200.0.0/16", "sblid": "SBL677715" }, { "cidr": "60.233.0.0/16", "sblid": "SBL266791" }, { "cidr": "61.11.224.0/19", "sblid": "SBL221384" }, { "cidr": "61.45.251.0/24", "sblid": "SBL209995" }, { "cidr": "62.60.130.0/24", "sblid": "SBL683637" }, { "cidr": "62.60.131.0/24", "sblid": "SBL688269" }, { "cidr": "62.60.134.0/24", "sblid": "SBL700391" }, { "cidr": "62.60.135.0/24", "sblid": "SBL689243" }, { "cidr": "62.60.188.0/22", "sblid": "SBL657458" }, { "cidr": "62.60.226.0/24", "sblid": "SBL697779" }, { "cidr": "62.60.226.0/24", "sblid": "SBL671779" }, { "cidr": "62.204.41.0/24", "sblid": "SBL690073" }, { "cidr": "63.80.8.0/22", "sblid": "SBL623896" }, { "cidr": "64.15.0.0/20", "sblid": "SBL530365" }, { "cidr": "64.69.97.0/24", "sblid": "SBL700931" }, { "cidr": "64.69.98.0/24", "sblid": "SBL700932" }, { "cidr": "64.69.100.0/24", "sblid": "SBL700933" }, { "cidr": "64.69.101.0/24", "sblid": "SBL700934" }, { "cidr": "64.69.102.0/24", "sblid": "SBL700935" }, { "cidr": "64.69.122.0/24", "sblid": "SBL700936" }, { "cidr": "64.69.125.0/24", "sblid": "SBL700937" }, { "cidr": "64.69.126.0/24", "sblid": "SBL700938" }, { "cidr": "64.77.128.0/18", "sblid": "SBL697964" }, { "cidr": "64.89.160.0/23", "sblid": "SBL692141" }, { "cidr": "64.89.160.0/22", "sblid": "SBL692143" }, { "cidr": "64.92.224.0/20", "sblid": "SBL503523" }, { "cidr": "64.116.200.0/21", "sblid": "SBL635859" }, { "cidr": "64.204.37.0/24", "sblid": "SBL700738" }, { "cidr": "64.205.156.0/22", "sblid": "SBL700939" }, { "cidr": "64.205.164.0/22", "sblid": "SBL700940" }, { "cidr": "64.205.172.0/22", "sblid": "SBL700941" }, { "cidr": "64.205.188.0/22", "sblid": "SBL700942" }, { "cidr": "64.250.144.0/20", "sblid": "SBL502906" }, { "cidr": "65.166.249.0/24", "sblid": "SBL694571" }, { "cidr": "65.205.64.0/22", "sblid": "SBL623899" }, { "cidr": "65.216.208.0/21", "sblid": "SBL623885" }, { "cidr": "66.6.59.0/24", "sblid": "SBL700854" }, { "cidr": "66.198.225.0/24", "sblid": "SBL697038" }, { "cidr": "67.219.208.0/20", "sblid": "SBL634338" }, { "cidr": "69.33.250.0/23", "sblid": "SBL700943" }, { "cidr": "69.33.252.0/22", "sblid": "SBL700944" }, { "cidr": "69.40.207.0/24", "sblid": "SBL697214" }, { "cidr": "69.165.0.0/20", "sblid": "SBL204706" }, { "cidr": "74.0.80.0/22", "sblid": "SBL700945" }, { "cidr": "74.0.92.0/22", "sblid": "SBL700946" }, { "cidr": "74.2.112.0/22", "sblid": "SBL700947" }, { "cidr": "74.114.148.0/22", "sblid": "SBL288405" }, { "cidr": "76.74.0.0/24", "sblid": "SBL682547" }, { "cidr": "76.74.36.0/24", "sblid": "SBL682548" }, { "cidr": "76.74.40.0/24", "sblid": "SBL682546" }, { "cidr": "76.74.42.0/24", "sblid": "SBL620979" }, { "cidr": "76.74.52.0/24", "sblid": "SBL682549" }, { "cidr": "76.74.60.0/24", "sblid": "SBL682550" }, { "cidr": "76.74.78.0/24", "sblid": "SBL682551" }, { "cidr": "77.36.112.0/21", "sblid": "SBL638846" }, { "cidr": "77.47.242.0/24", "sblid": "SBL654726" }, { "cidr": "77.81.84.0/23", "sblid": "SBL493562" }, { "cidr": "77.81.86.0/24", "sblid": "SBL493581" }, { "cidr": "77.81.89.0/24", "sblid": "SBL493582" }, { "cidr": "77.83.36.0/22", "sblid": "SBL690640" }, { "cidr": "77.83.39.0/24", "sblid": "SBL690639" }, { "cidr": "77.90.154.0/24", "sblid": "SBL681782" }, { "cidr": "77.90.185.0/24", "sblid": "SBL654925" }, { "cidr": "77.109.3.0/24", "sblid": "SBL679506" }, { "cidr": "78.40.143.0/24", "sblid": "SBL627920" }, { "cidr": "78.108.119.0/24", "sblid": "SBL700855" }, { "cidr": "78.153.140.0/24", "sblid": "SBL655362" }, { "cidr": "79.124.62.0/24", "sblid": "SBL683416" }, { "cidr": "80.94.92.0/24", "sblid": "SBL636056" }, { "cidr": "80.94.92.0/22", "sblid": "SBL682858" }, { "cidr": "80.94.95.0/24", "sblid": "SBL620743" }, { "cidr": "80.97.47.0/24", "sblid": "SBL689961" }, { "cidr": "80.208.192.0/20", "sblid": "SBL594333" }, { "cidr": "80.244.11.0/24", "sblid": "SBL641942" }, { "cidr": "81.28.110.0/24", "sblid": "SBL687579" }, { "cidr": "81.30.98.0/24", "sblid": "SBL697631" }, { "cidr": "81.30.107.0/24", "sblid": "SBL677595" }, { "cidr": "81.94.150.0/24", "sblid": "SBL639765" }, { "cidr": "81.94.159.0/24", "sblid": "SBL639846" }, { "cidr": "82.135.156.0/23", "sblid": "SBL619774" }, { "cidr": "82.135.228.0/22", "sblid": "SBL496439" }, { "cidr": "82.152.234.0/24", "sblid": "SBL700948" }, { "cidr": "82.152.241.0/24", "sblid": "SBL700949" }, { "cidr": "82.163.28.0/22", "sblid": "SBL700950" }, { "cidr": "83.175.0.0/18", "sblid": "SBL241020" }, { "cidr": "83.218.218.0/24", "sblid": "SBL528002" }, { "cidr": "84.54.33.0/24", "sblid": "SBL687511" }, { "cidr": "85.11.167.0/24", "sblid": "SBL694610" }, { "cidr": "85.114.120.0/21", "sblid": "SBL639443" }, { "cidr": "85.121.4.0/24", "sblid": "SBL686817" }, { "cidr": "85.155.14.0/23", "sblid": "SBL701265" }, { "cidr": "85.158.149.0/24", "sblid": "SBL619050" }, { "cidr": "85.203.26.0/24", "sblid": "SBL635066" }, { "cidr": "85.203.46.0/24", "sblid": "SBL697754" }, { "cidr": "85.208.212.0/22", "sblid": "SBL677714" }, { "cidr": "85.209.204.0/22", "sblid": "SBL698066" }, { "cidr": "85.239.144.0/24", "sblid": "SBL699969" }, { "cidr": "85.239.147.0/24", "sblid": "SBL700369" }, { "cidr": "86.54.25.0/24", "sblid": "SBL697974" }, { "cidr": "86.104.222.0/23", "sblid": "SBL461195" }, { "cidr": "86.104.224.0/23", "sblid": "SBL461196" }, { "cidr": "86.105.2.0/24", "sblid": "SBL493587" }, { "cidr": "86.105.6.0/24", "sblid": "SBL493588" }, { "cidr": "86.105.176.0/24", "sblid": "SBL493589" }, { "cidr": "86.105.178.0/24", "sblid": "SBL493590" }, { "cidr": "86.105.186.0/24", "sblid": "SBL493881" }, { "cidr": "86.105.229.0/24", "sblid": "SBL493592" }, { "cidr": "86.105.230.0/24", "sblid": "SBL493593" }, { "cidr": "86.106.10.0/24", "sblid": "SBL493595" }, { "cidr": "86.106.13.0/24", "sblid": "SBL493596" }, { "cidr": "86.106.14.0/23", "sblid": "SBL493597" }, { "cidr": "86.106.80.0/24", "sblid": "SBL676378" }, { "cidr": "86.106.94.0/23", "sblid": "SBL493599" }, { "cidr": "86.106.106.0/23", "sblid": "SBL493601" }, { "cidr": "86.106.110.0/23", "sblid": "SBL493605" }, { "cidr": "86.106.140.0/23", "sblid": "SBL461198" }, { "cidr": "86.106.174.0/23", "sblid": "SBL493627" }, { "cidr": "86.107.72.0/24", "sblid": "SBL493628" }, { "cidr": "86.107.193.0/24", "sblid": "SBL493629" }, { "cidr": "86.107.194.0/23", "sblid": "SBL493630" }, { "cidr": "86.111.228.0/24", "sblid": "SBL647008" }, { "cidr": "87.120.104.0/24", "sblid": "SBL699922" }, { "cidr": "87.121.84.0/24", "sblid": "SBL683025" }, { "cidr": "87.228.25.0/24", "sblid": "SBL681696" }, { "cidr": "87.228.109.0/24", "sblid": "SBL692458" }, { "cidr": "87.228.110.0/24", "sblid": "SBL693159" }, { "cidr": "87.251.79.0/24", "sblid": "SBL654217" }, { "cidr": "89.18.16.0/22", "sblid": "SBL691132" }, { "cidr": "89.18.20.0/22", "sblid": "SBL681822" }, { "cidr": "89.23.126.0/24", "sblid": "SBL682845" }, { "cidr": "89.32.41.0/24", "sblid": "SBL700621" }, { "cidr": "89.32.43.0/24", "sblid": "SBL493631" }, { "cidr": "89.32.170.0/24", "sblid": "SBL493632" }, { "cidr": "89.32.202.0/24", "sblid": "SBL493882" }, { "cidr": "89.33.46.0/23", "sblid": "SBL493633" }, { "cidr": "89.33.134.0/24", "sblid": "SBL493635" }, { "cidr": "89.33.206.0/24", "sblid": "SBL493638" }, { "cidr": "89.33.250.0/23", "sblid": "SBL493639" }, { "cidr": "89.33.254.0/23", "sblid": "SBL493640" }, { "cidr": "89.34.0.0/24", "sblid": "SBL493883" }, { "cidr": "89.34.4.0/24", "sblid": "SBL493884" }, { "cidr": "89.34.102.0/24", "sblid": "SBL493641" }, { "cidr": "89.34.104.0/23", "sblid": "SBL493642" }, { "cidr": "89.35.89.0/24", "sblid": "SBL493647" }, { "cidr": "89.35.90.0/24", "sblid": "SBL461199" }, { "cidr": "89.36.136.0/24", "sblid": "SBL493649" }, { "cidr": "89.36.141.0/24", "sblid": "SBL493651" }, { "cidr": "89.37.96.0/24", "sblid": "SBL493654" }, { "cidr": "89.37.136.0/24", "sblid": "SBL695186" }, { "cidr": "89.38.240.0/24", "sblid": "SBL493660" }, { "cidr": "89.39.69.0/24", "sblid": "SBL461209" }, { "cidr": "89.39.215.0/24", "sblid": "SBL493663" }, { "cidr": "89.40.138.0/24", "sblid": "SBL493885" }, { "cidr": "89.40.207.0/24", "sblid": "SBL461200" }, { "cidr": "89.40.209.0/24", "sblid": "SBL493667" }, { "cidr": "89.41.50.0/23", "sblid": "SBL463471" }, { "cidr": "89.43.50.0/24", "sblid": "SBL518722" }, { "cidr": "89.45.34.0/24", "sblid": "SBL696331" }, { "cidr": "89.45.35.0/24", "sblid": "SBL700874" }, { "cidr": "89.45.82.0/24", "sblid": "SBL493676" }, { "cidr": "89.46.47.0/24", "sblid": "SBL493677" }, { "cidr": "89.106.83.0/24", "sblid": "SBL698811" }, { "cidr": "89.190.156.0/24", "sblid": "SBL635688" }, { "cidr": "91.92.40.0/24", "sblid": "SBL699444" }, { "cidr": "91.92.41.0/24", "sblid": "SBL701005" }, { "cidr": "91.92.42.0/24", "sblid": "SBL699857" }, { "cidr": "91.92.47.0/24", "sblid": "SBL699855" }, { "cidr": "91.92.240.0/22", "sblid": "SBL686267" }, { "cidr": "91.188.254.0/24", "sblid": "SBL693545" }, { "cidr": "91.200.133.0/24", "sblid": "SBL494045" }, { "cidr": "91.200.164.0/22", "sblid": "SBL524130" }, { "cidr": "91.202.233.0/24", "sblid": "SBL677411" }, { "cidr": "91.204.224.0/22", "sblid": "SBL599737" }, { "cidr": "91.206.71.0/24", "sblid": "SBL700929" }, { "cidr": "91.206.169.0/24", "sblid": "SBL687512" }, { "cidr": "91.214.109.0/24", "sblid": "SBL680201" }, { "cidr": "91.215.85.0/24", "sblid": "SBL615768" }, { "cidr": "91.218.236.0/22", "sblid": "SBL461201" }, { "cidr": "91.220.163.0/24", "sblid": "SBL690067" }, { "cidr": "91.224.92.0/24", "sblid": "SBL642214" }, { "cidr": "91.229.52.0/22", "sblid": "SBL504770" }, { "cidr": "91.232.18.0/24", "sblid": "SBL494046" }, { "cidr": "91.233.0.0/23", "sblid": "SBL442807" }, { "cidr": "91.235.130.0/23", "sblid": "SBL493678" }, { "cidr": "91.240.118.0/24", "sblid": "SBL636085" }, { "cidr": "91.243.93.0/24", "sblid": "SBL502562" }, { "cidr": "91.246.43.0/24", "sblid": "SBL618816" }, { "cidr": "91.246.176.0/21", "sblid": "SBL638847" }, { "cidr": "92.87.6.0/24", "sblid": "SBL631194" }, { "cidr": "92.118.39.0/24", "sblid": "SBL636057" }, { "cidr": "92.242.62.0/24", "sblid": "SBL691651" }, { "cidr": "92.255.57.0/24", "sblid": "SBL638391" }, { "cidr": "92.255.85.0/24", "sblid": "SBL638392" }, { "cidr": "93.90.72.0/23", "sblid": "SBL677732" }, { "cidr": "93.92.72.0/21", "sblid": "SBL697941" }, { "cidr": "93.114.51.0/24", "sblid": "SBL461206" }, { "cidr": "93.114.52.0/23", "sblid": "SBL461207" }, { "cidr": "93.114.54.0/24", "sblid": "SBL461208" }, { "cidr": "93.114.55.0/24", "sblid": "SBL695187" }, { "cidr": "93.114.58.0/23", "sblid": "SBL493679" }, { "cidr": "93.114.99.0/24", "sblid": "SBL692102" }, { "cidr": "93.114.187.0/24", "sblid": "SBL697259" }, { "cidr": "93.115.59.0/24", "sblid": "SBL493680" }, { "cidr": "93.119.118.0/23", "sblid": "SBL493681" }, { "cidr": "93.119.120.0/23", "sblid": "SBL493682" }, { "cidr": "93.123.109.0/24", "sblid": "SBL677469" }, { "cidr": "93.152.219.0/24", "sblid": "SBL681135" }, { "cidr": "93.152.221.0/24", "sblid": "SBL699858" }, { "cidr": "93.152.223.0/24", "sblid": "SBL699427" }, { "cidr": "93.177.76.0/22", "sblid": "SBL677733" }, { "cidr": "93.187.128.0/22", "sblid": "SBL677718" }, { "cidr": "94.26.0.0/24", "sblid": "SBL700364" }, { "cidr": "94.26.38.0/24", "sblid": "SBL683769" }, { "cidr": "94.26.88.0/24", "sblid": "SBL682629" }, { "cidr": "94.26.105.0/24", "sblid": "SBL682630" }, { "cidr": "94.26.106.0/24", "sblid": "SBL695376" }, { "cidr": "94.74.164.0/24", "sblid": "SBL656295" }, { "cidr": "94.154.40.0/24", "sblid": "SBL700376" }, { "cidr": "94.154.43.0/24", "sblid": "SBL699296" }, { "cidr": "94.154.46.0/24", "sblid": "SBL699430" }, { "cidr": "94.183.168.0/24", "sblid": "SBL686932" }, { "cidr": "94.183.174.0/24", "sblid": "SBL700875" }, { "cidr": "95.155.168.0/22", "sblid": "SBL700951" }, { "cidr": "95.155.174.0/23", "sblid": "SBL700952" }, { "cidr": "95.164.131.0/24", "sblid": "SBL681903" }, { "cidr": "95.164.162.0/24", "sblid": "SBL687788" }, { "cidr": "95.169.180.0/24", "sblid": "SBL692156" }, { "cidr": "96.31.94.0/24", "sblid": "SBL679448" }, { "cidr": "96.126.64.0/22", "sblid": "SBL701206" }, { "cidr": "96.126.68.0/24", "sblid": "SBL701207" }, { "cidr": "98.98.195.0/24", "sblid": "SBL656003" }, { "cidr": "101.0.16.0/20", "sblid": "SBL137263" }, { "cidr": "101.1.16.0/24", "sblid": "SBL701039" }, { "cidr": "101.36.96.0/19", "sblid": "SBL627127" }, { "cidr": "101.99.75.0/24", "sblid": "SBL693547" }, { "cidr": "101.99.76.0/24", "sblid": "SBL693549" }, { "cidr": "101.99.82.0/23", "sblid": "SBL700496" }, { "cidr": "101.99.85.0/24", "sblid": "SBL700497" }, { "cidr": "101.99.88.0/23", "sblid": "SBL693550" }, { "cidr": "101.99.90.0/23", "sblid": "SBL693551" }, { "cidr": "101.99.92.0/24", "sblid": "SBL630248" }, { "cidr": "101.99.93.0/24", "sblid": "SBL693553" }, { "cidr": "101.99.94.0/24", "sblid": "SBL693555" }, { "cidr": "101.99.95.0/24", "sblid": "SBL629939" }, { "cidr": "101.134.0.0/15", "sblid": "SBL434605" }, { "cidr": "101.192.72.0/22", "sblid": "SBL696211" }, { "cidr": "101.192.84.0/22", "sblid": "SBL696212" }, { "cidr": "101.193.104.0/22", "sblid": "SBL696213" }, { "cidr": "101.193.116.0/22", "sblid": "SBL696214" }, { "cidr": "101.203.128.0/19", "sblid": "SBL257142" }, { "cidr": "102.129.152.0/24", "sblid": "SBL696940" }, { "cidr": "102.134.32.0/19", "sblid": "SBL695367" }, { "cidr": "102.135.106.0/24", "sblid": "SBL700252" }, { "cidr": "102.220.112.0/22", "sblid": "SBL680504" }, { "cidr": "102.220.160.0/22", "sblid": "SBL697582" }, { "cidr": "103.1.43.0/24", "sblid": "SBL654731" }, { "cidr": "103.3.212.0/22", "sblid": "SBL638808" }, { "cidr": "103.4.32.0/22", "sblid": "SBL441798" }, { "cidr": "103.5.116.0/22", "sblid": "SBL137266" }, { "cidr": "103.6.36.0/22", "sblid": "SBL675009" }, { "cidr": "103.7.198.0/23", "sblid": "SBL213945" }, { "cidr": "103.12.220.0/22", "sblid": "SBL657661" }, { "cidr": "103.13.140.0/22", "sblid": "SBL175620" }, { "cidr": "103.19.116.0/22", "sblid": "SBL183284" }, { "cidr": "103.19.188.0/22", "sblid": "SBL654997" }, { "cidr": "103.20.72.0/22", "sblid": "SBL175926" }, { "cidr": "103.20.156.0/22", "sblid": "SBL480920" }, { "cidr": "103.23.12.0/22", "sblid": "SBL339751" }, { "cidr": "103.24.0.0/22", "sblid": "SBL697965" }, { "cidr": "103.25.88.0/22", "sblid": "SBL213941" }, { "cidr": "103.27.248.0/22", "sblid": "SBL697795" }, { "cidr": "103.29.120.0/22", "sblid": "SBL641023" }, { "cidr": "103.30.12.0/22", "sblid": "SBL295418" }, { "cidr": "103.30.40.0/22", "sblid": "SBL689942" }, { "cidr": "103.32.0.0/16", "sblid": "SBL434611" }, { "cidr": "103.32.132.0/22", "sblid": "SBL389071" }, { "cidr": "103.34.0.0/16", "sblid": "SBL434612" }, { "cidr": "103.36.64.0/22", "sblid": "SBL247953" }, { "cidr": "103.37.118.0/24", "sblid": "SBL653998" }, { "cidr": "103.39.108.0/22", "sblid": "SBL697967" }, { "cidr": "103.40.8.0/24", "sblid": "SBL678219" }, { "cidr": "103.40.52.0/23", "sblid": "SBL698502" }, { "cidr": "103.40.96.0/22", "sblid": "SBL243441" }, { "cidr": "103.43.140.0/22", "sblid": "SBL258609" }, { "cidr": "103.44.208.0/22", "sblid": "SBL395335" }, { "cidr": "103.47.145.0/24", "sblid": "SBL701268" }, { "cidr": "103.48.36.0/22", "sblid": "SBL272678" }, { "cidr": "103.48.136.0/22", "sblid": "SBL276115" }, { "cidr": "103.52.48.0/22", "sblid": "SBL626778" }, { "cidr": "103.54.164.0/22", "sblid": "SBL679562" }, { "cidr": "103.55.84.0/22", "sblid": "SBL626779" }, { "cidr": "103.56.112.0/22", "sblid": "SBL689941" }, { "cidr": "103.58.68.0/22", "sblid": "SBL275172" }, { "cidr": "103.67.252.0/22", "sblid": "SBL677734" }, { "cidr": "103.72.200.0/24", "sblid": "SBL655357" }, { "cidr": "103.76.84.0/22", "sblid": "SBL677735" }, { "cidr": "103.80.132.0/22", "sblid": "SBL519241" }, { "cidr": "103.81.44.0/22", "sblid": "SBL618908" }, { "cidr": "103.83.86.0/23", "sblid": "SBL676886" }, { "cidr": "103.84.170.0/23", "sblid": "SBL680500" }, { "cidr": "103.84.196.0/23", "sblid": "SBL680501" }, { "cidr": "103.95.180.0/22", "sblid": "SBL395338" }, { "cidr": "103.100.156.0/22", "sblid": "SBL677719" }, { "cidr": "103.102.236.0/22", "sblid": "SBL399514" }, { "cidr": "103.104.0.0/21", "sblid": "SBL381634" }, { "cidr": "103.106.160.0/22", "sblid": "SBL677736" }, { "cidr": "103.107.20.0/22", "sblid": "SBL588964" }, { "cidr": "103.109.28.0/22", "sblid": "SBL698668" }, { "cidr": "103.110.104.0/22", "sblid": "SBL647022" }, { "cidr": "103.112.172.0/22", "sblid": "SBL677737" }, { "cidr": "103.112.184.0/22", "sblid": "SBL677738" }, { "cidr": "103.113.144.0/22", "sblid": "SBL673923" }, { "cidr": "103.115.48.0/22", "sblid": "SBL697033" }, { "cidr": "103.115.56.0/22", "sblid": "SBL697283" }, { "cidr": "103.118.196.0/22", "sblid": "SBL694644" }, { "cidr": "103.118.241.0/24", "sblid": "SBL677739" }, { "cidr": "103.118.244.0/22", "sblid": "SBL677721" }, { "cidr": "103.118.246.0/24", "sblid": "SBL677720" }, { "cidr": "103.119.0.0/22", "sblid": "SBL698395" }, { "cidr": "103.122.223.0/24", "sblid": "SBL698602" }, { "cidr": "103.133.136.0/23", "sblid": "SBL683219" }, { "cidr": "103.146.208.0/23", "sblid": "SBL648396" }, { "cidr": "103.148.42.0/24", "sblid": "SBL537291" }, { "cidr": "103.155.92.0/23", "sblid": "SBL693556" }, { "cidr": "103.155.236.0/24", "sblid": "SBL655366" }, { "cidr": "103.157.75.0/24", "sblid": "SBL620261" }, { "cidr": "103.163.50.0/23", "sblid": "SBL698603" }, { "cidr": "103.171.86.0/24", "sblid": "SBL695848" }, { "cidr": "103.171.236.0/23", "sblid": "SBL626777" }, { "cidr": "103.173.40.0/24", "sblid": "SBL652521" }, { "cidr": "103.174.130.0/23", "sblid": "SBL637444" }, { "cidr": "103.176.192.0/23", "sblid": "SBL697530" }, { "cidr": "103.177.228.0/23", "sblid": "SBL629006" }, { "cidr": "103.179.148.0/24", "sblid": "SBL639191" }, { "cidr": "103.180.180.0/23", "sblid": "SBL654624" }, { "cidr": "103.184.162.0/23", "sblid": "SBL692325" }, { "cidr": "103.185.134.0/23", "sblid": "SBL692154" }, { "cidr": "103.185.162.0/23", "sblid": "SBL683028" }, { "cidr": "103.192.228.0/22", "sblid": "SBL310419" }, { "cidr": "103.193.148.0/24", "sblid": "SBL693194" }, { "cidr": "103.193.150.0/24", "sblid": "SBL629137" }, { "cidr": "103.193.184.0/22", "sblid": "SBL650046" }, { "cidr": "103.195.144.0/22", "sblid": "SBL387220" }, { "cidr": "103.198.36.0/22", "sblid": "SBL293924" }, { "cidr": "103.200.28.0/22", "sblid": "SBL696061" }, { "cidr": "103.209.192.0/22", "sblid": "SBL698522" }, { "cidr": "103.212.32.0/22", "sblid": "SBL677741" }, { "cidr": "103.215.80.0/22", "sblid": "SBL675896" }, { "cidr": "103.225.144.0/22", "sblid": "SBL220050" }, { "cidr": "103.228.60.0/22", "sblid": "SBL261012" }, { "cidr": "103.228.196.0/22", "sblid": "SBL259697" }, { "cidr": "103.229.124.0/22", "sblid": "SBL675895" }, { "cidr": "103.230.24.0/22", "sblid": "SBL246664" }, { "cidr": "103.231.12.0/22", "sblid": "SBL698396" }, { "cidr": "103.232.200.0/22", "sblid": "SBL230279" }, { "cidr": "103.236.32.0/22", "sblid": "SBL270821" }, { "cidr": "103.237.86.0/23", "sblid": "SBL655827" }, { "cidr": "103.240.116.0/22", "sblid": "SBL395343" }, { "cidr": "103.240.252.0/22", "sblid": "SBL213844" }, { "cidr": "103.243.152.0/22", "sblid": "SBL220054" }, { "cidr": "103.243.240.0/22", "sblid": "SBL220056" }, { "cidr": "103.246.244.0/22", "sblid": "SBL692275" }, { "cidr": "103.248.68.0/22", "sblid": "SBL220034" }, { "cidr": "103.248.76.0/22", "sblid": "SBL696899" }, { "cidr": "103.249.72.0/22", "sblid": "SBL258918" }, { "cidr": "103.250.224.0/22", "sblid": "SBL689688" }, { "cidr": "103.253.216.0/22", "sblid": "SBL220045" }, { "cidr": "103.254.108.0/22", "sblid": "SBL657512" }, { "cidr": "104.37.0.0/21", "sblid": "SBL700862" }, { "cidr": "104.152.52.0/24", "sblid": "SBL683405" }, { "cidr": "104.167.19.0/24", "sblid": "SBL692281" }, { "cidr": "104.167.25.0/24", "sblid": "SBL692282" }, { "cidr": "104.193.228.0/22", "sblid": "SBL294936" }, { "cidr": "104.223.26.0/24", "sblid": "SBL700448" }, { "cidr": "104.232.96.0/20", "sblid": "SBL696150" }, { "cidr": "104.243.240.0/20", "sblid": "SBL695168" }, { "cidr": "104.244.56.0/21", "sblid": "SBL294937" }, { "cidr": "104.244.80.0/22", "sblid": "SBL288111" }, { "cidr": "104.249.10.0/24", "sblid": "SBL699646" }, { "cidr": "104.250.160.0/19", "sblid": "SBL679230" }, { "cidr": "104.250.163.0/24", "sblid": "SBL682263" }, { "cidr": "104.250.164.0/24", "sblid": "SBL683393" }, { "cidr": "104.250.165.0/24", "sblid": "SBL700672" }, { "cidr": "104.250.176.0/24", "sblid": "SBL700858" }, { "cidr": "104.250.184.0/24", "sblid": "SBL700366" }, { "cidr": "104.251.180.0/22", "sblid": "SBL697039" }, { "cidr": "106.48.64.0/18", "sblid": "SBL681779" }, { "cidr": "106.95.0.0/16", "sblid": "SBL434614" }, { "cidr": "107.150.72.0/24", "sblid": "SBL699752" }, { "cidr": "107.155.224.0/22", "sblid": "SBL616009" }, { "cidr": "107.182.240.0/20", "sblid": "SBL390277" }, { "cidr": "108.164.0.0/20", "sblid": "SBL697051" }, { "cidr": "108.164.128.0/17", "sblid": "SBL697052" }, { "cidr": "108.187.43.0/24", "sblid": "SBL700443" }, { "cidr": "109.160.32.0/24", "sblid": "SBL699996" }, { "cidr": "109.202.104.0/24", "sblid": "SBL692427" }, { "cidr": "109.206.244.0/22", "sblid": "SBL686370" }, { "cidr": "109.238.86.0/23", "sblid": "SBL696993" }, { "cidr": "110.34.48.0/22", "sblid": "SBL680499" }, { "cidr": "110.44.144.0/20", "sblid": "SBL635340" }, { "cidr": "110.48.0.0/18", "sblid": "SBL677423" }, { "cidr": "110.48.0.0/16", "sblid": "SBL695356" }, { "cidr": "110.48.136.0/22", "sblid": "SBL687116" }, { "cidr": "110.48.148.0/22", "sblid": "SBL687117" }, { "cidr": "110.48.192.0/18", "sblid": "SBL675594" }, { "cidr": "110.172.192.0/20", "sblid": "SBL677322" }, { "cidr": "111.66.64.0/18", "sblid": "SBL677407" }, { "cidr": "111.68.64.0/19", "sblid": "SBL677424" }, { "cidr": "111.90.140.0/23", "sblid": "SBL693557" }, { "cidr": "111.90.142.0/23", "sblid": "SBL693558" }, { "cidr": "111.90.147.0/24", "sblid": "SBL693560" }, { "cidr": "111.90.152.0/22", "sblid": "SBL700498" }, { "cidr": "111.90.156.0/24", "sblid": "SBL620128" }, { "cidr": "111.90.157.0/24", "sblid": "SBL628287" }, { "cidr": "111.90.158.0/23", "sblid": "SBL693561" }, { "cidr": "111.223.244.0/24", "sblid": "SBL693465" }, { "cidr": "112.90.143.0/24", "sblid": "SBL655491" }, { "cidr": "112.142.0.0/15", "sblid": "SBL682167" }, { "cidr": "112.143.0.0/19", "sblid": "SBL675595" }, { "cidr": "112.213.96.0/19", "sblid": "SBL668365" }, { "cidr": "113.203.208.0/20", "sblid": "SBL669279" }, { "cidr": "113.212.128.0/19", "sblid": "SBL78429" }, { "cidr": "113.213.128.0/18", "sblid": "SBL682168" }, { "cidr": "114.134.28.0/22", "sblid": "SBL395345" }, { "cidr": "114.231.216.0/22", "sblid": "SBL641058" }, { "cidr": "114.239.188.0/24", "sblid": "SBL641951" }, { "cidr": "115.144.69.0/24", "sblid": "SBL506125" }, { "cidr": "115.167.3.0/24", "sblid": "SBL683018" }, { "cidr": "115.167.64.0/24", "sblid": "SBL686921" }, { "cidr": "117.18.0.0/24", "sblid": "SBL628723" }, { "cidr": "117.60.11.0/24", "sblid": "SBL641284" }, { "cidr": "117.120.136.0/22", "sblid": "SBL689687" }, { "cidr": "118.107.0.0/18", "sblid": "SBL687374" }, { "cidr": "118.107.16.0/20", "sblid": "SBL657508" }, { "cidr": "119.13.179.0/24", "sblid": "SBL652308" }, { "cidr": "119.27.192.0/18", "sblid": "SBL675596" }, { "cidr": "119.58.0.0/16", "sblid": "SBL286278" }, { "cidr": "119.82.8.0/21", "sblid": "SBL419661" }, { "cidr": "119.161.184.0/21", "sblid": "SBL681778" }, { "cidr": "119.161.248.0/22", "sblid": "SBL695358" }, { "cidr": "119.161.252.0/22", "sblid": "SBL695359" }, { "cidr": "119.227.224.0/19", "sblid": "SBL237235" }, { "cidr": "119.232.0.0/16", "sblid": "SBL230571" }, { "cidr": "120.30.0.0/16", "sblid": "SBL687345" }, { "cidr": "120.30.64.0/18", "sblid": "SBL677408" }, { "cidr": "120.64.0.0/16", "sblid": "SBL253581" }, { "cidr": "120.67.0.0/16", "sblid": "SBL247795" }, { "cidr": "120.128.128.0/17", "sblid": "SBL266080" }, { "cidr": "120.128.192.0/18", "sblid": "SBL253828" }, { "cidr": "120.129.0.0/17", "sblid": "SBL251953" }, { "cidr": "120.129.128.0/17", "sblid": "SBL251954" }, { "cidr": "120.130.0.0/16", "sblid": "SBL253827" }, { "cidr": "120.130.128.0/18", "sblid": "SBL253829" }, { "cidr": "120.233.59.0/24", "sblid": "SBL656001" }, { "cidr": "121.14.35.0/24", "sblid": "SBL655995" }, { "cidr": "121.127.233.0/24", "sblid": "SBL673941" }, { "cidr": "121.234.236.0/24", "sblid": "SBL641953" }, { "cidr": "122.0.196.0/22", "sblid": "SBL695360" }, { "cidr": "122.0.216.0/22", "sblid": "SBL695361" }, { "cidr": "122.0.240.0/22", "sblid": "SBL695362" }, { "cidr": "122.0.244.0/22", "sblid": "SBL695363" }, { "cidr": "122.10.112.0/21", "sblid": "SBL675897" }, { "cidr": "122.129.0.0/18", "sblid": "SBL221386" }, { "cidr": "123.108.108.0/22", "sblid": "SBL675892" }, { "cidr": "123.136.80.0/20", "sblid": "SBL620843" }, { "cidr": "123.136.92.0/22", "sblid": "SBL689958" }, { "cidr": "123.242.0.0/17", "sblid": "SBL675597" }, { "cidr": "123.253.204.0/22", "sblid": "SBL664306" }, { "cidr": "123.254.104.0/21", "sblid": "SBL692279" }, { "cidr": "124.20.0.0/16", "sblid": "SBL677421" }, { "cidr": "124.21.0.0/16", "sblid": "SBL677712" }, { "cidr": "124.68.0.0/16", "sblid": "SBL211387" }, { "cidr": "124.147.128.0/17", "sblid": "SBL675598" }, { "cidr": "124.157.0.0/18", "sblid": "SBL221387" }, { "cidr": "124.175.224.0/19", "sblid": "SBL677711" }, { "cidr": "124.198.131.0/24", "sblid": "SBL687513" }, { "cidr": "124.198.132.0/24", "sblid": "SBL687514" }, { "cidr": "124.242.0.0/16", "sblid": "SBL262407" }, { "cidr": "125.31.192.0/18", "sblid": "SBL233458" }, { "cidr": "125.58.0.0/18", "sblid": "SBL221388" }, { "cidr": "129.56.0.0/16", "sblid": "SBL679048" }, { "cidr": "129.73.0.0/16", "sblid": "SBL701162" }, { "cidr": "130.12.44.0/22", "sblid": "SBL697029" }, { "cidr": "130.12.180.0/22", "sblid": "SBL690641" }, { "cidr": "130.148.0.0/16", "sblid": "SBL257919" }, { "cidr": "130.196.0.0/16", "sblid": "SBL257914" }, { "cidr": "130.222.0.0/16", "sblid": "SBL101196" }, { "cidr": "131.108.16.0/22", "sblid": "SBL276764" }, { "cidr": "134.18.0.0/16", "sblid": "SBL221372" }, { "cidr": "134.122.128.0/17", "sblid": "SBL657510" }, { "cidr": "134.122.168.0/24", "sblid": "SBL630283" }, { "cidr": "134.122.188.0/24", "sblid": "SBL629132" }, { "cidr": "134.122.189.0/24", "sblid": "SBL637586" }, { "cidr": "134.195.104.0/22", "sblid": "SBL690983" }, { "cidr": "136.175.100.0/22", "sblid": "SBL698797" }, { "cidr": "136.230.0.0/16", "sblid": "SBL211522" }, { "cidr": "137.42.0.0/16", "sblid": "SBL624889" }, { "cidr": "137.59.60.0/22", "sblid": "SBL635219" }, { "cidr": "137.59.232.0/22", "sblid": "SBL395346" }, { "cidr": "137.72.0.0/16", "sblid": "SBL101329" }, { "cidr": "137.105.0.0/16", "sblid": "SBL268209" }, { "cidr": "137.218.0.0/16", "sblid": "SBL278657" }, { "cidr": "137.220.128.0/17", "sblid": "SBL669374" }, { "cidr": "138.36.92.0/22", "sblid": "SBL249351" }, { "cidr": "138.36.136.0/22", "sblid": "SBL296343" }, { "cidr": "138.59.4.0/22", "sblid": "SBL291137" }, { "cidr": "138.59.204.0/22", "sblid": "SBL286073" }, { "cidr": "138.94.216.0/22", "sblid": "SBL276765" }, { "cidr": "138.97.156.0/22", "sblid": "SBL286076" }, { "cidr": "138.99.36.0/22", "sblid": "SBL261673" }, { "cidr": "138.125.0.0/16", "sblid": "SBL312494" }, { "cidr": "138.185.116.0/22", "sblid": "SBL492823" }, { "cidr": "138.219.172.0/22", "sblid": "SBL286074" }, { "cidr": "138.226.236.0/23", "sblid": "SBL693164" }, { "cidr": "138.241.0.0/16", "sblid": "SBL386948" }, { "cidr": "138.249.125.0/24", "sblid": "SBL700880" }, { "cidr": "139.183.192.0/18", "sblid": "SBL675599" }, { "cidr": "140.82.64.0/19", "sblid": "SBL502921" }, { "cidr": "140.82.96.0/20", "sblid": "SBL502920" }, { "cidr": "140.222.0.0/16", "sblid": "SBL693942" }, { "cidr": "141.98.8.0/24", "sblid": "SBL642215" }, { "cidr": "141.98.9.0/24", "sblid": "SBL692929" }, { "cidr": "141.98.10.0/24", "sblid": "SBL694569" }, { "cidr": "141.98.11.0/24", "sblid": "SBL620221" }, { "cidr": "141.178.0.0/16", "sblid": "SBL268203" }, { "cidr": "141.206.128.0/20", "sblid": "SBL502911" }, { "cidr": "142.102.0.0/16", "sblid": "SBL307428" }, { "cidr": "143.92.32.0/20", "sblid": "SBL654967" }, { "cidr": "143.92.43.0/24", "sblid": "SBL612606" }, { "cidr": "143.92.48.0/20", "sblid": "SBL664725" }, { "cidr": "143.222.0.0/16", "sblid": "SBL691991" }, { "cidr": "144.215.0.0/16", "sblid": "SBL641808" }, { "cidr": "145.231.0.0/16", "sblid": "SBL268204" }, { "cidr": "146.3.0.0/16", "sblid": "SBL220725" }, { "cidr": "146.19.5.0/24", "sblid": "SBL626016" }, { "cidr": "146.19.125.0/24", "sblid": "SBL683364" }, { "cidr": "146.47.0.0/16", "sblid": "SBL642235" }, { "cidr": "146.51.0.0/16", "sblid": "SBL458201" }, { "cidr": "146.106.0.0/16", "sblid": "SBL385377" }, { "cidr": "146.185.222.0/24", "sblid": "SBL634453" }, { "cidr": "146.252.0.0/16", "sblid": "SBL418513" }, { "cidr": "147.7.0.0/16", "sblid": "SBL268216" }, { "cidr": "147.16.0.0/14", "sblid": "SBL302620" }, { "cidr": "147.45.47.0/24", "sblid": "SBL647085" }, { "cidr": "147.45.124.0/23", "sblid": "SBL654216" }, { "cidr": "147.78.224.0/22", "sblid": "SBL463008" }, { "cidr": "147.90.182.0/24", "sblid": "SBL700378" }, { "cidr": "147.90.214.0/24", "sblid": "SBL700964" }, { "cidr": "147.90.219.0/24", "sblid": "SBL700930" }, { "cidr": "147.119.0.0/16", "sblid": "SBL267344" }, { "cidr": "148.148.0.0/16", "sblid": "SBL312498" }, { "cidr": "148.178.0.0/16", "sblid": "SBL79700" }, { "cidr": "148.185.0.0/16", "sblid": "SBL272522" }, { "cidr": "148.248.0.0/16", "sblid": "SBL84763" }, { "cidr": "149.18.83.0/24", "sblid": "SBL690005" }, { "cidr": "149.57.11.0/24", "sblid": "SBL671785" }, { "cidr": "149.57.16.0/24", "sblid": "SBL671786" }, { "cidr": "150.10.0.0/16", "sblid": "SBL222568" }, { "cidr": "150.22.128.0/17", "sblid": "SBL235649" }, { "cidr": "150.25.0.0/16", "sblid": "SBL268451" }, { "cidr": "150.40.98.0/24", "sblid": "SBL701171" }, { "cidr": "150.129.212.0/22", "sblid": "SBL277063" }, { "cidr": "150.242.120.0/22", "sblid": "SBL277066" }, { "cidr": "151.131.0.0/16", "sblid": "SBL691992" }, { "cidr": "151.243.11.0/24", "sblid": "SBL701301" }, { "cidr": "152.109.0.0/16", "sblid": "SBL307830" }, { "cidr": "153.14.0.0/16", "sblid": "SBL220726" }, { "cidr": "153.51.160.0/22", "sblid": "SBL693984" }, { "cidr": "153.93.0.0/16", "sblid": "SBL268208" }, { "cidr": "154.23.189.0/24", "sblid": "SBL699775" }, { "cidr": "154.81.166.0/24", "sblid": "SBL701277" }, { "cidr": "154.85.48.0/21", "sblid": "SBL639393" }, { "cidr": "154.209.190.0/24", "sblid": "SBL637315" }, { "cidr": "154.211.12.0/24", "sblid": "SBL636079" }, { "cidr": "154.216.188.0/24", "sblid": "SBL655979" }, { "cidr": "154.220.66.0/24", "sblid": "SBL689111" }, { "cidr": "155.66.0.0/16", "sblid": "SBL267343" }, { "cidr": "155.71.0.0/16", "sblid": "SBL410855" }, { "cidr": "155.73.0.0/16", "sblid": "SBL257918" }, { "cidr": "155.94.203.0/24", "sblid": "SBL681005" }, { "cidr": "155.103.68.0/22", "sblid": "SBL698394" }, { "cidr": "155.159.0.0/16", "sblid": "SBL457565" }, { "cidr": "155.212.236.0/24", "sblid": "SBL693778" }, { "cidr": "155.212.238.0/24", "sblid": "SBL693135" }, { "cidr": "155.233.0.0/16", "sblid": "SBL530025" }, { "cidr": "155.249.0.0/16", "sblid": "SBL257915" }, { "cidr": "156.234.43.0/24", "sblid": "SBL699312" }, { "cidr": "156.247.40.0/24", "sblid": "SBL699315" }, { "cidr": "156.247.54.0/24", "sblid": "SBL698412" }, { "cidr": "157.20.182.0/23", "sblid": "SBL655831" }, { "cidr": "157.115.0.0/16", "sblid": "SBL268212" }, { "cidr": "157.119.64.0/22", "sblid": "SBL395347" }, { "cidr": "157.148.116.0/24", "sblid": "SBL656014" }, { "cidr": "157.162.0.0/16", "sblid": "SBL220085" }, { "cidr": "157.186.0.0/16", "sblid": "SBL186753" }, { "cidr": "158.94.208.0/22", "sblid": "SBL686264" }, { "cidr": "158.173.51.0/24", "sblid": "SBL692244" }, { "cidr": "158.249.0.0/16", "sblid": "SBL307429" }, { "cidr": "158.255.72.0/24", "sblid": "SBL701224" }, { "cidr": "159.80.0.0/16", "sblid": "SBL307427" }, { "cidr": "159.219.0.0/16", "sblid": "SBL254875" }, { "cidr": "160.14.0.0/16", "sblid": "SBL249299" }, { "cidr": "160.65.0.0/16", "sblid": "SBL693360" }, { "cidr": "160.104.0.0/16", "sblid": "SBL688302" }, { "cidr": "160.116.0.0/16", "sblid": "SBL458209" }, { "cidr": "160.117.0.0/16", "sblid": "SBL316955" }, { "cidr": "160.121.0.0/16", "sblid": "SBL458199" }, { "cidr": "160.122.0.0/16", "sblid": "SBL457567" }, { "cidr": "160.180.0.0/16", "sblid": "SBL272081" }, { "cidr": "160.188.0.0/16", "sblid": "SBL331922" }, { "cidr": "160.240.0.0/16", "sblid": "SBL253946" }, { "cidr": "161.0.0.0/19", "sblid": "SBL233406" }, { "cidr": "161.0.68.0/22", "sblid": "SBL291136" }, { "cidr": "161.1.0.0/16", "sblid": "SBL390711" }, { "cidr": "161.60.0.0/16", "sblid": "SBL635104" }, { "cidr": "161.248.6.0/23", "sblid": "SBL698504" }, { "cidr": "161.248.178.0/23", "sblid": "SBL687556" }, { "cidr": "162.71.0.0/19", "sblid": "SBL642393" }, { "cidr": "162.217.160.0/21", "sblid": "SBL698118" }, { "cidr": "162.246.184.0/22", "sblid": "SBL700863" }, { "cidr": "162.249.20.0/22", "sblid": "SBL325380" }, { "cidr": "163.47.19.0/24", "sblid": "SBL209997" }, { "cidr": "163.50.0.0/16", "sblid": "SBL247800" }, { "cidr": "163.61.188.0/23", "sblid": "SBL697980" }, { "cidr": "163.61.216.0/24", "sblid": "SBL698607" }, { "cidr": "163.198.0.0/16", "sblid": "SBL458207" }, { "cidr": "163.250.0.0/16", "sblid": "SBL287443" }, { "cidr": "163.254.0.0/16", "sblid": "SBL242814" }, { "cidr": "164.6.0.0/16", "sblid": "SBL268270" }, { "cidr": "164.79.0.0/16", "sblid": "SBL287439" }, { "cidr": "164.88.0.0/16", "sblid": "SBL458132" }, { "cidr": "164.155.0.0/16", "sblid": "SBL457563" }, { "cidr": "164.215.103.0/24", "sblid": "SBL634681" }, { "cidr": "165.3.0.0/16", "sblid": "SBL457564" }, { "cidr": "165.102.0.0/16", "sblid": "SBL229889" }, { "cidr": "167.31.0.0/16", "sblid": "SBL697060" }, { "cidr": "167.74.0.0/18", "sblid": "SBL178647" }, { "cidr": "167.87.0.0/16", "sblid": "SBL701163" }, { "cidr": "167.148.201.0/24", "sblid": "SBL700504" }, { "cidr": "167.158.0.0/16", "sblid": "SBL325621" }, { "cidr": "167.185.0.0/16", "sblid": "SBL293152" }, { "cidr": "167.224.48.0/21", "sblid": "SBL502895" }, { "cidr": "167.249.200.0/22", "sblid": "SBL286077" }, { "cidr": "167.253.48.0/22", "sblid": "SBL699892" }, { "cidr": "168.0.212.0/22", "sblid": "SBL286078" }, { "cidr": "168.64.0.0/16", "sblid": "SBL287441" }, { "cidr": "168.80.0.0/15", "sblid": "SBL458208" }, { "cidr": "168.151.4.0/23", "sblid": "SBL430375" }, { "cidr": "168.151.21.0/24", "sblid": "SBL536567" }, { "cidr": "168.151.32.0/21", "sblid": "SBL477397" }, { "cidr": "168.151.44.0/22", "sblid": "SBL477399" }, { "cidr": "168.151.48.0/22", "sblid": "SBL477401" }, { "cidr": "168.151.52.0/23", "sblid": "SBL477400" }, { "cidr": "168.151.56.0/21", "sblid": "SBL477405" }, { "cidr": "168.151.64.0/22", "sblid": "SBL477404" }, { "cidr": "168.151.68.0/23", "sblid": "SBL477403" }, { "cidr": "168.151.72.0/21", "sblid": "SBL477406" }, { "cidr": "168.151.80.0/20", "sblid": "SBL477408" }, { "cidr": "168.151.96.0/19", "sblid": "SBL477409" }, { "cidr": "168.151.128.0/20", "sblid": "SBL477407" }, { "cidr": "168.151.145.0/24", "sblid": "SBL477412" }, { "cidr": "168.151.146.0/23", "sblid": "SBL477413" }, { "cidr": "168.151.148.0/22", "sblid": "SBL477410" }, { "cidr": "168.151.152.0/22", "sblid": "SBL477411" }, { "cidr": "168.151.157.0/24", "sblid": "SBL477416" }, { "cidr": "168.151.158.0/23", "sblid": "SBL477415" }, { "cidr": "168.151.160.0/20", "sblid": "SBL477417" }, { "cidr": "168.151.184.0/22", "sblid": "SBL477414" }, { "cidr": "168.151.192.0/20", "sblid": "SBL477388" }, { "cidr": "168.151.208.0/21", "sblid": "SBL477389" }, { "cidr": "168.151.216.0/22", "sblid": "SBL477390" }, { "cidr": "168.151.220.0/23", "sblid": "SBL477391" }, { "cidr": "168.151.224.0/22", "sblid": "SBL536565" }, { "cidr": "168.151.228.0/23", "sblid": "SBL536566" }, { "cidr": "168.151.248.0/22", "sblid": "SBL477393" }, { "cidr": "168.151.252.0/23", "sblid": "SBL536575" }, { "cidr": "168.181.52.0/22", "sblid": "SBL291135" }, { "cidr": "168.195.76.0/22", "sblid": "SBL379851" }, { "cidr": "168.196.236.0/22", "sblid": "SBL405273" }, { "cidr": "168.196.240.0/22", "sblid": "SBL424251" }, { "cidr": "168.198.0.0/16", "sblid": "SBL458174" }, { "cidr": "168.206.0.0/16", "sblid": "SBL458172" }, { "cidr": "168.227.140.0/22", "sblid": "SBL396809" }, { "cidr": "169.40.60.0/22", "sblid": "SBL700954" }, { "cidr": "169.129.0.0/16", "sblid": "SBL530031" }, { "cidr": "169.136.224.0/19", "sblid": "SBL530361" }, { "cidr": "170.67.0.0/16", "sblid": "SBL8148" }, { "cidr": "170.83.232.0/22", "sblid": "SBL396810" }, { "cidr": "170.113.0.0/16", "sblid": "SBL102573" }, { "cidr": "170.130.10.0/23", "sblid": "SBL696238" }, { "cidr": "170.130.43.0/24", "sblid": "SBL690003" }, { "cidr": "170.179.0.0/16", "sblid": "SBL221379" }, { "cidr": "170.247.220.0/22", "sblid": "SBL379853" }, { "cidr": "171.26.0.0/16", "sblid": "SBL268364" }, { "cidr": "172.94.0.0/17", "sblid": "SBL688689" }, { "cidr": "172.94.9.0/24", "sblid": "SBL692903" }, { "cidr": "172.111.128.0/17", "sblid": "SBL688605" }, { "cidr": "172.111.246.0/24", "sblid": "SBL700859" }, { "cidr": "172.247.38.0/24", "sblid": "SBL608973" }, { "cidr": "173.44.0.0/19", "sblid": "SBL682084" }, { "cidr": "173.239.214.0/24", "sblid": "SBL700625" }, { "cidr": "173.239.224.0/24", "sblid": "SBL699478" }, { "cidr": "173.244.55.0/24", "sblid": "SBL694455" }, { "cidr": "175.103.64.0/18", "sblid": "SBL221380" }, { "cidr": "176.65.132.0/24", "sblid": "SBL686258" }, { "cidr": "176.65.134.0/24", "sblid": "SBL689704" }, { "cidr": "176.65.139.0/24", "sblid": "SBL692426" }, { "cidr": "176.65.144.0/24", "sblid": "SBL701006" }, { "cidr": "176.65.148.0/22", "sblid": "SBL679272" }, { "cidr": "176.65.149.0/24", "sblid": "SBL676058" }, { "cidr": "176.98.187.0/24", "sblid": "SBL689997" }, { "cidr": "176.120.22.0/24", "sblid": "SBL692137" }, { "cidr": "176.126.192.0/23", "sblid": "SBL493684" }, { "cidr": "176.126.194.0/24", "sblid": "SBL493685" }, { "cidr": "176.223.116.0/23", "sblid": "SBL493686" }, { "cidr": "176.223.118.0/24", "sblid": "SBL493687" }, { "cidr": "176.223.188.0/24", "sblid": "SBL700881" }, { "cidr": "177.234.136.0/21", "sblid": "SBL291134" }, { "cidr": "178.16.52.0/22", "sblid": "SBL683901" }, { "cidr": "178.20.210.0/24", "sblid": "SBL697977" }, { "cidr": "179.43.175.0/24", "sblid": "SBL628730" }, { "cidr": "180.178.180.0/24", "sblid": "SBL700636" }, { "cidr": "180.178.191.0/24", "sblid": "SBL700965" }, { "cidr": "180.178.192.0/18", "sblid": "SBL240529" }, { "cidr": "180.222.32.0/19", "sblid": "SBL132914" }, { "cidr": "180.235.124.0/22", "sblid": "SBL304782" }, { "cidr": "181.177.64.0/18", "sblid": "SBL214239" }, { "cidr": "181.214.147.0/24", "sblid": "SBL693543" }, { "cidr": "181.232.172.0/23", "sblid": "SBL691431" }, { "cidr": "182.237.0.0/22", "sblid": "SBL692456" }, { "cidr": "185.7.214.0/24", "sblid": "SBL638393" }, { "cidr": "185.7.215.0/24", "sblid": "SBL618817" }, { "cidr": "185.11.61.0/24", "sblid": "SBL690074" }, { "cidr": "185.14.192.0/24", "sblid": "SBL394686" }, { "cidr": "185.19.40.0/24", "sblid": "SBL694572" }, { "cidr": "185.30.160.0/23", "sblid": "SBL677547" }, { "cidr": "185.30.168.0/22", "sblid": "SBL448551" }, { "cidr": "185.34.147.0/24", "sblid": "SBL699733" }, { "cidr": "185.36.80.0/24", "sblid": "SBL619176" }, { "cidr": "185.36.81.0/24", "sblid": "SBL641912" }, { "cidr": "185.36.82.0/23", "sblid": "SBL619177" }, { "cidr": "185.37.195.0/24", "sblid": "SBL682242" }, { "cidr": "185.42.164.0/24", "sblid": "SBL679454" }, { "cidr": "185.56.83.0/24", "sblid": "SBL594400" }, { "cidr": "185.64.23.0/24", "sblid": "SBL492825" }, { "cidr": "185.66.220.0/22", "sblid": "SBL701228" }, { "cidr": "185.68.152.0/22", "sblid": "SBL687109" }, { "cidr": "185.81.68.0/24", "sblid": "SBL690075" }, { "cidr": "185.93.89.0/24", "sblid": "SBL678921" }, { "cidr": "185.100.120.0/22", "sblid": "SBL698132" }, { "cidr": "185.110.0.0/22", "sblid": "SBL461185" }, { "cidr": "185.116.172.0/23", "sblid": "SBL310726" }, { "cidr": "185.116.175.0/24", "sblid": "SBL310727" }, { "cidr": "185.120.8.0/22", "sblid": "SBL493891" }, { "cidr": "185.121.188.0/22", "sblid": "SBL701225" }, { "cidr": "185.122.128.0/22", "sblid": "SBL310728" }, { "cidr": "185.127.44.0/22", "sblid": "SBL461184" }, { "cidr": "185.127.56.0/22", "sblid": "SBL310729" }, { "cidr": "185.127.68.0/22", "sblid": "SBL300243" }, { "cidr": "185.127.76.0/22", "sblid": "SBL300242" }, { "cidr": "185.129.8.0/22", "sblid": "SBL310730" }, { "cidr": "185.129.208.0/22", "sblid": "SBL448437" }, { "cidr": "185.130.36.0/22", "sblid": "SBL310731" }, { "cidr": "185.132.8.0/22", "sblid": "SBL461193" }, { "cidr": "185.132.53.0/24", "sblid": "SBL692133" }, { "cidr": "185.134.48.0/22", "sblid": "SBL300238" }, { "cidr": "185.137.98.0/24", "sblid": "SBL627582" }, { "cidr": "185.139.96.0/22", "sblid": "SBL701226" }, { "cidr": "185.144.180.0/22", "sblid": "SBL463001" }, { "cidr": "185.148.240.0/22", "sblid": "SBL688519" }, { "cidr": "185.152.192.0/22", "sblid": "SBL701227" }, { "cidr": "185.161.148.0/22", "sblid": "SBL463010" }, { "cidr": "185.165.78.0/24", "sblid": "SBL700856" }, { "cidr": "185.166.92.0/24", "sblid": "SBL697030" }, { "cidr": "185.169.4.0/24", "sblid": "SBL642216" }, { "cidr": "185.189.73.0/24", "sblid": "SBL618811" }, { "cidr": "185.192.36.0/22", "sblid": "SBL412029" }, { "cidr": "185.192.100.0/23", "sblid": "SBL693218" }, { "cidr": "185.192.103.0/24", "sblid": "SBL700275" }, { "cidr": "185.197.182.0/24", "sblid": "SBL700882" }, { "cidr": "185.212.240.0/22", "sblid": "SBL635928" }, { "cidr": "185.215.132.0/22", "sblid": "SBL448554" }, { "cidr": "185.215.247.0/24", "sblid": "SBL680980" }, { "cidr": "185.218.16.0/24", "sblid": "SBL696770" }, { "cidr": "185.230.14.0/24", "sblid": "SBL681783" }, { "cidr": "185.232.45.0/24", "sblid": "SBL618810" }, { "cidr": "185.235.167.0/24", "sblid": "SBL700883" }, { "cidr": "185.237.104.0/24", "sblid": "SBL675590" }, { "cidr": "185.238.176.0/22", "sblid": "SBL463012" }, { "cidr": "185.239.44.0/22", "sblid": "SBL641968" }, { "cidr": "185.239.84.0/22", "sblid": "SBL690071" }, { "cidr": "185.241.208.0/24", "sblid": "SBL683002" }, { "cidr": "185.241.211.0/24", "sblid": "SBL696402" }, { "cidr": "185.242.3.0/24", "sblid": "SBL692424" }, { "cidr": "185.243.96.0/24", "sblid": "SBL691553" }, { "cidr": "185.244.249.0/24", "sblid": "SBL619773" }, { "cidr": "185.245.62.0/23", "sblid": "SBL699998" }, { "cidr": "185.255.20.0/22", "sblid": "SBL698770" }, { "cidr": "185.255.192.0/22", "sblid": "SBL424022" }, { "cidr": "186.65.112.0/20", "sblid": "SBL264087" }, { "cidr": "186.179.0.0/18", "sblid": "SBL264520" }, { "cidr": "187.19.64.0/20", "sblid": "SBL544023" }, { "cidr": "188.124.50.0/24", "sblid": "SBL693776" }, { "cidr": "188.172.160.0/20", "sblid": "SBL308891" }, { "cidr": "188.208.48.0/22", "sblid": "SBL461202" }, { "cidr": "188.208.52.0/22", "sblid": "SBL493690" }, { "cidr": "188.213.23.0/24", "sblid": "SBL493895" }, { "cidr": "188.213.206.0/23", "sblid": "SBL493695" }, { "cidr": "188.213.214.0/23", "sblid": "SBL493696" }, { "cidr": "188.213.248.0/22", "sblid": "SBL461203" }, { "cidr": "188.213.252.0/22", "sblid": "SBL461204" }, { "cidr": "188.214.140.0/24", "sblid": "SBL493896" }, { "cidr": "188.214.155.0/24", "sblid": "SBL493897" }, { "cidr": "188.214.193.0/24", "sblid": "SBL493898" }, { "cidr": "188.215.72.0/23", "sblid": "SBL699833" }, { "cidr": "188.240.14.0/24", "sblid": "SBL688281" }, { "cidr": "188.241.177.0/24", "sblid": "SBL655144" }, { "cidr": "188.247.230.0/24", "sblid": "SBL122292" }, { "cidr": "190.168.128.0/18", "sblid": "SBL543827" }, { "cidr": "190.168.192.0/18", "sblid": "SBL544039" }, { "cidr": "190.185.108.0/22", "sblid": "SBL424254" }, { "cidr": "190.196.253.0/24", "sblid": "SBL699954" }, { "cidr": "191.101.31.0/24", "sblid": "SBL692717" }, { "cidr": "192.5.56.0/24", "sblid": "SBL698157" }, { "cidr": "192.5.103.0/24", "sblid": "SBL212979" }, { "cidr": "192.34.90.0/24", "sblid": "SBL698156" }, { "cidr": "192.35.52.0/23", "sblid": "SBL636031" }, { "cidr": "192.35.54.0/24", "sblid": "SBL636032" }, { "cidr": "192.40.29.0/24", "sblid": "SBL210095" }, { "cidr": "192.42.146.0/24", "sblid": "SBL698134" }, { "cidr": "192.54.110.0/24", "sblid": "SBL221778" }, { "cidr": "192.65.202.0/24", "sblid": "SBL698158" }, { "cidr": "192.73.17.0/24", "sblid": "SBL698135" }, { "cidr": "192.80.44.0/24", "sblid": "SBL676712" }, { "cidr": "192.88.104.0/24", "sblid": "SBL649953" }, { "cidr": "192.88.117.0/24", "sblid": "SBL649971" }, { "cidr": "192.88.118.0/24", "sblid": "SBL648563" }, { "cidr": "192.88.120.0/24", "sblid": "SBL649955" }, { "cidr": "192.88.122.0/24", "sblid": "SBL649956" }, { "cidr": "192.88.128.0/24", "sblid": "SBL648564" }, { "cidr": "192.88.129.0/24", "sblid": "SBL649957" }, { "cidr": "192.88.130.0/24", "sblid": "SBL649958" }, { "cidr": "192.88.131.0/24", "sblid": "SBL649959" }, { "cidr": "192.88.133.0/24", "sblid": "SBL649960" }, { "cidr": "192.94.211.0/24", "sblid": "SBL682308" }, { "cidr": "192.94.240.0/24", "sblid": "SBL675008" }, { "cidr": "192.96.87.0/24", "sblid": "SBL650001" }, { "cidr": "192.96.146.0/24", "sblid": "SBL461490" }, { "cidr": "192.100.88.0/24", "sblid": "SBL96642" }, { "cidr": "192.101.44.0/24", "sblid": "SBL210168" }, { "cidr": "192.101.181.0/24", "sblid": "SBL210187" }, { "cidr": "192.101.187.0/24", "sblid": "SBL96646" }, { "cidr": "192.101.208.0/20", "sblid": "SBL521793" }, { "cidr": "192.101.224.0/20", "sblid": "SBL521792" }, { "cidr": "192.101.240.0/21", "sblid": "SBL97209" }, { "cidr": "192.101.248.0/23", "sblid": "SBL97208" }, { "cidr": "192.104.73.0/24", "sblid": "SBL700026" }, { "cidr": "192.108.0.0/24", "sblid": "SBL700020" }, { "cidr": "192.109.138.0/24", "sblid": "SBL682631" }, { "cidr": "192.109.200.0/24", "sblid": "SBL692428" }, { "cidr": "192.111.228.0/24", "sblid": "SBL676713" }, { "cidr": "192.119.167.0/24", "sblid": "SBL683468" }, { "cidr": "192.119.173.0/24", "sblid": "SBL683469" }, { "cidr": "192.124.123.0/24", "sblid": "SBL693940" }, { "cidr": "192.132.100.0/24", "sblid": "SBL613557" }, { "cidr": "192.133.3.0/24", "sblid": "SBL221771" }, { "cidr": "192.139.74.0/24", "sblid": "SBL676714" }, { "cidr": "192.147.254.0/24", "sblid": "SBL676715" }, { "cidr": "192.150.239.0/24", "sblid": "SBL676716" }, { "cidr": "192.152.194.0/24", "sblid": "SBL221768" }, { "cidr": "192.153.55.0/24", "sblid": "SBL676717" }, { "cidr": "192.154.11.0/24", "sblid": "SBL226063" }, { "cidr": "192.159.99.0/24", "sblid": "SBL682997" }, { "cidr": "192.160.44.0/24", "sblid": "SBL9493" }, { "cidr": "192.162.199.0/24", "sblid": "SBL694563" }, { "cidr": "192.190.97.0/24", "sblid": "SBL223556" }, { "cidr": "192.195.150.0/24", "sblid": "SBL223555" }, { "cidr": "192.195.187.0/24", "sblid": "SBL676719" }, { "cidr": "192.203.188.0/24", "sblid": "SBL676720" }, { "cidr": "192.203.252.0/24", "sblid": "SBL223554" }, { "cidr": "192.206.114.0/24", "sblid": "SBL226064" }, { "cidr": "192.207.169.0/24", "sblid": "SBL698154" }, { "cidr": "192.226.16.0/20", "sblid": "SBL245072" }, { "cidr": "192.229.32.0/19", "sblid": "SBL106075" }, { "cidr": "192.231.66.0/24", "sblid": "SBL221765" }, { "cidr": "192.231.100.0/24", "sblid": "SBL521574" }, { "cidr": "192.231.165.0/24", "sblid": "SBL698155" }, { "cidr": "192.234.55.0/24", "sblid": "SBL698133" }, { "cidr": "192.234.156.0/24", "sblid": "SBL521493" }, { "cidr": "192.234.189.0/24", "sblid": "SBL221779" }, { "cidr": "192.234.220.0/24", "sblid": "SBL693938" }, { "cidr": "192.245.101.0/24", "sblid": "SBL210097" }, { "cidr": "192.245.188.0/24", "sblid": "SBL521494" }, { "cidr": "192.251.231.0/24", "sblid": "SBL419281" }, { "cidr": "192.252.16.0/20", "sblid": "SBL502925" }, { "cidr": "192.252.176.0/20", "sblid": "SBL655316" }, { "cidr": "192.253.240.0/20", "sblid": "SBL688701" }, { "cidr": "192.253.248.0/24", "sblid": "SBL692904" }, { "cidr": "192.253.254.0/24", "sblid": "SBL700860" }, { "cidr": "193.3.164.0/24", "sblid": "SBL618824" }, { "cidr": "193.24.123.0/24", "sblid": "SBL676666" }, { "cidr": "193.26.115.0/24", "sblid": "SBL687501" }, { "cidr": "193.30.144.0/20", "sblid": "SBL618910" }, { "cidr": "193.30.241.0/24", "sblid": "SBL694568" }, { "cidr": "193.32.66.0/23", "sblid": "SBL493700" }, { "cidr": "193.32.162.0/24", "sblid": "SBL636059" }, { "cidr": "193.46.255.0/24", "sblid": "SBL682862" }, { "cidr": "193.139.0.0/16", "sblid": "SBL268277" }, { "cidr": "193.142.146.0/23", "sblid": "SBL648581" }, { "cidr": "193.143.1.0/24", "sblid": "SBL634458" }, { "cidr": "193.178.158.0/24", "sblid": "SBL699557" }, { "cidr": "193.202.82.0/23", "sblid": "SBL687479" }, { "cidr": "193.226.76.0/24", "sblid": "SBL690001" }, { "cidr": "193.233.200.0/24", "sblid": "SBL619587" }, { "cidr": "193.233.248.0/22", "sblid": "SBL686883" }, { "cidr": "193.233.255.0/24", "sblid": "SBL625301" }, { "cidr": "193.239.154.0/23", "sblid": "SBL520298" }, { "cidr": "193.242.153.0/24", "sblid": "SBL689988" }, { "cidr": "193.243.0.0/17", "sblid": "SBL241018" }, { "cidr": "194.0.234.0/24", "sblid": "SBL654211" }, { "cidr": "194.11.246.0/24", "sblid": "SBL671713" }, { "cidr": "194.26.29.0/24", "sblid": "SBL689989" }, { "cidr": "194.26.69.0/24", "sblid": "SBL689990" }, { "cidr": "194.26.192.0/24", "sblid": "SBL687515" }, { "cidr": "194.38.20.0/22", "sblid": "SBL691383" }, { "cidr": "194.38.21.0/24", "sblid": "SBL690096" }, { "cidr": "194.38.22.0/24", "sblid": "SBL691355" }, { "cidr": "194.41.60.0/23", "sblid": "SBL493702" }, { "cidr": "194.62.244.0/22", "sblid": "SBL682240" }, { "cidr": "194.85.250.0/24", "sblid": "SBL689982" }, { "cidr": "194.102.227.0/24", "sblid": "SBL690000" }, { "cidr": "194.116.236.0/24", "sblid": "SBL701048" }, { "cidr": "194.180.64.0/20", "sblid": "SBL679673" }, { "cidr": "195.24.237.0/24", "sblid": "SBL694574" }, { "cidr": "195.96.32.0/19", "sblid": "SBL679674" }, { "cidr": "195.133.16.0/24", "sblid": "SBL689981" }, { "cidr": "195.162.249.0/24", "sblid": "SBL700955" }, { "cidr": "195.162.250.0/23", "sblid": "SBL700956" }, { "cidr": "195.162.252.0/24", "sblid": "SBL700957" }, { "cidr": "195.177.92.0/24", "sblid": "SBL672494" }, { "cidr": "195.178.110.0/24", "sblid": "SBL677468" }, { "cidr": "195.178.148.0/23", "sblid": "SBL688920" }, { "cidr": "195.181.224.0/20", "sblid": "SBL594334" }, { "cidr": "196.10.61.0/24", "sblid": "SBL530026" }, { "cidr": "196.10.62.0/23", "sblid": "SBL530030" }, { "cidr": "196.10.64.0/19", "sblid": "SBL458171" }, { "cidr": "196.15.64.0/18", "sblid": "SBL458198" }, { "cidr": "196.16.0.0/14", "sblid": "SBL364590" }, { "cidr": "196.49.11.0/24", "sblid": "SBL675329" }, { "cidr": "196.216.1.0/24", "sblid": "SBL698159" }, { "cidr": "196.223.43.0/24", "sblid": "SBL675328" }, { "cidr": "196.251.64.0/18", "sblid": "SBL678968" }, { "cidr": "196.251.65.0/24", "sblid": "SBL700367" }, { "cidr": "196.251.66.0/23", "sblid": "SBL675237" }, { "cidr": "196.251.69.0/24", "sblid": "SBL675241" }, { "cidr": "196.251.80.0/23", "sblid": "SBL675244" }, { "cidr": "196.251.85.0/24", "sblid": "SBL675254" }, { "cidr": "196.251.92.0/24", "sblid": "SBL699923" }, { "cidr": "196.251.92.0/22", "sblid": "SBL675251" }, { "cidr": "196.251.96.0/24", "sblid": "SBL675252" }, { "cidr": "196.251.98.0/23", "sblid": "SBL675253" }, { "cidr": "196.251.100.0/24", "sblid": "SBL699724" }, { "cidr": "196.251.102.0/24", "sblid": "SBL700258" }, { "cidr": "196.251.107.0/24", "sblid": "SBL689238" }, { "cidr": "196.251.112.0/22", "sblid": "SBL675238" }, { "cidr": "196.251.116.0/23", "sblid": "SBL675239" }, { "cidr": "196.251.118.0/24", "sblid": "SBL675240" }, { "cidr": "196.251.121.0/24", "sblid": "SBL699726" }, { "cidr": "196.251.122.0/24", "sblid": "SBL699622" }, { "cidr": "197.11.156.0/24", "sblid": "SBL696992" }, { "cidr": "197.231.248.0/22", "sblid": "SBL698608" }, { "cidr": "197.234.221.0/24", "sblid": "SBL430939" }, { "cidr": "198.13.64.0/21", "sblid": "SBL679727" }, { "cidr": "198.13.72.0/23", "sblid": "SBL679728" }, { "cidr": "198.17.78.0/24", "sblid": "SBL693937" }, { "cidr": "198.17.197.0/24", "sblid": "SBL676721" }, { "cidr": "198.20.16.0/20", "sblid": "SBL107773" }, { "cidr": "198.37.0.0/22", "sblid": "SBL624890" }, { "cidr": "198.41.4.0/22", "sblid": "SBL698164" }, { "cidr": "198.45.32.0/20", "sblid": "SBL110170" }, { "cidr": "198.45.64.0/19", "sblid": "SBL177843" }, { "cidr": "198.46.0.0/21", "sblid": "SBL693936" }, { "cidr": "198.46.8.0/23", "sblid": "SBL693935" }, { "cidr": "198.51.77.0/24", "sblid": "SBL685478" }, { "cidr": "198.51.78.0/23", "sblid": "SBL685479" }, { "cidr": "198.51.80.0/23", "sblid": "SBL685480" }, { "cidr": "198.51.161.0/24", "sblid": "SBL688014" }, { "cidr": "198.54.232.0/24", "sblid": "SBL458233" }, { "cidr": "198.56.0.0/21", "sblid": "SBL698138" }, { "cidr": "198.56.64.0/18", "sblid": "SBL178648" }, { "cidr": "198.57.64.0/20", "sblid": "SBL101250" }, { "cidr": "198.62.0.0/21", "sblid": "SBL698430" }, { "cidr": "198.62.16.0/20", "sblid": "SBL641798" }, { "cidr": "198.62.70.0/24", "sblid": "SBL210101" }, { "cidr": "198.62.76.0/24", "sblid": "SBL210161" }, { "cidr": "198.62.119.0/24", "sblid": "SBL698139" }, { "cidr": "198.96.160.0/24", "sblid": "SBL698140" }, { "cidr": "198.96.224.0/20", "sblid": "SBL110171" }, { "cidr": "198.97.8.0/22", "sblid": "SBL693934" }, { "cidr": "198.97.12.0/24", "sblid": "SBL693933" }, { "cidr": "198.99.106.0/24", "sblid": "SBL698141" }, { "cidr": "198.99.178.0/24", "sblid": "SBL698143" }, { "cidr": "198.99.245.0/24", "sblid": "SBL96862" }, { "cidr": "198.102.222.0/24", "sblid": "SBL221777" }, { "cidr": "198.133.88.0/22", "sblid": "SBL693932" }, { "cidr": "198.133.120.0/24", "sblid": "SBL522183" }, { "cidr": "198.134.139.0/24", "sblid": "SBL693931" }, { "cidr": "198.135.205.0/24", "sblid": "SBL700027" }, { "cidr": "198.135.237.0/24", "sblid": "SBL693930" }, { "cidr": "198.136.189.0/24", "sblid": "SBL700022" }, { "cidr": "198.137.160.0/24", "sblid": "SBL693929" }, { "cidr": "198.140.157.0/24", "sblid": "SBL676722" }, { "cidr": "198.148.212.0/24", "sblid": "SBL221776" }, { "cidr": "198.151.16.0/20", "sblid": "SBL244694" }, { "cidr": "198.151.138.0/24", "sblid": "SBL96863" }, { "cidr": "198.151.152.0/22", "sblid": "SBL23969" }, { "cidr": "198.153.0.0/21", "sblid": "SBL693928" }, { "cidr": "198.153.32.0/20", "sblid": "SBL503548" }, { "cidr": "198.160.205.0/24", "sblid": "SBL221774" }, { "cidr": "198.160.212.0/22", "sblid": "SBL698160" }, { "cidr": "198.160.216.0/24", "sblid": "SBL698161" }, { "cidr": "198.160.231.0/24", "sblid": "SBL331917" }, { "cidr": "198.160.232.0/22", "sblid": "SBL698910" }, { "cidr": "198.160.236.0/24", "sblid": "SBL698911" }, { "cidr": "198.169.201.0/24", "sblid": "SBL212980" }, { "cidr": "198.177.175.0/24", "sblid": "SBL210085" }, { "cidr": "198.177.176.0/22", "sblid": "SBL210086" }, { "cidr": "198.177.180.0/24", "sblid": "SBL210087" }, { "cidr": "198.177.214.0/24", "sblid": "SBL212981" }, { "cidr": "198.177.216.0/24", "sblid": "SBL676723" }, { "cidr": "198.178.193.0/24", "sblid": "SBL700028" }, { "cidr": "198.179.22.0/24", "sblid": "SBL217199" }, { "cidr": "198.180.189.0/24", "sblid": "SBL689235" }, { "cidr": "198.180.196.0/24", "sblid": "SBL698162" }, { "cidr": "198.181.0.0/22", "sblid": "SBL693927" }, { "cidr": "198.182.246.0/24", "sblid": "SBL693926" }, { "cidr": "198.183.32.0/19", "sblid": "SBL96708" }, { "cidr": "198.183.238.0/24", "sblid": "SBL689236" }, { "cidr": "198.184.193.0/24", "sblid": "SBL212982" }, { "cidr": "198.186.25.0/24", "sblid": "SBL23976" }, { "cidr": "198.187.192.0/24", "sblid": "SBL223552" }, { "cidr": "198.187.207.0/24", "sblid": "SBL676724" }, { "cidr": "198.187.208.0/23", "sblid": "SBL676725" }, { "cidr": "198.187.210.0/24", "sblid": "SBL676726" }, { "cidr": "198.190.173.0/24", "sblid": "SBL212764" }, { "cidr": "198.193.0.0/16", "sblid": "SBL697049" }, { "cidr": "198.195.0.0/16", "sblid": "SBL697050" }, { "cidr": "198.195.238.0/23", "sblid": "SBL697282" }, { "cidr": "198.196.0.0/16", "sblid": "SBL697053" }, { "cidr": "198.198.0.0/16", "sblid": "SBL679669" }, { "cidr": "198.200.0.0/21", "sblid": "SBL462737" }, { "cidr": "198.200.8.0/23", "sblid": "SBL462736" }, { "cidr": "198.202.223.0/24", "sblid": "SBL689237" }, { "cidr": "198.202.237.0/24", "sblid": "SBL217198" }, { "cidr": "198.204.0.0/21", "sblid": "SBL8179" }, { "cidr": "198.206.140.0/24", "sblid": "SBL301221" }, { "cidr": "198.206.152.0/24", "sblid": "SBL701041" }, { "cidr": "198.212.132.0/24", "sblid": "SBL223551" }, { "cidr": "198.235.160.0/20", "sblid": "SBL641799" }, { "cidr": "198.240.64.0/18", "sblid": "SBL264086" }, { "cidr": "198.241.64.0/18", "sblid": "SBL96706" }, { "cidr": "198.244.32.0/21", "sblid": "SBL676727" }, { "cidr": "198.244.40.0/22", "sblid": "SBL676728" }, { "cidr": "198.244.44.0/23", "sblid": "SBL676729" }, { "cidr": "198.244.46.0/24", "sblid": "SBL676730" }, { "cidr": "198.246.162.0/24", "sblid": "SBL462727" }, { "cidr": "198.252.32.0/19", "sblid": "SBL187517" }, { "cidr": "198.252.174.0/24", "sblid": "SBL676731" }, { "cidr": "199.5.16.0/21", "sblid": "SBL698146" }, { "cidr": "199.5.24.0/23", "sblid": "SBL698148" }, { "cidr": "199.5.135.0/24", "sblid": "SBL698145" }, { "cidr": "199.5.152.0/23", "sblid": "SBL96745" }, { "cidr": "199.5.194.0/24", "sblid": "SBL521558" }, { "cidr": "199.5.229.0/24", "sblid": "SBL221780" }, { "cidr": "199.26.137.0/24", "sblid": "SBL212765" }, { "cidr": "199.26.207.0/24", "sblid": "SBL221772" }, { "cidr": "199.26.251.0/24", "sblid": "SBL221782" }, { "cidr": "199.33.146.0/24", "sblid": "SBL521991" }, { "cidr": "199.33.222.0/24", "sblid": "SBL221781" }, { "cidr": "199.34.128.0/18", "sblid": "SBL96704" }, { "cidr": "199.38.0.0/21", "sblid": "SBL525955" }, { "cidr": "199.38.252.0/22", "sblid": "SBL693106" }, { "cidr": "199.59.8.0/21", "sblid": "SBL618473" }, { "cidr": "199.67.8.0/21", "sblid": "SBL693921" }, { "cidr": "199.67.96.0/19", "sblid": "SBL698130" }, { "cidr": "199.71.192.0/20", "sblid": "SBL147763" }, { "cidr": "199.73.64.0/20", "sblid": "SBL502551" }, { "cidr": "199.84.16.0/20", "sblid": "SBL503515" }, { "cidr": "199.84.55.0/24", "sblid": "SBL210094" }, { "cidr": "199.84.56.0/22", "sblid": "SBL210092" }, { "cidr": "199.84.60.0/24", "sblid": "SBL210093" }, { "cidr": "199.84.64.0/19", "sblid": "SBL96702" }, { "cidr": "199.84.216.0/21", "sblid": "SBL698149" }, { "cidr": "199.84.224.0/21", "sblid": "SBL698150" }, { "cidr": "199.88.251.0/24", "sblid": "SBL520065" }, { "cidr": "199.89.16.0/20", "sblid": "SBL156916" }, { "cidr": "199.89.198.0/24", "sblid": "SBL212766" }, { "cidr": "199.103.64.0/22", "sblid": "SBL647171" }, { "cidr": "199.106.8.0/21", "sblid": "SBL642241" }, { "cidr": "199.107.96.0/22", "sblid": "SBL635119" }, { "cidr": "199.107.152.0/21", "sblid": "SBL672877" }, { "cidr": "199.108.212.0/22", "sblid": "SBL624891" }, { "cidr": "199.108.236.0/22", "sblid": "SBL624892" }, { "cidr": "199.120.12.0/22", "sblid": "SBL698144" }, { "cidr": "199.120.160.0/24", "sblid": "SBL676732" }, { "cidr": "199.120.163.0/24", "sblid": "SBL6658" }, { "cidr": "199.164.242.0/24", "sblid": "SBL676735" }, { "cidr": "199.165.32.0/19", "sblid": "SBL97023" }, { "cidr": "199.165.237.0/24", "sblid": "SBL526140" }, { "cidr": "199.165.238.0/24", "sblid": "SBL526141" }, { "cidr": "199.166.200.0/22", "sblid": "SBL6026" }, { "cidr": "199.166.214.0/23", "sblid": "SBL521507" }, { "cidr": "199.175.142.0/23", "sblid": "SBL693919" }, { "cidr": "199.175.144.0/21", "sblid": "SBL693918" }, { "cidr": "199.175.152.0/22", "sblid": "SBL693920" }, { "cidr": "199.175.156.0/24", "sblid": "SBL693917" }, { "cidr": "199.178.64.0/19", "sblid": "SBL623099" }, { "cidr": "199.178.144.0/20", "sblid": "SBL635120" }, { "cidr": "199.178.160.0/21", "sblid": "SBL642242" }, { "cidr": "199.178.168.0/23", "sblid": "SBL642243" }, { "cidr": "199.180.8.0/22", "sblid": "SBL693916" }, { "cidr": "199.180.12.0/23", "sblid": "SBL693914" }, { "cidr": "199.180.14.0/24", "sblid": "SBL693915" }, { "cidr": "199.184.0.0/21", "sblid": "SBL629517" }, { "cidr": "199.184.8.0/22", "sblid": "SBL629518" }, { "cidr": "199.184.12.0/23", "sblid": "SBL629519" }, { "cidr": "199.184.82.0/24", "sblid": "SBL210159" }, { "cidr": "199.184.223.0/24", "sblid": "SBL522828" }, { "cidr": "199.184.248.0/24", "sblid": "SBL700029" }, { "cidr": "199.185.144.0/20", "sblid": "SBL503521" }, { "cidr": "199.186.26.0/23", "sblid": "SBL673042" }, { "cidr": "199.187.16.0/21", "sblid": "SBL578949" }, { "cidr": "199.187.24.0/22", "sblid": "SBL578950" }, { "cidr": "199.187.32.0/20", "sblid": "SBL668423" }, { "cidr": "199.187.48.0/21", "sblid": "SBL668424" }, { "cidr": "199.196.192.0/19", "sblid": "SBL106606" }, { "cidr": "199.198.160.0/20", "sblid": "SBL96701" }, { "cidr": "199.198.176.0/21", "sblid": "SBL109341" }, { "cidr": "199.198.184.0/23", "sblid": "SBL109342" }, { "cidr": "199.198.188.0/22", "sblid": "SBL109343" }, { "cidr": "199.201.238.0/24", "sblid": "SBL676736" }, { "cidr": "199.201.239.0/24", "sblid": "SBL676737" }, { "cidr": "199.223.0.0/20", "sblid": "SBL180441" }, { "cidr": "199.230.64.0/19", "sblid": "SBL97024" }, { "cidr": "199.231.8.0/21", "sblid": "SBL533523" }, { "cidr": "199.233.85.0/24", "sblid": "SBL212984" }, { "cidr": "199.233.96.0/24", "sblid": "SBL210099" }, { "cidr": "199.241.0.0/21", "sblid": "SBL521778" }, { "cidr": "199.245.138.0/24", "sblid": "SBL9923" }, { "cidr": "199.246.215.0/24", "sblid": "SBL103499" }, { "cidr": "199.248.32.0/20", "sblid": "SBL693912" }, { "cidr": "199.248.48.0/21", "sblid": "SBL693910" }, { "cidr": "199.248.56.0/22", "sblid": "SBL693913" }, { "cidr": "199.248.60.0/23", "sblid": "SBL693911" }, { "cidr": "199.249.64.0/19", "sblid": "SBL179270" }, { "cidr": "199.253.32.0/20", "sblid": "SBL245070" }, { "cidr": "199.253.48.0/21", "sblid": "SBL245071" }, { "cidr": "199.253.224.0/20", "sblid": "SBL180442" }, { "cidr": "199.254.32.0/20", "sblid": "SBL156983" }, { "cidr": "199.254.190.0/24", "sblid": "SBL676738" }, { "cidr": "200.0.60.0/23", "sblid": "SBL291133" }, { "cidr": "200.1.0.0/22", "sblid": "SBL689627" }, { "cidr": "200.1.4.0/23", "sblid": "SBL689628" }, { "cidr": "200.13.64.0/20", "sblid": "SBL544031" }, { "cidr": "200.22.0.0/16", "sblid": "SBL84896" }, { "cidr": "200.23.137.0/24", "sblid": "SBL692906" }, { "cidr": "200.23.165.0/24", "sblid": "SBL691436" }, { "cidr": "200.33.170.0/24", "sblid": "SBL692907" }, { "cidr": "200.33.187.0/24", "sblid": "SBL693108" }, { "cidr": "200.34.30.0/23", "sblid": "SBL692908" }, { "cidr": "200.34.135.0/24", "sblid": "SBL692909" }, { "cidr": "200.34.156.0/24", "sblid": "SBL692910" }, { "cidr": "200.71.124.0/22", "sblid": "SBL237882" }, { "cidr": "200.189.44.0/22", "sblid": "SBL291132" }, { "cidr": "201.148.168.0/22", "sblid": "SBL247631" }, { "cidr": "202.12.101.0/24", "sblid": "SBL642244" }, { "cidr": "202.27.100.0/22", "sblid": "SBL271129" }, { "cidr": "202.40.32.0/19", "sblid": "SBL222855" }, { "cidr": "202.40.64.0/18", "sblid": "SBL221383" }, { "cidr": "202.46.96.0/20", "sblid": "SBL655235" }, { "cidr": "202.52.38.0/24", "sblid": "SBL213943" }, { "cidr": "202.59.234.0/23", "sblid": "SBL213944" }, { "cidr": "202.61.128.0/18", "sblid": "SBL669380" }, { "cidr": "202.61.141.0/24", "sblid": "SBL648580" }, { "cidr": "202.69.136.0/21", "sblid": "SBL695357" }, { "cidr": "202.78.164.0/24", "sblid": "SBL694379" }, { "cidr": "202.79.173.0/24", "sblid": "SBL613433" }, { "cidr": "202.95.7.0/24", "sblid": "SBL677364" }, { "cidr": "202.95.8.0/21", "sblid": "SBL664724" }, { "cidr": "202.122.64.0/19", "sblid": "SBL677425" }, { "cidr": "202.131.208.0/20", "sblid": "SBL641025" }, { "cidr": "202.148.32.0/20", "sblid": "SBL264045" }, { "cidr": "202.152.192.0/20", "sblid": "SBL641026" }, { "cidr": "202.159.80.0/20", "sblid": "SBL643375" }, { "cidr": "202.168.80.0/22", "sblid": "SBL689689" }, { "cidr": "202.170.75.0/24", "sblid": "SBL700534" }, { "cidr": "202.183.0.0/19", "sblid": "SBL221385" }, { "cidr": "202.189.80.0/20", "sblid": "SBL270956" }, { "cidr": "203.9.0.0/19", "sblid": "SBL221390" }, { "cidr": "203.26.150.0/24", "sblid": "SBL693520" }, { "cidr": "203.91.73.0/24", "sblid": "SBL654190" }, { "cidr": "203.128.0.0/23", "sblid": "SBL694815" }, { "cidr": "203.132.96.0/19", "sblid": "SBL682232" }, { "cidr": "203.159.90.0/24", "sblid": "SBL687516" }, { "cidr": "203.160.52.0/22", "sblid": "SBL677747" }, { "cidr": "203.171.224.0/20", "sblid": "SBL675010" }, { "cidr": "203.188.171.0/24", "sblid": "SBL696249" }, { "cidr": "203.189.234.0/23", "sblid": "SBL693100" }, { "cidr": "203.191.64.0/18", "sblid": "SBL258585" }, { "cidr": "203.195.0.0/18", "sblid": "SBL410856" }, { "cidr": "203.202.232.0/24", "sblid": "SBL701051" }, { "cidr": "204.14.80.0/22", "sblid": "SBL492818" }, { "cidr": "204.19.38.0/23", "sblid": "SBL210079" }, { "cidr": "204.27.155.0/24", "sblid": "SBL521496" }, { "cidr": "204.27.202.0/24", "sblid": "SBL693909" }, { "cidr": "204.27.218.0/24", "sblid": "SBL693908" }, { "cidr": "204.29.212.0/24", "sblid": "SBL676739" }, { "cidr": "204.29.220.0/22", "sblid": "SBL700023" }, { "cidr": "204.29.224.0/24", "sblid": "SBL700024" }, { "cidr": "204.44.32.0/20", "sblid": "SBL104258" }, { "cidr": "204.44.208.0/20", "sblid": "SBL503530" }, { "cidr": "204.44.224.0/20", "sblid": "SBL110044" }, { "cidr": "204.52.184.0/24", "sblid": "SBL521497" }, { "cidr": "204.52.255.0/24", "sblid": "SBL13483" }, { "cidr": "204.56.16.0/20", "sblid": "SBL693907" }, { "cidr": "204.58.188.0/22", "sblid": "SBL622861" }, { "cidr": "204.61.96.0/19", "sblid": "SBL532255" }, { "cidr": "204.62.177.0/24", "sblid": "SBL521498" }, { "cidr": "204.63.64.0/18", "sblid": "SBL533524" }, { "cidr": "204.74.32.0/19", "sblid": "SBL532252" }, { "cidr": "204.75.147.0/24", "sblid": "SBL223550" }, { "cidr": "204.75.174.0/24", "sblid": "SBL101322" }, { "cidr": "204.75.228.0/24", "sblid": "SBL210096" }, { "cidr": "204.76.16.0/21", "sblid": "SBL693905" }, { "cidr": "204.76.24.0/22", "sblid": "SBL693904" }, { "cidr": "204.76.28.0/24", "sblid": "SBL693906" }, { "cidr": "204.76.203.0/24", "sblid": "SBL673234" }, { "cidr": "204.80.180.0/24", "sblid": "SBL521781" }, { "cidr": "204.80.198.0/24", "sblid": "SBL217200" }, { "cidr": "204.80.210.0/24", "sblid": "SBL698170" }, { "cidr": "204.86.16.0/20", "sblid": "SBL181088" }, { "cidr": "204.87.199.0/24", "sblid": "SBL210160" }, { "cidr": "204.87.234.0/24", "sblid": "SBL521856" }, { "cidr": "204.88.160.0/20", "sblid": "SBL530315" }, { "cidr": "204.89.202.0/24", "sblid": "SBL613528" }, { "cidr": "204.89.224.0/24", "sblid": "SBL11667" }, { "cidr": "204.91.96.0/20", "sblid": "SBL623100" }, { "cidr": "204.107.132.0/24", "sblid": "SBL521499" }, { "cidr": "204.107.208.0/24", "sblid": "SBL96699" }, { "cidr": "204.110.8.0/21", "sblid": "SBL672878" }, { "cidr": "204.110.144.0/20", "sblid": "SBL530313" }, { "cidr": "204.110.176.0/21", "sblid": "SBL698165" }, { "cidr": "204.110.184.0/23", "sblid": "SBL698166" }, { "cidr": "204.115.112.0/22", "sblid": "SBL698167" }, { "cidr": "204.115.116.0/24", "sblid": "SBL698168" }, { "cidr": "204.115.128.0/21", "sblid": "SBL521782" }, { "cidr": "204.126.32.0/20", "sblid": "SBL530310" }, { "cidr": "204.126.48.0/21", "sblid": "SBL532262" }, { "cidr": "204.126.56.0/22", "sblid": "SBL532260" }, { "cidr": "204.126.60.0/23", "sblid": "SBL532261" }, { "cidr": "204.126.244.0/23", "sblid": "SBL96747" }, { "cidr": "204.128.32.0/20", "sblid": "SBL503533" }, { "cidr": "204.128.151.0/24", "sblid": "SBL212985" }, { "cidr": "204.128.180.0/24", "sblid": "SBL210100" }, { "cidr": "204.130.16.0/20", "sblid": "SBL301223" }, { "cidr": "204.130.134.0/24", "sblid": "SBL693903" }, { "cidr": "204.130.195.0/24", "sblid": "SBL521501" }, { "cidr": "204.140.104.0/21", "sblid": "SBL624894" }, { "cidr": "204.140.112.0/21", "sblid": "SBL624895" }, { "cidr": "204.140.120.0/22", "sblid": "SBL624896" }, { "cidr": "204.146.240.0/20", "sblid": "SBL623101" }, { "cidr": "204.147.64.0/21", "sblid": "SBL287254" }, { "cidr": "204.147.96.0/20", "sblid": "SBL503525" }, { "cidr": "204.147.240.0/20", "sblid": "SBL502924" }, { "cidr": "204.153.116.0/22", "sblid": "SBL693902" }, { "cidr": "204.153.160.0/23", "sblid": "SBL697970" }, { "cidr": "204.153.196.0/22", "sblid": "SBL693901" }, { "cidr": "204.155.80.0/21", "sblid": "SBL629586" }, { "cidr": "204.155.88.0/22", "sblid": "SBL629587" }, { "cidr": "204.155.92.0/23", "sblid": "SBL629588" }, { "cidr": "204.155.94.0/24", "sblid": "SBL629589" }, { "cidr": "204.178.16.0/20", "sblid": "SBL623892" }, { "cidr": "204.179.64.0/20", "sblid": "SBL635121" }, { "cidr": "204.187.156.0/22", "sblid": "SBL697972" }, { "cidr": "204.187.160.0/19", "sblid": "SBL697961" }, { "cidr": "204.187.192.0/19", "sblid": "SBL641809" }, { "cidr": "204.187.224.0/20", "sblid": "SBL641810" }, { "cidr": "204.187.240.0/21", "sblid": "SBL641811" }, { "cidr": "204.187.248.0/22", "sblid": "SBL697962" }, { "cidr": "204.187.252.0/23", "sblid": "SBL697960" }, { "cidr": "204.194.16.0/22", "sblid": "SBL668425" }, { "cidr": "204.194.40.0/21", "sblid": "SBL668426" }, { "cidr": "204.194.48.0/21", "sblid": "SBL692952" }, { "cidr": "204.225.153.0/24", "sblid": "SBL676741" }, { "cidr": "204.225.226.0/23", "sblid": "SBL676742" }, { "cidr": "204.227.32.0/19", "sblid": "SBL534264" }, { "cidr": "204.232.0.0/18", "sblid": "SBL103685" }, { "cidr": "204.235.16.0/20", "sblid": "SBL530321" }, { "cidr": "204.235.240.0/24", "sblid": "SBL678355" }, { "cidr": "204.235.242.0/24", "sblid": "SBL678356" }, { "cidr": "204.235.252.0/24", "sblid": "SBL678357" }, { "cidr": "204.238.40.0/24", "sblid": "SBL521519" }, { "cidr": "204.238.121.0/24", "sblid": "SBL698169" }, { "cidr": "204.238.137.0/24", "sblid": "SBL223547" }, { "cidr": "204.238.170.0/24", "sblid": "SBL217201" }, { "cidr": "204.238.183.0/24", "sblid": "SBL221024" }, { "cidr": "204.239.132.0/23", "sblid": "SBL622862" }, { "cidr": "204.239.134.0/23", "sblid": "SBL622869" }, { "cidr": "204.239.200.0/23", "sblid": "SBL622863" }, { "cidr": "205.137.0.0/20", "sblid": "SBL116418" }, { "cidr": "205.142.40.0/22", "sblid": "SBL693898" }, { "cidr": "205.142.104.0/22", "sblid": "SBL98307" }, { "cidr": "205.142.136.0/22", "sblid": "SBL693897" }, { "cidr": "205.142.208.0/22", "sblid": "SBL693896" }, { "cidr": "205.144.0.0/20", "sblid": "SBL96698" }, { "cidr": "205.148.128.0/18", "sblid": "SBL277040" }, { "cidr": "205.151.128.0/19", "sblid": "SBL180437" }, { "cidr": "205.151.216.0/24", "sblid": "SBL521481" }, { "cidr": "205.153.132.0/22", "sblid": "SBL693895" }, { "cidr": "205.153.160.0/22", "sblid": "SBL693894" }, { "cidr": "205.159.26.0/24", "sblid": "SBL676743" }, { "cidr": "205.159.174.0/24", "sblid": "SBL221762" }, { "cidr": "205.159.201.0/24", "sblid": "SBL521489" }, { "cidr": "205.159.241.0/24", "sblid": "SBL521490" }, { "cidr": "205.166.77.0/24", "sblid": "SBL219931" }, { "cidr": "205.166.84.0/24", "sblid": "SBL210098" }, { "cidr": "205.166.87.0/24", "sblid": "SBL522824" }, { "cidr": "205.166.130.0/24", "sblid": "SBL221342" }, { "cidr": "205.166.154.0/24", "sblid": "SBL676744" }, { "cidr": "205.166.168.0/24", "sblid": "SBL223549" }, { "cidr": "205.166.183.0/24", "sblid": "SBL521492" }, { "cidr": "205.166.211.0/24", "sblid": "SBL221761" }, { "cidr": "205.172.140.0/22", "sblid": "SBL698151" }, { "cidr": "205.172.244.0/22", "sblid": "SBL96743" }, { "cidr": "205.175.160.0/19", "sblid": "SBL104260" }, { "cidr": "205.189.71.0/24", "sblid": "SBL105802" }, { "cidr": "205.189.72.0/23", "sblid": "SBL105804" }, { "cidr": "205.189.207.0/24", "sblid": "SBL521478" }, { "cidr": "205.196.28.0/22", "sblid": "SBL96838" }, { "cidr": "205.196.48.0/23", "sblid": "SBL96840" }, { "cidr": "205.196.51.0/24", "sblid": "SBL96841" }, { "cidr": "205.196.52.0/24", "sblid": "SBL695088" }, { "cidr": "205.196.53.0/24", "sblid": "SBL695089" }, { "cidr": "205.196.54.0/24", "sblid": "SBL693893" }, { "cidr": "205.196.55.0/24", "sblid": "SBL695090" }, { "cidr": "205.196.56.0/22", "sblid": "SBL96843" }, { "cidr": "205.196.60.0/23", "sblid": "SBL96844" }, { "cidr": "205.196.62.0/24", "sblid": "SBL96845" }, { "cidr": "205.196.67.0/24", "sblid": "SBL96846" }, { "cidr": "205.196.68.0/23", "sblid": "SBL96847" }, { "cidr": "205.196.71.0/24", "sblid": "SBL96848" }, { "cidr": "205.196.72.0/22", "sblid": "SBL96849" }, { "cidr": "205.196.76.0/24", "sblid": "SBL96850" }, { "cidr": "205.196.96.0/23", "sblid": "SBL96851" }, { "cidr": "205.196.99.0/24", "sblid": "SBL96852" }, { "cidr": "205.196.100.0/22", "sblid": "SBL96853" }, { "cidr": "205.196.104.0/21", "sblid": "SBL96854" }, { "cidr": "205.196.112.0/22", "sblid": "SBL96855" }, { "cidr": "205.196.116.0/24", "sblid": "SBL96856" }, { "cidr": "205.196.151.0/24", "sblid": "SBL700958" }, { "cidr": "205.196.152.0/24", "sblid": "SBL700959" }, { "cidr": "205.196.154.0/24", "sblid": "SBL700960" }, { "cidr": "205.196.157.0/24", "sblid": "SBL700961" }, { "cidr": "205.196.159.0/24", "sblid": "SBL700962" }, { "cidr": "205.196.164.0/24", "sblid": "SBL96858" }, { "cidr": "205.196.165.0/24", "sblid": "SBL695094" }, { "cidr": "205.196.192.0/21", "sblid": "SBL96859" }, { "cidr": "205.196.200.0/24", "sblid": "SBL96860" }, { "cidr": "205.203.0.0/19", "sblid": "SBL104616" }, { "cidr": "205.203.224.0/19", "sblid": "SBL104251" }, { "cidr": "205.207.75.0/24", "sblid": "SBL96903" }, { "cidr": "205.207.134.0/24", "sblid": "SBL210088" }, { "cidr": "205.210.29.0/24", "sblid": "SBL521480" }, { "cidr": "205.210.107.0/24", "sblid": "SBL210089" }, { "cidr": "205.210.139.0/24", "sblid": "SBL212767" }, { "cidr": "205.210.171.0/24", "sblid": "SBL243632" }, { "cidr": "205.210.172.0/22", "sblid": "SBL243633" }, { "cidr": "205.210.249.0/24", "sblid": "SBL521482" }, { "cidr": "205.211.172.0/24", "sblid": "SBL521483" }, { "cidr": "205.211.179.0/24", "sblid": "SBL521484" }, { "cidr": "205.214.96.0/19", "sblid": "SBL104252" }, { "cidr": "205.214.128.0/19", "sblid": "SBL104253" }, { "cidr": "205.215.236.0/22", "sblid": "SBL634281" }, { "cidr": "205.233.156.0/24", "sblid": "SBL521486" }, { "cidr": "205.233.220.0/24", "sblid": "SBL521487" }, { "cidr": "205.233.224.0/20", "sblid": "SBL156985" }, { "cidr": "205.236.18.0/24", "sblid": "SBL521488" }, { "cidr": "205.236.185.0/24", "sblid": "SBL210091" }, { "cidr": "205.236.189.0/24", "sblid": "SBL9442" }, { "cidr": "205.237.8.0/24", "sblid": "SBL625051" }, { "cidr": "205.237.10.0/23", "sblid": "SBL625052" }, { "cidr": "205.237.12.0/22", "sblid": "SBL625053" }, { "cidr": "205.237.16.0/22", "sblid": "SBL624902" }, { "cidr": "206.41.128.0/20", "sblid": "SBL502936" }, { "cidr": "206.41.160.0/19", "sblid": "SBL209495" }, { "cidr": "206.51.29.0/24", "sblid": "SBL210090" }, { "cidr": "206.80.224.0/21", "sblid": "SBL698152" }, { "cidr": "206.83.128.0/21", "sblid": "SBL693892" }, { "cidr": "206.121.28.0/22", "sblid": "SBL673043" }, { "cidr": "206.121.32.0/23", "sblid": "SBL673044" }, { "cidr": "206.123.128.0/19", "sblid": "SBL692931" }, { "cidr": "206.123.145.0/24", "sblid": "SBL679708" }, { "cidr": "206.123.156.0/24", "sblid": "SBL692905" }, { "cidr": "206.125.16.0/20", "sblid": "SBL503526" }, { "cidr": "206.130.180.0/24", "sblid": "SBL96905" }, { "cidr": "206.130.188.0/24", "sblid": "SBL212986" }, { "cidr": "206.130.237.0/24", "sblid": "SBL96904" }, { "cidr": "206.130.240.0/24", "sblid": "SBL96902" }, { "cidr": "206.135.228.0/22", "sblid": "SBL698920" }, { "cidr": "206.135.252.0/22", "sblid": "SBL698918" }, { "cidr": "206.136.208.0/20", "sblid": "SBL623102" }, { "cidr": "206.143.128.0/17", "sblid": "SBL226353" }, { "cidr": "206.170.48.0/21", "sblid": "SBL624903" }, { "cidr": "206.170.56.0/22", "sblid": "SBL624904" }, { "cidr": "206.183.160.0/21", "sblid": "SBL613559" }, { "cidr": "206.197.77.0/24", "sblid": "SBL221760" }, { "cidr": "206.197.166.0/24", "sblid": "SBL676746" }, { "cidr": "206.197.171.0/24", "sblid": "SBL693891" }, { "cidr": "206.197.226.0/24", "sblid": "SBL693890" }, { "cidr": "206.209.48.0/20", "sblid": "SBL504465" }, { "cidr": "206.209.80.0/20", "sblid": "SBL156986" }, { "cidr": "206.209.192.0/20", "sblid": "SBL530334" }, { "cidr": "206.220.132.0/22", "sblid": "SBL701205" }, { "cidr": "206.221.0.0/20", "sblid": "SBL530332" }, { "cidr": "206.221.96.0/20", "sblid": "SBL530331" }, { "cidr": "206.221.192.0/20", "sblid": "SBL530328" }, { "cidr": "206.224.160.0/19", "sblid": "SBL96697" }, { "cidr": "206.225.64.0/22", "sblid": "SBL693887" }, { "cidr": "206.226.0.0/19", "sblid": "SBL177387" }, { "cidr": "206.226.32.0/19", "sblid": "SBL177459" }, { "cidr": "206.251.50.0/24", "sblid": "SBL695859" }, { "cidr": "206.251.56.0/22", "sblid": "SBL689940" }, { "cidr": "207.22.192.0/18", "sblid": "SBL107317" }, { "cidr": "207.45.56.0/21", "sblid": "SBL96864" }, { "cidr": "207.45.96.0/21", "sblid": "SBL698153" }, { "cidr": "207.45.104.0/21", "sblid": "SBL693886" }, { "cidr": "207.45.224.0/20", "sblid": "SBL89255" }, { "cidr": "207.70.192.0/19", "sblid": "SBL641800" }, { "cidr": "207.105.108.0/22", "sblid": "SBL624906" }, { "cidr": "207.110.64.0/18", "sblid": "SBL177484" }, { "cidr": "207.183.64.0/19", "sblid": "SBL502907" }, { "cidr": "207.183.96.0/20", "sblid": "SBL387691" }, { "cidr": "207.183.192.0/19", "sblid": "SBL104254" }, { "cidr": "207.228.200.0/22", "sblid": "SBL678358" }, { "cidr": "207.244.0.0/18", "sblid": "SBL502898" }, { "cidr": "207.252.136.0/21", "sblid": "SBL642247" }, { "cidr": "208.75.88.0/22", "sblid": "SBL294938" }, { "cidr": "208.90.32.0/21", "sblid": "SBL294939" }, { "cidr": "208.98.64.0/18", "sblid": "SBL642249" }, { "cidr": "208.187.240.0/22", "sblid": "SBL642250" }, { "cidr": "208.217.32.0/20", "sblid": "SBL623103" }, { "cidr": "209.17.192.0/19", "sblid": "SBL502942" }, { "cidr": "209.50.160.0/19", "sblid": "SBL692221" }, { "cidr": "209.66.0.0/18", "sblid": "SBL502941" }, { "cidr": "209.66.128.0/19", "sblid": "SBL180438" }, { "cidr": "209.79.220.0/22", "sblid": "SBL624912" }, { "cidr": "209.95.64.0/19", "sblid": "SBL502940" }, { "cidr": "209.95.192.0/19", "sblid": "SBL107139" }, { "cidr": "209.99.184.0/21", "sblid": "SBL697040" }, { "cidr": "209.120.205.0/24", "sblid": "SBL630035" }, { "cidr": "209.126.88.0/22", "sblid": "SBL697885" }, { "cidr": "209.148.16.0/20", "sblid": "SBL502902" }, { "cidr": "209.159.128.0/20", "sblid": "SBL294940" }, { "cidr": "209.161.64.0/19", "sblid": "SBL502939" }, { "cidr": "209.182.64.0/19", "sblid": "SBL104261" }, { "cidr": "209.186.20.0/22", "sblid": "SBL623895" }, { "cidr": "209.186.24.0/21", "sblid": "SBL623894" }, { "cidr": "209.186.224.0/21", "sblid": "SBL623903" }, { "cidr": "209.186.232.0/22", "sblid": "SBL623904" }, { "cidr": "209.186.236.0/24", "sblid": "SBL623905" }, { "cidr": "209.233.156.0/22", "sblid": "SBL645263" }, { "cidr": "210.56.48.0/21", "sblid": "SBL669376" }, { "cidr": "210.57.128.0/18", "sblid": "SBL233459" }, { "cidr": "210.87.69.0/24", "sblid": "SBL698605" }, { "cidr": "211.102.0.0/17", "sblid": "SBL677403" }, { "cidr": "211.102.136.0/22", "sblid": "SBL696215" }, { "cidr": "211.102.140.0/22", "sblid": "SBL696216" }, { "cidr": "212.68.164.0/22", "sblid": "SBL693284" }, { "cidr": "212.237.152.0/21", "sblid": "SBL594332" }, { "cidr": "213.5.130.0/24", "sblid": "SBL691331" }, { "cidr": "213.176.24.0/22", "sblid": "SBL699429" }, { "cidr": "213.177.179.0/24", "sblid": "SBL691432" }, { "cidr": "213.209.159.0/24", "sblid": "SBL691429" }, { "cidr": "216.7.96.0/20", "sblid": "SBL682309" }, { "cidr": "216.9.224.0/22", "sblid": "SBL677075" }, { "cidr": "216.26.224.0/19", "sblid": "SBL692222" }, { "cidr": "216.63.240.0/22", "sblid": "SBL624913" }, { "cidr": "216.93.48.0/21", "sblid": "SBL697971" }, { "cidr": "216.93.96.0/19", "sblid": "SBL641801" }, { "cidr": "216.137.144.0/20", "sblid": "SBL530314" }, { "cidr": "216.179.128.0/17", "sblid": "SBL103083" }, { "cidr": "216.189.29.0/24", "sblid": "SBL693269" }, { "cidr": "216.238.36.0/22", "sblid": "SBL699893" }, { "cidr": "216.250.16.0/20", "sblid": "SBL530358" }, { "cidr": "217.60.77.0/24", "sblid": "SBL700377" }, { "cidr": "217.60.102.0/24", "sblid": "SBL699566" }, { "cidr": "217.60.103.0/24", "sblid": "SBL699567" }, { "cidr": "217.60.195.0/24", "sblid": "SBL697968" }, { "cidr": "217.60.197.0/24", "sblid": "SBL700885" }, { "cidr": "217.60.199.0/24", "sblid": "SBL695849" }, { "cidr": "217.60.241.0/24", "sblid": "SBL697916" }, { "cidr": "217.60.250.0/24", "sblid": "SBL694808" }, { "cidr": "217.69.174.0/24", "sblid": "SBL701127" }, { "cidr": "218.99.0.0/16", "sblid": "SBL675600" }, { "cidr": "221.128.128.0/17", "sblid": "SBL677746" }, { "cidr": "222.123.0.0/16", "sblid": "SBL695320" }, { "cidr": "223.26.48.0/20", "sblid": "SBL656504" }, { "cidr": "223.29.226.0/24", "sblid": "SBL683017" }, { "cidr": "223.155.16.0/24", "sblid": "SBL656595" }, { "cidr": "223.169.0.0/16", "sblid": "SBL208009" }, { "cidr": "223.254.0.0/16", "sblid": "SBL212803" }] }, { "url": "https://www.spamhaus.org/drop/drop_v6.json", "timestamp": 1795685204, "copyright": "(c) 2026 The Spamhaus Project SLU", "networks": [{ "cidr": "2001:678:254::/48", "sblid": "SBL697648" }, { "cidr": "2001:678:6c0::/48", "sblid": "SBL624855" }, { "cidr": "2001:678:6c4::/48", "sblid": "SBL626637" }, { "cidr": "2001:678:724::/48", "sblid": "SBL631364" }, { "cidr": "2001:678:738::/48", "sblid": "SBL635837" }, { "cidr": "2001:678:73c::/48", "sblid": "SBL618306" }, { "cidr": "2001:678:754::/48", "sblid": "SBL430383" }, { "cidr": "2001:678:758::/48", "sblid": "SBL618312" }, { "cidr": "2001:678:770::/48", "sblid": "SBL619324" }, { "cidr": "2001:678:780::/48", "sblid": "SBL619747" }, { "cidr": "2001:678:788::/48", "sblid": "SBL618311" }, { "cidr": "2001:678:c5c::/48", "sblid": "SBL634452" }, { "cidr": "2001:678:e38::/48", "sblid": "SBL619318" }, { "cidr": "2001:678:e4c::/48", "sblid": "SBL623571" }, { "cidr": "2001:678:11b8::/48", "sblid": "SBL699751" }, { "cidr": "2001:67c:508::/48", "sblid": "SBL679052" }, { "cidr": "2001:67c:f38::/48", "sblid": "SBL675589" }, { "cidr": "2001:67c:2dbc::/48", "sblid": "SBL675591" }, { "cidr": "2001:43f8:a21::/48", "sblid": "SBL694560" }, { "cidr": "2401:1760::/48", "sblid": "SBL655827" }, { "cidr": "2401:c580::/32", "sblid": "SBL246818" }, { "cidr": "2402:6680::/32", "sblid": "SBL310886" }, { "cidr": "2405:9fc0:1::/48", "sblid": "SBL648396" }, { "cidr": "2405:b180::/32", "sblid": "SBL312915" }, { "cidr": "2405:e880::/32", "sblid": "SBL327648" }, { "cidr": "2602:f9bb::/36", "sblid": "SBL679675" }, { "cidr": "2602:fa5d::/36", "sblid": "SBL701052" }, { "cidr": "2602:ff84::/36", "sblid": "SBL700865" }, { "cidr": "2602:ffa0::/36", "sblid": "SBL262027" }, { "cidr": "2604:be0:fff0::/44", "sblid": "SBL683025" }, { "cidr": "2607:d100::/32", "sblid": "SBL347495" }, { "cidr": "2607:f2d0::/32", "sblid": "SBL287940" }, { "cidr": "2803:4860::/32", "sblid": "SBL676057" }, { "cidr": "2803:5380:ffff::/48", "sblid": "SBL262056" }, { "cidr": "2803:8700::/32", "sblid": "SBL389795" }, { "cidr": "2a00:4c80::/29", "sblid": "SBL303520" }, { "cidr": "2a04:5200:5977::/48", "sblid": "SBL655362" }, { "cidr": "2a05:b0c6:a000::/39", "sblid": "SBL639450" }, { "cidr": "2a05:b0c6:a200::/39", "sblid": "SBL639451" }, { "cidr": "2a05:b0c7:6000::/36", "sblid": "SBL639452" }, { "cidr": "2a05:f680::/32", "sblid": "SBL692420" }, { "cidr": "2a05:f681::/32", "sblid": "SBL692421" }, { "cidr": "2a05:f682::/32", "sblid": "SBL692422" }, { "cidr": "2a05:f686::/32", "sblid": "SBL692423" }, { "cidr": "2a06:e80:3000::/36", "sblid": "SBL594400" }, { "cidr": "2a06:b440::/29", "sblid": "SBL654213" }, { "cidr": "2a06:d240::/29", "sblid": "SBL303521" }, { "cidr": "2a07:4180::/29", "sblid": "SBL463002" }, { "cidr": "2a07:5780::/29", "sblid": "SBL303524" }, { "cidr": "2a07:6800::/29", "sblid": "SBL300238" }, { "cidr": "2a07:7700::/29", "sblid": "SBL342975" }, { "cidr": "2a07:9b80::/29", "sblid": "SBL342980" }, { "cidr": "2a07:b300::/29", "sblid": "SBL335961" }, { "cidr": "2a09:ac80::/29", "sblid": "SBL494347" }, { "cidr": "2a0a:c00::/29", "sblid": "SBL311394" }, { "cidr": "2a0a:53c0:938::/48", "sblid": "SBL635702" }, { "cidr": "2a0a:6240::/29", "sblid": "SBL353065" }, { "cidr": "2a0b:3e80::/29", "sblid": "SBL340167" }, { "cidr": "2a0b:7ec0::/29", "sblid": "SBL689991" }, { "cidr": "2a0b:88c0:16::/48", "sblid": "SBL689998" }, { "cidr": "2a0b:88c0:32::/48", "sblid": "SBL689999" }, { "cidr": "2a0d:6c2::/32", "sblid": "SBL635654" }, { "cidr": "2a0d:c700::/29", "sblid": "SBL389715" }, { "cidr": "2a0d:e7c7:ffff::/48", "sblid": "SBL494346" }, { "cidr": "2a0e:b107:1a10::/44", "sblid": "SBL647147" }, { "cidr": "2a0f:1580::/32", "sblid": "SBL692425" }, { "cidr": "2a10:2f01:215::/48", "sblid": "SBL647148" }, { "cidr": "2a10:9700::/29", "sblid": "SBL635189" }, { "cidr": "2a11:2081::/32", "sblid": "SBL689992" }, { "cidr": "2a11:6502::/32", "sblid": "SBL689993" }, { "cidr": "2a11:9880::/32", "sblid": "SBL689994" }, { "cidr": "2a11:c102::/32", "sblid": "SBL689995" }, { "cidr": "2a11:f080::/32", "sblid": "SBL683237" }, { "cidr": "2a11:f081::/32", "sblid": "SBL683238" }, { "cidr": "2a11:f082::/32", "sblid": "SBL683239" }, { "cidr": "2a11:f083::/32", "sblid": "SBL683240" }, { "cidr": "2a11:f084::/32", "sblid": "SBL688278" }, { "cidr": "2a12:2640::/29", "sblid": "SBL639454" }, { "cidr": "2a12:6740::/30", "sblid": "SBL654214" }, { "cidr": "2a12:a800:1::/48", "sblid": "SBL687517" }, { "cidr": "2a12:a800:7::/48", "sblid": "SBL687518" }, { "cidr": "2a12:a800:8::/48", "sblid": "SBL687519" }, { "cidr": "2a13:df84::/32", "sblid": "SBL641929" }, { "cidr": "2a13:df87:b600::/39", "sblid": "SBL639437" }, { "cidr": "2a13:ef45::/32", "sblid": "SBL639438" }, { "cidr": "2a14:7c2::/32", "sblid": "SBL648565" }, { "cidr": "2a14:7c3::/32", "sblid": "SBL641930" }, { "cidr": "2a14:8000::/29", "sblid": "SBL690641" }, { "cidr": "2a14:c380:11::/48", "sblid": "SBL688279" }, { "cidr": "2a14:c380:12::/48", "sblid": "SBL688015" }] }] };
    threat_seed_default = THREAT_SEED;
  }
});

// ../lib/wolfguard/threat-list.mjs
function address(value) {
  if (typeof value !== "string") return null;
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(value)) {
    const parts = value.split(".");
    if (parts.some((part) => Number(part) > 255 || String(Number(part)) !== part)) return null;
    return { bits: 32, n: parts.reduce((n, part) => n << 8n | BigInt(part), 0n) };
  }
  try {
    const canonical = new URL("http://[" + value + "]/").hostname.slice(1, -1);
    const halves = canonical.split("::"), left = halves[0] ? halves[0].split(":") : [], right = halves[1] ? halves[1].split(":") : [];
    const parts = halves.length === 2 ? [...left, ...Array(8 - left.length - right.length).fill("0"), ...right] : left;
    if (parts.length !== 8) return null;
    const n = parts.reduce((n2, part) => n2 << 16n | BigInt("0x" + part), 0n);
    if (n >> 32n === 65535n) return { bits: 32, n: n & 0xffffffffn };
    return { bits: 128, n };
  } catch {
    return null;
  }
}
function parseNetwork(cidr) {
  if (typeof cidr !== "string" || cidr.length > 64) return null;
  const [ip, prefix, ...extra] = cidr.split("/"), parsed = address(ip), bits = Number(prefix);
  if (!parsed || extra.length || !/^\d+$/.test(prefix) || bits < 1 || bits > parsed.bits) return null;
  const shift = BigInt(parsed.bits - bits);
  return { ...parsed, network: parsed.n >> shift, shift };
}
function validated(value, now) {
  if (!Array.isArray(value?.sources) || value.sources.length !== 2) throw new Error("Liste de r\xE9putation incompl\xE8te.");
  const sources = value.sources.map((source, index) => {
    if (source.url !== urls[index] || !Number.isFinite(source.timestamp) || source.timestamp * 1e3 > now + HOUR || source.timestamp * 1e3 < now - 3 * DAY || typeof source.copyright !== "string" || !Array.isArray(source.networks) || !source.networks.length || source.networks.length > 2e4)
      throw new Error("Liste de r\xE9putation invalide ou p\xE9rim\xE9e.");
    return {
      ...source,
      networks: source.networks.map((row) => {
        const network = parseNetwork(row.cidr);
        if (!network || network.bits !== (index === 0 ? 32 : 128)) throw new Error("R\xE9seau de r\xE9putation invalide.");
        return { cidr: row.cidr, sblid: String(row.sblid || "").slice(0, 30) };
      })
    };
  });
  return {
    sources,
    lastAttempt: Number(value.lastAttempt) || Math.min(...sources.map((source) => source.timestamp * 1e3))
  };
}
async function download(env, now) {
  const sources = await Promise.all(
    urls.map(async (url) => {
      const response = await (env.THREAT_FEED_FETCH || fetch)(url, {
        signal: AbortSignal.timeout(5e3),
        redirect: "manual",
        headers: { Accept: "application/json" }
      });
      if (!response.ok || Number(response.headers.get("Content-Length")) > 2 * 1024 * 1024)
        throw new Error("Source Spamhaus indisponible.");
      const reader = response.body.getReader(), decoder3 = new TextDecoder();
      let text3 = "", size = 0;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.byteLength;
          if (size > 2 * 1024 * 1024) throw new Error("Liste de r\xE9putation trop volumineuse.");
          text3 += decoder3.decode(value, { stream: true });
        }
        text3 += decoder3.decode();
      } finally {
        await reader.cancel().catch(() => {
        });
      }
      const rows = text3.trim().split(/\r?\n/).map((line) => JSON.parse(line)), meta = rows.find((row) => Object.hasOwn(row, "timestamp"));
      return { url, timestamp: meta?.timestamp, copyright: meta?.copyright, networks: rows.filter((row) => row.cidr) };
    })
  );
  return validated({ sources, lastAttempt: now }, now);
}
async function threatList(env, now = Date.now(), { refresh = false, force = false } = {}) {
  const owner = env.BUCKET || env;
  let entry = cache2.get(owner);
  if (!entry || now - entry.loadedAt > HOUR) {
    let value = threat_seed_default;
    if (env.BUCKET)
      try {
        const object = await env.BUCKET.get(KEY);
        if (object) value = JSON.parse(await new Response(object.body).text());
      } catch {
      }
    entry = { value, loadedAt: now, pending: null, error: null };
    cache2.set(owner, entry);
  }
  const lastAttempt = entry.value.lastAttempt || Math.min(...entry.value.sources.map((source) => source.timestamp * 1e3));
  if ((refresh && now - lastAttempt > DAY || force && now - lastAttempt > HOUR) && !entry.pending) {
    entry.pending = (async () => {
      try {
        entry.value = await download(env, now);
        entry.error = null;
      } catch (error) {
        entry.value = { ...entry.value, lastAttempt: now };
        entry.error = error.message;
      }
      if (env.BUCKET)
        try {
          await env.BUCKET.put(KEY, JSON.stringify(entry.value), { httpMetadata: { contentType: "application/json" } });
        } catch {
          entry.error = "La mise \xE0 jour ne peut pas \xEAtre conserv\xE9e.";
        }
    })().finally(() => {
      entry.pending = null;
    });
  }
  if (entry.pending) await entry.pending;
  const sources = entry.value.sources, updatedAt = Math.min(...sources.map((source) => source.timestamp * 1e3));
  const expired = now - updatedAt > 3 * DAY;
  return { sources, updatedAt, expired, error: entry.error, lastAttempt: entry.value.lastAttempt || updatedAt };
}
function compile(source) {
  let index = compiled.get(source);
  if (!index) {
    index = /* @__PURE__ */ new Map();
    for (const network of source.networks.map((row) => parseNetwork(row.cidr)).filter(Boolean)) {
      const key2 = network.bits + "/" + network.shift;
      if (!index.has(key2)) index.set(key2, { bits: network.bits, shift: network.shift, networks: /* @__PURE__ */ new Set() });
      index.get(key2).networks.add(network.network);
    }
    index = [...index.values()];
    compiled.set(source, index);
  }
  return index;
}
function threatMatch(list, ip) {
  const parsed = address(ip);
  if (list.expired || !parsed) return false;
  return list.sources.some(
    (source) => compile(source).some((group) => group.bits === parsed.bits && group.networks.has(parsed.n >> group.shift))
  );
}
var KEY, DAY, HOUR, cache2, compiled, urls;
var init_threat_list = __esm({
  "../lib/wolfguard/threat-list.mjs"() {
    init_threat_seed();
    KEY = "security/spamhaus-drop-v1.json";
    DAY = 864e5;
    HOUR = 36e5;
    cache2 = /* @__PURE__ */ new WeakMap();
    compiled = /* @__PURE__ */ new WeakMap();
    urls = ["https://www.spamhaus.org/drop/drop_v4.json", "https://www.spamhaus.org/drop/drop_v6.json"];
    __name(address, "address");
    __name(parseNetwork, "parseNetwork");
    __name(validated, "validated");
    __name(download, "download");
    __name(threatList, "threatList");
    __name(compile, "compile");
    __name(threatMatch, "threatMatch");
  }
});

// ../lib/wolfguard/journal.mjs
async function logEvent(env, now, { level = "info", kind, details = {} }) {
  if (!env?.DB || !env.STORAGE_KEY || !LEVELS.has(level) || !KINDS.has(kind)) return null;
  const id = random();
  try {
    await env.DB.prepare("INSERT INTO app_logs(id,created_at,level,kind,details_cipher) VALUES(?,?,?,?,?)").bind(id, now, level, kind, await seal(details, "WolfGuard journal v1:" + id, env)).run();
    return id;
  } catch {
    return null;
  }
}
async function listEvents(env, { before = null, limit = 100, kind = null } = {}) {
  const conditions = [], values = [];
  if (Number.isSafeInteger(before)) {
    conditions.push("created_at<?");
    values.push(before);
  }
  if (kind && KINDS.has(kind)) {
    conditions.push("kind=?");
    values.push(kind);
  }
  const rows = await env.DB.prepare(
    "SELECT * FROM app_logs" + (conditions.length ? " WHERE " + conditions.join(" AND ") : "") + " ORDER BY created_at DESC,id DESC LIMIT ?"
  ).bind(...values, Math.min(200, Math.max(1, limit))).all();
  const events = [];
  for (const row of rows.results) {
    let details = {};
    try {
      details = await open(row.details_cipher, "WolfGuard journal v1:" + row.id, env) || {};
    } catch {
    }
    events.push({ id: row.id, createdAt: row.created_at, level: row.level, kind: row.kind, details });
  }
  return events;
}
var LEVELS, KINDS, hex3, random;
var init_journal = __esm({
  "../lib/wolfguard/journal.mjs"() {
    init_access();
    LEVELS = /* @__PURE__ */ new Set(["info", "warning", "error"]);
    KINDS = /* @__PURE__ */ new Set([
      "login",
      "login-failed",
      "logout",
      "ip-blocked",
      "ip-unblocked",
      "session-revoked",
      "share-created",
      "share-opened",
      "website",
      "access-refused",
      "error"
    ]);
    hex3 = /* @__PURE__ */ __name((bytes5) => [...bytes5].map((n) => n.toString(16).padStart(2, "0")).join(""), "hex");
    random = /* @__PURE__ */ __name(() => hex3(crypto.getRandomValues(new Uint8Array(16))), "random");
    __name(logEvent, "logEvent");
    __name(listEvents, "listEvents");
  }
});

// ../lib/wolfguard/access.mjs
function normalizeIP(value) {
  if (typeof value !== "string" || value.length > 64) return null;
  const ip = value.trim();
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(ip)) {
    const parts = ip.split(".");
    if (parts.some((part) => Number(part) > 255 || String(Number(part)) !== part)) return null;
    return parts.join(".");
  }
  if (!/^[a-f0-9:.]+$/i.test(ip) || !ip.includes(":")) return null;
  try {
    const canonical = new URL("http://[" + ip + "]/").hostname.slice(1, -1);
    const mapped = /^::ffff:([a-f0-9]+):([a-f0-9]+)$/.exec(canonical);
    if (mapped) {
      const a = parseInt(mapped[1], 16), b = parseInt(mapped[2], 16);
      return [a >> 8, a & 255, b >> 8, b & 255].join(".");
    }
    return canonical;
  } catch {
    return null;
  }
}
function requestIP(request) {
  const ip = normalizeIP(request.headers.get("CF-Connecting-IP"));
  return ip === "2a06:98c0:3600::103" ? null : ip;
}
function throttleScope(ip) {
  if (!ip || !ip.includes(":")) return ip || null;
  const [left, right = ""] = ip.split("::"), head = left ? left.split(":") : [], tail = right ? right.split(":") : [];
  const groups = ip.includes("::") ? [...head, ...Array(Math.max(0, 8 - head.length - tail.length)).fill("0"), ...tail] : head;
  return groups.slice(0, 4).map((group) => parseInt(group || "0", 16).toString(16)).join(":") + "::/64";
}
async function throttleKey(request, env) {
  const { ip } = await addressContext(request, env), scope = throttleScope(ip);
  return scope ? "ip:" + await addressHash(scope, env) : "ip:unknown";
}
function addressContext(request, env) {
  let context4 = contexts.get(request);
  if (!context4) {
    const ip = requestIP(request);
    context4 = (ip ? addressHash(ip, env) : Promise.resolve(null)).then((hash) => ({ ip, hash }));
    context4.catch(() => contexts.delete(request));
    contexts.set(request, context4);
  }
  return context4;
}
async function addressHash(ip, env) {
  const key2 = await crypto.subtle.importKey("raw", bytes2(env.AUTH_PEPPER), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign"
  ]);
  return hex4(await crypto.subtle.sign("HMAC", key2, encoder4.encode("WolfGuard access IP v1:" + ip)));
}
async function recordKey(env) {
  return crypto.subtle.importKey("raw", bytes2(env.STORAGE_KEY), "AES-GCM", false, ["encrypt", "decrypt"]);
}
async function seal(value, context4, env) {
  const iv = crypto.getRandomValues(new Uint8Array(12)), cipher = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv, additionalData: encoder4.encode(context4) },
      await recordKey(env),
      encoder4.encode(JSON.stringify(value))
    )
  );
  let encoded = "";
  for (let offset = 0; offset < cipher.length; offset += 16e3)
    encoded += String.fromCharCode(...cipher.subarray(offset, offset + 16e3));
  return hex4(iv) + ":" + btoa(encoded);
}
async function open(value, context4, env) {
  if (!value) return null;
  const [iv, data] = value.split(":");
  return JSON.parse(
    new TextDecoder().decode(
      await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: bytes2(iv), additionalData: encoder4.encode(context4) },
        await recordKey(env),
        Uint8Array.from(atob(data), (char) => char.charCodeAt(0))
      )
    )
  );
}
function deviceName(request) {
  const ua = request.headers.get("User-Agent") || "";
  const browser = /Edg\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "Navigateur";
  const os = /Android/.test(ua) ? "Android" : /iPhone|iPad/.test(ua) ? "iOS" : /Windows/.test(ua) ? "Windows" : /Macintosh|Mac OS/.test(ua) ? "macOS" : /Linux/.test(ua) ? "Linux" : "";
  return browser + (os ? " \xB7 " + os : "");
}
async function refuse(env, context4, reason, fail2) {
  const key2 = (context4.hash || "unknown") + ":" + reason, now = Date.now();
  if (now - refusedWindow.start > 36e5) Object.assign(refusedWindow, { start: now, count: 0 });
  if (!(refusedLogged.get(key2) > now - 36e5) && refusedWindow.count++ < 20) {
    refusedLogged.set(key2, now);
    if (refusedLogged.size > 500) refusedLogged.delete(refusedLogged.keys().next().value);
    await logEvent(env, now, { level: "warning", kind: "access-refused", details: { ip: context4.ip, reason } });
  }
  fail2(404, "Adresse inconnue.");
}
async function blockedHashes(env) {
  const cached = blockLists.get(env.DB), now = Date.now();
  if (cached && now - cached.at >= 0 && now - cached.at < 3e4) return cached.hashes;
  const rows = await env.DB.prepare("SELECT ip_hash FROM access_blocks").all();
  const hashes = new Set(rows.results.map((row) => row.ip_hash));
  blockLists.set(env.DB, { at: now, hashes });
  return hashes;
}
async function assertAddressAllowed(env, context4, fail2) {
  if (context4.hash && (await blockedHashes(env)).has(context4.hash))
    await refuse(env, context4, "blocked", fail2);
  if (context4.ip && threatMatch(
    await threatList(env, Date.now(), { refresh: !!env.ENTRY_LINK_HASH && !env.LOCAL_TEST_ORIGIN }),
    context4.ip
  ))
    await refuse(env, context4, "spamhaus", fail2);
}
async function connectionStatement(env, request, tokenHash, now, context4) {
  return env.DB.prepare(
    "INSERT INTO access_connections (token_hash,id,created_at,ip_hash,ip_cipher,device_cipher) SELECT ?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM sessions WHERE token_hash=?) ON CONFLICT(token_hash) DO UPDATE SET ip_hash=excluded.ip_hash,ip_cipher=excluded.ip_cipher,device_cipher=excluded.device_cipher"
  ).bind(
    tokenHash,
    random2(),
    now,
    context4.hash,
    context4.ip ? await seal(context4.ip, "WolfGuard access v1:ip:" + context4.hash, env) : null,
    await seal(deviceName(request), "WolfGuard access v1:device:" + tokenHash, env),
    tokenHash
  );
}
async function rememberConnection(env, request, tokenHash, now, context4) {
  await (await connectionStatement(env, request, tokenHash, now, context4)).run();
}
async function stopRemoteOwners(env, owners, now) {
  for (const owner of owners) {
    const rows = await env.DB.prepare(
      "SELECT id FROM remote_sessions WHERE owner_hash=? AND status IN ('requested','preparing','active')"
    ).bind(owner.token_hash).all();
    for (const row of rows.results)
      await closeRemote(env, row.id, "closed", now, "Session d\xE9connect\xE9e depuis la gestion des acc\xE8s.", {
        seal: /* @__PURE__ */ __name((value, aad2) => seal(value, "WolfGuard agent v1:" + aad2, env), "seal")
      });
  }
}
async function handleAccessAPI(request, env, now, session, h) {
  const path2 = new URL(request.url).pathname, { fail: fail2, json: json2, body } = h;
  const action = path2.slice("/api/access/".length), permission = request.method === "GET" ? "access.read" : action === "reputation/refresh" ? "access.block" : "access." + (["disconnect", "block", "unblock"].includes(action) ? action : "manage");
  if (!can(session.user, permission, now)) fail2(403, "Ton profil ne permet pas cette gestion des connexions.");
  if (path2 === "/api/access/reputation" && request.method === "GET") {
    const list = await threatList(env, now), params = new URL(request.url).searchParams, query = (params.get("q") || "").slice(0, 100).toLowerCase();
    const all = list.sources.flatMap(
      (source) => source.networks.map((row) => ({
        ...row,
        source: "Spamhaus DROP",
        timestamp: source.timestamp * 1e3,
        copyright: source.copyright
      }))
    ), filtered = all.filter((row) => row.cidr.toLowerCase().includes(query) || row.sblid.toLowerCase().includes(query));
    const pages = Math.max(1, Math.ceil(filtered.length / 50)), page = Math.max(0, Math.min(pages - 1, parseInt(params.get("page")) || 0));
    const blocked = await env.DB.prepare("SELECT * FROM access_blocks ORDER BY created_at DESC").all(), blocks2 = [];
    for (const row of blocked.results)
      blocks2.push({
        id: row.id,
        ip: await open(row.ip_cipher, "WolfGuard access v1:ip:" + row.ip_hash, env),
        createdAt: row.created_at
      });
    return json2({
      connections: [],
      blocks: blocks2,
      currentIP: session.access.ip,
      reputation: {
        updatedAt: list.updatedAt,
        expired: list.expired,
        error: list.error,
        total: all.length,
        filtered: filtered.length,
        pages,
        page,
        entries: filtered.slice(page * 50, (page + 1) * 50),
        sources: list.sources.map(({ url, copyright, timestamp }) => ({ url, copyright, timestamp }))
      }
    });
  }
  if (path2 === "/api/access/reputation/refresh" && request.method === "POST") {
    const result = await threatList(env, now, { force: true });
    if (result.error) fail2(503, result.error);
    return json2({ ok: true, updatedAt: result.updatedAt });
  }
  if (path2 === "/api/access" && request.method === "GET") {
    await env.DB.prepare(
      "DELETE FROM access_connections WHERE NOT EXISTS(SELECT 1 FROM sessions WHERE sessions.token_hash=access_connections.token_hash AND active_at IS NOT NULL)"
    ).run();
    const rows = await env.DB.prepare(
      "SELECT s.token_hash,s.active_at,s.expires_at,c.id,c.created_at,c.ip_hash,c.ip_cipher,c.device_cipher,u.id AS user_id,u.name_cipher AS user_name,u.role AS user_role FROM sessions s LEFT JOIN access_connections c ON c.token_hash=s.token_hash LEFT JOIN users u ON u.id=s.user_id WHERE s.generation=? AND s.active_at IS NOT NULL AND (s.user_id IS NULL OR (u.disabled_at IS NULL AND u.code_version=s.user_version)) ORDER BY s.active_at DESC"
    ).bind(session.generation).all();
    const blocked = await env.DB.prepare("SELECT * FROM access_blocks ORDER BY created_at DESC").all();
    const connections = [];
    for (const row of rows.results) {
      if (!row.id) {
        const inserted = await env.DB.prepare(
          "INSERT INTO access_connections (token_hash,id,created_at,device_cipher) VALUES (?,?,0,?) ON CONFLICT(token_hash) DO NOTHING RETURNING id"
        ).bind(
          row.token_hash,
          random2(),
          await seal("Session ant\xE9rieure", "WolfGuard access v1:device:" + row.token_hash, env)
        ).first();
        row.id = inserted?.id || (await env.DB.prepare("SELECT id FROM access_connections WHERE token_hash=?").bind(row.token_hash).first())?.id;
      }
      connections.push({
        id: row.id || null,
        current: row.token_hash === session.hash,
        username: row.user_id ? await open(row.user_name, "WolfGuard users v1:name:" + row.user_id, env) : "Ancienne session",
        role: row.user_role || null,
        ip: await open(row.ip_cipher, "WolfGuard access v1:ip:" + row.ip_hash, env),
        device: await open(row.device_cipher, "WolfGuard access v1:device:" + row.token_hash, env) || "Session ant\xE9rieure",
        createdAt: row.created_at || null,
        lastSeen: row.active_at,
        expiresAt: row.expires_at,
        online: row.active_at > now - 9e4,
        sameIP: !!session.access.hash && session.access.hash === row.ip_hash
      });
    }
    const blocks2 = [];
    for (const row of blocked.results)
      blocks2.push({
        id: row.id,
        ip: await open(row.ip_cipher, "WolfGuard access v1:ip:" + row.ip_hash, env),
        createdAt: row.created_at
      });
    return json2({ connections, blocks: blocks2, currentIP: session.access.ip });
  }
  if (request.method !== "POST") fail2(404, "Adresse d\u2019acc\xE8s inconnue.");
  const data = await body();
  if (path2 === "/api/access/disconnect") {
    if (typeof data.id !== "string" || !/^[a-f0-9]{32}$/.test(data.id)) fail2(400, "Connexion invalide.");
    if (session.user.role !== "admin" && await env.DB.prepare(
      "SELECT s.token_hash FROM sessions s JOIN access_connections c ON c.token_hash=s.token_hash WHERE c.id=? AND s.user_id=(SELECT owner_user_id FROM vault WHERE id=1)"
    ).bind(data.id).first())
      fail2(403, "Les sessions du propri\xE9taire sont prot\xE9g\xE9es.");
    const owners = await env.DB.prepare(
      "DELETE FROM sessions WHERE token_hash IN (SELECT token_hash FROM access_connections WHERE id=?) AND generation=? RETURNING token_hash"
    ).bind(data.id, session.generation).all();
    if (!owners.results.length) fail2(404, "Cette connexion est d\xE9j\xE0 termin\xE9e.");
    await stopRemoteOwners(env, owners.results, now);
    await env.DB.prepare("DELETE FROM access_connections WHERE id=?").bind(data.id).run();
    await logEvent(env, now, { kind: "session-revoked", details: { by: session.user.username } });
    return json2({ ok: true, current: owners.results.some((row) => row.token_hash === session.hash) });
  }
  if (path2 === "/api/access/block") {
    const ip = normalizeIP(data.ip);
    if (!ip || ip === "2a06:98c0:3600::103") fail2(400, "Saisis une adresse IPv4 ou IPv6 valide.");
    const hash = await addressHash(ip, env), own2 = await env.DB.prepare("SELECT ip_hash FROM access_connections WHERE token_hash=?").bind(session.hash).first();
    if (session.user.role !== "admin" && await env.DB.prepare(
      "SELECT s.token_hash FROM sessions s JOIN access_connections c ON c.token_hash=s.token_hash WHERE c.ip_hash=? AND s.user_id=(SELECT owner_user_id FROM vault WHERE id=1)"
    ).bind(hash).first())
      fail2(403, "Cette adresse IP est utilis\xE9e par le propri\xE9taire.");
    if (hash === session.access.hash || hash === own2?.ip_hash)
      fail2(409, "Tu ne peux pas bloquer ta propre adresse IP. D\xE9connecte uniquement la session concern\xE9e.");
    const owners = await env.DB.prepare(
      "SELECT s.token_hash FROM sessions s JOIN access_connections c ON c.token_hash=s.token_hash WHERE c.ip_hash=?"
    ).bind(hash).all();
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO access_blocks (id,ip_hash,ip_cipher,created_at) VALUES (?,?,?,?) ON CONFLICT(ip_hash) DO NOTHING"
      ).bind(random2(), hash, await seal(ip, "WolfGuard access v1:ip:" + hash, env), now),
      env.DB.prepare(
        "DELETE FROM sessions WHERE token_hash IN (SELECT token_hash FROM access_connections WHERE ip_hash=?)"
      ).bind(hash)
    ]);
    forgetBlocks(env);
    await stopRemoteOwners(env, owners.results, now);
    await env.DB.prepare("DELETE FROM access_connections WHERE ip_hash=?").bind(hash).run();
    await logEvent(env, now, {
      level: "warning",
      kind: "ip-blocked",
      details: { ip, by: session.user.username, disconnected: owners.results.length }
    });
    return json2({ ok: true, disconnected: owners.results.length });
  }
  if (path2 === "/api/access/unblock") {
    if (typeof data.id !== "string" || !/^[a-f0-9]{32}$/.test(data.id)) fail2(400, "Blocage invalide.");
    const removed = await env.DB.prepare("DELETE FROM access_blocks WHERE id=? RETURNING ip_hash,ip_cipher").bind(data.id).first();
    forgetBlocks(env);
    if (removed)
      await logEvent(env, now, {
        kind: "ip-unblocked",
        details: {
          ip: await open(removed.ip_cipher, "WolfGuard access v1:ip:" + removed.ip_hash, env),
          by: session.user.username
        }
      });
    return json2({ ok: true });
  }
  fail2(404, "Adresse d\u2019acc\xE8s inconnue.");
}
var encoder4, hex4, bytes2, random2, contexts, refusedLogged, refusedWindow, blockLists, forgetBlocks;
var init_access = __esm({
  "../lib/wolfguard/access.mjs"() {
    init_remote();
    init_permissions();
    init_threat_list();
    init_journal();
    encoder4 = new TextEncoder();
    hex4 = /* @__PURE__ */ __name((value) => [...new Uint8Array(value)].map((n) => n.toString(16).padStart(2, "0")).join(""), "hex");
    bytes2 = /* @__PURE__ */ __name((value) => Uint8Array.from(value.match(/../g) || [], (n) => parseInt(n, 16)), "bytes");
    random2 = /* @__PURE__ */ __name(() => hex4(crypto.getRandomValues(new Uint8Array(16))), "random");
    __name(normalizeIP, "normalizeIP");
    __name(requestIP, "requestIP");
    __name(throttleScope, "throttleScope");
    __name(throttleKey, "throttleKey");
    contexts = /* @__PURE__ */ new WeakMap();
    __name(addressContext, "addressContext");
    __name(addressHash, "addressHash");
    __name(recordKey, "recordKey");
    __name(seal, "seal");
    __name(open, "open");
    __name(deviceName, "deviceName");
    refusedLogged = /* @__PURE__ */ new Map();
    refusedWindow = { start: 0, count: 0 };
    __name(refuse, "refuse");
    blockLists = /* @__PURE__ */ new WeakMap();
    __name(blockedHashes, "blockedHashes");
    forgetBlocks = /* @__PURE__ */ __name((env) => blockLists.delete(env.DB), "forgetBlocks");
    __name(assertAddressAllowed, "assertAddressAllowed");
    __name(connectionStatement, "connectionStatement");
    __name(rememberConnection, "rememberConnection");
    __name(stopRemoteOwners, "stopRemoteOwners");
    __name(handleAccessAPI, "handleAccessAPI");
  }
});

// ../lib/wolfguard/agents.mjs
init_retention();
init_access();
init_fleet_groups();
init_agent_access();

// ../lib/wolfguard/endpoints.mjs
init_agent_access();
init_permissions();
init_permission_store();
init_presence();

// ../lib/wolfguard/antivirus-spec.mjs
var idPattern = /^[a-f0-9]{32}$/;
var ANTIVIRUS_COMMANDS = ["av-install", "av-update", "av-scan", "av-quick", "av-test", "av-pause", "av-resume"];
function antivirusCommand(value) {
  if (ANTIVIRUS_COMMANDS.includes(value)) return { action: value };
  if (typeof value !== "string") return null;
  const match = /^(av-restore|av-delete):([a-f0-9]{32})$/.exec(value);
  return match ? { action: match[1], id: match[2] } : null;
}
__name(antivirusCommand, "antivirusCommand");
var text = /* @__PURE__ */ __name((value, max) => typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]/g, "").slice(0, max) : "", "text");
var number2 = /* @__PURE__ */ __name((value) => Number.isSafeInteger(value) && value >= 0 ? value : 0, "number");
function antivirusSnapshot(value) {
  if (value == null) return null;
  if (value.version !== 1 || value.capable !== true) throw new Error("\xC9tat antivirus WolfGuard invalide.");
  const states = ["missing", "installing", "updating", "ready", "scanning", "paused", "error"];
  if (!states.includes(value.state)) throw new Error("\xC9tat du moteur antivirus invalide.");
  const quarantine = Array.isArray(value.quarantine) ? value.quarantine : [];
  if (quarantine.length > 100) throw new Error("Liste de quarantaine trop longue.");
  return {
    version: 1,
    capable: true,
    installed: value.installed === true,
    enabled: value.enabled === true,
    state: value.state,
    commandId: idPattern.test(value.commandId || "") ? value.commandId : "",
    engineVersion: text(value.engineVersion, 80),
    signatureVersion: text(value.signatureVersion, 80),
    signatureAt: number2(value.signatureAt),
    lastScanAt: number2(value.lastScanAt),
    lastUpdateAt: number2(value.lastUpdateAt),
    scannedFiles: number2(value.scannedFiles),
    pendingFiles: number2(value.pendingFiles),
    errors: number2(value.errors),
    quarantineTotal: Math.max(quarantine.length, Math.min(100, number2(value.quarantineTotal))),
    message: text(value.message, 700),
    coverage: "reactive",
    realtimeZones: Math.min(20, number2(value.realtimeZones)),
    skippedFiles: number2(value.skippedFiles),
    completedPasses: number2(value.completedPasses),
    scope: Array.isArray(value.scope) ? value.scope.slice(0, 26).map((p) => text(p, 700)) : [],
    quarantine: quarantine.map((row) => {
      if (!idPattern.test(row.id) || !["quarantined", "detected", "restored"].includes(row.status))
        throw new Error("Entr\xE9e de quarantaine invalide.");
      return {
        id: row.id,
        status: row.status,
        path: text(row.path, 700),
        threat: text(row.threat, 300),
        size: number2(row.size),
        detectedAt: number2(row.detectedAt)
      };
    })
  };
}
__name(antivirusSnapshot, "antivirusSnapshot");

// ../lib/wolfguard/endpoint-spec.mjs
var ENDPOINT_FIXES = ["fix-smb1", "fix-rdp", "fix-guest", "fix-autologon", "fix-asr-audit", "fix-asr-block"];
var ENDPOINT_COMMANDS = ["enable-protection", "harden", "quick-scan", "refresh", "collect-logs", ...ENDPOINT_FIXES];
var AGENT_LOG_MAX_CHARS = 64e3;
var DEFAULT_ENDPOINT_POLICY = Object.freeze({ mode: "protect", realtime: true, firewall: true, webFilter: Object.freeze({ enabled: true, dns: true, threats: true, phishing: true, domains: [], addresses: [], allow: [] }) });
var text2 = /* @__PURE__ */ __name((value, max = 500) => typeof value === "string" ? value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").slice(0, max) : "", "text");
var state = /* @__PURE__ */ __name((value) => ["enabled", "disabled", "unknown", "unsupported", "passive"].includes(value) ? value : "unknown", "state");
function endpointInventory(value) {
  if (!value || typeof value !== "object") return null;
  const result = {};
  for (const field of [
    "hostname",
    "username",
    "agentUser",
    "domain",
    "os",
    "osVersion",
    "architecture",
    "manufacturer",
    "model",
    "cpu",
    "bootTime"
  ])
    result[field] = text2(value[field], 200);
  for (const field of ["memoryBytes", "logicalProcessors"])
    result[field] = Number.isSafeInteger(value[field]) && value[field] >= 0 ? value[field] : 0;
  result.domainJoined = value.domainJoined === true;
  result.addresses = Array.isArray(value.addresses) ? value.addresses.slice(0, 20).map((v) => text2(v, 80)) : [];
  for (const field of ["biosVersion", "biosDate", "serialNumber", "boardModel", "chassis", "firmware", "installDate", "timeZone"])
    result[field] = text2(value[field], 120);
  result.memorySlots = Number.isSafeInteger(value.memorySlots) && value.memorySlots >= 0 ? Math.min(value.memorySlots, 64) : 0;
  const size = /* @__PURE__ */ __name((v) => Number.isSafeInteger(v) && v >= 0 ? v : 0, "size");
  result.gpus = Array.isArray(value.gpus) ? value.gpus.slice(0, 4).map((row) => ({ name: text2(row?.name, 120), memoryBytes: size(row?.memoryBytes), driver: text2(row?.driver, 60) })) : [];
  result.memoryModules = Array.isArray(value.memoryModules) ? value.memoryModules.slice(0, 16).map((row) => ({ capacity: size(row?.capacity), speed: size(row?.speed), manufacturer: text2(row?.manufacturer, 60) })) : [];
  result.physicalDisks = Array.isArray(value.physicalDisks) ? value.physicalDisks.slice(0, 8).map((row) => ({ name: text2(row?.name, 120), kind: text2(row?.kind, 20), size: size(row?.size), health: text2(row?.health, 30) })) : [];
  result.battery = value.battery && typeof value.battery === "object" ? { percent: Math.min(100, size(value.battery.percent)), status: text2(value.battery.status, 40) } : null;
  result.gateway = text2(value.gateway, 80);
  result.dnsServers = Array.isArray(value.dnsServers) ? value.dnsServers.slice(0, 4).map((v) => text2(v, 80)) : [];
  result.adapters = Array.isArray(value.adapters) ? value.adapters.slice(0, 10).map((row) => ({ name: text2(row?.name, 80), mac: text2(row?.mac, 40), speed: text2(row?.speed, 30) })) : [];
  result.drives = Array.isArray(value.drives) ? value.drives.slice(0, 26).map((row) => ({
    name: text2(row?.name, 80),
    size: Number.isSafeInteger(row?.size) && row.size >= 0 ? row.size : 0,
    free: Number.isSafeInteger(row?.free) && row.free >= 0 ? row.free : 0
  })) : [];
  return result;
}
__name(endpointInventory, "endpointInventory");
var tri = /* @__PURE__ */ __name((value) => value === "yes" || value === "no" ? value : "unknown", "tri");
var count = /* @__PURE__ */ __name((value, max = 1e5) => Number.isSafeInteger(value) && value >= 0 ? Math.min(max, value) : -1, "count");
var POSTURE_TRI_FIELDS = [
  "diskEncryption",
  "secureBoot",
  "tpm",
  "pendingReboot",
  "rdpEnabled",
  "uacEnabled",
  "autoLogon",
  "guestEnabled",
  "smb1Enabled",
  "sshRootLogin",
  "autoUpdates"
];
function endpointPosture(value) {
  if (!value || typeof value !== "object") return null;
  const result = {};
  for (const field of POSTURE_TRI_FIELDS) result[field] = tri(value[field]);
  result.asrMode = ["off", "audit", "block"].includes(value.asrMode) ? value.asrMode : "unknown";
  result.lastUpdateAt = Number.isSafeInteger(value.lastUpdateAt) && value.lastUpdateAt > 0 ? value.lastUpdateAt : 0;
  for (const field of ["pendingUpdates", "listeningPorts", "localAdmins", "screenLockSeconds"])
    result[field] = count(value[field], 1e7);
  return result;
}
__name(endpointPosture, "endpointPosture");
var SOFTWARE_MAX_ITEMS = 800;
function softwareInventory(value, now = Date.now()) {
  if (!value || !Number.isSafeInteger(value.collectedAt) || value.collectedAt > now + 3e5 || !Array.isArray(value.items))
    throw new Error("Inventaire des logiciels invalide.");
  const seen = /* @__PURE__ */ new Set();
  const items = [];
  for (const row of value.items) {
    const name = text2(row?.name, 160).trim();
    if (!name) continue;
    const version2 = text2(row?.version, 80).trim(), key2 = name.toLocaleLowerCase() + "\0" + version2;
    if (seen.has(key2)) continue;
    seen.add(key2);
    items.push({ name, version: version2, publisher: text2(row?.publisher, 120).trim() });
    if (items.length >= SOFTWARE_MAX_ITEMS) break;
  }
  items.sort((a, b) => a.name.localeCompare(b.name, "fr", { sensitivity: "base" }));
  const total = Number.isSafeInteger(value.total) && value.total >= items.length ? Math.min(value.total, 1e5) : items.length;
  return { version: 1, collectedAt: value.collectedAt, total, truncated: total > items.length, items };
}
__name(softwareInventory, "softwareInventory");
function systemMonitorSnapshot(value) {
  if (!value || value.scope !== "system") return null;
  const result = { scope: "system" };
  for (const field of ["processes", "services", "connections", "startupEntries"])
    result[field] = Number.isSafeInteger(value[field]) && value[field] >= 0 ? value[field] : 0;
  result.eventLogs = Array.isArray(value.eventLogs) ? value.eventLogs.slice(0, 8).map((v) => text2(v, 100)) : [];
  result.limitations = Array.isArray(value.limitations) ? value.limitations.slice(0, 8).map((v) => text2(v, 250)) : [];
  return result;
}
__name(systemMonitorSnapshot, "systemMonitorSnapshot");
function ownProtection(antivirus, now = Date.now()) {
  const installed = antivirus.installed, active = installed && antivirus.enabled;
  return {
    provider: "WolfGuard Antivirus / ClamAV",
    supported: true,
    antivirus: installed ? "enabled" : antivirus.state === "installing" ? "unknown" : "disabled",
    realtime: active ? antivirus.state === "error" ? "disabled" : "enabled" : "disabled",
    signatures: antivirus.signatureAt > 0 && antivirus.signatureAt <= now + 3e5 && now - antivirus.signatureAt <= 2 * 864e5 ? "enabled" : "disabled",
    signatureVersion: antivirus.signatureVersion
  };
}
__name(ownProtection, "ownProtection");
function independentWindowsProtection(snapshot, now = Date.now()) {
  if (!snapshot || snapshot.platform !== "win32") return snapshot;
  if (snapshot.wolfguardAntivirus) return { ...snapshot, ...ownProtection(snapshot.wolfguardAntivirus, now) };
  const warning = "Ancien agent : la protection WolfGuard n\u2019est pas confirm\xE9e. Mets \xE0 jour l\u2019agent.";
  return {
    ...snapshot,
    provider: "WolfGuard Antivirus / ClamAV",
    antivirus: "unknown",
    realtime: "unknown",
    signatures: "unknown",
    signatureVersion: "",
    warnings: [
      warning,
      ...(Array.isArray(snapshot.warnings) ? snapshot.warnings : []).filter((value) => value !== warning)
    ].slice(0, 8)
  };
}
__name(independentWindowsProtection, "independentWindowsProtection");
var WEB_FILTER_MAX = 500;
var DEFAULT_WEB_FILTER = Object.freeze({ enabled: true, dns: true, threats: true, phishing: true, domains: [], addresses: [], allow: [] });
function webFilterDomain(value) {
  let host = String(value ?? "").trim().toLowerCase();
  host = host.replace(/^[a-z][a-z0-9+.-]*:[/][/]/, "").split(/[/?#]/)[0];
  host = host.slice(host.lastIndexOf("@") + 1).replace(/:[0-9]{1,5}$/, "").replace(/^[*][.]/, "").replace(/[.]$/, "").replace(/^www[.]/, "");
  return host.length <= 253 && /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?[.])+[a-z][a-z0-9-]{1,62}$/.test(host) ? host : "";
}
__name(webFilterDomain, "webFilterDomain");
function ipv4Parts(text3) {
  const match = /^([0-9]{1,3})[.]([0-9]{1,3})[.]([0-9]{1,3})[.]([0-9]{1,3})$/.exec(text3);
  if (!match) return null;
  const parts = match.slice(1).map(Number);
  return parts.every((n) => n <= 255) ? parts : null;
}
__name(ipv4Parts, "ipv4Parts");
function ipv6Groups(text3) {
  if (!/^[0-9a-f:]+$/.test(text3) || text3.includes(":::")) return null;
  const halves = text3.split("::");
  if (halves.length > 2) return null;
  const side = /* @__PURE__ */ __name((part) => part === "" ? [] : part.split(":"), "side");
  const head = side(halves[0]), tail = halves.length === 2 ? side(halves[1]) : [];
  if ([...head, ...tail].some((group) => !/^[0-9a-f]{1,4}$/.test(group))) return null;
  if (halves.length === 1) return head.length === 8 ? head.map((group) => parseInt(group, 16)) : null;
  if (head.length + tail.length > 7) return null;
  return [...head, ...Array(8 - head.length - tail.length).fill("0"), ...tail].map((group) => parseInt(group, 16));
}
__name(ipv6Groups, "ipv6Groups");
function webFilterAddress(value) {
  const match = /^([0-9a-f:.]+)(?:[/]([0-9]{1,3}))?$/.exec(String(value ?? "").trim().toLowerCase());
  if (!match) return "";
  const [, address3, bits] = match;
  const v4 = ipv4Parts(address3);
  if (v4) {
    const length2 = bits === void 0 ? 32 : Number(bits);
    if (length2 < 8 || length2 > 32 || v4[0] === 0 || v4[0] === 127 || v4[0] >= 224) return "";
    const mask = length2 === 0 ? 0 : 4294967295 << 32 - length2 >>> 0;
    const number3 = (v4[0] << 24 | v4[1] << 16 | v4[2] << 8 | v4[3]) >>> 0, network = (number3 & mask) >>> 0;
    return [network >>> 24, network >>> 16 & 255, network >>> 8 & 255, network & 255].join(".") + (length2 === 32 ? "" : "/" + length2);
  }
  const v6 = ipv6Groups(address3);
  if (!v6) return "";
  const length = bits === void 0 ? 128 : Number(bits);
  if (length < 16 || length > 128 || v6.every((group) => group === 0) || v6.slice(0, 7).every((group) => group === 0) && v6[7] === 1 || (v6[0] & 65280) === 65280) return "";
  const masked = v6.map((group, index) => {
    const keep = Math.max(0, Math.min(16, length - index * 16));
    return keep === 0 ? 0 : group & (65535 << 16 - keep & 65535);
  });
  return masked.map((group) => group.toString(16)).join(":") + (length === 128 ? "" : "/" + length);
}
__name(webFilterAddress, "webFilterAddress");
function webFilterList(value, normalise, label) {
  const list = Array.isArray(value) ? value : [];
  const seen = /* @__PURE__ */ new Set();
  for (const entry of list) {
    const item = normalise(entry);
    if (!item) throw new Error(label + " invalide : " + String(entry).slice(0, 80));
    seen.add(item);
  }
  if (seen.size > WEB_FILTER_MAX) throw new Error("Le filtrage web accepte " + WEB_FILTER_MAX + " entr\xE9es par liste au plus.");
  return [...seen];
}
__name(webFilterList, "webFilterList");
function webFilterPolicy(value) {
  if (!value || typeof value !== "object") return { ...DEFAULT_WEB_FILTER, domains: [], addresses: [], allow: [] };
  return {
    // On unless explicitly turned off.
    enabled: value.enabled !== false,
    // Local DNS filter with a journal of the blocks (on unless explicitly turned off).
    dns: value.dns !== false,
    // Public list of known malware domains, downloaded by the agent itself (DNS filter only).
    threats: value.threats !== false,
    // Public list of known phishing domains, same source and same rules as the malware list.
    phishing: value.phishing !== false,
    domains: webFilterList(value.domains, webFilterDomain, "Domaine"),
    addresses: webFilterList(value.addresses, webFilterAddress, "Adresse IP"),
    // Domains never blocked, whatever the lists say (their subdomains included).
    allow: webFilterList(value.allow, webFilterDomain, "Domaine autoris\xE9")
  };
}
__name(webFilterPolicy, "webFilterPolicy");
function endpointPolicy(value) {
  if (!value || !["protect", "observe"].includes(value.mode) || typeof value.realtime !== "boolean" || typeof value.firewall !== "boolean")
    throw new Error("Politique de protection invalide.");
  return { mode: value.mode, realtime: value.realtime, firewall: value.firewall, webFilter: webFilterPolicy(value.webFilter) };
}
__name(endpointPolicy, "endpointPolicy");
function webFilterState(value) {
  if (!value || typeof value !== "object") return null;
  const count2 = /* @__PURE__ */ __name((item) => Number.isSafeInteger(item) && item >= 0 ? Math.min(item, 1e6) : 0, "count");
  return {
    state: ["active", "hosts", "disabled", "admin-required", "dns-failed", "unsupported"].includes(value.state) ? value.state : "unknown",
    domains: count2(value.domains),
    threats: count2(value.threats),
    phishing: count2(value.phishing),
    addresses: count2(value.addresses),
    listAt: Number.isSafeInteger(value.listAt) && value.listAt > 0 ? value.listAt : 0,
    message: text2(value.message, 300)
  };
}
__name(webFilterState, "webFilterState");
function endpointSnapshot(value, now = Date.now()) {
  if (!value || !Number.isSafeInteger(value.collectedAt) || value.collectedAt > now + 3e5 || value.collectedAt < now - 1728e5 || !Array.isArray(value.events) || value.events.length > 100)
    throw new Error("T\xE9l\xE9m\xE9trie de protection invalide ou p\xE9rim\xE9e.");
  const statuses = /* @__PURE__ */ new Set(["alert", "blocked", "quarantined", "removed", "cleaned", "failed", "info"]);
  const events = value.events.map((row) => {
    if (!row || typeof row.id !== "string" || !row.id || row.id.length > 200 || !statuses.has(row.status) || !Number.isSafeInteger(row.occurredAt) || row.occurredAt > now + 3e5 || row.occurredAt < 0)
      throw new Error("\xC9v\xE9nement de protection invalide.");
    const routine = row.status === "alert" && row.title === "\xC9chec de connexion au syst\xE8me";
    return {
      id: row.id,
      occurredAt: row.occurredAt,
      provider: text2(row.provider, 80),
      title: text2(row.title, 180) || "\xC9v\xE9nement de protection",
      detail: text2(row.detail, 1800),
      resource: text2(row.resource, 700),
      status: routine ? "info" : row.status,
      severity: routine ? "low" : ["critical", "high", "medium", "low", "info"].includes(row.severity) ? row.severity : "medium"
    };
  });
  const ownAntivirus = antivirusSnapshot(value.wolfguardAntivirus);
  if (ownAntivirus) value = { ...value, ...ownProtection(ownAntivirus, now) };
  else value = independentWindowsProtection(value, now);
  const metadata = {
    inventory: endpointInventory(value.inventory),
    posture: endpointPosture(value.posture),
    systemMonitor: systemMonitorSnapshot(value.systemMonitor),
    webFilter: webFilterState(value.webFilter)
  };
  return {
    ...metadata,
    ...ownAntivirus ? { wolfguardAntivirus: ownAntivirus } : {},
    version: 1,
    collectedAt: value.collectedAt,
    platform: ["win32", "linux", "darwin"].includes(value.platform) ? value.platform : "unknown",
    provider: text2(value.provider, 120),
    realtime: state(value.realtime),
    antivirus: state(value.antivirus),
    firewall: state(value.firewall),
    signatures: state(value.signatures),
    signatureVersion: text2(value.signatureVersion, 80),
    canEnforce: value.canEnforce === true,
    supported: value.supported === true,
    warnings: Array.isArray(value.warnings) ? value.warnings.slice(0, 8).map((item) => text2(item, 250)) : [],
    activeThreats: Number.isSafeInteger(value.activeThreats) && value.activeThreats >= 0 ? Math.min(1e4, value.activeThreats) : events.filter((row) => ["alert", "failed"].includes(row.status)).length,
    appliedRevision: Number.isSafeInteger(value.appliedRevision) && value.appliedRevision >= 0 ? value.appliedRevision : 0,
    events
  };
}
__name(endpointSnapshot, "endpointSnapshot");
function endpointHealth(snapshot, fresh = true, now = Date.now()) {
  snapshot = independentWindowsProtection(snapshot, now);
  if (!snapshot || !fresh) return "unknown";
  if (!snapshot.supported) return "unsupported";
  if (snapshot.activeThreats > 0) return "attention";
  const av = snapshot.wolfguardAntivirus;
  if (av?.quarantine?.some((row) => row.status === "detected") || av?.installed && av.enabled && (av.state === "error" || !av.signatureAt || now - av.signatureAt > 2 * 864e5 || av.errors > 0))
    return "attention";
  if ([snapshot.realtime, snapshot.antivirus, snapshot.firewall].some((value) => value === "disabled") || snapshot.signatures === "disabled")
    return "attention";
  if (snapshot.realtime === "enabled" && snapshot.antivirus === "enabled" && snapshot.firewall === "enabled" && snapshot.signatures === "enabled")
    return "protected";
  return "unknown";
}
__name(endpointHealth, "endpointHealth");

// ../lib/wolfguard/endpoints.mjs
init_retention();

// ../lib/wolfguard/certfr.mjs
init_access();
var ORIGIN = "https://cert.cyber.gouv.fr";
var HOUR2 = 36e5;
var VERSION = 1;
var CATALOG = "public/cert-fr/catalog-v1.json";
var DETAILS = "public/cert-fr/details-v1.json";
var clean = /* @__PURE__ */ __name((value, max = 500) => String(value ?? "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, max), "clean");
var normalize = /* @__PURE__ */ __name((value) => clean(value).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase(), "normalize");
var families = [
  ["openssh", /\bopenssh(?:[-_ ]?(?:server|client))?\b/i],
  ["openssl", /\bopenssl\b/i],
  ["nginx", /\bnginx\b/i],
  ["apache-httpd", /\b(?:apache(?:2| http(?: server|d)?)?|httpd)\b/i],
  ["tomcat", /\btomcat\b/i],
  ["firefox", /\bfirefox\b/i],
  ["chrome", /\b(?:google chrome|chromium|chrome)\b/i],
  ["edge", /\bmicrosoft edge\b/i],
  ["postgresql", /\bpostgresql(?:[- ]server)?\b/i],
  ["mysql", /\bmysql\b/i],
  ["mariadb", /\bmariadb\b/i],
  ["redis", /\bredis(?:[- ]server)?\b/i],
  ["docker", /\bdocker(?:\.io| engine)?\b/i],
  ["containerd", /\bcontainerd\b/i],
  ["curl", /\bcurl\b/i],
  ["sudo", /\bsudo\b/i],
  ["git", /\bgit(?: for windows)?\b/i],
  ["fortios", /\bforti(?:os|gate)\b/i],
  ["fortiproxy", /\bfortiproxy\b/i],
  ["pan-os", /\bpan[- ]os\b/i],
  ["esxi", /\besxi\b/i],
  ["vcenter", /\bvcenter\b/i],
  ["exchange", /\bexchange(?: server)?\b/i],
  ["iis", /\b(?:microsoft[- ]iis|internet information services)\b/i],
  ["windows-server", /\bwindows server\b/i],
  ["windows", /\bwindows\b/i],
  ["macos", /\bmac\s?os\b/i],
  ["debian", /\bdebian\b/i],
  ["ubuntu", /\bubuntu\b/i],
  ["linux-kernel", /\b(?:linux kernel|noyau linux)\b/i],
  ["office", /\b(?:microsoft (?:365|office)|office (?:365|20\d\d)|office)\b/i],
  ["acrobat", /\b(?:adobe (?:acrobat|reader)|acrobat)\b/i],
  ["sevenzip", /\b7[- ]?zip\b/i],
  ["python", /\bpython\b/i],
  ["nodejs", /\bnode\.?js\b/i],
  ["java", /\b(?:java|jdk|jre|openjdk)\b/i],
  ["forticlient", /\bforticlient\b/i],
  ["vmware-tools", /\bvmware tools\b/i],
  ["eset", /\beset\b/i]
];
var vendors = {
  "apache-httpd": "apache",
  tomcat: "apache",
  fortios: "fortinet",
  fortiproxy: "fortinet",
  "pan-os": "palo alto",
  esxi: "vmware",
  vcenter: "vmware",
  windows: "microsoft",
  "windows-server": "microsoft",
  iis: "microsoft",
  exchange: "microsoft",
  edge: "microsoft",
  macos: "apple",
  firefox: "mozilla",
  chrome: "google"
};
function productFamily(name) {
  const value = normalize(name).replace(/_/g, " ");
  if (/apache[- ]coyote/.test(value)) return null;
  if (/tomcat/.test(value)) return "tomcat";
  if (/windows server/.test(value)) return "windows-server";
  return families.find(([, pattern]) => pattern.test(value))?.[0] || null;
}
__name(productFamily, "productFamily");
function genericFamily(name) {
  const value = normalize(name).trim();
  return value.length >= 4 && value.length <= 120 && /^[a-z][a-z0-9 .+_-]+$/.test(value) && ![
    "http",
    "https",
    "ssh",
    "smtp",
    "imap",
    "pop3",
    "ldap",
    "server",
    "service",
    "unknown",
    "tcp",
    "udp",
    "apache-coyote"
  ].includes(value) ? "generic:" + value : null;
}
__name(genericFamily, "genericFamily");
function sameFamily(name, id) {
  return (productFamily(name) || genericFamily(name)) === id;
}
__name(sameFamily, "sameFamily");
function candidateTitle(entry, family) {
  if (family.startsWith("generic:")) {
    const term = family.slice(8).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp("(?:^|[^a-z0-9])" + term + "(?:$|[^a-z0-9])").test(entry.search);
  }
  return entry.family === family || !!vendors[family] && entry.search.includes(vendors[family]);
}
__name(candidateTitle, "candidateTitle");
function candidatePriority(entry, family) {
  if (entry.family === family) return 0;
  if (family === "office" && /microsoft/.test(entry.search)) return 1;
  if (family === "acrobat" && /adobe/.test(entry.search)) return 1;
  return 2;
}
__name(candidatePriority, "candidatePriority");
function version(value) {
  const m = /^(\d+(?:\.\d+){1,3})(?:p(\d+))?$/i.exec(String(value));
  return m ? [...m[1].split(".").map(Number), ...m[2] === void 0 ? [] : [Number(m[2])]] : null;
}
__name(version, "version");
function compare(a, b) {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] || 0) - (b[i] || 0);
    if (d) return Math.sign(d);
  }
  return 0;
}
__name(compare, "compare");
function versionRelation(observed, description, family) {
  const actual = version(observed), text3 = normalize(description);
  if (!actual || ["windows", "windows-server", "macos", "debian", "ubuntu", "linux-kernel", "iis"].includes(family) || /sauf|exception|branche|uniquement|(?:\bet\b.*versions)|(?:\bou\b.*versions)/.test(text3))
    return "unknown";
  const number3 = "(\\d+(?:\\.\\d+){1,3}(?:p\\d+)?)";
  let m = new RegExp("versions?\\s+(?:de\\s+)?" + number3 + "\\s+(?:a|jusqu.a)\\s+" + number3 + "(?:\\b|$)").exec(text3);
  if (m) {
    if (/exclu|non compris/.test(text3)) return "unknown";
    return compare(actual, version(m[1])) >= 0 && compare(actual, version(m[2])) <= 0 ? "in-range" : "outside-range";
  }
  m = new RegExp("versions?\\s+(?:[0-9]+(?:\\.[0-9x]+)*\\s+)?anterieures?\\s+a\\s+" + number3 + "(?![a-z0-9_.-])").exec(
    text3
  );
  if (m) {
    const branch = /versions?\s+(\d+(?:\.\d+)*(?:\.x)?)\s+anterieures?/.exec(text3);
    if (branch) {
      const prefix = branch[1].replace(/\.x$/, "");
      if (observed !== prefix && !observed.startsWith(prefix + ".") && !observed.startsWith(prefix + "p"))
        return "outside-range";
    }
    return compare(actual, version(m[1])) < 0 ? "in-range" : "outside-range";
  }
  m = new RegExp("versions?\\s+" + number3 + "\\s+et\\s+anterieures?").exec(text3);
  if (m) return compare(actual, version(m[1])) <= 0 ? "in-range" : "outside-range";
  return "unknown";
}
__name(versionRelation, "versionRelation");
function observedProducts(report) {
  const products = [], keys = /* @__PURE__ */ new Set(), rows = Array.isArray(report?.results) ? report.results : [];
  const add = /* @__PURE__ */ __name((name, release, evidence, source) => {
    const family = productFamily(name) || genericFamily(name);
    if (!family) return;
    const v = clean(release, 100), key2 = family + "\0" + v + "\0" + source;
    if (keys.has(key2)) return;
    keys.add(key2);
    products.push({
      family,
      name: clean(name, 160),
      version: v,
      evidence: clean(evidence, 400),
      source: clean(source, 160)
    });
  }, "add");
  for (const item of (Array.isArray(report?.software) ? report.software : []).slice(0, 250))
    if (item && typeof item === "object")
      add(
        item.name,
        item.version,
        item.evidence || item.name + " " + (item.version || ""),
        item.source || "Inventaire du poste"
      );
  for (const row of rows.slice(0, 5e3)) {
    if (!row || typeof row !== "object") continue;
    const product = clean(row.product, 400), source = [row.address, row.port].filter((value) => value !== void 0 && value !== null).join(":"), detail = clean(row.detail, 1e3);
    if (product && !/port usuel|port conventionnel/.test(product)) {
      const openssh = /OpenSSH[_ /-](\d+(?:\.\d+)+(?:p\d+)?)/i.exec(product + " " + detail), server = /\b(?:nginx|Apache|OpenSSL|Tomcat|PostgreSQL|Redis|Microsoft-IIS)[/ ](\d+(?:\.\d+)+(?:p\d+)?)/i.exec(
        product
      );
      add(
        product,
        row.version || openssh?.[1] || server?.[1] || "",
        [product, row.version, detail].filter(Boolean).join(" \xB7 "),
        source
      );
    }
    if (row.checkId === "inventory") add(detail, "", detail, source);
  }
  products.sort((a, b) => (a.family.startsWith("generic:") ? 1 : 0) - (b.family.startsWith("generic:") ? 1 : 0));
  return {
    products: products.slice(0, 20),
    all: products,
    total: products.length,
    unidentified: rows.filter((row) => !row?.product && row?.transport !== "AUDIT").length
  };
}
__name(observedProducts, "observedProducts");
function reference(value, kind) {
  return typeof value === "string" && new RegExp("^CERT(?:FR|A|IST)-[0-9]{4}-" + (kind === "avis" ? "AVI" : "ALE") + "-[0-9]{3,5}$").test(value) ? value : null;
}
__name(reference, "reference");
function normalizeBulletin(raw, kind, modifiedAt) {
  const id = reference(raw?.reference, kind);
  if (!id) throw new Error("Bulletin CERT-FR invalide.");
  const affected = (Array.isArray(raw.affected_systems) ? raw.affected_systems : []).slice(0, 300).map((item) => ({
    name: clean(item?.product?.name, 160),
    vendor: clean(item?.product?.vendor?.name, 120),
    description: clean(item?.description, 1800)
  })).filter((item) => item.name);
  const cves = [
    ...new Set(
      (Array.isArray(raw.cves) ? raw.cves : []).map((item) => item?.name).filter((id2) => typeof id2 === "string" && /^CVE-[0-9]{4}-[0-9]{4,9}$/.test(id2))
    )
  ].slice(0, 100);
  return {
    reference: id,
    kind,
    title: clean(raw.title, 300),
    url: ORIGIN + "/" + kind + "/" + id + "/",
    modifiedAt: clean(modifiedAt, 50),
    affected,
    cves,
    risks: (raw.risks || []).slice(0, 12).map((item) => clean(item?.description, 300)),
    summary: clean(raw.summary, 1800),
    solution: clean(raw.content, 1800),
    closed: !!raw.closed_at
  };
}
__name(normalizeBulletin, "normalizeBulletin");
async function readCache(env, key2) {
  try {
    const value = await env.BUCKET.get(key2);
    return value?.body ? await new Response(value.body).json() : null;
  } catch {
    return null;
  }
}
__name(readCache, "readCache");
async function writeCache(env, key2, value) {
  try {
    await env.BUCKET.put(key2, JSON.stringify(value), { httpMetadata: { contentType: "application/json" } });
  } catch {
  }
}
__name(writeCache, "writeCache");
async function fetchJSON(env, url, limit, deadline) {
  const timeout = Math.min(7e3, deadline - Date.now());
  if (timeout <= 0) throw new Error("D\xE9lai de consultation atteint.");
  const fetcher2 = env.LOCAL_TEST_ORIGIN && typeof env.CERTFR_FETCH === "function" ? env.CERTFR_FETCH : fetch;
  const controller = new AbortController(), timer = setTimeout(() => controller.abort(), timeout);
  try {
    const response = await fetcher2(url, {
      headers: { Accept: "application/json" },
      redirect: "manual",
      signal: controller.signal,
      credentials: "omit",
      referrerPolicy: "no-referrer"
    });
    if (!response.ok) throw new Error("API CERT-FR indisponible.");
    let count2 = 0;
    const parts = [];
    for await (const part of response.body) {
      count2 += part.byteLength;
      if (count2 > limit) throw new Error("R\xE9ponse CERT-FR trop volumineuse.");
      parts.push(part);
    }
    const all = new Uint8Array(count2);
    let offset = 0;
    for (const part of parts) {
      all.set(part, offset);
      offset += part.length;
    }
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(all));
  } finally {
    clearTimeout(timer);
  }
}
__name(fetchJSON, "fetchJSON");
var catalogChecked = 0;
async function catalog(env, now, deadline) {
  const saved = await readCache(env, CATALOG);
  if (saved?.version === VERSION && Array.isArray(saved.entries) && now - saved.fetchedAt >= 0 && (now - saved.fetchedAt < HOUR2 || now - catalogChecked >= 0 && now - catalogChecked < HOUR2 && now - saved.fetchedAt < 24 * HOUR2))
    return { ...saved, stale: false };
  try {
    const values = await Promise.all(
      ["avis", "alerte"].map(async (kind) => {
        const rows = await fetchJSON(env, ORIGIN + "/" + kind + "/json/", 10 * 1024 * 1024, deadline);
        if (!Array.isArray(rows) || rows.length > 4e4) throw new Error("Catalogue invalide.");
        return rows.map((row) => ({
          reference: reference(row?.reference, kind),
          kind,
          title: clean(row?.title, 300),
          modifiedAt: clean(row?.last_revision_date, 50)
        })).filter((row) => row.reference);
      })
    );
    const value = {
      version: VERSION,
      fetchedAt: now,
      entries: values.flat().sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt))
    };
    const unchanged = saved?.version === VERSION && Array.isArray(saved.entries) && saved.entries.length === value.entries.length && saved.entries[0]?.reference === value.entries[0]?.reference && saved.entries[0]?.modifiedAt === value.entries[0]?.modifiedAt;
    if (unchanged && now - saved.fetchedAt < 24 * HOUR2) catalogChecked = now;
    else await writeCache(env, CATALOG, value);
    return { ...value, stale: false };
  } catch (error) {
    if (saved?.version === VERSION && Array.isArray(saved.entries) && now >= saved.fetchedAt && now - saved.fetchedAt < 7 * 864e5)
      return { ...saved, stale: true };
    throw error;
  }
}
__name(catalog, "catalog");
async function consultCERTFR(report, env, now = Date.now(), { offset = 0 } = {}) {
  const observedAll = observedProducts(report), start = Number.isSafeInteger(offset) && offset > 0 && offset < observedAll.total ? offset : 0, observed = { ...observedAll, products: observedAll.all.slice(start, start + 20) }, nextOffset = start + 20 < observedAll.total ? start + 20 : null, base = {
    provider: "CERT-FR",
    api: ORIGIN + "/openapi",
    version: VERSION,
    checkedAt: new Date(now).toISOString(),
    products: observed.products,
    productsTotal: observed.total,
    unidentified: observed.unidentified,
    findings: [],
    bulletinsExamined: 0,
    candidates: 0,
    omitted: 0,
    failures: 0,
    stale: false,
    offset: start,
    nextOffset
  };
  if (!observed.products.length)
    return {
      ...base,
      status: "no-products",
      message: "Aucun produit identifiable dans ce relev\xE9. L\u2019identification des produits et versions est n\xE9cessaire pour consulter les avis pertinents."
    };
  const deadline = Date.now() + 24e3;
  let index;
  try {
    index = await catalog(env, now, deadline);
  } catch {
    return {
      ...base,
      status: "unavailable",
      message: "Le CERT-FR n\u2019a pas pu \xEAtre consult\xE9. L\u2019applicabilit\xE9 des vuln\xE9rabilit\xE9s reste inconnue."
    };
  }
  base.catalogCheckedAt = new Date(index.fetchedAt).toISOString();
  base.stale = index.stale;
  const titles = index.entries.map((entry) => ({
    ...entry,
    family: productFamily(entry.title),
    search: normalize(entry.title)
  }));
  const queues = observed.products.map((product) => {
    const matches = titles.filter((entry) => candidateTitle(entry, product.family)).sort(
      (a, b) => candidatePriority(a, product.family) - candidatePriority(b, product.family) || b.modifiedAt.localeCompare(a.modifiedAt)
    ), alerts = matches.filter((entry) => entry.kind === "alerte"), advisories = matches.filter((entry) => entry.kind === "avis");
    return [...alerts.slice(0, 2), ...advisories, ...alerts.slice(2)];
  });
  const candidates = new Map(queues.flat().map((entry) => [entry.reference, entry]));
  base.candidates = candidates.size;
  const selected = /* @__PURE__ */ new Map();
  for (let depth = 0; selected.size < 20 && depth < Math.max(0, ...queues.map((queue) => queue.length)); depth++)
    for (const queue of queues) {
      const row = queue[depth];
      if (row) selected.set(row.reference, row);
      if (selected.size >= 20) break;
    }
  base.omitted = Math.max(0, candidates.size - selected.size);
  const saved = await readCache(env, DETAILS), details = saved?.version === VERSION && saved.entries && typeof saved.entries === "object" ? saved.entries : {};
  const entries = [...selected.values()];
  let cursor = 0, detailsChanged = false;
  await Promise.all(
    Array.from({ length: Math.min(4, entries.length) }, async () => {
      while (cursor < entries.length) {
        const entry = entries[cursor++];
        let bulletin = details[entry.reference]?.modifiedAt === entry.modifiedAt ? details[entry.reference]?.bulletin : null;
        if (!bulletin) {
          try {
            const raw = await fetchJSON(
              env,
              ORIGIN + "/" + entry.kind + "/" + entry.reference + "/json/",
              1024 * 1024,
              deadline
            );
            bulletin = normalizeBulletin(raw, entry.kind, entry.modifiedAt);
            if (bulletin.reference !== entry.reference) throw new Error("R\xE9f\xE9rence incoh\xE9rente.");
            details[entry.reference] = { modifiedAt: entry.modifiedAt, fetchedAt: now, bulletin };
            detailsChanged = true;
          } catch {
            base.failures++;
            continue;
          }
        }
        base.bulletinsExamined++;
        for (const product of observed.products) {
          const systems = bulletin.affected.filter((system) => sameFamily(system.name, product.family));
          if (!systems.length) continue;
          const relations = systems.map((system) => ({
            system,
            relation: versionRelation(product.version, system.description, product.family)
          }));
          if (relations.every((item) => item.relation === "outside-range")) continue;
          const matched = relations.filter((item) => item.relation !== "outside-range"), inRange = matched.some((item) => item.relation === "in-range");
          base.findings.push({
            ...bulletin,
            product: product.name,
            version: product.version,
            source: product.source,
            evidence: product.evidence,
            applicability: inRange ? "version-in-range" : "needs-verification",
            affected: matched.slice(0, 12).map((item) => item.system.description)
          });
        }
      }
    })
  );
  const keep = [];
  let cacheBytes = 0;
  for (const entry of Object.entries(details).sort((a, b) => b[1].fetchedAt - a[1].fetchedAt)) {
    const size = new TextEncoder().encode(JSON.stringify(entry)).length;
    if (keep.length >= 300 || cacheBytes + size > 4 * 1024 * 1024) break;
    keep.push(entry);
    cacheBytes += size;
  }
  if (detailsChanged) await writeCache(env, DETAILS, { version: VERSION, entries: Object.fromEntries(keep) });
  base.findings.sort(
    (a, b) => (a.applicability === "version-in-range" ? 0 : 1) - (b.applicability === "version-in-range" ? 0 : 1) || (a.kind === "alerte" ? 0 : 1) - (b.kind === "alerte" ? 0 : 1) || b.modifiedAt.localeCompare(a.modifiedAt)
  );
  base.findingsTotal = base.findings.length;
  const bounded = [];
  let analysisBytes = new TextEncoder().encode(JSON.stringify({ ...base, findings: [] })).length;
  for (const finding of base.findings) {
    const size = new TextEncoder().encode(JSON.stringify(finding)).length;
    if (bounded.length >= 60 || analysisBytes + size > 45e4) break;
    bounded.push(finding);
    analysisBytes += size;
  }
  base.findings = bounded;
  base.findingsOmitted = base.findingsTotal - bounded.length;
  return {
    ...base,
    status: base.stale ? "stale" : base.failures || base.omitted || base.findingsOmitted || nextOffset !== null ? "partial" : "ready",
    message: base.findings.length ? "Des avis CERT-FR correspondent aux produits observ\xE9s. V\xE9rifie les conditions et les correctifs de l\u2019\xE9diteur." : "Aucune correspondance dans les bulletins examin\xE9s. Cela ne confirme pas l\u2019absence de vuln\xE9rabilit\xE9."
  };
}
__name(consultCERTFR, "consultCERTFR");
var analysisContext = /* @__PURE__ */ __name((id) => "WolfGuard CERT-FR analysis v1:" + id, "analysisContext");
async function cachedAnalysis(env, row) {
  try {
    const saved = await env.DB.prepare("SELECT * FROM scan_intelligence WHERE job_id=? AND report_revision=?").bind(row.id, row.revision).first();
    if (!saved) return null;
    return await open(saved.result_cipher, analysisContext(row.id), env);
  } catch {
    return null;
  }
}
__name(cachedAnalysis, "cachedAnalysis");
async function analyzeScan(env, row, report, now) {
  const previous = await cachedAnalysis(env, row), age = previous ? now - Date.parse(previous.checkedAt) : Infinity;
  if (previous && previous.version === VERSION && age >= 0 && age < (previous.status === "unavailable" ? 6e4 : 15 * 6e4))
    return previous;
  const result = await consultCERTFR(report, env, now), cipher = await seal(result, analysisContext(row.id), env);
  await env.DB.prepare(
    "INSERT INTO scan_intelligence(job_id,report_revision,result_cipher,checked_at) SELECT ?,?,?,? WHERE EXISTS(SELECT 1 FROM scan_jobs WHERE id=? AND revision=? AND status NOT IN ('queued','running')) ON CONFLICT(job_id) DO UPDATE SET report_revision=excluded.report_revision,result_cipher=excluded.result_cipher,checked_at=excluded.checked_at"
  ).bind(row.id, row.revision, cipher, now, row.id, row.revision).run();
  return result;
}
__name(analyzeScan, "analyzeScan");

// ../lib/wolfguard/endpoints.mjs
init_access();
var withoutLogs = /* @__PURE__ */ __name((result) => {
  if (!result || typeof result.logs !== "string") return result;
  const { logs, ...rest } = result;
  return { ...rest, hasLogs: logs.length > 0 };
}, "withoutLogs");
var idOK = /* @__PURE__ */ __name((value) => typeof value === "string" && /^[a-f0-9]{32}$/.test(value), "idOK");
var canReadEndpoints = /* @__PURE__ */ __name((user, now) => can(user, "edr.read", now) || can(user, "agents.read", now) && can(user, "scan.vulnerability.read", now), "canReadEndpoints");
async function handleEndpointAPI(request, env, now, h) {
  const { fail: fail2, json: json2, body, seal: seal2, open: open2, agentAuth, authorize: authorize2, random: random4, digest: digest2 } = h, url = new URL(request.url), path2 = url.pathname;
  const eventFingerprint = /* @__PURE__ */ __name((event2) => digest2("event-rule:" + event2.provider + "|" + event2.title), "eventFingerprint");
  const ignoredFingerprints = /* @__PURE__ */ __name(async (agentId) => new Set(
    (await env.DB.prepare("SELECT fingerprint FROM endpoint_ignore_rules WHERE agent_id IN (?, '*')").bind(agentId).all()).results.map((row) => row.fingerprint)
  ), "ignoredFingerprints");
  const policyFor = /* @__PURE__ */ __name(async () => {
    const row = await env.DB.prepare("SELECT * FROM endpoint_global_policy WHERE id=1").first();
    return row ? { policy: await open2(row.policy_cipher, "global:endpoint-policy"), revision: row.revision } : { policy: { ...DEFAULT_ENDPOINT_POLICY }, revision: 0 };
  }, "policyFor");
  async function issuerAllowed(command) {
    const row = await env.DB.prepare(
      "SELECT * FROM users WHERE id=? AND disabled_at IS NULL AND credential_pending=0 AND code_version=?"
    ).bind(command.requested_by, command.user_version).first();
    if (!row) return false;
    const user2 = { id: row.id, role: row.role, permissions: await userPolicy(row, env) };
    return can(user2, "edr.manage", now) && await accessibleAgent(env, user2, command.agent_id, now, "edr.manage");
  }
  __name(issuerAllowed, "issuerAllowed");
  async function claim(agent2, canEnforce, antivirusCapable = false, pendingCommandId = "") {
    if (pendingCommandId) {
      const pending2 = await env.DB.prepare(
        "SELECT status,expires_at FROM endpoint_commands WHERE id=? AND agent_id=? AND generation=?"
      ).bind(pendingCommandId, agent2.id, agent2.generation).first();
      if (!pending2 || ["cancelled", "expired", "completed", "failed"].includes(pending2.status))
        return { cancelled: pendingCommandId };
    }
    const running = await env.DB.prepare(
      "SELECT * FROM endpoint_commands WHERE agent_id=? AND status='running' ORDER BY created_at LIMIT 1"
    ).bind(agent2.id).first();
    if (running && (running.expires_at <= now || !await issuerAllowed(running))) {
      await env.DB.prepare("UPDATE endpoint_commands SET status=? WHERE id=? AND status='running'").bind(running.expires_at <= now ? "expired" : "cancelled", running.id).run();
      return { cancelled: running.id };
    }
    await env.DB.prepare(
      "UPDATE endpoint_commands SET status='expired' WHERE agent_id=? AND status IN ('queued','running') AND expires_at<=?"
    ).bind(agent2.id, now).run();
    const current = await env.DB.prepare(
      "SELECT id FROM endpoint_commands WHERE agent_id=? AND status='running' AND expires_at>?"
    ).bind(agent2.id, now).first();
    if (current) return null;
    const queued = await env.DB.prepare(
      "SELECT * FROM endpoint_commands WHERE agent_id=? AND generation=? AND status='queued' AND expires_at>? AND ((?=1 AND action NOT LIKE 'av-%') OR action='refresh' OR (?=1 AND action LIKE 'av-%')) ORDER BY created_at,id LIMIT 1"
    ).bind(agent2.id, agent2.generation, now, canEnforce ? 1 : 0, antivirusCapable ? 1 : 0).first();
    if (!queued) return null;
    if (!await issuerAllowed(queued)) {
      await env.DB.prepare("UPDATE endpoint_commands SET status='cancelled' WHERE id=?").bind(queued.id).run();
      return null;
    }
    const lease = random4(32), claimed = await env.DB.prepare(
      "UPDATE endpoint_commands SET status='running',lease_hash=?,updated_at=? WHERE id=? AND status='queued' AND NOT EXISTS(SELECT 1 FROM endpoint_commands WHERE agent_id=? AND status='running') RETURNING id"
    ).bind(await digest2(lease), now, queued.id, agent2.id).first();
    return claimed ? { id: queued.id, action: queued.action, lease } : null;
  }
  __name(claim, "claim");
  if (path2.startsWith("/api/agent/edr/")) {
    const agent2 = await agentAuth();
    if (request.method !== "POST") fail2(405, "M\xE9thode inconnue.");
    if (path2 === "/api/agent/edr/result") {
      const data2 = await body(AGENT_LOG_MAX_CHARS * 4 + 16e3);
      if (!idOK(data2.id) || !/^[a-f0-9]{64}$/.test(data2.lease || "") || typeof data2.ok !== "boolean")
        fail2(400, "R\xE9sultat de protection invalide.");
      const command = await env.DB.prepare(
        "SELECT * FROM endpoint_commands WHERE id=? AND agent_id=? AND generation=? AND status='running' AND lease_hash=? AND expires_at>?"
      ).bind(data2.id, agent2.id, agent2.generation, await digest2(data2.lease), now).first();
      if (!command) fail2(409, "Cette action n\u2019est plus attribu\xE9e au poste.");
      if (!await issuerAllowed(command)) {
        await env.DB.prepare("UPDATE endpoint_commands SET status='cancelled' WHERE id=?").bind(command.id).run();
        fail2(409, "Les droits de cette action ont chang\xE9.");
      }
      const result2 = {
        ok: data2.ok,
        message: typeof data2.message === "string" ? data2.message.slice(0, 700) : "",
        code: typeof data2.code === "string" ? data2.code.slice(0, 80) : "",
        ...command.action === "collect-logs" && typeof data2.logs === "string" ? { logs: data2.logs.slice(-AGENT_LOG_MAX_CHARS) } : {}
      };
      await env.DB.prepare(
        "UPDATE endpoint_commands SET status=?,updated_at=?,result_cipher=? WHERE id=? AND status='running'"
      ).bind(data2.ok ? "completed" : "failed", now, await seal2(result2, command.id + ":endpoint-result"), command.id).run();
      return json2({ ok: true });
    }
    if (path2 === "/api/agent/edr/software") {
      let inventory;
      try {
        inventory = softwareInventory(await body(256e3), now);
      } catch (error) {
        fail2(400, error.message);
      }
      const written = await env.DB.prepare(
        `INSERT INTO endpoint_software(agent_id,generation,collected_at,received_at,fingerprint,software_cipher)
      SELECT ?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM scan_agents WHERE id=? AND generation=? AND revoked_at IS NULL)
      ON CONFLICT(agent_id) DO UPDATE SET generation=excluded.generation,collected_at=excluded.collected_at,received_at=excluded.received_at,fingerprint=excluded.fingerprint,software_cipher=excluded.software_cipher
      WHERE excluded.generation=endpoint_software.generation AND excluded.collected_at>endpoint_software.collected_at AND (excluded.fingerprint<>endpoint_software.fingerprint OR excluded.collected_at>endpoint_software.collected_at+79200000)`
      ).bind(
        agent2.id,
        agent2.generation,
        inventory.collectedAt,
        now,
        await digest2(JSON.stringify(inventory.items)),
        await seal2(inventory, agent2.id + ":endpoint-software"),
        agent2.id,
        agent2.generation
      ).run();
      return json2({ accepted: !!written.meta?.changes });
    }
    if (path2 === "/api/agent/edr/inventory") {
      const data2 = await body(64e3);
      const inventory = endpointInventory(data2?.inventory);
      if (!inventory) fail2(400, "Inventaire invalide.");
      const stored = await env.DB.prepare("SELECT snapshot_cipher FROM endpoint_states WHERE agent_id=? AND generation=?").bind(agent2.id, agent2.generation).first();
      if (!stored?.snapshot_cipher) return json2({ accepted: false });
      const previous = await open2(stored.snapshot_cipher, agent2.id + ":endpoint-state");
      const cipher2 = await seal2({ ...previous, inventory }, agent2.id + ":endpoint-state");
      const written = await env.DB.prepare("UPDATE endpoint_states SET snapshot_cipher=? WHERE agent_id=? AND generation=?").bind(cipher2, agent2.id, agent2.generation).run();
      return json2({ accepted: !!written.meta?.changes });
    }
    if (path2 !== "/api/agent/edr/report") fail2(404, "Adresse de protection inconnue.");
    let snapshot;
    try {
      snapshot = endpointSnapshot(await body(256e3), now);
    } catch (error) {
      fail2(400, error.message);
    }
    const publicIp = requestIP(request) || "";
    const ignored = await ignoredFingerprints(agent2.id);
    if (ignored.size && snapshot.events.length) {
      const kept = [];
      let droppedAlerts = 0;
      for (const event2 of snapshot.events) {
        if (ignored.has(await eventFingerprint(event2))) {
          if (["alert", "failed"].includes(event2.status)) droppedAlerts++;
        } else kept.push(event2);
      }
      snapshot = { ...snapshot, events: kept, activeThreats: Math.max(0, snapshot.activeThreats - droppedAlerts) };
    }
    if (!snapshot.inventory) {
      const stored = await env.DB.prepare("SELECT snapshot_cipher FROM endpoint_states WHERE agent_id=? AND generation=?").bind(agent2.id, agent2.generation).first();
      if (stored?.snapshot_cipher) {
        const previous = await open2(stored.snapshot_cipher, agent2.id + ":endpoint-state");
        if (previous.inventory) snapshot = { ...snapshot, inventory: previous.inventory };
      }
    }
    const cipher = await seal2({ ...snapshot, events: [], publicIp }, agent2.id + ":endpoint-state");
    const statements = [
      env.DB.prepare(
        `INSERT INTO endpoint_states(agent_id,generation,collected_at,received_at,snapshot_cipher)
      SELECT ?,?,?,?,? WHERE EXISTS(SELECT 1 FROM scan_agents WHERE id=? AND generation=? AND revoked_at IS NULL)
      ON CONFLICT(agent_id) DO UPDATE SET generation=excluded.generation,collected_at=excluded.collected_at,received_at=excluded.received_at,snapshot_cipher=excluded.snapshot_cipher
      WHERE excluded.generation=endpoint_states.generation AND excluded.collected_at>endpoint_states.collected_at`
      ).bind(agent2.id, agent2.generation, snapshot.collectedAt, now, cipher, agent2.id, agent2.generation)
    ];
    await retainRecentLogs(env, now);
    const informational = [];
    for (const event2 of snapshot.events) if (event2.status === "info") informational.push(await digest2(agent2.id + ":" + event2.id));
    const closing = /* @__PURE__ */ new Set();
    if (informational.length) {
      const known = await env.DB.prepare(
        "SELECT event_key FROM endpoint_events WHERE agent_id=? AND event_key IN (" + informational.map(() => "?").join(",") + ")"
      ).bind(agent2.id, ...informational).all();
      for (const row of known.results) closing.add(row.event_key);
    }
    statements.push(
      env.DB.prepare("DELETE FROM endpoint_events WHERE agent_id=? AND status='info' AND received_at<?").bind(agent2.id, now - 3 * 24 * 3600 * 1e3)
    );
    for (const event2 of snapshot.events) {
      if (event2.occurredAt < now - LOG_RETENTION_MS) continue;
      const key2 = await digest2(agent2.id + ":" + event2.id);
      if (event2.status === "info" && !closing.has(key2)) continue;
      const encrypted = await seal2(event2, agent2.id + ":endpoint-event:" + key2);
      statements.push(
        env.DB.prepare(
          `INSERT INTO endpoint_events(agent_id,event_key,occurred_at,received_at,status,severity,event_cipher)
        SELECT ?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM scan_agents WHERE id=? AND generation=? AND revoked_at IS NULL)
        ON CONFLICT(agent_id,event_key) DO UPDATE SET occurred_at=excluded.occurred_at,received_at=excluded.received_at,status=excluded.status,severity=excluded.severity,event_cipher=excluded.event_cipher,
        acknowledged_at=CASE WHEN endpoint_events.status<>excluded.status THEN NULL ELSE endpoint_events.acknowledged_at END,acknowledged_by=CASE WHEN endpoint_events.status<>excluded.status THEN NULL ELSE endpoint_events.acknowledged_by END
        WHERE excluded.occurred_at>=endpoint_events.occurred_at AND (excluded.status<>endpoint_events.status OR excluded.severity<>endpoint_events.severity OR excluded.occurred_at>endpoint_events.occurred_at)`
        ).bind(
          agent2.id,
          key2,
          event2.occurredAt,
          now,
          event2.status,
          event2.severity,
          encrypted,
          agent2.id,
          agent2.generation
        )
      );
    }
    const result = await env.DB.batch(statements), policy = await policyFor();
    const claimed = await claim(
      agent2,
      snapshot.canEnforce,
      snapshot.wolfguardAntivirus?.capable === true,
      snapshot.wolfguardAntivirus?.commandId || ""
    );
    return json2({
      accepted: !!result[0]?.meta?.changes,
      ...policy,
      command: claimed?.cancelled ? null : claimed,
      ...claimed?.cancelled ? { cancelCommand: claimed.cancelled } : {}
    });
  }
  const session = await authorize2(request, env, now), user = session.user;
  await retainRecentLogs(env, now);
  if (!canReadEndpoints(user, now))
    fail2(403, "Ton compte ne peut pas consulter la protection des postes.", { code: "PERMISSION_DENIED" });
  const manageEveryPoste = /* @__PURE__ */ __name(async () => {
    if (administrator(user, now)) return;
    const rows = await env.DB.prepare("SELECT id FROM scan_agents WHERE generation=? AND revoked_at IS NULL").bind(session.generation).all();
    for (const row of rows.results)
      if (!await accessibleAgent(env, user, row.id, now, "edr.manage"))
        fail2(403, "Ce r\xE9glage s\u2019applique \xE0 tous les postes : il faut le droit d\u2019administrer la protection de chacun.", {
          code: "PERMISSION_DENIED"
        });
  }, "manageEveryPoste");
  const permit = /* @__PURE__ */ __name(async (id, action = "agents.read") => {
    if (!idOK(id)) fail2(400, "Poste invalide.");
    if (!await accessibleAgent(env, user, id, now, action))
      fail2(403, "Ce poste ne fait pas partie de tes acc\xE8s.", { code: "PERMISSION_DENIED" });
    const agent2 = await env.DB.prepare("SELECT * FROM scan_agents WHERE id=? AND generation=? AND revoked_at IS NULL").bind(id, session.generation).first();
    if (!agent2) fail2(404, "Poste introuvable.");
    return agent2;
  }, "permit");
  if (path2 === "/api/edr" && request.method === "GET") {
    const rows = await env.DB.prepare(
      `SELECT a.*,s.snapshot_cipher,s.received_at,s.collected_at,
      (SELECT COUNT(*) FROM endpoint_events e WHERE e.agent_id=a.id AND e.status IN ('alert','failed') AND e.acknowledged_at IS NULL) AS alerts,
      (SELECT COUNT(*) FROM endpoint_events e WHERE e.agent_id=a.id AND e.status IN ('blocked','quarantined','removed','cleaned') AND e.occurred_at>=?) AS blocks
      FROM scan_agents a LEFT JOIN endpoint_states s ON s.agent_id=a.id AND s.generation=a.generation WHERE a.generation=? AND a.revoked_at IS NULL ORDER BY a.created_at DESC LIMIT 200`
    ).bind(now - 864e5, session.generation).all();
    const endpoints = [], shared = await policyFor();
    for (const row of rows.results) {
      if (!await accessibleAgent(env, user, row.id, now)) continue;
      const metadata2 = await open2(row.name_cipher, row.id + ":name"), snapshot = row.snapshot_cipher ? independentWindowsProtection(await open2(row.snapshot_cipher, row.id + ":endpoint-state"), now) : null, online = row.last_seen > now - REACHABLE_MS, fresh = online && !!row.received_at && now - row.received_at < REPORT_FRESH_MS && now - row.collected_at < REPORT_FRESH_MS;
      endpoints.push({
        id: row.id,
        ...metadata2,
        online,
        lastSeen: row.last_seen,
        receivedAt: row.received_at || null,
        collectedAt: row.collected_at || null,
        health: endpointHealth(snapshot, fresh, now),
        snapshot: snapshot ? { ...snapshot, events: void 0 } : null,
        alerts: row.alerts,
        blocks: row.blocks,
        policy: shared.policy,
        revision: shared.revision
      });
    }
    return json2({ endpoints, serverTime: now });
  }
  if (path2 === "/api/edr/ignore" && request.method === "GET") {
    const agent2 = await permit(url.searchParams.get("agentId"));
    const rows = await env.DB.prepare("SELECT * FROM endpoint_ignore_rules WHERE agent_id IN (?, '*') ORDER BY created_at DESC LIMIT 200").bind(agent2.id).all();
    return json2({
      rules: await Promise.all(
        rows.results.map(async (row) => ({
          id: row.id,
          scope: row.agent_id === "*" ? "all" : "agent",
          createdAt: row.created_at,
          ...await open2(row.label_cipher, row.id + ":endpoint-ignore")
        }))
      )
    });
  }
  if (path2 === "/api/edr/software" && request.method === "GET") {
    const agent2 = await permit(url.searchParams.get("id"));
    const row = await env.DB.prepare("SELECT * FROM endpoint_software WHERE agent_id=? AND generation=?").bind(agent2.id, agent2.generation).first();
    if (!row) return json2({ available: false });
    return json2({
      available: true,
      receivedAt: row.received_at,
      ...await open2(row.software_cipher, agent2.id + ":endpoint-software")
    });
  }
  if (path2 === "/api/edr/vulnerabilities" && request.method === "GET") {
    const agent2 = await permit(url.searchParams.get("id"));
    const software = await env.DB.prepare("SELECT * FROM endpoint_software WHERE agent_id=? AND generation=?").bind(agent2.id, agent2.generation).first();
    if (!software) return json2({ available: false, reason: "no-software" });
    const saved = await env.DB.prepare("SELECT * FROM endpoint_vulnerabilities WHERE agent_id=?").bind(agent2.id).first();
    const refresh = url.searchParams.get("refresh") === "1", kept = saved && saved.fingerprint === software.fingerprint ? await open2(saved.result_cipher, agent2.id + ":endpoint-vulnerabilities") : null;
    const continuing = !refresh && kept && kept.status !== "unavailable" && Number.isSafeInteger(kept.nextOffset) && now - saved.checked_at < 6 * 36e5;
    if (!refresh && kept && kept.status !== "unavailable" && !continuing && now - saved.checked_at < 6 * 36e5)
      return json2({ available: true, cached: true, ...kept });
    if (url.searchParams.get("cached") === "1")
      return kept && kept.status !== "unavailable" ? json2({ available: true, cached: true, ...kept }) : json2({ available: false, reason: "not-computed" });
    const inventory = await open2(software.software_cipher, agent2.id + ":endpoint-software");
    let result = await consultCERTFR(
      { software: inventory.items.slice(0, 250).map((row) => ({ name: row.name, version: row.version, source: "Inventaire du poste" })) },
      env,
      now,
      { offset: continuing ? kept.nextOffset : 0 }
    );
    if (result.status === "unavailable") return json2({ available: true, cached: false, ...continuing ? kept : result });
    if (continuing) {
      const seen = new Set(kept.findings.map((item) => item.reference + "|" + item.product + "|" + item.version)), findings = [...kept.findings, ...result.findings.filter((item) => !seen.has(item.reference + "|" + item.product + "|" + item.version))].sort((a, b) => (a.applicability === "version-in-range" ? 0 : 1) - (b.applicability === "version-in-range" ? 0 : 1)).slice(0, 150);
      result = {
        ...result,
        products: [...kept.products, ...result.products],
        findings,
        findingsTotal: (kept.findingsTotal || kept.findings.length) + result.findings.length,
        bulletinsExamined: kept.bulletinsExamined + result.bulletinsExamined,
        candidates: kept.candidates + result.candidates,
        omitted: kept.omitted + result.omitted,
        failures: kept.failures + result.failures,
        status: result.nextOffset !== null ? "partial" : kept.failures + result.failures || kept.omitted + result.omitted ? "partial" : "ready"
      };
    }
    if (result.findings.length && result.findings.length === result.findingsTotal) result.findingsOmitted = 0;
    await env.DB.prepare(
      `INSERT INTO endpoint_vulnerabilities(agent_id,fingerprint,checked_at,result_cipher) VALUES(?,?,?,?)
      ON CONFLICT(agent_id) DO UPDATE SET fingerprint=excluded.fingerprint,checked_at=excluded.checked_at,result_cipher=excluded.result_cipher`
    ).bind(agent2.id, software.fingerprint, continuing ? saved.checked_at : now, await seal2(result, agent2.id + ":endpoint-vulnerabilities")).run();
    return json2({ available: true, cached: false, ...result });
  }
  if (path2 === "/api/edr/command-logs" && request.method === "GET") {
    const commandId = url.searchParams.get("id");
    if (!idOK(commandId)) fail2(400, "Action invalide.");
    const row = await env.DB.prepare(
      "SELECT * FROM endpoint_commands WHERE id=? AND action='collect-logs' AND status='completed'"
    ).bind(commandId).first();
    if (!row) fail2(404, "Journal introuvable ou pas encore re\xE7u.");
    await permit(row.agent_id, "edr.manage");
    requirePermission(user, "edr.manage", fail2, now);
    const result = row.result_cipher ? await open2(row.result_cipher, row.id + ":endpoint-result") : null;
    return json2({
      id: row.id,
      agentId: row.agent_id,
      receivedAt: row.updated_at,
      logs: typeof result?.logs === "string" ? result.logs : ""
    });
  }
  if (path2 === "/api/edr/events" && request.method === "GET") {
    const id = url.searchParams.get("agentId");
    await permit(id);
    const before = url.searchParams.get("beforeAt"), key2 = url.searchParams.get("beforeKey");
    if (before !== null && (!/^[0-9]{1,16}$/.test(before) || !/^[a-f0-9]{64}$/.test(key2 || "")))
      fail2(400, "Position d\u2019historique invalide.");
    const rows = await env.DB.prepare(
      "SELECT * FROM endpoint_events WHERE agent_id=?" + (before !== null ? " AND (occurred_at<? OR (occurred_at=? AND event_key<?))" : "") + " ORDER BY occurred_at DESC,event_key DESC LIMIT 51"
    ).bind(...before !== null ? [id, Number(before), Number(before), key2] : [id]).all();
    const selected = rows.results.slice(0, 50), hidden = await ignoredFingerprints(id), events = await Promise.all(
      selected.map(async (row) => ({
        ...await open2(row.event_cipher, id + ":endpoint-event:" + row.event_key),
        key: row.event_key,
        acknowledgedAt: row.acknowledged_at
      }))
    ).then(async (list) => {
      const visible = [];
      for (const event2 of list) if (!hidden.has(await eventFingerprint(event2))) visible.push(event2);
      return visible;
    });
    const commands = await env.DB.prepare(
      "SELECT * FROM endpoint_commands WHERE agent_id=? ORDER BY created_at DESC LIMIT 10"
    ).bind(id).all();
    return json2({
      events,
      next: rows.results.length > 50 ? { beforeAt: selected.at(-1).occurred_at, beforeKey: selected.at(-1).event_key } : null,
      commands: await Promise.all(
        commands.results.map(async (row) => ({
          id: row.id,
          action: row.action,
          status: row.expires_at <= now && ["queued", "running"].includes(row.status) ? "expired" : row.status,
          createdAt: row.created_at,
          updatedAt: row.updated_at,
          // The journal itself is read on demand through /api/edr/command-logs.
          result: row.result_cipher ? withoutLogs(await open2(row.result_cipher, row.id + ":endpoint-result")) : null
        }))
      )
    });
  }
  if (request.method !== "POST") fail2(404, "Adresse de protection inconnue.");
  const data = await body(), agent = await permit(data.agentId, path2 === "/api/edr/acknowledge" ? "edr.acknowledge" : "edr.manage");
  if (path2 === "/api/edr/acknowledge") {
    requirePermission(user, "edr.acknowledge", fail2, now);
    if (!/^[a-f0-9]{64}$/.test(data.key || "")) fail2(400, "Alerte invalide.");
    await env.DB.prepare(
      "UPDATE endpoint_events SET acknowledged_at=?,acknowledged_by=? WHERE agent_id=? AND event_key=? AND acknowledged_at IS NULL"
    ).bind(now, user.id, agent.id, data.key).run();
    return json2({ ok: true });
  }
  if (path2 === "/api/edr/events/delete") {
    requirePermission(user, "edr.manage", fail2, now);
    const keys = Array.isArray(data.keys) ? [...new Set(data.keys)] : [];
    if (!keys.length || keys.length > 100 || keys.some((key2) => !/^[a-f0-9]{64}$/.test(key2 || "")))
      fail2(400, "S\xE9lection d\u2019\xE9v\xE9nements invalide.");
    await env.DB.prepare(
      "DELETE FROM endpoint_events WHERE agent_id=? AND event_key IN (" + keys.map(() => "?").join(",") + ")"
    ).bind(agent.id, ...keys).run();
    return json2({ ok: true, deleted: keys.length });
  }
  if (path2 === "/api/edr/ignore/remove") {
    requirePermission(user, "edr.manage", fail2, now);
    if (!idOK(data.id)) fail2(400, "R\xE8gle invalide.");
    const rule = await env.DB.prepare("SELECT agent_id FROM endpoint_ignore_rules WHERE id=? AND agent_id IN (?, '*')").bind(data.id, agent.id).first();
    if (rule?.agent_id === "*") await manageEveryPoste();
    await env.DB.prepare("DELETE FROM endpoint_ignore_rules WHERE id=? AND agent_id IN (?, '*')").bind(data.id, agent.id).run();
    return json2({ ok: true });
  }
  if (path2 === "/api/edr/ignore") {
    requirePermission(user, "edr.manage", fail2, now);
    if (!/^[a-f0-9]{64}$/.test(data.key || "")) fail2(400, "\xC9v\xE9nement invalide.");
    const scope = data.scope === "all" ? "all" : "agent";
    if (scope === "all") await manageEveryPoste();
    const source = await env.DB.prepare("SELECT * FROM endpoint_events WHERE agent_id=? AND event_key=?").bind(agent.id, data.key).first();
    if (!source) fail2(404, "\xC9v\xE9nement introuvable.");
    const event2 = await open2(source.event_cipher, agent.id + ":endpoint-event:" + source.event_key), fingerprint = await eventFingerprint(event2), owner = scope === "all" ? "*" : agent.id;
    const count2 = await env.DB.prepare("SELECT COUNT(*) AS count FROM endpoint_ignore_rules WHERE agent_id=?").bind(owner).first();
    if (count2.count >= 200) fail2(409, "Trop de r\xE8gles d\u2019exclusion : retire-en avant d\u2019en ajouter.");
    const id = random4(16);
    await env.DB.prepare(
      "INSERT OR IGNORE INTO endpoint_ignore_rules(id,agent_id,fingerprint,label_cipher,created_by,created_at) VALUES(?,?,?,?,?,?)"
    ).bind(id, owner, fingerprint, await seal2({ provider: event2.provider, title: event2.title }, id + ":endpoint-ignore"), user.id, now).run();
    const open_ = await env.DB.prepare(
      `SELECT agent_id,event_key,event_cipher FROM endpoint_events WHERE acknowledged_at IS NULL AND status IN ('alert','failed')${scope === "agent" ? " AND agent_id=?" : ""} ORDER BY occurred_at DESC LIMIT 1000`
    ).bind(...scope === "agent" ? [agent.id] : []).all();
    let acknowledged = 0;
    for (const row of open_.results) {
      const stored = await open2(row.event_cipher, row.agent_id + ":endpoint-event:" + row.event_key);
      if (await eventFingerprint(stored) !== fingerprint) continue;
      await env.DB.prepare("UPDATE endpoint_events SET acknowledged_at=?,acknowledged_by=? WHERE agent_id=? AND event_key=? AND acknowledged_at IS NULL").bind(now, user.id, row.agent_id, row.event_key).run();
      acknowledged++;
    }
    return json2({ ok: true, acknowledged });
  }
  requirePermission(user, "edr.manage", fail2, now);
  const metadata = await open2(agent.name_cipher, agent.id + ":name");
  if (!metadata.capabilities?.includes("endpoint-protection-v1"))
    fail2(409, "Mets \xE0 jour cet agent pour g\xE9rer sa protection.");
  if (path2 === "/api/edr/policy") {
    let policy;
    try {
      policy = endpointPolicy(data.policy);
    } catch (error) {
      fail2(400, error.message);
    }
    if (!Number.isSafeInteger(data.revision) || data.revision < 0) fail2(400, "R\xE9vision de politique invalide.");
    const cipher = await seal2(policy, "global:endpoint-policy"), current = await authorize2(request, env, now);
    requirePermission(current.user, "edr.manage", fail2, now);
    if (!await accessibleAgent(env, current.user, agent.id, now, "edr.manage"))
      fail2(403, "Le p\xE9rim\xE8tre de postes a chang\xE9.");
    await manageEveryPoste();
    const result = await env.DB.prepare(
      `INSERT INTO endpoint_global_policy(id,revision,policy_cipher,updated_by,updated_at)
      SELECT 1,1,?,?,? WHERE ?=0 AND NOT EXISTS(SELECT 1 FROM endpoint_global_policy WHERE id=1)`
    ).bind(cipher, user.id, now, data.revision).run();
    if (!result.meta.changes) {
      const update = await env.DB.prepare(
        "UPDATE endpoint_global_policy SET revision=revision+1,policy_cipher=?,updated_by=?,updated_at=? WHERE id=1 AND revision=?"
      ).bind(cipher, user.id, now, data.revision).run();
      if (!update.meta.changes) fail2(409, "Cette politique a chang\xE9. Actualise avant de r\xE9essayer.");
    }
    await env.DB.prepare(
      "UPDATE endpoint_commands SET status='cancelled' WHERE action='enable-protection' AND status IN ('queued','running')"
    ).run();
    return json2({ ok: true, revision: data.revision + 1, policy });
  }
  if (path2 === "/api/edr/command") {
    const ownAntivirus = antivirusCommand(data.action);
    if (!ENDPOINT_COMMANDS.includes(data.action) && !ownAntivirus) fail2(400, "Action de protection inconnue.");
    if (ownAntivirus) {
      const row = await env.DB.prepare("SELECT snapshot_cipher FROM endpoint_states WHERE agent_id=? AND generation=?").bind(agent.id, agent.generation).first();
      const snapshot = row?.snapshot_cipher ? await open2(row.snapshot_cipher, agent.id + ":endpoint-state") : null;
      if (!snapshot?.wolfguardAntivirus?.capable)
        fail2(409, "Mets \xE0 jour cet agent pour installer WolfGuard Antivirus.");
    }
    if (ENDPOINT_FIXES.includes(data.action) && !metadata.capabilities?.includes("endpoint-remediation-v1"))
      fail2(409, "Mets \xE0 jour cet agent pour appliquer des corrections.");
    if (data.action === "harden" && !metadata.capabilities?.includes("endpoint-harden-v1"))
      fail2(409, "Mets \xE0 jour cet agent pour configurer la protection compl\xE8te.");
    if (!user.id) fail2(403, "Active les comptes personnels avant de g\xE9rer les protections.");
    const current = await authorize2(request, env, now);
    requirePermission(current.user, "edr.manage", fail2, now);
    if (!await accessibleAgent(env, current.user, agent.id, now, "edr.manage"))
      fail2(403, "Le p\xE9rim\xE8tre de postes a chang\xE9.");
    if (data.action === "av-pause")
      await env.DB.prepare(
        "UPDATE endpoint_commands SET status='cancelled' WHERE agent_id=? AND action LIKE 'av-%' AND status IN ('queued','running')"
      ).bind(agent.id).run();
    const queued = await env.DB.prepare(
      "SELECT COUNT(*) n FROM endpoint_commands WHERE agent_id=? AND status IN ('queued','running') AND expires_at>?"
    ).bind(agent.id, now).first();
    if (queued.n >= 3) fail2(429, "Trois actions sont d\xE9j\xE0 en attente pour ce poste.");
    const id = random4(16), insert = await env.DB.prepare(
      `INSERT INTO endpoint_commands(id,agent_id,generation,requested_by,user_version,action,status,created_at,updated_at,expires_at)
      SELECT ?,?,?,?,?,?,'queued',?,?,? WHERE
      (SELECT COUNT(*) FROM endpoint_commands WHERE agent_id=? AND status IN ('queued','running') AND expires_at>?)<3
      AND EXISTS(SELECT 1 FROM users WHERE id=? AND code_version=? AND disabled_at IS NULL)
      AND EXISTS(SELECT 1 FROM scan_agents WHERE id=? AND generation=? AND revoked_at IS NULL)`
    ).bind(
      id,
      agent.id,
      session.generation,
      user.id,
      session.user_version,
      data.action,
      now,
      now,
      now + WAKE_MS,
      agent.id,
      now,
      user.id,
      session.user_version,
      agent.id,
      session.generation
    ).run();
    if (!insert.meta.changes)
      fail2(409, "Le poste, les droits ou les actions en attente ont chang\xE9. Actualise avant de r\xE9essayer.");
    return json2({ id, status: "queued" }, 201);
  }
  fail2(404, "Adresse de protection inconnue.");
}
__name(handleEndpointAPI, "handleEndpointAPI");

// ../lib/wolfguard/ai.mjs
init_agent_access();

// ../lib/wolfguard/ai-input.mjs
function chatInput(value) {
  if (!value || typeof value.model !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,119}$/.test(value.model) || /cloud/i.test(value.model))
    throw new Error("Choisis un mod\xE8le local Ollama.");
  if (!Array.isArray(value.messages) || !value.messages.length || value.messages.length > 24)
    throw new Error("La conversation doit contenir entre 1 et 24 messages.");
  let size = 0;
  const messages = value.messages.map((message, index) => {
    if (!message || message.role !== (index % 2 ? "assistant" : "user") || typeof message.content !== "string" || !message.content.trim() || message.content.length > (message.role === "assistant" ? 2e4 : 12e3))
      throw new Error("Message invalide ou trop long.");
    size += message.content.length;
    return { role: message.role, content: message.content };
  });
  if (size > 48e3 || messages.at(-1).role !== "user")
    throw new Error("Conversation trop longue. D\xE9marre une nouvelle conversation.");
  return { model: value.model, messages };
}
__name(chatInput, "chatInput");

// ../lib/wolfguard/ai.mjs
init_access();
init_permissions();
init_permission_store();
init_presence();
var validId3 = /* @__PURE__ */ __name((value) => typeof value === "string" && /^[a-f0-9]{32}$/.test(value), "validId");
var pending = "('queued','running')";
async function expire(env, now) {
  await env.DB.prepare(`UPDATE ai_jobs SET status='failed' WHERE status IN ${pending} AND expires_at<=?`).bind(now).run();
  await env.DB.prepare("DELETE FROM ai_jobs WHERE created_at<?").bind(now - 36e5).run();
}
__name(expire, "expire");
async function ownerAllowed(env, row, now) {
  const user = await env.DB.prepare(
    "SELECT u.* FROM users u JOIN sessions s ON s.user_id=u.id WHERE u.id=? AND u.code_version=? AND u.disabled_at IS NULL AND u.credential_pending=0 AND s.token_hash=? AND s.user_version=u.code_version AND s.generation=? AND s.expires_at>? AND s.active_at>? AND s.generation=(SELECT generation FROM vault WHERE id=1)"
  ).bind(row.user_id, row.user_version, row.session_hash, row.generation, now, now - 36e5).first();
  if (!user) return false;
  user.permissions = await userPolicy(user, env);
  return can(user, "tools.write", now) && await accessibleAgent(env, user, row.agent_id, now, "tools.write");
}
__name(ownerAllowed, "ownerAllowed");
async function claimAI(env, agent, now, h) {
  await expire(env, now);
  const row = await env.DB.prepare(
    "SELECT * FROM ai_jobs WHERE agent_id=? AND generation=? AND status='queued' AND expires_at>? ORDER BY created_at LIMIT 1"
  ).bind(agent.id, agent.generation, now).first();
  if (!row) return null;
  if (!await ownerAllowed(env, row, now)) {
    await env.DB.prepare("UPDATE ai_jobs SET status='cancelled' WHERE id=? AND status='queued'").bind(row.id).run();
    return null;
  }
  const lease = h.random(32), claimed = await env.DB.prepare(
    "UPDATE ai_jobs SET status='running',lease_hash=?,expires_at=? WHERE id=? AND status='queued' RETURNING id"
  ).bind(await h.digest(lease), now + 6e5, row.id).first();
  return claimed ? { id: row.id, lease, ...await open(row.request_cipher, "WolfGuard AI request v1:" + row.id, env) } : null;
}
__name(claimAI, "claimAI");
async function updateAI(request, env, agent, now, h) {
  const { fail: fail2, json: json2 } = h;
  if (request.method !== "POST") fail2(404, "Adresse inconnue.");
  const data = await h.body(1e5);
  if (!validId3(data.id) || typeof data.lease !== "string" || !/^[a-f0-9]{64}$/.test(data.lease) || !["running", "completed", "failed"].includes(data.status))
    fail2(400, "R\xE9ponse IA invalide.");
  const row = await env.DB.prepare(
    "SELECT * FROM ai_jobs WHERE id=? AND agent_id=? AND generation=? AND lease_hash=? AND status='running' AND expires_at>?"
  ).bind(data.id, agent.id, agent.generation, await h.digest(data.lease), now).first();
  if (!row) return json2({ accepted: false, status: "cancelled" });
  if (!await ownerAllowed(env, row, now)) {
    await env.DB.prepare("UPDATE ai_jobs SET status='cancelled' WHERE id=? AND status='running'").bind(row.id).run();
    return json2({ accepted: false, status: "cancelled" });
  }
  let result = null;
  if (data.status !== "running") {
    const text3 = data.status === "completed" ? data.content : data.error;
    if (typeof text3 !== "string" || !text3.trim() || text3.length > 2e4) fail2(400, "R\xE9ponse IA invalide.");
    result = await seal(
      data.status === "completed" ? { content: text3 } : { error: text3 },
      "WolfGuard AI result v1:" + row.id,
      env
    );
  }
  const updated = await env.DB.prepare(
    "UPDATE ai_jobs SET status=?,result_cipher=COALESCE(?,result_cipher) WHERE id=? AND status='running' AND expires_at>?"
  ).bind(data.status, result, row.id, now).run();
  return json2({ accepted: Number(updated.meta?.changes) === 1, status: data.status });
}
__name(updateAI, "updateAI");
async function handleAI(request, env, now, h) {
  const { fail: fail2, json: json2 } = h, session = await h.authorize(request, env, now);
  requirePermission(session.user, "tools.write", fail2, now);
  await expire(env, now);
  const url = new URL(request.url);
  if (url.pathname === "/api/ai" && request.method === "POST") {
    const data = await h.body(1e5);
    if (!validId3(data.agentId) || !await accessibleAgent(env, session.user, data.agentId, now, "tools.write"))
      fail2(403, "Choisis un poste autoris\xE9.");
    let input;
    try {
      input = chatInput(data);
    } catch (error) {
      fail2(400, error.message);
    }
    const agent = await env.DB.prepare("SELECT * FROM scan_agents WHERE id=? AND generation=? AND revoked_at IS NULL").bind(data.agentId, session.generation).first();
    if (!agent || agent.last_seen <= now - 2e4) fail2(409, "Le poste est hors ligne. D\xE9marre son agent WolfGuard.");
    const metadata = await h.open(agent.name_cipher, agent.id + ":name");
    if (!metadata.capabilities?.includes("ai-chat-v1"))
      fail2(409, "Mets \xE0 jour l\u2019agent depuis Agents pour utiliser le chatbot local.");
    const id = h.random(16), cipher = await seal(input, "WolfGuard AI request v1:" + id, env);
    const created = await env.DB.prepare(
      `INSERT INTO ai_jobs(id,agent_id,user_id,user_version,session_hash,generation,status,request_cipher,created_at,expires_at) SELECT ?,?,?,?,?,?,'queued',?,?,? WHERE NOT EXISTS(SELECT 1 FROM ai_jobs WHERE agent_id=? AND status IN ${pending}) AND NOT EXISTS(SELECT 1 FROM scan_jobs WHERE agent_id=? AND status IN ('queued','running')) AND NOT EXISTS(SELECT 1 FROM remote_sessions WHERE agent_id=? AND status IN ('requested','preparing','active')) ON CONFLICT DO NOTHING RETURNING id`
    ).bind(
      id,
      agent.id,
      session.user.id,
      session.user_version,
      session.hash,
      session.generation,
      cipher,
      now,
      now + WAKE_MS,
      agent.id,
      agent.id,
      agent.id
    ).first();
    if (!created) fail2(409, "Ce poste est occup\xE9. Attends la fin du traitement en cours.");
    return json2({ id, status: "queued" }, 201);
  }
  if (["/api/ai", "/api/ai/cancel"].includes(url.pathname)) {
    const data = request.method === "POST" ? await h.body() : {}, id = data.id || url.searchParams.get("id");
    if (!validId3(id)) fail2(400, "Demande IA invalide.");
    const row = await env.DB.prepare("SELECT * FROM ai_jobs WHERE id=? AND user_id=? AND generation=?").bind(id, session.user.id, session.generation).first();
    if (!row) fail2(404, "Demande IA introuvable.");
    if (!await accessibleAgent(env, session.user, row.agent_id, now, "tools.write"))
      fail2(403, "Ce poste ne fait plus partie de tes acc\xE8s.");
    if (url.pathname.endsWith("/cancel") && request.method === "POST") {
      await env.DB.prepare(`UPDATE ai_jobs SET status='cancelled' WHERE id=? AND status IN ${pending}`).bind(id).run();
      return json2({ ok: true });
    }
    if (url.pathname === "/api/ai" && request.method === "GET")
      return json2({
        id,
        status: row.status,
        ...row.result_cipher ? await open(row.result_cipher, "WolfGuard AI result v1:" + id, env) : {},
        ...row.status === "failed" && !row.result_cipher ? { error: "Le traitement a expir\xE9. V\xE9rifie Ollama et le mod\xE8le sur le poste." } : {}
      });
  }
  fail2(404, "Adresse inconnue.");
}
__name(handleAI, "handleAI");

// ../lib/wolfguard/agents.mjs
init_remote();
init_permissions();
init_permission_store();

// ../lib/wolfguard/request.mjs
async function objectJSON(request, limit, fail2) {
  const reject = /* @__PURE__ */ __name(async (status, message) => {
    await request.body?.cancel().catch(() => {
    });
    fail2(status, message);
  }, "reject");
  const type = request.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase();
  if (type && type !== "application/json") return reject(415, "Utilise le format JSON pour cette requ\xEAte.");
  const declared = request.headers.get("Content-Length");
  if (declared !== null && (!/^\d+$/.test(declared) || !Number.isSafeInteger(Number(declared))))
    return reject(400, "Taille de requ\xEAte invalide.");
  if (declared !== null && Number(declared) > limit) return reject(413, "Requ\xEAte trop volumineuse.");
  if (!request.body) fail2(400, "Requ\xEAte vide.");
  const reader = request.body.getReader(), parts = [];
  let size = 0, complete = false;
  try {
    while (true) {
      const { done, value: value2 } = await reader.read();
      if (done) {
        complete = true;
        break;
      }
      size += value2.byteLength;
      if (size > limit) fail2(413, "Requ\xEAte trop volumineuse.");
      parts.push(value2);
    }
  } finally {
    if (!complete) await reader.cancel().catch(() => {
    });
    reader.releaseLock();
  }
  const bytes5 = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) {
    bytes5.set(part, offset);
    offset += part.byteLength;
  }
  let text3;
  try {
    text3 = new TextDecoder("utf-8", { fatal: true }).decode(bytes5);
  } catch {
    fail2(400, "Requ\xEAte JSON invalide.");
  }
  let depth = 0, quoted = false, escaped = false;
  for (const char of text3) {
    if (quoted) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') quoted = false;
    } else if (char === '"') quoted = true;
    else if (char === "{" || char === "[") {
      if (++depth > 64) fail2(400, "Requ\xEAte JSON trop imbriqu\xE9e.");
    } else if (char === "}" || char === "]") depth--;
  }
  let value;
  try {
    value = JSON.parse(text3);
  } catch {
    fail2(400, "Requ\xEAte JSON invalide.");
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) fail2(400, "Un objet JSON est attendu.");
  return value;
}
__name(objectJSON, "objectJSON");

// ../lib/wolfguard/agents.mjs
init_presence();
var encode = new TextEncoder();
var LAST_SEEN_WRITE_MS = 2 * 60 * 1e3;
var MAX_RESULT = 1024 * 1024;
var LEASE_MS = 3e4;
var PAIRING_TTL_MS = 60 * 60 * 1e3;
var ENROLL_WINDOW_MS = 15 * 60 * 1e3;
var ENROLL_REQUEST_TTL_MS = 24 * 3600 * 1e3;
async function handleAgentAPI(request, env, now, h) {
  const { fail: fail2, json: json2, random: random4, digest: digest2, authorize: authorize2, storageKey: storageKey2 } = h, path2 = new URL(request.url).pathname;
  const body = /* @__PURE__ */ __name((limit = 16e3) => objectJSON(request, limit, fail2), "body");
  const hex6 = /* @__PURE__ */ __name((bytes5) => [...new Uint8Array(bytes5)].map((n) => n.toString(16).padStart(2, "0")).join(""), "hex");
  const unhex = /* @__PURE__ */ __name((text3) => Uint8Array.from(text3.match(/../g) || [], (n) => parseInt(n, 16)), "unhex");
  const base64 = /* @__PURE__ */ __name((value) => {
    const bytes5 = new Uint8Array(value);
    let output = "";
    for (let i = 0; i < bytes5.length; i += 16e3) output += String.fromCharCode(...bytes5.subarray(i, i + 16e3));
    return btoa(output);
  }, "base64");
  async function seal2(value, aad2) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    return hex6(iv) + ":" + base64(
      await crypto.subtle.encrypt(
        { name: "AES-GCM", iv, additionalData: encode.encode("WolfGuard agent v1:" + aad2) },
        await storageKey2(env),
        encode.encode(JSON.stringify(value))
      )
    );
  }
  __name(seal2, "seal");
  async function open2(value, aad2) {
    if (!value) return null;
    const [iv, cipher] = value.split(":");
    return JSON.parse(
      new TextDecoder().decode(
        await crypto.subtle.decrypt(
          { name: "AES-GCM", iv: unhex(iv), additionalData: encode.encode("WolfGuard agent v1:" + aad2) },
          await storageKey2(env),
          Uint8Array.from(atob(cipher), (c) => c.charCodeAt(0))
        )
      )
    );
  }
  __name(open2, "open");
  async function agentAuth() {
    const token2 = /^Agent ([a-f0-9]{64})$/.exec(request.headers.get("Authorization") || "")?.[1];
    if (!token2) fail2(401, "Agent non associ\xE9.");
    const tokenHash = await digest2(token2);
    let row = await env.DB.prepare(
      "SELECT * FROM scan_agents WHERE token_hash=? AND revoked_at IS NULL AND generation=(SELECT generation FROM vault WHERE id=1)"
    ).bind(tokenHash).first();
    if (row && !(row.last_seen > now - LAST_SEEN_WRITE_MS)) {
      await env.DB.prepare("UPDATE scan_agents SET last_seen=? WHERE id=? AND revoked_at IS NULL").bind(now, row.id).run();
      row = { ...row, last_seen: now };
    }
    if (!row) {
      if (request.headers.get("X-WolfGuard-Self-Uninstall") === "1") {
        const retired = await env.DB.prepare("SELECT 1 AS found FROM scan_agents WHERE token_hash=? AND revoked_at IS NOT NULL AND revoked_at>?").bind(await digest2(token2), now - 90 * 24 * 36e5).first();
        if (retired) fail2(410, "Ce poste a \xE9t\xE9 retir\xE9 de WolfGuard.", { uninstall: true });
      }
      fail2(401, "Association expir\xE9e ou agent r\xE9voqu\xE9.");
    }
    return row;
  }
  __name(agentAuth, "agentAuth");
  const validId5 = /* @__PURE__ */ __name((value) => typeof value === "string" && /^[a-f0-9]{32}$/.test(value), "validId");
  const forgetEndpointData = /* @__PURE__ */ __name((id) => env.DB.batch(
    ["endpoint_states", "endpoint_software", "endpoint_vulnerabilities", "endpoint_ignore_rules", "endpoint_events", "endpoint_commands"].map(
      (table) => env.DB.prepare("DELETE FROM " + table + " WHERE agent_id=?").bind(id)
    )
  ), "forgetEndpointData");
  const remoteHelpers = { ...h, body, seal: seal2, open: open2, agentAuth };
  if (path2 === "/api/edr" || path2.startsWith("/api/edr/") || path2.startsWith("/api/agent/edr/"))
    return handleEndpointAPI(request, env, now, remoteHelpers);
  if (path2 === "/api/ai" || path2.startsWith("/api/ai/")) return handleAI(request, env, now, remoteHelpers);
  if (path2.startsWith("/api/remote/") || path2.startsWith("/api/agent/remote/"))
    return handleRemoteAPI(request, env, now, remoteHelpers);
  const changed = /* @__PURE__ */ __name((result) => Number(result?.meta?.changes || 0) > 0, "changed");
  async function expire2() {
    await retainRecentLogs(env, now);
    await env.DB.prepare(
      "UPDATE scan_jobs SET status=CASE WHEN status='queued' THEN 'expired' ELSE 'lost' END,updated_at=?,revision=revision+1 WHERE (status='queued' AND expires_at<=?) OR (status='running' AND (lease_until<=? OR expires_at<=?))"
    ).bind(now, now, now, now).run();
    const scoped = await env.DB.prepare(
      "SELECT j.*,u.id AS permission_user,u.role AS permission_role,u.permissions_cipher,u.disabled_at,u.credential_pending FROM scan_jobs j LEFT JOIN users u ON u.id=j.created_by WHERE j.created_by IS NOT NULL AND j.status IN ('queued','running')"
    ).all();
    for (const row of scoped.results) {
      const user = {
        id: row.permission_user,
        role: row.permission_role,
        permissions: row.permission_user ? await userPolicy({ id: row.permission_user, permissions_cipher: row.permissions_cipher }, env) : null
      }, spec = await open2(row.spec_cipher, row.id + ":spec"), kind = spec.workspace || (spec.passiveScope === "security" ? "vulnerability" : row.strategy);
      if (!row.permission_user || row.disabled_at !== null || row.credential_pending || !await accessibleAgent(env, user, row.agent_id, now, "scan." + kind + ".run") || !can(user, "scan." + kind + ".run", now) || !can(user, "scan." + kind + ".read", now))
        await env.DB.prepare(
          "UPDATE scan_jobs SET status='cancelled',updated_at=?,revision=revision+1 WHERE id=? AND status IN ('queued','running')"
        ).bind(now, row.id).run();
    }
  }
  __name(expire2, "expire");
  async function publicJob(row, includeResult = false, history = false) {
    const spec = await open2(row.spec_cipher, row.id + ":spec");
    return {
      id: row.id,
      agentId: row.agent_id,
      strategy: row.strategy,
      workspace: spec.workspace || (spec.passiveScope === "security" ? "vulnerability" : row.strategy),
      status: row.status,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      revision: row.revision,
      completed: row.completed,
      total: row.total,
      ...history ? { target: spec.target || "" } : {},
      ...includeResult ? { report: await open2(row.result_cipher, row.id + ":result"), spec } : {}
    };
  }
  __name(publicJob, "publicJob");
  if (path2 === "/api/agent/enroll/request" && request.method === "POST") {
    const { name, platform } = await body(2e3);
    if (typeof name !== "string" || !name.trim() || name.length > 100 || !["win32", "linux", "darwin"].includes(platform))
      fail2(400, "Demande invalide.");
    const vault = await env.DB.prepare("SELECT generation FROM vault WHERE id=1").first();
    if (!vault) fail2(409, "Service non initialis\xE9.");
    const windowOpen = await env.DB.prepare(
      "SELECT 1 AS ok FROM scan_pairings WHERE token_hash='enroll-window' AND generation=? AND expires_at>?"
    ).bind(vault.generation, now).first();
    if (!windowOpen)
      fail2(403, "Aucun ajout de poste n\u2019est autoris\xE9 pour le moment. Dans WolfGuard, ouvre S\xE9curit\xE9 > Agents > Ajouter un poste, puis relance cette commande.");
    const address3 = await addressContext(request, env);
    await env.DB.prepare("DELETE FROM scan_enroll_requests WHERE expires_at<=?").bind(now).run();
    const waiting = await env.DB.prepare(
      "SELECT COUNT(*) AS total, COALESCE(SUM(ip IS ?),0) AS mine FROM scan_enroll_requests WHERE generation=?"
    ).bind(address3.ip ?? null, vault.generation).first();
    if (waiting.total >= 5 || address3.ip && waiting.mine >= 2)
      fail2(429, "Trop de demandes en attente. R\xE9essaie dans quelques minutes.");
    const alphabet2 = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789", picks = crypto.getRandomValues(new Uint8Array(8)), userCode = [...picks].map((value) => alphabet2[value % alphabet2.length]).join("").replace(/^(.{4})/, "$1-"), requestId = random4(16), pollToken = random4(32), expiresAt = now + ENROLL_REQUEST_TTL_MS;
    await env.DB.prepare(
      "INSERT INTO scan_enroll_requests (id,poll_hash,user_code,name,platform,ip,generation,status,created_at,expires_at) VALUES (?,?,?,?,?,?,?,'pending',?,?)"
    ).bind(requestId, await digest2(pollToken), userCode, name.trim(), platform, address3.ip ?? null, vault.generation, now, expiresAt).run();
    return json2({ requestId, pollToken, userCode, expiresAt, pollSeconds: 3 }, 201);
  }
  if (path2 === "/api/agent/enroll/poll" && request.method === "POST") {
    const { requestId, pollToken } = await body(2e3);
    if (!validId5(requestId) || typeof pollToken !== "string" || !/^[a-f0-9]{64}$/.test(pollToken))
      fail2(400, "Demande invalide.");
    const row = await env.DB.prepare("SELECT * FROM scan_enroll_requests WHERE id=? AND poll_hash=?").bind(requestId, await digest2(pollToken)).first();
    if (!row || row.expires_at <= now) return json2({ status: "expired" });
    if (row.status === "pending") return json2({ status: "pending" });
    await env.DB.prepare("DELETE FROM scan_enroll_requests WHERE id=?").bind(row.id).run();
    if (row.status !== "approved" || !row.token_cipher) return json2({ status: "denied" });
    const { token: token2 } = await open2(row.token_cipher, row.id + ":enroll");
    return json2({ status: "approved", id: row.agent_id, token: token2, pollSeconds: 4 });
  }
  if (path2 === "/api/agent/enroll" && request.method === "POST") {
    const { code, name, platform } = await body();
    if (typeof code !== "string" || !/^[a-f0-9]{32}$/.test(code) || typeof name !== "string" || !name.trim() || name.length > 100 || !["win32", "linux", "darwin"].includes(platform))
      fail2(400, "Association invalide.");
    const ticket = await env.DB.prepare(
      "DELETE FROM scan_pairings WHERE token_hash=? AND expires_at>? AND generation=(SELECT generation FROM vault WHERE id=1) RETURNING *"
    ).bind(await digest2(code), now).first();
    if (!ticket) fail2(403, "Code d\u2019association expir\xE9 ou d\xE9j\xE0 utilis\xE9.");
    const count2 = await env.DB.prepare(
      "SELECT COUNT(*) AS count FROM scan_agents WHERE revoked_at IS NULL AND generation=?"
    ).bind(ticket.generation).first();
    if (count2.count >= 200) fail2(409, "Maximum 200 postes associ\xE9s. Retire un ancien agent depuis le site.");
    const id = random4(16), token2 = random4(32);
    const inserted = await env.DB.prepare(
      "INSERT INTO scan_agents (id,name_cipher,token_hash,generation,created_at,last_seen) SELECT ?,?,?,?,?,? WHERE (SELECT COUNT(*) FROM scan_agents WHERE generation=? AND revoked_at IS NULL)<200 RETURNING id"
    ).bind(
      id,
      await seal2({ name: name.trim(), platform }, id + ":name"),
      await digest2(token2),
      ticket.generation,
      now,
      now,
      ticket.generation
    ).first();
    if (!inserted) fail2(409, "Maximum 200 postes associ\xE9s. Retire un ancien agent depuis le site.");
    return json2({ id, token: token2, pollSeconds: 4 });
  }
  if (path2.startsWith("/api/agent/")) {
    const agent = await agentAuth();
    await expire2();
    if (path2 === "/api/agent/ai/update") return updateAI(request, env, agent, now, remoteHelpers);
    if (path2 === "/api/agent/poll" && request.method === "POST") {
      const info = await body();
      const fleet = await env.DB.prepare("SELECT COUNT(*) AS total FROM scan_agents WHERE generation=? AND revoked_at IS NULL").bind(agent.generation).first();
      const nextPollSeconds = pollIntervalSeconds(fleet.total);
      const endpointPending = !!await env.DB.prepare(
        "SELECT 1 AS waiting FROM endpoint_commands WHERE agent_id=? AND status='queued' AND expires_at>? LIMIT 1"
      ).bind(agent.id, now).first();
      const reply = /* @__PURE__ */ __name((value) => json2({ ...value, nextPollSeconds, ...endpointPending ? { endpointPending } : {} }), "reply");
      if (Array.isArray(info.capabilities)) {
        const capabilities = [
          "security-audit-v1",
          "network-scan-v2",
          "network-target-v1",
          "network-scan-v3",
          "network-auto-map-v1",
          "network-topology-v1",
          "remote-desktop-v1",
          "remote-terminal-v1",
          "remote-files-v1",
          "remote-consent-v1",
          "agent-logs-v1",
          "ai-chat-v1",
          "endpoint-protection-v1",
          "endpoint-remediation-v1",
          "endpoint-harden-v1",
          "endpoint-webfilter-v1",
          "endpoint-dnsfilter-v1",
          "auto-update-v1",
          "self-uninstall-v1"
        ].filter((value) => info.capabilities.includes(value));
        const metadata = await open2(agent.name_cipher, agent.id + ":name");
        const version2 = /^[a-f0-9]{64}$/.test(info.version || "") ? info.version : null;
        if (JSON.stringify(metadata.capabilities) !== JSON.stringify(capabilities) || metadata.version !== version2)
          await env.DB.prepare("UPDATE scan_agents SET name_cipher=? WHERE id=?").bind(await seal2({ ...metadata, capabilities, version: version2 }, agent.id + ":name"), agent.id).run();
      }
      const old = await env.DB.prepare("SELECT id FROM scan_jobs WHERE agent_id=? AND status='running'").bind(agent.id).first();
      if (old) return reply({ job: null });
      const remote = await claimRemote(env, agent, now, remoteHelpers);
      if (remote) return reply({ job: null, remote });
      if (info.capabilities?.includes("ai-chat-v1")) {
        const ai = await claimAI(env, agent, now, h);
        if (ai) return reply({ job: null, ai });
      }
      const candidate = await env.DB.prepare(
        "SELECT id FROM scan_jobs WHERE agent_id=? AND generation=? AND status='queued' AND expires_at>? ORDER BY created_at LIMIT 1"
      ).bind(agent.id, agent.generation, now).first();
      if (!candidate) return reply({ job: null });
      const lease = random4(32), row = await env.DB.prepare(
        "UPDATE scan_jobs SET status='running',lease_hash=?,lease_until=?,expires_at=?,updated_at=?,revision=revision+1 WHERE id=? AND status='queued' RETURNING *"
      ).bind(await digest2(lease), now + LEASE_MS, now + 10 * 6e4, now, candidate.id).first();
      return reply({
        job: row ? { id: row.id, lease, revision: row.revision, spec: await open2(row.spec_cipher, row.id + ":spec") } : null
      });
    }
    if (path2 === "/api/agent/update" && request.method === "POST") {
      const data = await body(MAX_RESULT + 16e3);
      if (!validId5(data.id) || !Number.isSafeInteger(data.revision) || data.revision < 1 || !["running", "completed", "cancelled", "failed"].includes(data.status) || !/^[a-f0-9]{64}$/.test(data.lease || ""))
        fail2(400, "Mise \xE0 jour invalide.");
      const row = await env.DB.prepare(
        "SELECT * FROM scan_jobs WHERE id=? AND agent_id=? AND generation=? AND lease_hash=?"
      ).bind(data.id, agent.id, agent.generation, await digest2(data.lease)).first();
      if (!row) fail2(403, "Scan non attribu\xE9 \xE0 cet agent.");
      if (data.revision <= row.revision) return json2({ accepted: false, revision: row.revision, status: row.status });
      if (row.status !== "running" || row.lease_until <= now)
        return json2({ accepted: false, revision: row.revision, status: row.status });
      let resultCipher = row.result_cipher;
      if (data.report !== void 0) {
        const report = data.report;
        if (!report || report.strategy !== row.strategy || !Array.isArray(report.results) || report.results.length > 5e3 || encode.encode(JSON.stringify(report)).length > MAX_RESULT)
          fail2(400, "Rapport de scan invalide.");
        resultCipher = await seal2(report, row.id + ":result");
      }
      const completed = Number(data.completed), total = Number(data.total);
      if (!Number.isSafeInteger(completed) || !Number.isSafeInteger(total) || completed < 0 || total < completed || total > 65536)
        fail2(400, "Progression invalide.");
      const result = await env.DB.prepare(
        "UPDATE scan_jobs SET result_cipher=?,status=?,revision=?,completed=?,total=?,updated_at=?,lease_until=? WHERE id=? AND status='running' AND revision<? AND lease_until>?"
      ).bind(
        resultCipher,
        data.status,
        data.revision,
        completed,
        total,
        now,
        now + LEASE_MS,
        row.id,
        data.revision,
        now
      ).run();
      if (!changed(result)) {
        const current = await env.DB.prepare("SELECT status,revision FROM scan_jobs WHERE id=?").bind(row.id).first();
        return json2({ accepted: false, ...current });
      }
      return json2({ accepted: true, revision: data.revision, status: data.status });
    }
    fail2(404, "Adresse agent inconnue.");
  }
  const session = await authorize2(request, env, now);
  if (path2 === "/api/agents/groups" || path2.startsWith("/api/agents/groups/")) {
    const response = await fleetGroupAPI(request, env, now, session, { ...h, body });
    await expire2();
    await expireRemote(env, now, remoteHelpers);
    return response;
  }
  await expire2();
  const permitAgent = /* @__PURE__ */ __name(async (id, action = "agents.read") => {
    if (!await accessibleAgent(env, session.user, id, now, action))
      fail2(403, "Ce poste ne fait pas partie de tes acc\xE8s.", { code: "PERMISSION_DENIED" });
  }, "permitAgent");
  const jobAllowed = /* @__PURE__ */ __name(async (row) => {
    const spec = await open2(row.spec_cipher, row.id + ":spec"), workspace = spec.workspace || (spec.passiveScope === "security" ? "vulnerability" : row.strategy);
    return await accessibleAgent(env, session.user, row.agent_id, now, "scan." + workspace + ".read");
  }, "jobAllowed");
  const permitJob = /* @__PURE__ */ __name(async (id, action = "read") => {
    const row = await env.DB.prepare("SELECT * FROM scan_jobs WHERE id=? AND generation<=?").bind(id, session.generation).first();
    if (!row) fail2(404, "Scan introuvable.");
    if (!await jobAllowed(row))
      fail2(403, "Ce rapport ne fait pas partie de tes acc\xE8s.", { code: "PERMISSION_DENIED" });
    const spec = await open2(row.spec_cipher, row.id + ":spec");
    requirePermission(
      session.user,
      "scan." + (spec.workspace || (spec.passiveScope === "security" ? "vulnerability" : row.strategy)) + "." + action,
      fail2,
      now
    );
    await permitAgent(
      row.agent_id,
      "scan." + (spec.workspace || (spec.passiveScope === "security" ? "vulnerability" : row.strategy)) + "." + action
    );
    return row;
  }, "permitJob");
  if (path2 === "/api/agents" && request.method === "GET") {
    if (!can(session.user, "agents.read", now)) return json2({ agents: [] });
    const rows = await env.DB.prepare(
      "SELECT * FROM scan_agents WHERE generation=? AND revoked_at IS NULL ORDER BY created_at DESC LIMIT 200"
    ).bind(session.generation).all();
    const agents = [];
    for (const row of rows.results) {
      if (!await accessibleAgent(env, session.user, row.id, now)) continue;
      const metadata = await open2(row.name_cipher, row.id + ":name");
      agents.push({
        id: row.id,
        ...metadata,
        ...administrator(session.user, now) ? { restricted: !!row.restricted } : {},
        online: row.last_seen > now - REACHABLE_MS,
        lastSeen: row.last_seen
      });
    }
    return json2({ agents });
  }
  const sameAgents = /* @__PURE__ */ __name(async (generation, name, platform) => {
    const rows = await env.DB.prepare(
      "SELECT id,name_cipher,last_seen FROM scan_agents WHERE generation=? AND revoked_at IS NULL ORDER BY last_seen DESC"
    ).bind(generation).all();
    const found = [];
    for (const row of rows.results) {
      try {
        const meta = await open2(row.name_cipher, row.id + ":name");
        if (String(meta.name || "").toLowerCase() === String(name).toLowerCase() && meta.platform === platform) found.push(row);
      } catch {
      }
    }
    return found;
  }, "sameAgents");
  if (path2 === "/api/agents/pending" && request.method === "GET") {
    requirePermission(session.user, "agents.pair", fail2, now);
    await env.DB.prepare("DELETE FROM scan_enroll_requests WHERE expires_at<=?").bind(now).run();
    const rows = await env.DB.prepare(
      "SELECT id,user_code,name,platform,ip,created_at,expires_at FROM scan_enroll_requests WHERE generation=? AND status='pending' ORDER BY created_at"
    ).bind(session.generation).all();
    const requests = [];
    for (const row of rows.results)
      requests.push({
        id: row.id,
        userCode: row.user_code,
        name: row.name,
        platform: row.platform,
        ip: row.ip,
        createdAt: row.created_at,
        expiresAt: row.expires_at,
        replaces: (await sameAgents(session.generation, row.name, row.platform)).length
      });
    return json2({ requests });
  }
  if (["/api/agents/pending/approve", "/api/agents/pending/deny"].includes(path2) && request.method === "POST") {
    requirePermission(session.user, "agents.pair", fail2, now);
    const { id } = await body();
    if (!validId5(id)) fail2(400, "Demande invalide.");
    const approve = path2.endsWith("/approve");
    const claimed = await env.DB.prepare(
      "UPDATE scan_enroll_requests SET status=? WHERE id=? AND generation=? AND status='pending' AND expires_at>? RETURNING *"
    ).bind(approve ? "approved" : "denied", id, session.generation, now).first();
    if (!claimed) fail2(404, "Cette demande a expir\xE9 ou a d\xE9j\xE0 \xE9t\xE9 trait\xE9e.");
    if (!approve) return json2({ ok: true });
    const same2 = await sameAgents(claimed.generation, claimed.name, claimed.platform);
    if (same2.length) {
      const keep = same2[0], token3 = random4(32);
      await env.DB.prepare("UPDATE scan_agents SET token_hash=?,last_seen=? WHERE id=?").bind(await digest2(token3), now, keep.id).run();
      for (const other of same2.slice(1)) {
        await env.DB.prepare("UPDATE scan_agents SET revoked_at=? WHERE id=? AND revoked_at IS NULL").bind(now, other.id).run();
        await forgetEndpointData(other.id);
      }
      await env.DB.prepare("UPDATE scan_enroll_requests SET agent_id=?,token_cipher=? WHERE id=?").bind(keep.id, await seal2({ token: token3 }, id + ":enroll"), id).run();
      return json2({ ok: true, agentId: keep.id, replaced: same2.length });
    }
    const agentId = random4(16), token2 = random4(32);
    const inserted = await env.DB.prepare(
      "INSERT INTO scan_agents (id,name_cipher,token_hash,generation,created_at,last_seen) SELECT ?,?,?,?,?,? WHERE (SELECT COUNT(*) FROM scan_agents WHERE generation=? AND revoked_at IS NULL)<200 RETURNING id"
    ).bind(
      agentId,
      await seal2({ name: claimed.name, platform: claimed.platform }, agentId + ":name"),
      await digest2(token2),
      claimed.generation,
      now,
      now,
      claimed.generation
    ).first();
    if (!inserted) {
      await env.DB.prepare("UPDATE scan_enroll_requests SET status='denied' WHERE id=?").bind(id).run();
      fail2(409, "Maximum 200 postes associ\xE9s. Retire un ancien agent depuis le site.");
    }
    await env.DB.prepare("UPDATE scan_enroll_requests SET agent_id=?,token_cipher=? WHERE id=?").bind(agentId, await seal2({ token: token2 }, id + ":enroll"), id).run();
    return json2({ ok: true, agentId });
  }
  if (path2 === "/api/agents/enroll-window" && request.method === "POST") {
    requirePermission(session.user, "agents.pair", fail2, now);
    const expiresAt = now + ENROLL_WINDOW_MS;
    await env.DB.prepare(
      "INSERT INTO scan_pairings (token_hash,generation,expires_at) VALUES ('enroll-window',?,?) ON CONFLICT(token_hash) DO UPDATE SET generation=excluded.generation,expires_at=excluded.expires_at"
    ).bind(session.generation, expiresAt).run();
    return json2({ expiresAt });
  }
  if (path2 === "/api/agents/pair" && request.method === "POST") {
    requirePermission(session.user, "agents.pair", fail2, now);
    const code = random4(16), expiresAt = now + PAIRING_TTL_MS;
    await env.DB.prepare("DELETE FROM scan_pairings WHERE expires_at<=? OR generation<>?").bind(now, session.generation).run();
    const pending2 = await env.DB.prepare("SELECT COUNT(*) AS count FROM scan_pairings WHERE generation=? AND token_hash<>'enroll-window'").bind(session.generation).first();
    if (pending2.count >= 3) fail2(429, "Trois codes sont d\xE9j\xE0 valides. Attends leur expiration.");
    await env.DB.prepare("INSERT INTO scan_pairings (token_hash,generation,expires_at) VALUES (?,?,?)").bind(await digest2(code), session.generation, expiresAt).run();
    return json2({ code, expiresAt });
  }
  if (path2 === "/api/agents/restricted" && request.method === "POST") {
    if (!administrator(session.user, now)) fail2(403, "R\xE9serv\xE9 \xE0 l\u2019administrateur.");
    if (await fleetState(env)) fail2(409, "Les droits sont d\xE9sormais d\xE9finis par groupe dans les param\xE8tres.");
    const { id, restricted } = await body();
    if (!validId5(id) || typeof restricted !== "boolean") fail2(400, "Poste invalide.");
    const changed2 = await env.DB.prepare(
      "UPDATE scan_agents SET restricted=? WHERE id=? AND generation=? AND revoked_at IS NULL RETURNING id"
    ).bind(restricted ? 1 : 0, id, session.generation).first();
    if (!changed2) fail2(404, "Poste introuvable.");
    await expire2();
    await expireRemote(env, now, remoteHelpers);
    return json2({ ok: true, restricted });
  }
  if (path2 === "/api/agents/revoke" && request.method === "POST") {
    requirePermission(session.user, "agents.revoke", fail2, now);
    const { id } = await body();
    if (!validId5(id)) fail2(400, "Agent invalide.");
    await permitAgent(id, "agents.revoke");
    const row = await env.DB.prepare(
      "UPDATE scan_agents SET revoked_at=? WHERE id=? AND generation=? AND revoked_at IS NULL RETURNING id"
    ).bind(now, id, session.generation).first();
    if (!row) fail2(404, "Agent introuvable.");
    await expireRemote(env, now, remoteHelpers);
    await env.DB.prepare(
      "UPDATE scan_jobs SET status='cancelled',updated_at=?,revision=revision+1 WHERE agent_id=? AND status IN ('queued','running')"
    ).bind(now, id).run();
    await forgetEndpointData(id);
    return json2({ ok: true });
  }
  if (path2 === "/api/scans" && request.method === "POST") {
    const data = await body();
    const requested = data.workspace || (data.strategy === "passive" ? data.passiveScope === "security" ? "vulnerability" : "passive" : "active");
    requirePermission(session.user, "scan." + requested + ".run", fail2, now);
    await permitAgent(data.agentId, "scan." + requested + ".run");
    const agent = validId5(data.agentId) ? await env.DB.prepare(
      "SELECT id,last_seen,name_cipher FROM scan_agents WHERE id=? AND generation=? AND revoked_at IS NULL"
    ).bind(data.agentId, session.generation).first() : null;
    if (!agent) fail2(404, "Choisis un agent associ\xE9.");
    if (agent.last_seen <= now - REACHABLE_MS) fail2(409, "L\u2019agent est hors ligne. D\xE9marre-le sur le poste \xE0 scanner.");
    let spec;
    try {
      spec = h.scanSpec(data);
    } catch (error) {
      fail2(400, error.message);
    }
    if (spec.workspace === "map" && spec.target === "auto" && !(await open2(agent.name_cipher, agent.id + ":name")).capabilities?.includes("network-topology-v1"))
      fail2(409, "Mets \xE0 jour l\u2019agent depuis Agents pour la cartographie automatique.");
    const workspace = spec.workspace || (spec.passiveScope === "security" ? "vulnerability" : spec.strategy);
    requirePermission(session.user, "scan." + workspace + ".read", fail2, now);
    requirePermission(session.user, "scan." + workspace + ".run", fail2, now);
    await expireRemote(env, now, remoteHelpers);
    if (await env.DB.prepare(
      "SELECT id FROM remote_sessions WHERE agent_id=? AND status IN ('requested','preparing','active')"
    ).bind(agent.id).first())
      fail2(409, "Une prise en main est en cours. D\xE9connecte-la avant de lancer un scan.");
    if (spec.passiveScope !== "security" && !(await open2(agent.name_cipher, agent.id + ":name")).capabilities?.includes("network-scan-v3"))
      fail2(
        409,
        "Mets \xE0 jour l\u2019agent depuis Param\xE8tres \u2192 Agents pour les observations enrichies et les adresses publiques."
      );
    if (spec.passiveScope === "security" && !(await open2(agent.name_cipher, agent.id + ":name")).capabilities?.includes("security-audit-v1"))
      fail2(409, "Mets \xE0 jour l\u2019agent depuis Param\xE8tres \u2192 Agents pour lancer l\u2019audit de s\xE9curit\xE9.");
    if (spec.workspace !== "map" && spec.passiveScope !== "security" && !(await open2(agent.name_cipher, agent.id + ":name")).capabilities?.includes("network-target-v1"))
      fail2(409, "Mets \xE0 jour l\u2019agent depuis Param\xE8tres \u2192 Agents pour scanner uniquement la cible IP ou FQDN indiqu\xE9e.");
    if (await env.DB.prepare(
      "SELECT id FROM ai_jobs WHERE agent_id=? AND status IN ('queued','running') AND expires_at>?"
    ).bind(agent.id, now).first())
      fail2(409, "Une r\xE9ponse IA est en cours sur ce poste. Attends sa fin.");
    const id = random4(16), cipher = await seal2(spec, id + ":spec");
    const row = await env.DB.prepare(
      "INSERT INTO scan_jobs (id,agent_id,generation,strategy,status,spec_cipher,created_at,updated_at,expires_at,revision,completed,total,lease_until,created_by) SELECT ?,?,?,?,'queued',?,?,?,?,0,0,0,0,? WHERE NOT EXISTS(SELECT 1 FROM remote_sessions WHERE agent_id=? AND status IN ('requested','preparing','active')) ON CONFLICT DO NOTHING RETURNING id"
    ).bind(id, agent.id, session.generation, spec.strategy, cipher, now, now, now + WAKE_MS, session.user.id, agent.id).first();
    if (!row) fail2(409, "Un scan est d\xE9j\xE0 en cours sur cet agent. Attends ou arr\xEAte-le.");
    return json2({ id }, 201);
  }
  if (path2 === "/api/scans" && request.method === "GET") {
    const params = new URL(request.url).searchParams;
    if (params.get("history") === "1") {
      const agentId2 = params.get("agentId");
      if (agentId2 !== null) {
        if (!validId5(agentId2)) fail2(400, "Poste invalide.");
        await permitAgent(agentId2);
      }
      const beforeAt = params.get("beforeAt"), beforeId = params.get("beforeId");
      if ((beforeAt !== null || beforeId !== null) && (!/^[0-9]{1,16}$/.test(beforeAt || "") || !Number.isSafeInteger(Number(beforeAt)) || !validId5(beforeId)))
        fail2(400, "Position d\u2019historique invalide.");
      const cursor = beforeAt === null ? "" : " AND (j.created_at<? OR (j.created_at=? AND j.id<?))";
      const values = [
        session.generation,
        ...agentId2 ? [agentId2] : [],
        ...beforeAt === null ? [] : [Number(beforeAt), Number(beforeAt), beforeId]
      ];
      const rows2 = await env.DB.prepare(
        "SELECT j.*,a.name_cipher AS agent_name_cipher FROM scan_jobs j LEFT JOIN scan_agents a ON a.id=j.agent_id WHERE j.generation<=?" + (agentId2 ? " AND j.agent_id=?" : "") + cursor + " ORDER BY j.created_at DESC,j.id DESC LIMIT 51"
      ).bind(...values).all();
      const selected = rows2.results.slice(0, 50), jobs2 = [];
      for (const row of selected) {
        if (!await jobAllowed(row)) continue;
        const job = await publicJob(row, false, true), agent = row.agent_name_cipher ? await open2(row.agent_name_cipher, row.agent_id + ":name") : {};
        jobs2.push({
          ...job,
          agentName: agent.name || "Ancien agent",
          platform: agent.platform || "",
          hasReport: !!row.result_cipher
        });
      }
      const last = selected.at(-1);
      return json2({ jobs: jobs2, next: rows2.results.length > 50 ? { beforeAt: last.created_at, beforeId: last.id } : null });
    }
    const agentId = params.get("agentId");
    if (!validId5(agentId)) fail2(400, "Agent invalide.");
    await permitAgent(agentId);
    const rows = await env.DB.prepare(
      "SELECT * FROM scan_jobs WHERE agent_id=? AND generation=? ORDER BY created_at DESC LIMIT 12"
    ).bind(agentId, session.generation).all();
    const jobs = [];
    for (const row of rows.results) if (await jobAllowed(row)) jobs.push(await publicJob(row));
    return json2({ jobs });
  }
  if (path2 === "/api/scans/result" && request.method === "GET") {
    const id = new URL(request.url).searchParams.get("id");
    if (!validId5(id)) fail2(400, "Scan invalide.");
    await permitJob(id, "read");
    const row = await env.DB.prepare("SELECT * FROM scan_jobs WHERE id=? AND generation<=?").bind(id, session.generation).first();
    if (!row) fail2(404, "Scan introuvable.");
    return json2({ ...await publicJob(row, true), intelligence: await cachedAnalysis(env, row) });
  }
  if (path2 === "/api/scans/intelligence" && request.method === "POST") {
    const { id } = await body();
    if (!validId5(id)) fail2(400, "Scan invalide.");
    await permitJob(id, "read");
    const row = await env.DB.prepare("SELECT * FROM scan_jobs WHERE id=? AND generation<=?").bind(id, session.generation).first();
    if (!row) fail2(404, "Scan introuvable.");
    if (["queued", "running"].includes(row.status) || !row.result_cipher)
      fail2(409, "Attends la r\xE9ception du rapport avant de consulter le CERT-FR.");
    const report = await open2(row.result_cipher, row.id + ":result"), intelligence = await analyzeScan(env, row, report, now);
    await authorize2(request, env, now);
    return json2({ id, revision: row.revision, intelligence });
  }
  if (path2 === "/api/scans/cancel" && request.method === "POST") {
    const { id } = await body();
    if (!validId5(id)) fail2(400, "Scan invalide.");
    await permitJob(id, "cancel");
    const row = await env.DB.prepare(
      "UPDATE scan_jobs SET status='cancelled',updated_at=?,revision=revision+1 WHERE id=? AND generation=? AND status IN ('queued','running') RETURNING id"
    ).bind(now, id, session.generation).first();
    if (!row) fail2(409, "Ce scan est d\xE9j\xE0 termin\xE9.");
    return json2({ ok: true });
  }
  if (path2 === "/api/scans/delete" && request.method === "POST") {
    const { id } = await body();
    if (!validId5(id)) fail2(400, "Scan invalide.");
    await permitJob(id, "delete");
    const deleted = await env.DB.prepare(
      "DELETE FROM scan_jobs WHERE id=? AND generation<=? AND status NOT IN ('queued','running') RETURNING id"
    ).bind(id, session.generation).first();
    if (!deleted) {
      const row = await env.DB.prepare("SELECT status FROM scan_jobs WHERE id=? AND generation<=?").bind(id, session.generation).first();
      if (!row) fail2(404, "Scan introuvable.");
      fail2(409, "Arr\xEAte le scan avant de le supprimer de l\u2019historique.");
    }
    await env.DB.prepare("DELETE FROM scan_intelligence WHERE job_id=?").bind(id).run();
    return json2({ ok: true });
  }
  fail2(404, "Adresse inconnue.");
}
__name(handleAgentAPI, "handleAgentAPI");

// ../lib/wolfguard/scan-spec.mjs
function scanAddress(value) {
  if (typeof value !== "string" || value.length > 100) throw new Error("Adresse IP invalide.");
  if (value === "localhost") return "127.0.0.1";
  if (value.includes(":")) {
    let address3;
    try {
      address3 = new URL("http://[" + value + "]/").hostname.slice(1, -1);
    } catch {
      throw new Error("Adresse IPv6 invalide.");
    }
    const mapped = /^::ffff:([a-f\d]+):([a-f\d]+)$/i.exec(address3);
    if (mapped) {
      const high = parseInt(mapped[1], 16), low = parseInt(mapped[2], 16);
      return scanAddress([high >> 8, high & 255, low >> 8, low & 255].join("."));
    }
    if (address3 === "::" || /^ff/i.test(address3))
      throw new Error("Choisis une adresse unicast, pas une adresse ind\xE9finie ou multicast.");
    return address3;
  }
  const parts = value.split(".");
  if (parts.length !== 4 || parts.some((p) => !/^\d{1,3}$/.test(p) || Number(p) > 255))
    throw new Error("Adresse IPv4 invalide.");
  const n = parts.map(Number);
  if (n[0] === 0 || n[0] >= 224)
    throw new Error("Choisis une adresse unicast, pas une adresse ind\xE9finie, multicast ou r\xE9serv\xE9e.");
  return n.join(".");
}
__name(scanAddress, "scanAddress");
var localAddress = scanAddress;
var integer = /* @__PURE__ */ __name((ip) => ip.split(".").reduce((n, p) => n * 256 + Number(p), 0), "integer");
var address2 = /* @__PURE__ */ __name((n) => [24, 16, 8, 0].map((shift) => Math.floor(n / 2 ** shift) % 256).join("."), "address");
function singleTarget(value) {
  if (typeof value !== "string" || !value.trim() || value.length > 253)
    throw new Error("Indique une seule adresse IP ou un FQDN.");
  const target = value.trim().toLowerCase().replace(/\.$/, "");
  if (target === "localhost" || target.includes(":") || /^[\d.]+$/.test(target)) return localAddress(target);
  const labels = target.split(".");
  if (labels.length < 2 || labels.some((label) => !label.length || label.length > 63 || !/^[a-z\d](?:[a-z\d-]*[a-z\d])?$/.test(label)) || /^\d+$/.test(labels.at(-1)))
    throw new Error("Indique une seule IP ou un FQDN, sans plage, CIDR, URL ni port.");
  return target;
}
__name(singleTarget, "singleTarget");
function targets(input) {
  if (typeof input !== "string" || input.length > 253) throw new Error("Cible invalide.");
  input = input.trim();
  if (input.includes("/")) {
    const parts = input.split("/"), prefix = Number(parts[1]), ip = localAddress(parts[0]);
    if (parts.length !== 2 || ip.includes(":") || !/^\d{1,2}$/.test(parts[1]) || prefix < 24 || prefix > 32)
      throw new Error("Choisis un r\xE9seau IPv4 de /24 \xE0 /32.");
    const size = 2 ** (32 - prefix), base = Math.floor(integer(ip) / size) * size, start = prefix < 31 ? 1 : 0, end = prefix < 31 ? size - 1 : size;
    return Array.from({ length: end - start }, (_, i) => localAddress(address2(base + start + i)));
  }
  if (input.includes("-")) {
    const parts = input.split("-").map((p) => localAddress(p.trim()));
    if (parts.length !== 2 || parts.some((p) => p.includes(":"))) throw new Error("Plage IPv4 invalide.");
    const start = integer(parts[0]), end = integer(parts[1]);
    if (end < start || end - start >= 256) throw new Error("Maximum 256 adresses par scan.");
    return Array.from({ length: end - start + 1 }, (_, i) => localAddress(address2(start + i)));
  }
  return [localAddress(input)];
}
__name(targets, "targets");
function ports(input) {
  if (typeof input !== "string" || !input.trim() || input.length > 1e4)
    throw new Error("Indique les ports TCP \xE0 tester.");
  const found = /* @__PURE__ */ new Set();
  for (const part of input.split(/[,;\s]+/).filter(Boolean)) {
    if (!/^\d{1,5}(?:-\d{1,5})?$/.test(part)) throw new Error("Port ou plage invalide.");
    const [start, end = start] = part.split("-").map(Number);
    if (start < 1 || end > 65535 || end < start || end - start >= 4096)
      throw new Error("Ports de 1 \xE0 65535, maximum 4096 tests.");
    for (let n = start; n <= end; n++) {
      found.add(n);
      if (found.size > 4096) throw new Error("Maximum 4096 tests par scan.");
    }
  }
  if (!found.size) throw new Error("Indique au moins un port.");
  return [...found].sort((a, b) => a - b);
}
__name(ports, "ports");
function scanSpec(raw) {
  if (!raw || typeof raw !== "object" || !["active", "passive"].includes(raw.strategy))
    throw new Error("Type de scan invalide.");
  const workspace = raw.workspace;
  if (workspace !== void 0 && !["passive", "active", "map", "vulnerability"].includes(workspace))
    throw new Error("Section de scan invalide.");
  const extra = workspace ? { workspace } : {};
  if (raw.strategy === "passive") {
    if (raw.passiveScope && !["all", "neighbours", "security"].includes(raw.passiveScope))
      throw new Error("P\xE9rim\xE8tre de collecte locale invalide.");
    const passiveScope = raw.passiveScope === "security" ? "security" : "neighbours";
    if (workspace && workspace !== (passiveScope === "security" ? "vulnerability" : "passive"))
      throw new Error("Source incompatible avec cette section.");
    return {
      strategy: "passive",
      passiveScope,
      ...passiveScope === "neighbours" ? { target: singleTarget(raw.target) } : {},
      ...extra
    };
  }
  if (workspace && !["active", "map"].includes(workspace)) throw new Error("Section incompatible avec un scan actif.");
  const mode = raw.mode || "tcp";
  if (!["tcp", "discovery", "icmp"].includes(mode)) throw new Error("Mode de scan invalide.");
  const supplied = Array.isArray(raw.ports) && raw.ports.every(Number.isInteger) ? raw.ports.join(",") : raw.ports;
  const target = workspace === "map" ? typeof raw.target === "string" && raw.target.trim() ? raw.target.trim() : "auto" : singleTarget(raw.target);
  const addresses = workspace === "map" ? target === "auto" ? [] : targets(target) : target.includes(":") || /^[\d.]+$/.test(target) ? [localAddress(target)] : [], selected = mode === "icmp" ? [] : ports(mode === "discovery" ? supplied || raw.discoveryPorts || "22,80,443,445,3389" : supplied);
  if (workspace === "map" && mode !== "discovery") throw new Error("La cartographie utilise la d\xE9couverte r\xE9seau.");
  if (mode === "discovery" && selected.length > 8) throw new Error("Maximum huit ports de d\xE9couverte.");
  if (addresses.length * Math.max(1, selected.length) > 4096)
    throw new Error("Maximum 4096 tests : r\xE9duis la plage ou les ports.");
  const timeoutMs = raw.timeoutMs ?? 1500, concurrency = raw.concurrency ?? 16;
  if (!Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 3e3 || !Number.isInteger(concurrency) || concurrency < 1 || concurrency > 32)
    throw new Error("D\xE9lai de 100 \xE0 3000 ms ; 1 \xE0 32 tests simultan\xE9s.");
  return {
    strategy: "active",
    target,
    mode,
    addresses,
    ports: selected,
    timeoutMs,
    concurrency,
    identifyServices: raw.identifyServices === true,
    ...extra
  };
}
__name(scanSpec, "scanSpec");

// ../lib/wolfguard/core.mjs
init_access();
init_users();
init_otp();
init_access();
init_permission_store();

// ../lib/wolfguard/object-store.mjs
var RAW_CHUNK = 384 * 1024;
var READ_AHEAD = 4;
var KEEP_SNAPSHOTS = 1;
var encoder5 = new TextEncoder();
function toBase64(bytes5) {
  if (typeof bytes5.toBase64 === "function") return bytes5.toBase64();
  let binary = "";
  for (let offset = 0; offset < bytes5.length; offset += 8192)
    binary += String.fromCharCode.apply(null, bytes5.subarray(offset, offset + 8192));
  return btoa(binary);
}
__name(toBase64, "toBase64");
function fromBase64(text3) {
  if (typeof Uint8Array.fromBase64 === "function") return Uint8Array.fromBase64(text3);
  const binary = atob(text3), bytes5 = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes5[index] = binary.charCodeAt(index);
  return bytes5;
}
__name(fromBase64, "fromBase64");
var randomRevision = /* @__PURE__ */ __name(() => [...crypto.getRandomValues(new Uint8Array(16))].map((byte) => byte.toString(16).padStart(2, "0")).join(""), "randomRevision");
function readable(db, key2, rev, size) {
  let next = 0, received = 0, finished = false;
  return new ReadableStream({
    async pull(controller) {
      if (finished) return;
      const rows = (await db.prepare("SELECT idx,data FROM object_chunks WHERE key=? AND rev=? AND idx>=? ORDER BY idx LIMIT ?").bind(key2, rev, next, READ_AHEAD).all()).results;
      if (!rows.length) {
        finished = true;
        if (received !== size) controller.error(new Error("Objet incomplet."));
        else controller.close();
        return;
      }
      for (const row of rows) {
        if (row.idx !== next) {
          finished = true;
          controller.error(new Error("Objet incomplet."));
          return;
        }
        const bytes5 = fromBase64(row.data);
        received += bytes5.length;
        if (received > size) {
          finished = true;
          controller.error(new Error("Objet incomplet."));
          return;
        }
        controller.enqueue(bytes5);
        next++;
      }
    }
  });
}
__name(readable, "readable");
var D1Object = class {
  static {
    __name(this, "D1Object");
  }
  constructor(db, row) {
    const meta = JSON.parse(row.meta_json);
    this.key = row.key;
    this.size = row.size;
    this.customMetadata = meta.customMetadata || {};
    this.httpMetadata = meta.httpMetadata || {};
    this.body = readable(db, row.key, row.rev, row.size);
  }
  arrayBuffer() {
    return new Response(this.body).arrayBuffer();
  }
  text() {
    return new Response(this.body).text();
  }
  json() {
    return new Response(this.body).json();
  }
};
var D1ObjectStore = class {
  static {
    __name(this, "D1ObjectStore");
  }
  constructor(db, clock = Date.now) {
    this.db = db;
    this.clock = clock;
  }
  async put(key2, body, options = {}) {
    const db = this.db, rev = randomRevision(), source = typeof body === "string" ? encoder5.encode(body) : body, stream = new Response(source).body;
    let index = 0, size = 0, pending2 = [];
    const insert = /* @__PURE__ */ __name((position, bytes5) => db.prepare("INSERT INTO object_chunks(key,rev,idx,data) VALUES(?,?,?,?)").bind(key2, rev, position, toBase64(bytes5)), "insert");
    const flush = /* @__PURE__ */ __name(async () => {
      if (!pending2.length) return;
      const statements = pending2;
      pending2 = [];
      await db.batch(statements);
    }, "flush");
    try {
      let buffer = new Uint8Array(RAW_CHUNK), used = 0;
      const emit = /* @__PURE__ */ __name((bytes5) => {
        pending2.push(insert(index++, bytes5));
        size += bytes5.length;
      }, "emit");
      if (stream)
        for await (const part of stream) {
          let offset = 0;
          while (offset < part.length) {
            const take = Math.min(RAW_CHUNK - used, part.length - offset);
            buffer.set(part.subarray(offset, offset + take), used);
            used += take;
            offset += take;
            if (used === RAW_CHUNK) {
              emit(buffer);
              buffer = new Uint8Array(RAW_CHUNK);
              used = 0;
              if (pending2.length >= READ_AHEAD) await flush();
            }
          }
        }
      if (used) emit(buffer.slice(0, used));
      await flush();
      const now = this.clock();
      await db.batch([
        db.prepare("INSERT OR REPLACE INTO objects(key,rev,size,meta_json,created_at) VALUES(?,?,?,?,?)").bind(
          key2,
          rev,
          size,
          JSON.stringify({ customMetadata: options.customMetadata, httpMetadata: options.httpMetadata }),
          now
        ),
        db.prepare("DELETE FROM object_chunks WHERE key=? AND rev<>?").bind(key2, rev)
      ]);
    } catch (error) {
      await db.prepare("DELETE FROM object_chunks WHERE key=? AND rev=?").bind(key2, rev).run().catch(() => {
      });
      throw error;
    }
    await this.prune(key2).catch(() => {
    });
    return { key: key2, size };
  }
  async get(key2) {
    const row = await this.db.prepare("SELECT key,rev,size,meta_json FROM objects WHERE key=?").bind(key2).first();
    return row ? new D1Object(this.db, row) : null;
  }
  async delete(key2) {
    await this.db.batch([
      this.db.prepare("DELETE FROM object_chunks WHERE key=?").bind(key2),
      this.db.prepare("DELETE FROM objects WHERE key=?").bind(key2)
    ]);
  }
  // Keeps one previous snapshot (and always the current vault object); drops remote frames of ended sessions.
  async prune(key2) {
    const db = this.db;
    if (key2.startsWith("snapshots/")) {
      const old = "SELECT key FROM objects WHERE key LIKE 'snapshots/%' AND key NOT IN (SELECT object_key FROM vault WHERE object_key IS NOT NULL) ORDER BY created_at DESC LIMIT -1 OFFSET " + KEEP_SNAPSHOTS;
      await db.batch([
        db.prepare("DELETE FROM object_chunks WHERE key IN (" + old + ")"),
        db.prepare("DELETE FROM objects WHERE key IN (" + old + ")")
      ]);
    } else if (key2.startsWith("remote/")) {
      const old = "SELECT key FROM objects WHERE key LIKE 'remote/%' AND key NOT IN (SELECT 'remote/'||id||'/frame' FROM remote_sessions WHERE status IN ('requested','preparing','active'))";
      await db.batch([
        db.prepare("DELETE FROM object_chunks WHERE key IN (" + old + ")"),
        db.prepare("DELETE FROM objects WHERE key IN (" + old + ")")
      ]);
    }
  }
};
var stores = /* @__PURE__ */ new WeakMap();
function d1ObjectStore(db, clock = Date.now) {
  let store = stores.get(db);
  if (!store) stores.set(db, store = new D1ObjectStore(db, clock));
  store.clock = clock;
  return store;
}
__name(d1ObjectStore, "d1ObjectStore");

// ../lib/wolfguard/chat-api.mjs
init_access();
init_permissions();
var CHAT_MODEL = "openai/gpt-oss-120b";
var ENDPOINT = "https://api.groq.com/openai/v1/chat/completions";
var CONTEXT = "WolfGuard chat API key v1";
var SYSTEM = "Tu es WolfGuard IA, un assistant utile, pr\xE9cis et concis. R\xE9ponds dans la langue de la personne. Explique clairement les \xE9tapes utiles. Indique tes incertitudes. Tu ne peux ni voir le coffre, les postes ou les audits, ni ex\xE9cuter des actions. Ne pr\xE9tends jamais y avoir acc\xE8s. Aucun outil ni recherche web ne sont disponibles.";
var encoder6 = new TextEncoder();
var event = /* @__PURE__ */ __name((value) => encoder6.encode("data: " + JSON.stringify(value) + "\n\n"), "event");
var fetcher = /* @__PURE__ */ __name((env) => env.LOCAL_TEST_ORIGIN && typeof env.CHAT_TEST_FETCH === "function" ? env.CHAT_TEST_FETCH : fetch, "fetcher");
var publicSettings = /* @__PURE__ */ __name((row) => ({
  configured: !!row?.key_cipher,
  provider: "Groq",
  model: CHAT_MODEL,
  revision: row?.revision || 0
}), "publicSettings");
function chatMessages(value, fail2) {
  if (!Array.isArray(value) || !value.length || value.length > 15 || value.length % 2 !== 1 || value.some(
    (m, i) => !m || m.role !== (i % 2 ? "assistant" : "user") || typeof m.content !== "string" || !m.content.trim() || m.content.length > (i % 2 ? 12e3 : 3e3)
  ) || value.reduce((n, m) => n + m.content.length, 0) > 12e3)
    fail2(400, "Conversation invalide ou trop longue. D\xE9marre une nouvelle conversation.");
  return value.map(({ role, content }) => ({ role, content }));
}
__name(chatMessages, "chatMessages");
async function upstream(env, key2, messages, signal, stream = true) {
  return fetcher(env)(ENDPOINT, {
    method: "POST",
    headers: { Authorization: "Bearer " + key2, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: CHAT_MODEL,
      messages: [{ role: "system", content: SYSTEM }, ...messages],
      stream,
      max_completion_tokens: stream ? 2048 : 128,
      reasoning_effort: "low",
      include_reasoning: false
    }),
    redirect: "manual",
    signal
  });
}
__name(upstream, "upstream");
async function checkResponse(response, fail2) {
  if (response.ok) return;
  await response.body?.cancel();
  if (response.status === 401 || response.status === 403)
    fail2(502, "La cl\xE9 API Groq est refus\xE9e. Demande \xE0 l\u2019administrateur de la v\xE9rifier.");
  if (response.status === 429)
    fail2(429, "Le quota de l\u2019API IA est atteint. R\xE9essaie plus tard.", {
      retryAfter: Math.max(1, Math.min(86400, Number(response.headers.get("Retry-After")) || 60))
    });
  if (response.status === 400 || response.status === 404)
    fail2(502, "Le mod\xE8le IA est indisponible pour cette cl\xE9 Groq. V\xE9rifie ses autorisations.");
  fail2(502, "Le service IA est temporairement indisponible. R\xE9essaie.");
}
__name(checkResponse, "checkResponse");
async function* providerEvents(body) {
  const reader = body.getReader(), decoder3 = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      buffer += done ? decoder3.decode() : decoder3.decode(value, { stream: true });
      if (buffer.length > 262144) throw new Error("Invalid API stream");
      let index;
      while ((index = buffer.indexOf("\n")) !== -1) {
        const line = buffer.slice(0, index).replace(/\r$/, "");
        buffer = buffer.slice(index + 1);
        if (line.startsWith("data:")) {
          const data = line.slice(5).trim();
          if (data === "[DONE]") return;
          if (data) yield JSON.parse(data);
        }
      }
      if (done) {
        if (buffer.trim()) throw new Error("Incomplete API stream");
        return;
      }
    }
  } finally {
    await reader.cancel().catch(() => {
    });
    reader.releaseLock();
  }
}
__name(providerEvents, "providerEvents");
async function handleChatAPI(request, env, now, session, { fail: fail2, json: json2, body }) {
  const user = session.user, path2 = new URL(request.url).pathname;
  if (!user?.id) fail2(403, "Connecte-toi \xE0 ton compte pour utiliser le chatbot.");
  requirePermission(user, "tools.write", fail2, now);
  const settings = await env.DB.prepare("SELECT * FROM chat_api_config WHERE id=1").first();
  if (path2 === "/api/chat/settings") {
    if (request.method === "GET") return json2(publicSettings(settings));
    if (request.method !== "POST") fail2(405, "M\xE9thode inconnue.");
    if (user.role !== "admin") fail2(403, "Seul l\u2019administrateur peut configurer l\u2019API IA.");
    const data2 = await body();
    if (!Number.isSafeInteger(data2.revision) || data2.revision !== settings.revision)
      fail2(409, "La configuration a chang\xE9. Recharge la page.");
    let cipher = null;
    if (data2.remove !== true) {
      const key2 = typeof data2.key === "string" ? data2.key.trim() : "";
      if (!/^[A-Za-z0-9_-]{20,256}$/.test(key2)) fail2(400, "Saisis une cl\xE9 API Groq valide.");
      const controller2 = new AbortController(), timeout2 = setTimeout(() => controller2.abort(), 2e4);
      try {
        const response2 = await upstream(
          env,
          key2,
          [{ role: "user", content: "R\xE9ponds uniquement OK." }],
          controller2.signal,
          false
        );
        await checkResponse(response2, fail2);
        const result2 = await response2.json();
        if (!result2.choices?.[0]?.message?.content?.trim())
          fail2(502, "L\u2019API n\u2019a pas renvoy\xE9 de r\xE9ponse. La cl\xE9 n\u2019a pas \xE9t\xE9 enregistr\xE9e.");
      } catch (error) {
        if (error.status) throw error;
        fail2(502, "Impossible de tester l\u2019API Groq. La cl\xE9 n\u2019a pas \xE9t\xE9 enregistr\xE9e.");
      } finally {
        clearTimeout(timeout2);
      }
      cipher = await seal(key2, CONTEXT, env);
    }
    const result = await env.DB.prepare(
      "UPDATE chat_api_config SET key_cipher=?,revision=revision+1 WHERE id=1 AND revision=?"
    ).bind(cipher, data2.revision).run();
    if (!result.meta.changes) fail2(409, "La configuration a chang\xE9. Recharge la page.");
    return json2(publicSettings({ key_cipher: cipher, revision: data2.revision + 1 }));
  }
  if (path2 !== "/api/chat/completions" || request.method !== "POST") fail2(404, "Adresse inconnue.");
  const data = await body(), messages = chatMessages(data.messages, fail2);
  if (!settings?.key_cipher) fail2(503, "L\u2019administrateur doit configurer la cl\xE9 API dans le chatbot.");
  const epoch = (await env.DB.prepare("SELECT epoch FROM chat_history_state WHERE id=1").first()).epoch, lease = crypto.randomUUID();
  const admitted = await env.DB.prepare(
    `INSERT INTO chat_api_usage(user_id,window_start,requests,lease,lease_until) VALUES(?,?,1,?,?)
    ON CONFLICT(user_id) DO UPDATE SET window_start=CASE WHEN chat_api_usage.window_start<=? THEN excluded.window_start ELSE chat_api_usage.window_start END,
    requests=CASE WHEN chat_api_usage.window_start<=? THEN 1 ELSE chat_api_usage.requests+1 END,lease=excluded.lease,lease_until=excluded.lease_until
    WHERE chat_api_usage.lease_until<=? AND (chat_api_usage.window_start<=? OR chat_api_usage.requests<10)`
  ).bind(user.id, now, lease, now + 1e5, now - 6e4, now - 6e4, now, now - 6e4).run();
  if (!admitted.meta.changes)
    fail2(429, "Une r\xE9ponse est d\xE9j\xE0 en cours ou trop de demandes ont \xE9t\xE9 envoy\xE9es. Patiente avant de r\xE9essayer.", {
      retryAfter: 10
    });
  const controller = new AbortController(), timeout = setTimeout(() => controller.abort(), 9e4), abort = /* @__PURE__ */ __name(() => controller.abort(), "abort");
  request.signal.addEventListener("abort", abort, { once: true });
  if (request.signal.aborted) abort();
  let cleaned = false;
  async function cleanup() {
    if (cleaned) return;
    cleaned = true;
    clearTimeout(timeout);
    request.signal.removeEventListener("abort", abort);
    controller.abort();
    await env.DB.prepare("UPDATE chat_api_usage SET lease_until=0 WHERE user_id=? AND lease=?").bind(user.id, lease).run();
  }
  __name(cleanup, "cleanup");
  let response;
  try {
    response = await upstream(env, await open(settings.key_cipher, CONTEXT, env), messages, controller.signal);
    await checkResponse(response, fail2);
    if (!response.body || !response.headers.get("Content-Type")?.includes("text/event-stream"))
      fail2(502, "R\xE9ponse du service IA invalide.");
  } catch (error) {
    await cleanup();
    if (error.status) throw error;
    fail2(502, "Connexion \xE0 l\u2019API IA impossible. R\xE9essaie.");
  }
  async function* stream() {
    let length = 0, finished = false, truncated = false, lastCheck = 0;
    try {
      for await (const item of providerEvents(response.body)) {
        if (Date.now() - lastCheck >= 1e3) {
          lastCheck = Date.now();
          if ((await env.DB.prepare("SELECT epoch FROM chat_history_state WHERE id=1").first()).epoch !== epoch)
            throw new Error("History purged");
        }
        if (item.error) throw new Error("Provider error");
        const choice = item.choices?.[0], content = choice?.delta?.content;
        if (typeof content === "string" && content) {
          const text3 = content.slice(0, 12e3 - length);
          length += text3.length;
          if (text3) yield event({ type: "token", content: text3 });
          if (length >= 12e3) {
            finished = true;
            truncated = true;
            break;
          }
        }
        if (choice?.finish_reason) {
          finished = true;
          truncated = choice.finish_reason === "length";
        }
      }
      if (!finished || !length) throw new Error("Incomplete answer");
      yield event({ type: "done", truncated });
    } catch {
      if (!request.signal.aborted)
        yield event({
          type: "error",
          message: controller.signal.aborted ? "Le service IA a mis trop de temps \xE0 r\xE9pondre. R\xE9essaie." : "La r\xE9ponse a \xE9t\xE9 interrompue. R\xE9essaie."
        });
    } finally {
      await cleanup();
    }
  }
  __name(stream, "stream");
  const iterator = stream();
  return new Response(
    new ReadableStream({
      async pull(target) {
        try {
          const next = await iterator.next();
          if (next.done) target.close();
          else target.enqueue(next.value);
        } catch (error) {
          await cleanup();
          target.error(error);
        }
      },
      async cancel() {
        await cleanup();
        await iterator.return();
      }
    }),
    { headers: { "Content-Type": "text/event-stream; charset=utf-8", "X-Accel-Buffering": "no" } }
  );
}
__name(handleChatAPI, "handleChatAPI");

// ../lib/wolfguard/chat-history.mjs
init_access();
init_permissions();
var validId4 = /* @__PURE__ */ __name((id) => typeof id === "string" && /^[a-f0-9]{32}$/.test(id), "validId");
var context3 = /* @__PURE__ */ __name((user, id) => "WolfGuard chat history v1:" + user + ":" + id, "context");
async function handleChatHistory(request, env, now, session, { fail: fail2, json: json2, body }) {
  const user = session.user, url = new URL(request.url), path2 = url.pathname;
  if (!user?.id) fail2(403, "Connecte-toi \xE0 ton compte pour conserver tes conversations.");
  requirePermission(user, "tools.write", fail2, now);
  if (path2 === "/api/chat/history/purge" && request.method === "POST") {
    if (user.role !== "admin") fail2(403, "Seul l\u2019administrateur peut effacer tous les historiques.");
    const data2 = await body();
    if (data2.confirm !== "DELETE_ALL_CHAT_HISTORY") fail2(400, "Confirme la suppression de tous les historiques.");
    await env.DB.batch([
      env.DB.prepare("UPDATE chat_history_state SET epoch=epoch+1 WHERE id=1"),
      env.DB.prepare("DELETE FROM chat_conversations"),
      env.DB.prepare("UPDATE chat_api_usage SET lease_until=0,lease='' ")
    ]);
    return json2({ ok: true });
  }
  const state3 = await env.DB.prepare("SELECT epoch FROM chat_history_state WHERE id=1").first();
  const epoch = state3.epoch;
  if (path2 === "/api/chat/history" && request.method === "GET") {
    const id = url.searchParams.get("id");
    if (id !== null) {
      if (!validId4(id)) fail2(400, "Conversation invalide.");
      const row = await env.DB.prepare(
        "SELECT * FROM chat_conversations WHERE id=? AND user_id=? AND epoch=(SELECT epoch FROM chat_history_state WHERE id=1)"
      ).bind(id, user.id).first();
      if (!row) fail2(404, "Cette conversation n\u2019existe plus.");
      return json2({
        epoch: row.epoch,
        id: row.id,
        revision: row.revision,
        ...await open(row.content_cipher, context3(user.id, id), env)
      });
    }
    const rows = await env.DB.prepare(
      "SELECT id,title_cipher,revision,updated_at FROM chat_conversations WHERE user_id=? AND epoch=? ORDER BY updated_at DESC,id LIMIT 100"
    ).bind(user.id, epoch).all();
    return json2({
      epoch,
      conversations: await Promise.all(
        rows.results.map(async (row) => ({
          id: row.id,
          title: await open(row.title_cipher, context3(user.id, row.id) + ":title", env),
          revision: row.revision,
          updatedAt: row.updated_at
        }))
      )
    });
  }
  if (request.method !== "POST" || !["/api/chat/history/save", "/api/chat/history/delete"].includes(path2))
    fail2(404, "Adresse inconnue.");
  const data = await body();
  if (!validId4(data.id) || !Number.isSafeInteger(data.epoch) || !Number.isSafeInteger(data.revision) || data.revision < 0)
    fail2(400, "Conversation invalide.");
  if (data.epoch !== epoch) fail2(409, "Les historiques ont \xE9t\xE9 effac\xE9s. La conversation ne sera pas r\xE9enregistr\xE9e.");
  if (path2.endsWith("/delete")) {
    const result2 = await env.DB.prepare(
      "DELETE FROM chat_conversations WHERE id=? AND user_id=? AND revision=? AND epoch=? AND epoch=(SELECT epoch FROM chat_history_state WHERE id=1)"
    ).bind(data.id, user.id, data.revision, epoch).run();
    if (!result2.meta.changes) fail2(409, "Cette conversation a chang\xE9 ou a d\xE9j\xE0 \xE9t\xE9 supprim\xE9e.");
    return json2({ ok: true });
  }
  const messages = data.messages;
  if (!Array.isArray(messages) || messages.length < 2 || messages.length > 16 || messages.length % 2 || messages.some(
    (message, index) => !message || message.role !== (index % 2 ? "assistant" : "user") || typeof message.content !== "string" || !message.content.trim() || message.content.length > (index % 2 ? 12e3 : 3e3)
  ) || messages.reduce((sum, message) => sum + message.content.length, 0) > 24e3)
    fail2(400, "Conversation invalide ou trop longue.");
  const clean2 = messages.map(({ role, content }) => ({ role, content }));
  const cipher = await seal({ messages: clean2 }, context3(user.id, data.id), env), title = await seal(clean2[0].content.slice(0, 80), context3(user.id, data.id) + ":title", env);
  const result = await env.DB.prepare(
    `INSERT INTO chat_conversations(id,user_id,epoch,revision,title_cipher,content_cipher,updated_at)
    SELECT ?,?,?,1,?,?,? WHERE (SELECT epoch FROM chat_history_state WHERE id=1)=?
    AND EXISTS(SELECT 1 FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND u.id=? AND u.code_version=s.user_version AND u.disabled_at IS NULL AND u.credential_pending=0)
    AND ((?=0 AND NOT EXISTS(SELECT 1 FROM chat_conversations WHERE id=?) AND (SELECT COUNT(*) FROM chat_conversations WHERE user_id=?)<100) OR EXISTS(SELECT 1 FROM chat_conversations WHERE id=? AND user_id=? AND epoch=? AND revision=?))
    ON CONFLICT(id) DO UPDATE SET revision=chat_conversations.revision+1,title_cipher=excluded.title_cipher,content_cipher=excluded.content_cipher,updated_at=excluded.updated_at
    WHERE chat_conversations.user_id=? AND chat_conversations.epoch=? AND chat_conversations.revision=?`
  ).bind(
    data.id,
    user.id,
    epoch,
    title,
    cipher,
    now,
    epoch,
    session.hash,
    user.id,
    data.revision,
    data.id,
    user.id,
    data.id,
    user.id,
    epoch,
    data.revision,
    user.id,
    epoch,
    data.revision
  ).run();
  if (!result.meta.changes)
    fail2(
      409,
      "L\u2019historique a chang\xE9 ou sa limite de 100 conversations est atteinte. Recharge la liste avant de r\xE9essayer."
    );
  return json2({ id: data.id, epoch, revision: data.revision + 1 });
}
__name(handleChatHistory, "handleChatHistory");

// ../lib/wolfguard/core.mjs
init_workspace_access();

// ../lib/wolfguard/storage-usage.mjs
init_permissions();
var bytes3 = /* @__PURE__ */ __name((value) => new TextEncoder().encode(JSON.stringify(value)).length, "bytes");
function workspaceUsage(payload, user, now = Date.now()) {
  const administrator2 = user?.role === "admin" || user?.permissions?.admin === true && can(user, "data.read", now);
  const folders = new Map(payload.folders.map((row) => [row.id, row])), homes = /* @__PURE__ */ new Map();
  for (const folder of payload.folders)
    if (folder.systemVaultHome)
      homes.set(folder.id, { id: folder.ownerUserId, name: folder.name, bytes: 0, items: 0, folders: 0 });
  function owner(folderId) {
    const visited = /* @__PURE__ */ new Set();
    while (folderId && !visited.has(folderId)) {
      visited.add(folderId);
      if (homes.has(folderId)) return homes.get(folderId);
      folderId = folders.get(folderId)?.parentId;
    }
    return null;
  }
  __name(owner, "owner");
  const shared = { name: "Espace partag\xE9 accessible", bytes: 0, items: 0, folders: 0 };
  const itemOwners = /* @__PURE__ */ new Map();
  for (const kind of ["folders", "items"])
    for (const record of payload[kind]) {
      const personal = owner(kind === "folders" ? record.id : record.folderId);
      if (kind === "items") itemOwners.set(record.id, personal);
      if (personal) {
        personal.bytes += bytes3(record);
        personal[kind]++;
      } else if (recordSection(record, kind) !== "vault" && (administrator2 || can(user, "data.read", now) && recordLevel(user, record, kind, payload.folders, now) !== "deny")) {
        shared.bytes += bytes3(record);
        shared[kind]++;
      }
    }
  for (const row of payload.activity || []) {
    const personal = itemOwners.get(row.itemId);
    if (personal) personal.bytes += bytes3(row);
    else if (administrator2) shared.bytes += bytes3(row);
  }
  const accounts = [...homes.values()].filter((account) => administrator2 || account.id === user?.id);
  const result = {
    administrator: administrator2,
    accounts,
    shared,
    totalBytes: shared.bytes + accounts.reduce((n, row) => n + row.bytes, 0),
    measuredAt: now,
    measurement: "serialized-records"
  };
  if (administrator2) {
    result.metadataBytes = bytes3({ version: payload.version, settings: payload.settings || [] });
    result.totalBytes += result.metadataBytes;
    result.shared.name = "Espace partag\xE9";
  }
  return result;
}
__name(workspaceUsage, "workspaceUsage");

// ../lib/wolfguard/core.mjs
init_personal_vault();

// ../lib/wolfguard/session-policy.mjs
var SESSION_MS = 4 * 60 * 60 * 1e3;
var SESSION_MAX_MS = 24 * 60 * 60 * 1e3;

// ../lib/wolfguard/core.mjs
init_retention();
init_journal();

// ../lib/wolfguard/share.mjs
init_permissions();
init_journal();
var SHARE_DURATIONS = [36e5, 864e5, 6048e5];
var MAX_ACTIVE = 20;
var GONE = "Ce lien est expir\xE9 ou a d\xE9j\xE0 \xE9t\xE9 utilis\xE9.";
var idHash = /* @__PURE__ */ __name((id, digest2) => digest2("WolfGuard share v1:" + id), "idHash");
async function handleShareAPI(request, env, now, session, h) {
  const { fail: fail2, json: json2, body, digest: digest2, random: random4 } = h, path2 = new URL(request.url).pathname;
  if (request.method !== "POST") fail2(404, "Adresse inconnue.");
  if (path2 === "/api/share/open") {
    const data = await body();
    if (typeof data.id !== "string" || !/^[a-f0-9]{32}$/.test(data.id)) fail2(404, GONE);
    const row = await env.DB.prepare(
      "DELETE FROM shared_secrets WHERE id_hash=? AND expires_at>? RETURNING cipher,created_at"
    ).bind(await idHash(data.id, digest2), now).first();
    if (!row) fail2(404, GONE);
    await logEvent(env, now, { kind: "share-opened", details: { createdAt: row.created_at } });
    return json2({ cipher: row.cipher });
  }
  if (!session) fail2(401, "Saisis \xE0 nouveau ton code.");
  requirePermission(session.user, "vault.secrets", fail2, now);
  const owner = session.user.id || "owner";
  if (path2 === "/api/share/create") {
    const data = await body();
    if (typeof data.cipher !== "string" || !/^[A-Za-z0-9_-]{40,24000}$/.test(data.cipher) || !SHARE_DURATIONS.includes(data.duration))
      fail2(400, "Partage invalide.");
    const id = random4(16), expiresAt = now + data.duration;
    const added = await env.DB.prepare(
      "INSERT INTO shared_secrets(id_hash,cipher,created_by,created_at,expires_at) SELECT ?,?,?,?,? WHERE (SELECT COUNT(*) FROM shared_secrets WHERE created_by=? AND expires_at>?)<? RETURNING id_hash"
    ).bind(await idHash(id, digest2), data.cipher, owner, now, expiresAt, owner, now, MAX_ACTIVE).first();
    if (!added)
      fail2(429, "Tu as d\xE9j\xE0 " + MAX_ACTIVE + " liens de partage actifs. Attends qu\u2019ils soient ouverts ou expir\xE9s.");
    await logEvent(env, now, {
      kind: "share-created",
      details: { by: session.user.username, hours: data.duration / 36e5 }
    });
    return json2({ id, expiresAt });
  }
  if (path2 === "/api/share/revoke") {
    const data = await body();
    if (typeof data.id !== "string" || !/^[a-f0-9]{32}$/.test(data.id)) fail2(400, "Lien invalide.");
    const removed = await env.DB.prepare(
      "DELETE FROM shared_secrets WHERE id_hash=? AND created_by=? RETURNING id_hash"
    ).bind(await idHash(data.id, digest2), owner).first();
    return json2({ revoked: !!removed });
  }
  fail2(404, "Adresse inconnue.");
}
__name(handleShareAPI, "handleShareAPI");

// ../lib/wolfguard/website.mjs
init_permissions();
init_journal();
var DAY2 = 864e5;
var day = /* @__PURE__ */ __name((now) => new Date(now).toISOString().slice(0, 10), "day");
var origins = /* @__PURE__ */ new Set();
var cleanPath = /* @__PURE__ */ __name((value) => {
  const text3 = String(value ?? "").split(/[?#]/)[0].slice(0, 160);
  return /^\/[\w\-./%~]*$/.test(text3) ? text3 : "/";
}, "cleanPath");
var referrerHost = /* @__PURE__ */ __name((value, own2) => {
  try {
    const host = new URL(String(value)).hostname.replace(/^www\./, "").slice(0, 80);
    return host && host !== own2.replace(/^www\./, "") ? host : "";
  } catch {
    return "";
  }
}, "referrerHost");
async function handleSiteHit(request, env, now) {
  const origin = request.headers.get("Origin") || "";
  const empty = new Response(null, { status: 204 });
  if (request.method !== "POST" || !/^https:\/\/[a-z0-9.-]+(:\d+)?$/.test(origin)) return empty;
  if (!origins.has(origin)) {
    const known = await env.DB.prepare("SELECT 1 FROM site_origins WHERE origin=?").bind(origin).first();
    if (!known) return empty;
    origins.add(origin);
  }
  let data = {};
  try {
    const text3 = await request.text();
    if (text3.length > 600) return empty;
    data = JSON.parse(text3);
  } catch {
    return empty;
  }
  const path2 = cleanPath(data.p), ref = referrerHost(data.r, new URL(origin).hostname), country = /^[A-Z]{2}$/.test(request.headers.get("CF-IPCountry") || "") ? request.headers.get("CF-IPCountry") : "", today = day(now);
  await env.DB.prepare(
    `INSERT INTO site_hits(day,path,ref,country,hits)
     SELECT ?,?,?,?,1 FROM (SELECT 1) WHERE (SELECT COUNT(*) FROM site_hits WHERE day=?)<3000
        OR EXISTS(SELECT 1 FROM site_hits WHERE day=? AND path=? AND ref=? AND country=?)
     ON CONFLICT(day,path,ref,country) DO UPDATE SET hits=hits+1`
  ).bind(today, path2, ref, country, today, today, path2, ref, country).run();
  return empty;
}
__name(handleSiteHit, "handleSiteHit");
async function handleWebsiteAPI(request, env, now, session, { fail: fail2, json: json2, body }) {
  const user = session.user, path2 = new URL(request.url).pathname;
  if (!user?.id) fail2(403, "Connecte-toi \xE0 ton compte pour g\xE9rer le site.");
  if (path2 === "/api/website/stats" && request.method === "GET") {
    requirePermission(user, "website.read", fail2, now);
    const days = Math.min(90, Math.max(1, Number(new URL(request.url).searchParams.get("days")) || 30)), since = day(now - (days - 1) * DAY2);
    await env.DB.prepare("DELETE FROM site_hits WHERE day<?").bind(day(now - 400 * DAY2)).run();
    const perDay = (await env.DB.prepare("SELECT day, SUM(hits) n FROM site_hits WHERE day>=? GROUP BY day ORDER BY day").bind(since).all()).results;
    const top = /* @__PURE__ */ __name(async (column, limit, where = "") => (await env.DB.prepare(
      `SELECT ${column} name, SUM(hits) n FROM site_hits WHERE day>=? ${where} GROUP BY ${column} ORDER BY n DESC LIMIT ${limit}`
    ).bind(since).all()).results.map((row) => ({ name: row.name, hits: row.n })), "top");
    const registered = (await env.DB.prepare("SELECT origin FROM site_origins ORDER BY origin").all()).results.map((row) => row.origin);
    return json2({
      days,
      since,
      total: perDay.reduce((sum, row) => sum + row.n, 0),
      perDay: perDay.map((row) => ({ day: row.day, hits: row.n })),
      pages: await top("path", 12),
      referrers: await top("ref", 8, "AND ref<>''"),
      countries: await top("country", 8, "AND country<>''"),
      origins: registered
    });
  }
  if (path2 === "/api/website/origins" && request.method === "POST") {
    requirePermission(user, "website.publish", fail2, now);
    const data = await body();
    let origin;
    try {
      const url = new URL(String(data.origin));
      if (url.protocol !== "https:" || url.username || url.password || url.pathname !== "/" || url.search || url.hash) throw 0;
      origin = url.origin;
    } catch {
      fail2(400, "Adresse du site invalide (https://\u2026 attendu).");
    }
    if (data.remove === true) {
      await env.DB.prepare("DELETE FROM site_origins WHERE origin=?").bind(origin).run();
      origins.delete(origin);
      return json2({ ok: true });
    }
    const count2 = (await env.DB.prepare("SELECT COUNT(*) n FROM site_origins").first()).n;
    if (count2 >= 5) fail2(409, "Cinq sites au maximum.");
    await env.DB.prepare("INSERT OR IGNORE INTO site_origins(origin,created_at) VALUES(?,?)").bind(origin, now).run();
    return json2({ ok: true, origin });
  }
  if (path2 === "/api/website/log" && request.method === "POST") {
    requirePermission(user, "website.edit", fail2, now);
    const data = await body(), action = ["publish", "restore", "rename", "counter-on", "counter-off"].includes(data.action) ? data.action : "";
    if (!action) fail2(400, "Action inconnue.");
    const summary = String(data.summary ?? "").replace(/[\u0000-\u001f]/g, " ").slice(0, 200);
    const pages = Number.isSafeInteger(data.pages) && data.pages >= 0 && data.pages < 1e5 ? data.pages : 0;
    await logEvent(env, now, { kind: "website", details: { user: user.username, action, summary, pages } });
    return json2({ ok: true });
  }
  fail2(404, "Adresse inconnue.");
}
__name(handleWebsiteAPI, "handleWebsiteAPI");

// ../lib/wolfguard/service.mjs
init_agent_access();
var LIMITS = { requests: 1e5, rowsWritten: 1e5, rowsRead: 5e6, databaseBytes: 500 * 1024 * 1024 };
var usageCache = null;
var QUERY = `query($account:String!,$day:Date!){viewer{accounts(filter:{accountTag:$account}){
workersInvocationsAdaptive(limit:1000,filter:{date_geq:$day}){sum{requests}}
d1AnalyticsAdaptiveGroups(limit:1000,filter:{date_geq:$day}){sum{rowsRead rowsWritten}}
d1StorageAdaptiveGroups(limit:1000,filter:{date_geq:$day}){max{databaseSizeBytes}}}}}`;
async function cloudflareUsage(env, now) {
  if (!/^[a-f0-9]{32}$/.test(env.CF_ACCOUNT_ID || "") || !env.CF_ANALYTICS_TOKEN) return { configured: false, limits: LIMITS };
  if (usageCache && now - usageCache.at >= 0 && now - usageCache.at < 3e5) return usageCache.value;
  const day2 = new Date(now).toISOString().slice(0, 10);
  let value;
  try {
    const response = await fetch("https://api.cloudflare.com/client/v4/graphql", {
      method: "POST",
      headers: { Authorization: "Bearer " + env.CF_ANALYTICS_TOKEN, "Content-Type": "application/json" },
      body: JSON.stringify({ query: QUERY, variables: { account: env.CF_ACCOUNT_ID, day: day2 } }),
      signal: AbortSignal.timeout(8e3)
    });
    const data = await response.json();
    const account = data?.data?.viewer?.accounts?.[0];
    if (!response.ok || !account) throw new Error(data?.errors?.[0]?.message || "R\xE9ponse Cloudflare invalide.");
    const sum = /* @__PURE__ */ __name((rows, field) => (rows || []).reduce((total, row) => total + (Number(row?.sum?.[field]) || 0), 0), "sum");
    value = {
      configured: true,
      day: day2,
      limits: LIMITS,
      requests: sum(account.workersInvocationsAdaptive, "requests"),
      rowsWritten: sum(account.d1AnalyticsAdaptiveGroups, "rowsWritten"),
      rowsRead: sum(account.d1AnalyticsAdaptiveGroups, "rowsRead"),
      databaseBytes: Math.max(0, ...(account.d1StorageAdaptiveGroups || []).map((row) => Number(row?.max?.databaseSizeBytes) || 0))
    };
  } catch (error) {
    value = { configured: true, limits: LIMITS, error: String(error.message || error).slice(0, 200) };
  }
  usageCache = { at: now, value };
  return value;
}
__name(cloudflareUsage, "cloudflareUsage");
async function handleServiceAPI(request, env, now, session, { fail: fail2, json: json2 }) {
  if (request.method !== "GET") fail2(404, "Adresse inconnue.");
  if (!administrator(session.user, now)) fail2(403, "R\xE9serv\xE9 aux administrateurs.");
  let backup = null;
  try {
    backup = await env.DB.prepare("SELECT at,ok,bytes,verified,message FROM backup_runs ORDER BY at DESC LIMIT 1").first();
    if (backup) {
      const verified = await env.DB.prepare("SELECT at FROM backup_runs WHERE verified=1 ORDER BY at DESC LIMIT 1").first();
      backup = { ...backup, ok: !!backup.ok, verified: !!backup.verified, verifiedAt: verified?.at || null };
    }
  } catch {
    backup = null;
  }
  return json2({ backup, usage: await cloudflareUsage(env, now) });
}
__name(handleServiceAPI, "handleServiceAPI");

// ../lib/wolfguard/core.mjs
init_agent_access();
var encoder7 = new TextEncoder();
var MAX_BYTES = 46 * 1024 * 1024;
var BLOCK = 65536;
var hex5 = /* @__PURE__ */ __name((bytes5) => [...new Uint8Array(bytes5)].map((x) => x.toString(16).padStart(2, "0")).join(""), "hex");
var bytes4 = /* @__PURE__ */ __name((value) => Uint8Array.from(value.match(/../g) || [], (x) => parseInt(x, 16)), "bytes");
var random3 = /* @__PURE__ */ __name((length) => hex5(crypto.getRandomValues(new Uint8Array(length))), "random");
var digest = /* @__PURE__ */ __name(async (value) => hex5(await crypto.subtle.digest("SHA-256", encoder7.encode(value))), "digest");
var equal = /* @__PURE__ */ __name((a, b) => {
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}, "equal");
var Failure = class extends Error {
  static {
    __name(this, "Failure");
  }
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
};
var fail = /* @__PURE__ */ __name((status, message, extra) => {
  throw new Failure(status, message, extra);
}, "fail");
var json = /* @__PURE__ */ __name((data, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json; charset=utf-8" } }), "json");
async function smallJSON(request, limit = 2048) {
  return objectJSON(request, limit, fail);
}
__name(smallJSON, "smallJSON");
var codeOK2 = /* @__PURE__ */ __name((code) => typeof code === "string" && /^[0-9]{8}$/.test(code), "codeOK");
async function pinHash(code, salt, env) {
  const pepper = await crypto.subtle.importKey(
    "raw",
    bytes4(env.AUTH_PEPPER),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const input = await crypto.subtle.sign("HMAC", pepper, encoder7.encode("WolfGuard PIN v1:" + code));
  const material2 = await crypto.subtle.importKey("raw", input, "PBKDF2", false, ["deriveBits"]);
  return hex5(
    await crypto.subtle.deriveBits(
      { name: "PBKDF2", hash: "SHA-256", salt: bytes4(salt), iterations: 1e5 },
      material2,
      256
    )
  );
}
__name(pinHash, "pinHash");
async function state2(env) {
  return env.DB.prepare("SELECT * FROM vault WHERE id = 1").first();
}
__name(state2, "state");
var THROTTLE_STEP_MS = 5e3;
var THROTTLE_MAX_MS = 15 * 6e4;
var throttleDelay = /* @__PURE__ */ __name((failures) => Math.min(failures * THROTTLE_STEP_MS, THROTTLE_MAX_MS), "throttleDelay");
async function verifyPIN(code, env, now, verifier, pinVerifier, access = { key: "ip:unknown", ip: null }) {
  const key2 = access.key;
  if (!codeOK2(code)) fail(400, "Saisis les 8 chiffres du code.");
  const row = await state2(env);
  if (!row) fail(428, "Active d\u2019abord le partage sur ton appareil principal.");
  const lease = random3(16);
  await env.DB.prepare(
    "INSERT INTO login_throttle(key,failures,blocked_until,lease_until,updated_at) VALUES(?,0,0,0,?) ON CONFLICT(key) DO NOTHING"
  ).bind(key2, now).run();
  const slot = await env.DB.prepare(
    "UPDATE login_throttle SET failures=failures+1,blocked_until=?+MIN((failures+1)*?,?),lease=?,lease_until=?,updated_at=? WHERE key=? AND blocked_until<=? AND lease_until<=? RETURNING failures"
  ).bind(now, THROTTLE_STEP_MS, THROTTLE_MAX_MS, lease, now + 3e4, now, key2, now, now).first();
  if (!slot) {
    const current = await env.DB.prepare("SELECT blocked_until,lease_until FROM login_throttle WHERE key=?").bind(key2).first();
    const until = Math.max(current?.blocked_until || 0, current?.lease_until || 0);
    fail(429, "Patiente avant de r\xE9essayer.", { retryAfter: Math.max(1, Math.ceil((until - now) / 1e3)) });
  }
  let valid = false, result;
  try {
    if (typeof verifier === "function") {
      const pinValid = !pinVerifier || equal(await pinHash(code, pinVerifier.pin_salt, env), pinVerifier.pin_hash);
      result = pinValid ? await verifier() : false;
      valid = !!result;
    } else
      valid = equal(
        await pinHash(code, verifier === void 0 ? row.pin_salt : verifier?.pin_salt || "0".repeat(32), env),
        verifier === void 0 ? row.pin_hash : verifier?.pin_hash || "0".repeat(64)
      );
  } finally {
    await env.DB.prepare(
      "UPDATE login_throttle SET failures=?,blocked_until=?,lease=NULL,lease_until=0,updated_at=? WHERE key=? AND lease=?"
    ).bind(
      valid ? result?.partial ? slot.failures - 1 : 0 : slot.failures,
      valid ? 0 : now + throttleDelay(slot.failures),
      now,
      key2,
      lease
    ).run();
  }
  if (!valid) {
    await logEvent(env, now, {
      level: "warning",
      kind: "login-failed",
      details: { failures: slot.failures, ip: access.ip || null }
    });
    fail(401, "Code personnel ou OTP incorrect.", { retryAfter: throttleDelay(slot.failures) / 1e3 });
  }
  return {
    ...row,
    ...typeof result === "object" ? {
      loginUser: result.user,
      otpRequired: !!result.partial && !result.setupRequired,
      otpSetupRequired: !!result.setupRequired,
      recoveryCodes: result.recoveryCodes
    } : {}
  };
}
__name(verifyPIN, "verifyPIN");
async function issueSession(env, generation, now, request, user = null) {
  if (requiresMFA(env) && user && !user.otp_secret_cipher)
    fail(403, "Configure Authenticator pour ouvrir une session.", { code: "MFA_SETUP_REQUIRED" });
  const token2 = random3(32), hash = await digest(token2);
  const context4 = await addressContext(request, env);
  await assertAddressAllowed(env, context4, fail);
  const existing = user ? await env.DB.prepare(
    "SELECT token_hash,token_cipher,expires_at FROM sessions WHERE user_id=? AND generation=? AND user_version=? AND expires_at>? AND active_at IS NOT NULL AND expires_at<=active_at+?"
  ).bind(user.id, generation, user.code_version || 0, now, SESSION_MS).first() : null;
  if (existing?.token_cipher) {
    const previous = await open(existing.token_cipher, "WolfGuard session v1:" + user.id, env);
    if (await digest(previous) !== existing.token_hash) fail(503, "Session illisible.");
    const valid = await env.DB.prepare(
      "UPDATE sessions SET active_at=MAX(active_at,?),expires_at=MAX(expires_at,?),created_at=? WHERE token_hash=? AND generation=(SELECT generation FROM vault WHERE id=1) AND EXISTS(SELECT 1 FROM users WHERE id=? AND disabled_at IS NULL AND credential_pending=0 AND code_version=? AND otp_secret_cipher IS ?) RETURNING token_hash"
    ).bind(now, now + SESSION_MS, now, existing.token_hash, user.id, user.code_version, user.otp_secret_cipher || null).first();
    if (!valid) fail(401, "Ce compte a chang\xE9. Reconnecte-toi.");
    await rememberConnection(env, request, existing.token_hash, now, context4);
    return previous;
  }
  const issued = await env.DB.batch([
    env.DB.prepare("DELETE FROM sessions WHERE active_at IS NULL OR generation<>? OR user_id=?").bind(
      generation,
      user?.id || null
    ),
    env.DB.prepare(
      "INSERT INTO sessions (token_hash,generation,expires_at,active_at,user_id,user_version,token_cipher,created_at) SELECT ?,?,?,?,?,?,?,? WHERE (SELECT generation FROM vault WHERE id=1)=? AND (? IS NULL OR EXISTS(SELECT 1 FROM users WHERE id=? AND code_version=? AND disabled_at IS NULL AND credential_pending=0 AND otp_secret_cipher IS ?))"
    ).bind(
      hash,
      generation,
      now + SESSION_MS,
      now,
      user?.id || null,
      user?.code_version || 0,
      user ? await seal(token2, "WolfGuard session v1:" + user.id, env) : null,
      now,
      generation,
      user?.id || null,
      user?.id || null,
      user?.code_version || 0,
      user?.otp_secret_cipher || null
    ),
    await connectionStatement(env, request, hash, now, context4)
  ]);
  if (Number(issued[1]?.meta?.changes) !== 1) {
    await env.DB.prepare("DELETE FROM access_connections WHERE token_hash=?").bind(hash).run();
    fail(401, "Ce compte a chang\xE9. Reconnecte-toi.");
  }
  try {
    await assertAddressAllowed(env, context4, fail);
  } catch (error) {
    await env.DB.batch([
      env.DB.prepare("DELETE FROM sessions WHERE token_hash=?").bind(hash),
      env.DB.prepare("DELETE FROM access_connections WHERE token_hash=?").bind(hash)
    ]);
    throw error;
  }
  return token2;
}
__name(issueSession, "issueSession");
async function authorize(request, env, now) {
  const token2 = /^Bearer ([a-f0-9]{64})$/.exec(request.headers.get("Authorization") || "")?.[1];
  if (!token2) fail(401, "Saisis \xE0 nouveau ton code.");
  const hash = await digest(token2), context4 = await addressContext(request, env);
  const path2 = new URL(request.url).pathname, activity = request.method === "POST" && path2 === "/api/touch" ? request.headers.get("X-WG-Activity") : null;
  if (activity !== null && (!/^[0-9]{1,8}$/.test(activity) || Number(activity) >= SESSION_MS))
    fail(400, "Activit\xE9 de session invalide.");
  const activeAt = activity === null ? 0 : Math.max(0, now - Number(activity));
  const session = await env.DB.prepare(
    "UPDATE sessions SET active_at=MAX(active_at,?),expires_at=MAX(expires_at,?) WHERE token_hash=? AND expires_at>? AND expires_at<=active_at+? AND active_at IS NOT NULL AND COALESCE(created_at,active_at)>? AND generation=(SELECT generation FROM vault WHERE id=1) AND NOT EXISTS(SELECT 1 FROM access_blocks WHERE ip_hash=?) AND ((SELECT users_enabled FROM vault WHERE id=1)=0 OR EXISTS(SELECT 1 FROM users WHERE id=sessions.user_id AND disabled_at IS NULL AND credential_pending=0 AND code_version=sessions.user_version)) RETURNING *, (SELECT role FROM users WHERE id=sessions.user_id) AS user_role, (SELECT name_cipher FROM users WHERE id=sessions.user_id) AS user_name, (SELECT otp_secret_cipher IS NOT NULL FROM users WHERE id=sessions.user_id) AS user_otp"
  ).bind(
    activeAt,
    activity === null ? 0 : activeAt + SESSION_MS,
    hash,
    now,
    SESSION_MS,
    now - SESSION_MAX_MS,
    context4.hash || ""
  ).first();
  if (!session) {
    await assertAddressAllowed(env, context4, fail);
    fail(401, "Session expir\xE9e ou d\xE9connect\xE9e. Saisis \xE0 nouveau ton code.");
  }
  if (session.user_id && !session.token_cipher)
    await env.DB.prepare("UPDATE sessions SET token_cipher=? WHERE token_hash=? AND token_cipher IS NULL").bind(await seal(token2, "WolfGuard session v1:" + session.user_id, env), hash).run();
  if (path2 === "/api/touch" || path2.startsWith("/api/access"))
    await rememberConnection(env, request, hash, now, context4);
  if (requiresMFA(env) && session.user_id && !session.user_otp)
    fail(401, "Configure Authenticator pour ouvrir une session.", { code: "MFA_SETUP_REQUIRED" });
  const user = session.user_id ? {
    id: session.user_id,
    username: await open(session.user_name, "WolfGuard users v1:name:" + session.user_id, env),
    role: session.user_role,
    mfa: { authenticator: !!session.user_otp, complete: !!session.user_otp, required: requiresMFA(env) }
  } : { id: null, username: "Configuration initiale", role: "admin" };
  if (session.user_id) {
    const rights = await env.DB.prepare("SELECT id,permissions_cipher,permission_revision FROM users WHERE id=?").bind(session.user_id).first();
    user.permissions = await userPolicy(rights, env);
    user.permission_revision = rights.permission_revision;
  }
  await addVaultIdentity(user, env, now, !new URL(request.url).pathname.startsWith("/api/edr"));
  return { ...session, hash, access: context4, user };
}
__name(authorize, "authorize");
async function storageKey(env) {
  return crypto.subtle.importKey("raw", bytes4(env.STORAGE_KEY), "AES-GCM", false, ["encrypt", "decrypt"]);
}
__name(storageKey, "storageKey");
async function finishLogin(request, env, now, row, user, extra = {}) {
  if (user.disabled_at !== null)
    fail(403, "Ce compte est d\xE9sactiv\xE9. Contacte un administrateur.", { code: "ACCOUNT_DISABLED" });
  if (!row.users_enabled && user.id !== row.owner_user_id) fail(403, "Ce compte est indisponible.");
  const token2 = await issueSession(env, row.generation, now, request, user);
  await env.DB.prepare("UPDATE users SET last_login=? WHERE id=?").bind(now, user.id).run();
  await logEvent(env, now, {
    kind: "login",
    details: { user: (await publicUser(user, env)).username, ip: (await addressContext(request, env)).ip }
  });
  return json({
    token: token2,
    version: row.version,
    exists: !!row.object_key,
    user: await addVaultIdentity(await publicUser(user, env, user), env, now),
    usersEnabled: !!row.users_enabled,
    ...row.users_enabled ? { workspace: await deliveryMaterial(row, user, env) } : {},
    ...extra
  });
}
__name(finishLogin, "finishLogin");
function ivFor(nonce, index) {
  const iv = new Uint8Array(12);
  iv.set(bytes4(nonce));
  new DataView(iv.buffer).setUint32(8, index);
  return iv;
}
__name(ivFor, "ivFor");
async function* blocks(stream, size) {
  let buffer = new Uint8Array(size), used = 0;
  for await (const part of stream) {
    let offset = 0;
    while (offset < part.length) {
      const n = Math.min(size - used, part.length - offset);
      buffer.set(part.subarray(offset, offset + n), used);
      offset += n;
      used += n;
      if (used === size) {
        yield buffer;
        buffer = new Uint8Array(size);
        used = 0;
      }
    }
  }
  if (used) yield buffer.slice(0, used);
}
__name(blocks, "blocks");
function streamed(iterator) {
  return new ReadableStream({
    async pull(controller) {
      try {
        const next = await iterator.next();
        if (next.done) controller.close();
        else controller.enqueue(next.value);
      } catch (error) {
        controller.error(error);
      }
    },
    async cancel() {
      await iterator.return?.();
    }
  });
}
__name(streamed, "streamed");
async function encryptedStream(body, length, nonce, env) {
  const key2 = await storageKey(env);
  async function* transform() {
    let index = 0, total = 0;
    for await (const block of blocks(body, BLOCK)) {
      total += block.length;
      if (total > length) throw new Error("Invalid size");
      yield new Uint8Array(
        await crypto.subtle.encrypt(
          {
            name: "AES-GCM",
            iv: ivFor(nonce, index),
            additionalData: encoder7.encode("WolfGuard storage v1:" + length + ":" + index++)
          },
          key2,
          block
        )
      );
    }
    if (total !== length) throw new Error("Invalid size");
  }
  __name(transform, "transform");
  return streamed(transform());
}
__name(encryptedStream, "encryptedStream");
async function decryptedStream(object, env) {
  const { nonce, size, format } = object.customMetadata || {};
  const length = Number(size);
  if (format !== "1" || !/^[a-f0-9]{16}$/.test(nonce || "") || !Number.isSafeInteger(length) || length < 1 || length > MAX_BYTES)
    fail(503, "Copie distante illisible.");
  const key2 = await storageKey(env);
  async function* transform() {
    let index = 0, total = 0;
    for await (const block of blocks(object.body, BLOCK + 16)) {
      const plain = new Uint8Array(
        await crypto.subtle.decrypt(
          {
            name: "AES-GCM",
            iv: ivFor(nonce, index),
            additionalData: encoder7.encode("WolfGuard storage v1:" + length + ":" + index++)
          },
          key2,
          block
        )
      );
      total += plain.length;
      yield plain;
    }
    if (total !== length) throw new Error("Incomplete data");
  }
  __name(transform, "transform");
  return { body: streamed(transform()), length };
}
__name(decryptedStream, "decryptedStream");
var SCOPED_MAX_BYTES = MAX_BYTES;
async function boundedJSON(stream, limit = SCOPED_MAX_BYTES) {
  const reader = stream.getReader(), parts = [];
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.length;
      if (length > limit) {
        await reader.cancel();
        fail(413, "La copie partag\xE9e d\xE9passe la limite autoris\xE9e de 46 Mo. R\xE9duis les pi\xE8ces jointes.");
      }
      parts.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  try {
    const data = new Uint8Array(length);
    let offset = 0;
    for (const part of parts) {
      data.set(part, offset);
      offset += part.length;
    }
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(data));
  } catch {
    fail(400, "Copie partag\xE9e invalide.");
  }
}
__name(boundedJSON, "boundedJSON");
var JOURNAL_MAX_ENTRIES = 30;
var JOURNAL_MAX_BYTES = 1.5 * 1024 * 1024;
var snapshotCache = null;
var journalAAD = /* @__PURE__ */ __name((baseKey, version2) => encoder7.encode("WolfGuard journal v1:" + baseKey + ":" + version2), "journalAAD");
async function sealJournal(patch, baseKey, version2, env) {
  const key2 = await storageKey(env), iv = crypto.getRandomValues(new Uint8Array(12)), cipher = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv, additionalData: journalAAD(baseKey, version2) },
      key2,
      encoder7.encode(JSON.stringify(patch))
    )
  ), joined = new Uint8Array(12 + cipher.length);
  joined.set(iv);
  joined.set(cipher, 12);
  return toBase64(joined);
}
__name(sealJournal, "sealJournal");
async function openJournal(data, baseKey, version2, env) {
  const joined = fromBase64(data), plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: joined.subarray(0, 12), additionalData: journalAAD(baseKey, version2) },
    await storageKey(env),
    joined.subarray(12)
  );
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(plain));
}
__name(openJournal, "openJournal");
async function withJournal(entry, row, env) {
  const rows = (await env.DB.prepare(
    "SELECT version,data,bytes FROM vault_journal WHERE base_key=? AND version>? AND version<=? ORDER BY version"
  ).bind(row.object_key, entry.version, row.version).all()).results;
  let { source, revision, entries, bytes: bytes5 } = entry, previous = entry.version || (rows[0]?.version ?? 1) - 1;
  for (const item of rows) {
    if (item.version !== previous + 1) fail(503, "Journal de l\u2019espace incomplet. R\xE9essaie.");
    previous = item.version;
    try {
      source = applyWorkspacePatch(source, await openJournal(item.data, row.object_key, item.version, env));
    } catch {
      fail(503, "Journal de l\u2019espace illisible. R\xE9essaie.");
    }
    revision++;
    entries++;
    bytes5 += item.bytes;
  }
  if (rows.length && previous !== row.version) fail(503, "Journal de l\u2019espace incomplet. R\xE9essaie.");
  return { key: entry.key, version: row.version, source, revision, entries, bytes: bytes5 };
}
__name(withJournal, "withJournal");
var settle = /* @__PURE__ */ __name(async (action) => {
  try {
    await action();
  } catch {
  }
}, "settle");
var dropStaleJournal = /* @__PURE__ */ __name((env) => env.DB.prepare(
  "DELETE FROM vault_journal WHERE base_key NOT IN (SELECT key FROM objects WHERE key LIKE 'snapshots/%')"
).run(), "dropStaleJournal");
async function canonicalSnapshot(row, env) {
  const master = await canonicalMaterial(row, env), cacheKey = row.object_key + ":" + master.salt;
  let entry = snapshotCache?.key === cacheKey && snapshotCache.version <= row.version ? snapshotCache : null;
  if (!entry) {
    const object = await env.BUCKET.get(row.object_key);
    if (!object?.body) fail(503, "Copie distante indisponible.");
    const stream = await decryptedStream(object, env);
    if (stream.length > SCOPED_MAX_BYTES) {
      await stream.body.cancel();
      fail(413, "La copie partag\xE9e d\xE9passe la limite autoris\xE9e de 46 Mo. R\xE9duis les pi\xE8ces jointes.");
    }
    const envelope = await boundedJSON(stream.body);
    let opened;
    try {
      opened = await openEnvelope(envelope, master);
    } catch {
      fail(409, "Le propri\xE9taire doit ouvrir et mettre \xE0 jour la copie partag\xE9e.");
    }
    entry = { key: cacheKey, version: 0, source: opened, revision: envelope.revision, entries: 0, bytes: 0 };
  }
  if (entry.version !== row.version) entry = await withJournal(entry, row, env);
  snapshotCache = entry;
  return {
    source: withVaultHomes(structuredClone(entry.source), await allVaultHomes(env)),
    master,
    revision: entry.revision,
    entry
  };
}
__name(canonicalSnapshot, "canonicalSnapshot");
async function scopedSnapshot(row, env, user, now) {
  const { source, master, revision, entry } = await canonicalSnapshot(row, env), delivery = await deliveryMaterial(row, user, env);
  let visible;
  try {
    visible = await projectWorkspace(source, user, master, delivery, now);
  } catch {
    fail(409, "Le propri\xE9taire doit ouvrir et mettre \xE0 jour la copie partag\xE9e.");
  }
  return { source, visible, master, delivery, revision, entry };
}
__name(scopedSnapshot, "scopedSnapshot");
async function putSnapshot(request, env, session, now) {
  const expected = Number(request.headers.get("X-WG-Version"));
  let length = Number(request.headers.get("X-WG-Size")), incoming = request.body;
  if (!Number.isSafeInteger(expected) || expected < 0 || !Number.isSafeInteger(length) || length < 1 || length > MAX_BYTES || !request.body)
    fail(400, "Taille ou version invalide.");
  const row = await state2(env);
  if (row.version !== expected)
    fail(409, "Une autre copie a chang\xE9. Verrouille puis rouvre WolfGuard pour la r\xE9cup\xE9rer.");
  let rotation = null, primed = null;
  const rotationToken = request.headers.get("X-WG-Rotation");
  let patchMode = false;
  if (row.users_enabled) {
    if (rotationToken) fail(403, "Modifie ton code personnel dans les param\xE8tres.");
    const scoped = await scopedSnapshot(row, env, session.user, now);
    let wanted;
    try {
      const opened = await openEnvelope(await boundedJSON(request.body), scoped.delivery);
      patchMode = opened?.patch === 1;
      wanted = patchMode ? applyWorkspacePatch(scoped.visible, opened) : opened;
    } catch (error) {
      if (error instanceof Failure) throw error;
      fail(400, "Copie chiffr\xE9e invalide.");
    }
    const merged = await mergeScopedWorkspace(
      scoped.source,
      scoped.visible,
      wanted,
      session.user,
      scoped.master,
      scoped.delivery,
      now,
      fail
    );
    if (patchMode && scoped.entry.entries < JOURNAL_MAX_ENTRIES && scoped.entry.bytes < JOURNAL_MAX_BYTES) {
      const patch = diffWorkspace(scoped.source, merged), version2 = row.version + 1, data = await sealJournal(patch, row.object_key, version2, env);
      const [inserted, bumped] = await env.DB.batch([
        env.DB.prepare(
          "INSERT OR REPLACE INTO vault_journal(version,base_key,data,bytes,created_at) SELECT ?,?,?,?,? WHERE EXISTS(SELECT 1 FROM vault WHERE id=1 AND version=? AND generation=? AND object_key=?)"
        ).bind(version2, row.object_key, data, data.length, now, row.version, session.generation, row.object_key),
        env.DB.prepare(
          "UPDATE vault SET version=version+1 WHERE id=1 AND version=? AND generation=? AND object_key=? AND EXISTS(SELECT 1 FROM sessions s WHERE token_hash=? AND (vault.users_enabled=0 OR EXISTS(SELECT 1 FROM users u WHERE u.id=s.user_id AND u.disabled_at IS NULL AND u.credential_pending=0 AND u.code_version=s.user_version))) AND NOT EXISTS(SELECT 1 FROM access_blocks WHERE ip_hash=?)"
        ).bind(row.version, session.generation, row.object_key, session.hash, session.access.hash || "")
      ]);
      if (!bumped.meta?.changes) {
        if (inserted.meta?.changes)
          await settle(() => env.DB.prepare("DELETE FROM vault_journal WHERE version=? AND base_key=?").bind(version2, row.object_key).run());
        await authorize(request, env, now);
        fail(409, "Une autre copie a chang\xE9. Verrouille puis rouvre WolfGuard pour la r\xE9cup\xE9rer.");
      }
      snapshotCache = {
        key: scoped.entry.key,
        version: version2,
        source: applyWorkspacePatch(scoped.entry.source, patch),
        revision: scoped.entry.revision + 1,
        entries: scoped.entry.entries + 1,
        bytes: scoped.entry.bytes + data.length
      };
      return json({ version: version2 });
    }
    primed = { merged, salt: scoped.master.salt, revision: scoped.revision + 1, hadJournal: scoped.entry.entries > 0 };
    const text3 = JSON.stringify(await sealEnvelope(merged, scoped.master, scoped.revision + 1));
    length = encoder7.encode(text3).length;
    incoming = new Response(text3).body;
  }
  if (rotationToken) {
    rotation = await env.DB.prepare(
      "SELECT * FROM rotations WHERE token_hash=? AND generation=? AND version=? AND expires_at>?"
    ).bind(await digest(rotationToken), session.generation, expected, now).first();
    if (!rotation) fail(409, "Changement de code expir\xE9. R\xE9essaie.");
  }
  const objectKey = "snapshots/" + random3(32), nonce = random3(8);
  const body = await encryptedStream(incoming, length, nonce, env), cipherLength = length + Math.ceil(length / BLOCK) * 16;
  try {
    let upload = body, pump;
    if (typeof FixedLengthStream === "function") {
      const fixed = new FixedLengthStream(cipherLength);
      pump = body.pipeTo(fixed.writable);
      upload = fixed.readable;
    }
    await Promise.all([
      env.BUCKET.put(objectKey, upload, {
        customMetadata: { format: "1", nonce, size: String(length) },
        httpMetadata: { contentType: "application/octet-stream" }
      }),
      pump
    ]);
    const generation = rotation ? session.generation + 1 : session.generation;
    const changed = await env.DB.prepare(
      "UPDATE vault SET object_key=?,version=version+1,generation=?,pin_salt=?,pin_hash=? WHERE id=1 AND version=? AND generation=? AND EXISTS(SELECT 1 FROM sessions s WHERE token_hash=? AND (vault.users_enabled=0 OR EXISTS(SELECT 1 FROM users u WHERE u.id=s.user_id AND u.disabled_at IS NULL AND u.credential_pending=0 AND u.code_version=s.user_version))) AND NOT EXISTS(SELECT 1 FROM access_blocks WHERE ip_hash=?) RETURNING version"
    ).bind(
      objectKey,
      generation,
      rotation?.pin_salt || row.pin_salt,
      rotation?.pin_hash || row.pin_hash,
      expected,
      session.generation,
      session.hash,
      session.access.hash || ""
    ).first();
    if (!changed) {
      await env.BUCKET.delete(objectKey);
      await authorize(request, env, now);
      fail(409, "Une autre copie a chang\xE9. Verrouille puis rouvre WolfGuard pour la r\xE9cup\xE9rer.");
    }
    if (primed && !rotation)
      snapshotCache = {
        key: objectKey + ":" + primed.salt,
        version: changed.version,
        source: JSON.parse(JSON.stringify(primed.merged)),
        revision: primed.revision,
        entries: 0,
        bytes: 0
      };
    if (primed?.hadJournal) await settle(() => dropStaleJournal(env));
    if (rotation)
      await env.DB.batch([
        env.DB.prepare("DELETE FROM rotations"),
        env.DB.prepare("DELETE FROM sessions WHERE generation<>?").bind(generation)
      ]);
    return json({
      version: changed.version,
      ...rotation ? { token: await issueSession(env, generation, now, request) } : {}
    });
  } catch (error) {
    const current = await state2(env);
    if (current?.object_key !== objectKey) await env.BUCKET.delete(objectKey).catch(() => {
    });
    throw error;
  }
}
__name(putSnapshot, "putSnapshot");
async function purgePersonalVault(id, env) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const row = await state2(env);
    if (!row.users_enabled || !row.object_key) return;
    const { entry, master } = await canonicalSnapshot(row, env), source = structuredClone(entry.source), removed = /* @__PURE__ */ new Set(["vault-user-" + id]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const folder of source.folders)
        if (removed.has(folder.parentId) && !removed.has(folder.id)) {
          removed.add(folder.id);
          changed = true;
        }
    }
    const itemIds = new Set(source.items.filter((item) => removed.has(item.folderId)).map((item) => item.id));
    const payload = {
      ...source,
      folders: source.folders.filter((folder) => !removed.has(folder.id)),
      items: source.items.filter((item) => !itemIds.has(item.id)).map(
        (item) => item.linkedItemIds ? { ...item, linkedItemIds: item.linkedItemIds.filter((target) => !itemIds.has(target)) } : item
      ),
      activity: source.activity.filter((event2) => !itemIds.has(event2.itemId))
    };
    if (payload.items.length === source.items.length && payload.folders.length === source.folders.length) return;
    const text3 = JSON.stringify(await sealEnvelope(payload, master, entry.revision + 1)), length = encoder7.encode(text3).length, nonce = random3(8), key2 = "snapshots/" + random3(32);
    let cipher = await encryptedStream(new Response(text3).body, length, nonce, env), pump;
    if (typeof FixedLengthStream === "function") {
      const fixed = new FixedLengthStream(length + Math.ceil(length / BLOCK) * 16);
      pump = cipher.pipeTo(fixed.writable);
      cipher = fixed.readable;
    }
    await Promise.all([
      env.BUCKET.put(key2, cipher, {
        customMetadata: { format: "1", nonce, size: String(length) },
        httpMetadata: { contentType: "application/octet-stream" }
      }),
      pump
    ]);
    const updated = await env.DB.prepare(
      "UPDATE vault SET object_key=?,version=version+1 WHERE id=1 AND version=? AND generation=? RETURNING id"
    ).bind(key2, row.version, row.generation).first();
    if (updated) {
      snapshotCache = null;
      await settle(() => dropStaleJournal(env));
      return;
    }
    await env.BUCKET.delete(key2);
  }
  fail(409, "L\u2019espace est en cours de modification. R\xE9essaie la suppression.");
}
__name(purgePersonalVault, "purgePersonalVault");
async function handleAPI(request, env, clock = Date.now) {
  env = Object.create(env);
  if (!env.BUCKET && env.DB) env.BUCKET = d1ObjectStore(env.DB, clock);
  const origin = request.headers.get("Origin"), own2 = new URL(request.url).origin;
  const allowed = /* @__PURE__ */ new Set(["https://wolfguard.wavetools.fr", own2]);
  if (env.LOCAL_TEST_ORIGIN) allowed.add(env.LOCAL_TEST_ORIGIN);
  const cors = origin && allowed.has(origin);
  let response;
  try {
    if (request.method !== "OPTIONS" && env.DB && env.AUTH_PEPPER)
      await assertAddressAllowed(env, await addressContext(request, env), fail);
    const beacon = new URL(request.url).pathname === "/api/website/hit";
    if (origin && !cors && !beacon) fail(403, "Origine non autoris\xE9e.");
    const publicPath = new URL(request.url).pathname;
    if (env.PUBLIC_LIMIT && request.method !== "OPTIONS" && (beacon || ["/api/entry", "/api/login", "/api/setup", "/api/status", "/api/share/open"].includes(publicPath) || publicPath.startsWith("/api/account/") || publicPath.startsWith("/api/agent/enroll"))) {
      const scope = throttleScope((await addressContext(request, env)).ip) || "unknown";
      const { success } = await env.PUBLIC_LIMIT.limit({ key: (beacon ? "hit:" : "public:") + scope });
      if (!success) {
        if (beacon) return new Response(null, { status: 204 });
        fail(429, "Trop de demandes depuis cette adresse. R\xE9essaie dans une minute.", { retryAfter: 60 });
      }
    }
    if (request.method === "OPTIONS") response = new Response(null, { status: 204 });
    else if (beacon && env.DB) response = await handleSiteHit(request, env, clock());
    else if (new URL(request.url).pathname === "/api/entry") {
      const token2 = /^Bearer ([a-f0-9]{64})$/.exec(request.headers.get("Authorization") || "")?.[1];
      if (request.method !== "POST" || !token2 || !/^[a-f0-9]{64}$/.test(env.ENTRY_LINK_HASH || "") || !equal(await digest(token2), env.ENTRY_LINK_HASH))
        fail(404, "Adresse inconnue.");
      response = new Response(null, { status: 204 });
    } else {
      if (!env.DB || !env.BUCKET || !/^[a-f0-9]{64}$/.test(env.AUTH_PEPPER || "") || !/^[a-f0-9]{64}$/.test(env.STORAGE_KEY || "") || !/^[a-f0-9]{64}$/.test(env.BOOTSTRAP_HASH || ""))
        fail(503, "Stockage partag\xE9 indisponible.");
      const path2 = new URL(request.url).pathname, now = clock();
      const access = await addressContext(request, env), throttle = { key: await throttleKey(request, env), ip: access.ip };
      const verify = /* @__PURE__ */ __name((code, env2, now2, verifier, pinVerifier) => verifyPIN(code, env2, now2, verifier, pinVerifier, throttle), "verify");
      const requireEntry = /* @__PURE__ */ __name(async (key2) => {
        if (!env.ENTRY_LINK_HASH) return;
        if (typeof key2 !== "string" || !/^[a-f0-9]{64}$/.test(key2) || !equal(await digest(key2), env.ENTRY_LINK_HASH))
          fail(404, "Adresse inconnue.");
      }, "requireEntry");
      const entryJSON = /* @__PURE__ */ __name(async () => {
        const data = await smallJSON(request);
        await requireEntry(data.entry);
        return data;
      }, "entryJSON");
      if (!path2.startsWith("/api/agent/")) await ensureOwnerAccount(env, now);
      if (path2 === "/api/status" && request.method === "GET") {
        await provisionOwnerAccount(env, now);
        response = json({ initialized: !!await state2(env) });
      } else if (path2.startsWith("/api/account/")) {
        response = await handleAccountAPI(request, env, now, {
          fail,
          json,
          body: entryJSON,
          digest,
          pinHash,
          random: random3
        });
      } else if (path2.startsWith("/api/duo/") || path2.startsWith("/api/push/") || path2.startsWith("/api/mfa/phone/")) {
        fail(410, "La connexion utilise le code de ton Authenticator.");
      } else if (path2 === "/api/setup" && request.method === "POST") {
        const activation = request.headers.get("X-WG-Activation") || "";
        if (!/^[a-f0-9]{64}$/.test(activation) || !equal(await digest(activation), env.BOOTSTRAP_HASH))
          fail(403, "Lien d\u2019activation invalide.");
        const { code } = await entryJSON();
        if (!codeOK2(code)) fail(400, "Choisis un code de 8 chiffres.");
        const salt = random3(16), hash = await pinHash(code, salt, env);
        const inserted = await env.DB.prepare(
          "INSERT INTO vault (id,pin_salt,pin_hash,generation,version,failures,blocked_until,lease_until) VALUES (1,?,?,1,0,0,0,0) ON CONFLICT(id) DO NOTHING RETURNING id"
        ).bind(salt, hash).first();
        if (!inserted) fail(409, "Le partage est d\xE9j\xE0 activ\xE9. Saisis ton code habituel.");
        response = json({ token: await issueSession(env, 1, now, request), version: 0, exists: false });
      } else if (path2 === "/api/login" && request.method === "POST") {
        const { code, username, otp } = await entryJSON(), current = await state2(env);
        if (current?.users_enabled || current?.owner_user_id) {
          const row = await verify(code, env, now, async () => {
            let user2, lookup;
            if (username !== void 0) {
              user2 = await findUser(username, env);
              if (!user2 || user2.credential_pending || !equal(await pinHash(code, user2.pin_salt, env), user2.pin_hash))
                return false;
            } else {
              const found = await usersMatchingCode(code, env, pinHash);
              lookup = found.lookup;
              const active = found.matches.filter((candidate) => candidate.disabled_at === null);
              if (active.length > 1) {
                if (otp === void 0) return { partial: true };
                const matched = [];
                for (const candidate of active)
                  if (await matchesOTP(candidate, otp, env, now)) matched.push(candidate);
                if (matched.length !== 1) return false;
                user2 = matched[0];
              } else if (active.length === 1) user2 = active[0];
              else if (found.matches.length === 1) user2 = found.matches[0];
              else return false;
            }
            if (requiresMFA(env) && !user2.otp_secret_cipher && user2.disabled_at === null) {
              if (otp === void 0) return { user: user2, partial: true, setupRequired: true };
              return await confirmOTPEnrollment(user2, otp, env, now) || false;
            }
            if (user2.otp_secret_cipher && otp === void 0) return { user: user2, partial: true };
            const accountKey = "account:" + user2.id, lock = await env.DB.prepare("SELECT failures,blocked_until FROM login_throttle WHERE key=?").bind(accountKey).first();
            if (lock && lock.blocked_until > now) return false;
            if (user2.disabled_at === null && !await consumeOTP(user2, otp, env, now)) {
              await env.DB.prepare(
                "INSERT INTO login_throttle(key,failures,blocked_until,lease_until,updated_at) VALUES(?,1,0,0,?) ON CONFLICT(key) DO UPDATE SET failures=failures+1,blocked_until=CASE WHEN failures+1>=10 THEN ? ELSE blocked_until END,updated_at=?"
              ).bind(accountKey, now, now + 15 * 6e4, now).run();
              return false;
            }
            if (lock) await env.DB.prepare("DELETE FROM login_throttle WHERE key=?").bind(accountKey).run();
            if (lookup && !user2.pin_lookup)
              await env.DB.prepare("UPDATE users SET pin_lookup=? WHERE id=? AND pin_lookup IS NULL").bind(lookup, user2.id).run();
            return { user: user2 };
          }), user = row.loginUser;
          if (row.otpSetupRequired) {
            response = json({
              otpSetupRequired: true,
              ...await prepareOTPEnrollment(user, env, now),
              username: (await publicUser(user, env)).username
            });
          } else if (row.otpRequired) {
            response = json({ otpRequired: true });
          } else {
            if (row.recoveryCodes) await revokeUserSessions(env, user.id, now);
            response = await finishLogin(
              request,
              env,
              now,
              row,
              user,
              row.recoveryCodes ? { recoveryCodes: row.recoveryCodes } : {}
            );
          }
        } else {
          const row = await verify(code, env, now);
          response = json({
            token: await issueSession(env, row.generation, now, request),
            version: row.version,
            exists: !!row.object_key,
            usersEnabled: false
          });
        }
      } else if (path2 === "/api/share/open") {
        response = await handleShareAPI(request, env, now, null, {
          fail,
          json,
          body: /* @__PURE__ */ __name(() => smallJSON(request, 256), "body"),
          digest,
          random: random3
        });
      } else if (path2 === "/api/edr" || path2.startsWith("/api/edr/") || path2.startsWith("/api/agents") || path2.startsWith("/api/agent/") || path2.startsWith("/api/remote/") || path2 === "/api/scans" || path2.startsWith("/api/scans/") || path2 === "/api/ai" || path2.startsWith("/api/ai/")) {
        response = await handleAgentAPI(request, env, now, {
          fail,
          json,
          random: random3,
          digest,
          authorize,
          storageKey,
          scanSpec
        });
      } else {
        const session = await authorize(request, env, now);
        if (path2 === "/api/me" || path2 === "/api/users" || path2.startsWith("/api/users/"))
          response = await handleUsersAPI(request, env, now, session, {
            fail,
            json,
            body: /* @__PURE__ */ __name(() => smallJSON(
              request,
              path2 === "/api/users/permissions" || path2.startsWith("/api/users/groups") ? 256 * 1024 : 2048
            ), "body"),
            random: random3,
            pinHash,
            verifyPIN: verify,
            issueSession,
            digest,
            purgeVault: /* @__PURE__ */ __name((id) => purgePersonalVault(id, env), "purgeVault")
          });
        else if (path2 === "/api/chat/history" || path2.startsWith("/api/chat/history/"))
          response = await handleChatHistory(request, env, now, session, {
            fail,
            json,
            body: /* @__PURE__ */ __name(() => smallJSON(request, 160 * 1024), "body")
          });
        else if (path2 === "/api/chat/settings" || path2 === "/api/chat/completions")
          response = await handleChatAPI(request, env, now, session, {
            fail,
            json,
            body: /* @__PURE__ */ __name(() => smallJSON(request, 80 * 1024), "body")
          });
        else if (path2 === "/api/website/stats" || path2 === "/api/website/origins" || path2 === "/api/website/log")
          response = await handleWebsiteAPI(request, env, now, session, { fail, json, body: /* @__PURE__ */ __name(() => smallJSON(request, 2048), "body") });
        else if (path2 === "/api/service/usage") response = await handleServiceAPI(request, env, now, session, { fail, json });
        else if (path2 === "/api/access" || path2.startsWith("/api/access/"))
          response = await handleAccessAPI(request, env, now, session, { fail, json, body: /* @__PURE__ */ __name(() => smallJSON(request), "body") });
        else if (path2 === "/api/logout" && request.method === "POST") {
          await env.DB.prepare("DELETE FROM sessions WHERE token_hash=?").bind(session.hash).run();
          await logEvent(env, now, { kind: "logout", details: { user: session.user.username, ip: session.access.ip } });
          await stopRemoteOwners(env, [{ token_hash: session.hash }], now);
          response = json({ ok: true });
        } else if (path2 === "/api/share/create" || path2 === "/api/share/revoke")
          response = await handleShareAPI(request, env, now, session, {
            fail,
            json,
            body: /* @__PURE__ */ __name(() => smallJSON(request, path2 === "/api/share/create" ? 32 * 1024 : 256), "body"),
            digest,
            random: random3
          });
        else if (path2 === "/api/logs" && request.method === "GET") {
          if (!administrator(session.user, now)) fail(403, "Le journal est r\xE9serv\xE9 aux administrateurs.");
          await retainRecentLogs(env, now);
          const params = new URL(request.url).searchParams, before = params.has("before") ? Number(params.get("before")) : null;
          response = json({
            events: await listEvents(env, {
              before: Number.isSafeInteger(before) ? before : null,
              kind: params.get("kind") || null,
              limit: 100
            })
          });
        } else if (path2 === "/api/touch" && request.method === "POST")
          response = json({ ok: true, user: session.user });
        else if (path2 === "/api/storage/usage" && request.method === "GET") {
          const row = await state2(env);
          if (!row.users_enabled) fail(409, "Active les comptes pour consulter la r\xE9partition des espaces.");
          if (!row.object_key)
            response = json(
              workspaceUsage(
                { version: 2, items: [], folders: await allVaultHomes(env), settings: [], activity: [] },
                session.user,
                now
              )
            );
          else {
            const snapshot = await canonicalSnapshot(row, env);
            response = json({ ...workspaceUsage(snapshot.source, session.user, now), version: row.version });
          }
        } else if (path2 === "/api/vault" && request.method === "GET") {
          const row = await state2(env);
          if (!row.object_key)
            fail(404, "Ouvre d\u2019abord WolfGuard sur ton appareil principal pour transf\xE9rer tes donn\xE9es.");
          const have = new URL(request.url).searchParams.get("have");
          if (/^\d{1,15}$/.test(have || "") && Number(have) === row.version)
            response = new Response(null, { status: 204, headers: { "X-WG-Version": String(row.version) } });
          else if (row.users_enabled) {
            const scoped = await scopedSnapshot(row, env, session.user, now);
            response = json(await sealEnvelope(scoped.visible, scoped.delivery, scoped.revision));
            response.headers.set("X-WG-Version", String(row.version));
          } else {
            const object = await env.BUCKET.get(row.object_key);
            if (!object?.body) fail(503, "Copie distante indisponible.");
            const { body, length } = await decryptedStream(object, env);
            response = new Response(body, {
              headers: {
                "Content-Type": "application/json",
                "Content-Length": String(length),
                "X-WG-Version": String(row.version)
              }
            });
          }
        } else if (path2 === "/api/vault" && request.method === "PUT")
          response = await putSnapshot(request, env, session, now);
        else if (path2 === "/api/rotation" && request.method === "POST") {
          if ((await state2(env)).owner_user_id)
            fail(409, "Modifie ton code personnel depuis les param\xE8tres de s\xE9curit\xE9.");
          const { oldCode, newCode, version: version2 } = await smallJSON(request);
          if (!codeOK2(newCode)) fail(400, "Choisis un code de 8 chiffres.");
          const row = await verify(oldCode, env, now);
          if (row.version !== version2 || row.generation !== session.generation)
            fail(409, "La copie distante a chang\xE9. Rouvre WolfGuard.");
          const token2 = random3(32), salt = random3(16), hash = await pinHash(newCode, salt, env);
          await env.DB.batch([
            env.DB.prepare("DELETE FROM rotations WHERE expires_at<=?").bind(now),
            env.DB.prepare(
              "INSERT INTO rotations (token_hash,pin_salt,pin_hash,generation,version,expires_at) VALUES (?,?,?,?,?,?)"
            ).bind(await digest(token2), salt, hash, row.generation, row.version, now + 6e4)
          ]);
          response = json({ rotation: token2 });
        } else fail(404, "Adresse inconnue.");
      }
    }
  } catch (error) {
    if (env.DEBUG_TEST_ERRORS) console.error(error);
    if (error instanceof Failure) response = json({ error: error.message, ...error.extra }, error.status);
    else {
      const reference2 = random3(4), path2 = new URL(request.url).pathname;
      console.error(
        JSON.stringify({ reference: reference2, path: path2, name: error?.name, message: String(error?.message || "").slice(0, 300) })
      );
      await logEvent(env, clock(), {
        level: "error",
        kind: "error",
        details: { reference: reference2, path: path2, name: error?.name || "Error", message: String(error?.message || "").slice(0, 300) }
      });
      response = json(
        { error: "Stockage partag\xE9 temporairement indisponible. R\xE9f\xE9rence : " + reference2 + ".", reference: reference2 },
        503
      );
    }
  }
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", "no-store, max-age=0");
  headers.set("Pragma", "no-cache");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", "no-referrer");
  headers.set("Vary", "Origin");
  headers.set("X-Robots-Tag", "noindex, nofollow, noarchive, nosnippet");
  headers.set(
    "Content-Security-Policy",
    "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
  );
  headers.set("X-Frame-Options", "DENY");
  headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  if (new URL(request.url).protocol === "https:")
    headers.set("Strict-Transport-Security", "max-age=63072000; includeSubDomains");
  if (cors) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Access-Control-Allow-Methods", "GET, POST, PUT, OPTIONS");
    headers.set(
      "Access-Control-Allow-Headers",
      "Authorization, Content-Type, X-WG-Version, X-WG-Size, X-WG-Rotation, X-WG-Activation, X-WG-Activity"
    );
    headers.set("Access-Control-Expose-Headers", "X-WG-Version, Retry-After");
  }
  if (response.status === 429 || response.status === 401) {
    const data = await response.clone().json().catch(() => null);
    if (Number.isSafeInteger(data?.retryAfter) && data.retryAfter > 0)
      headers.set("Retry-After", String(data.retryAfter));
  }
  return new Response(response.body, { status: response.status, headers });
}
__name(handleAPI, "handleAPI");

// worker.mjs
var METHODS = /* @__PURE__ */ new Set(["GET", "POST", "PUT", "OPTIONS"]);
var worker = {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (!pathname.startsWith("/api/")) return new Response("Not found", { status: 404 });
    if (!METHODS.has(request.method))
      return new Response(null, { status: 405, headers: { Allow: "GET, POST, PUT, OPTIONS" } });
    return handleAPI(request, env);
  }
};
var worker_default = worker;
export {
  worker_default as default
};
//# sourceMappingURL=worker.js.map

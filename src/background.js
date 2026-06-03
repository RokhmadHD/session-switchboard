const SESSION_PREFIX = "ss:";
const STORAGE_KEY = "sessions";
const PROXY_RESULTS_KEY = "proxyResults";
const DEFAULT_COOKIE_STORE_ID = "firefox-default";
const DEFAULT_COLOR = "blue";
const DEFAULT_ICON = "fingerprint";
const PROXY_TEST_URL = "https://api.ipify.org/?format=json";
const GOOGLE_COOKIE_DOMAINS = [
  "accounts.google.com",
  "google.com",
  "google.co.id",
  "youtube.com"
];
const activeProxyTests = new Map();
const tabProxyAssignments = new Map();
let lastWebTab = null;

browser.runtime.onInstalled.addListener(async () => {
  await ensureDefaultSession();
});

browser.proxy.onRequest.addListener(handleProxyRequest, { urls: ["<all_urls>"] });
browser.tabs.onActivated.addListener(({ tabId }) => {
  rememberWebTab(tabId);
});
browser.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (tab.active && changeInfo.url) rememberWebTab(tabId, tab);
});
browser.tabs.onRemoved.addListener((tabId) => {
  tabProxyAssignments.delete(tabId);
  if (lastWebTab?.id === tabId) lastWebTab = null;
});

browser.runtime.onMessage.addListener((message) => {
  if (!message || typeof message.type !== "string") return undefined;

  switch (message.type) {
    case "sessions:list":
      return listSessions();
    case "sessions:create":
      return createSession(message.payload);
    case "sessions:remove":
      return removeSession(message.payload?.id ?? message.payload?.cookieStoreId);
    case "sessions:openCurrent":
      return openCurrentTabInSession(message.payload?.id ?? message.payload?.cookieStoreId);
    case "sessions:switchCurrent":
      return switchCurrentTabToSession(message.payload?.id ?? message.payload?.cookieStoreId);
    case "sessions:openWebTab":
      return openWebTabInSession(message.payload?.id ?? message.payload?.cookieStoreId);
    case "sessions:createFromCurrent":
      return createSessionFromCurrentTab(message.payload);
    case "sessions:saveCurrent":
      return saveCurrentTabSession(message.payload?.id ?? message.payload?.cookieStoreId);
    case "sessions:seedGoogle":
      return seedGoogleCookiesForSession(message.payload?.id ?? message.payload?.cookieStoreId);
    case "sessions:openUrl":
      return openUrlInSession(message.payload);
    case "sessions:rename":
      return renameSession(message.payload);
    case "proxy:results":
      return readProxyResults();
    case "proxy:test":
      return testProxy(message.payload);
    case "proxy:assignToWebTab":
      return assignProxyToWebTab(message.payload);
    case "proxy:clearWebTab":
      return clearProxyForWebTab();
    case "proxy:clearAllTabs":
      return clearAllTabProxies();
    case "proxy:tabAssignments":
      return listTabProxyAssignments();
    default:
      return undefined;
  }
});

function handleProxyRequest(details) {
  const url = new URL(details.url);
  const testId = url.searchParams.get("ss_proxy_test");
  const proxy = testId ? activeProxyTests.get(testId) : tabProxyAssignments.get(details.tabId);
  if (!proxy) return { type: "direct" };

  if (details.tabId >= 0) rememberWebTab(details.tabId);
  return {
    type: toFirefoxProxyType(proxy.type),
    host: proxy.ip,
    port: Number(proxy.port),
    proxyDNS: true
  };
}

async function ensureDefaultSession() {
  const sessions = await listSessions();
  if (sessions.length > 0) return;

  await browser.contextualIdentities.create({
    name: `${SESSION_PREFIX}Main`,
    color: DEFAULT_COLOR,
    icon: DEFAULT_ICON
  });
}

async function listSessions() {
  const identities = await browser.contextualIdentities.query({});
  const tabs = await browser.tabs.query({});
  const registry = await readSessionRegistry();
  const tabCounts = new Map();

  for (const tab of tabs) {
    const cookieStoreId = tab.cookieStoreId ?? DEFAULT_COOKIE_STORE_ID;
    tabCounts.set(cookieStoreId, (tabCounts.get(cookieStoreId) ?? 0) + 1);
  }

  const isolatedSessions = identities
    .filter((identity) => identity.name.startsWith(SESSION_PREFIX))
    .map((identity) => ({
      id: identity.cookieStoreId,
      cookieStoreId: identity.cookieStoreId,
      color: identity.color,
      icon: identity.icon,
      mode: "isolated",
      name: identity.name.slice(SESSION_PREFIX.length),
      googleCookiesCopied: registry[identity.cookieStoreId]?.googleCookiesCopied ?? null,
      googleSeededAt: registry[identity.cookieStoreId]?.googleSeededAt ?? null,
      lastSavedAt: registry[identity.cookieStoreId]?.lastSavedAt ?? null,
      lastUrl: registry[identity.cookieStoreId]?.lastUrl ?? null,
      tabCount: tabCounts.get(identity.cookieStoreId) ?? 0
    }));

  const sharedSessions = Object.entries(registry)
    .filter(([, record]) => record.mode === "shared")
    .map(([id, record]) => ({
      id,
      cookieStoreId: DEFAULT_COOKIE_STORE_ID,
      color: "toolbar",
      icon: DEFAULT_ICON,
      mode: "shared",
      name: record.name,
      googleCookiesCopied: null,
      googleSeededAt: null,
      lastSavedAt: record.lastSavedAt ?? null,
      lastUrl: record.lastUrl ?? null,
      tabCount: tabCounts.get(DEFAULT_COOKIE_STORE_ID) ?? 0
    }));

  return [...isolatedSessions, ...sharedSessions].sort((a, b) => a.name.localeCompare(b.name));
}

async function createSession(payload) {
  const rawName = String(payload?.name ?? "").trim();
  if (!rawName) throw new Error("Session name is required.");
  const mode = payload?.mode === "shared" ? "shared" : "isolated";

  if (mode === "shared") {
    const id = `shared:${Date.now()}:${Math.random().toString(36).slice(2)}`;
    await upsertSessionRecord(id, {
      mode,
      name: rawName,
      lastSavedAt: Date.now(),
      lastUrl: null
    });

    return {
      id,
      cookieStoreId: DEFAULT_COOKIE_STORE_ID,
      color: "toolbar",
      icon: DEFAULT_ICON,
      mode,
      name: rawName,
      tabCount: 0
    };
  }

  const identity = await browser.contextualIdentities.create({
    name: `${SESSION_PREFIX}${rawName}`,
    color: payload?.color || DEFAULT_COLOR,
    icon: payload?.icon || DEFAULT_ICON
  });
  await upsertSessionRecord(identity.cookieStoreId, {
    mode,
    name: rawName,
    lastSavedAt: Date.now(),
    lastUrl: null
  });

  return {
    id: identity.cookieStoreId,
    cookieStoreId: identity.cookieStoreId,
    color: identity.color,
    icon: identity.icon,
    mode,
    name: rawName,
    tabCount: 0
  };
}

async function createSessionFromCurrentTab(payload) {
  const session = await createSession(payload);
  if (payload?.seedGoogle && session.mode === "isolated") {
    await seedGoogleCookiesForSession(session.id);
  }
  if (payload?.openOnly) {
    await openWebTabInSession(session.id);
  } else {
    await switchCurrentTabToSession(session.id);
  }
  return session;
}

async function renameSession(payload) {
  const target = await resolveSessionTarget(payload?.id ?? payload?.cookieStoreId);
  const cookieStoreId = target.cookieStoreId;
  const rawName = String(payload?.name ?? "").trim();
  if (!cookieStoreId) throw new Error("Session id is required.");
  if (!rawName) throw new Error("Session name is required.");

  if (target.mode === "shared") {
    await upsertSessionRecord(target.recordKey, { name: rawName });
    return {
      id: target.recordKey,
      cookieStoreId,
      color: "toolbar",
      icon: DEFAULT_ICON,
      mode: "shared",
      name: rawName
    };
  }

  const identity = await browser.contextualIdentities.update(cookieStoreId, {
    name: `${SESSION_PREFIX}${rawName}`
  });
  await upsertSessionRecord(cookieStoreId, { name: rawName });

  return {
    cookieStoreId: identity.cookieStoreId,
    color: identity.color,
    icon: identity.icon,
    name: rawName
  };
}

async function removeSession(cookieStoreId) {
  const target = await resolveSessionTarget(cookieStoreId);
  if (!target.cookieStoreId) throw new Error("Session id is required.");

  if (target.mode === "shared") {
    await deleteSessionRecord(target.recordKey);
    return { ok: true };
  }

  const tabs = await browser.tabs.query({ cookieStoreId: target.cookieStoreId });
  await Promise.all(tabs.map((tab) => browser.tabs.remove(tab.id)));
  await browser.contextualIdentities.remove(target.cookieStoreId);
  await deleteSessionRecord(target.recordKey);

  return { ok: true };
}

async function openCurrentTabInSession(cookieStoreId) {
  const target = await resolveSessionTarget(cookieStoreId);
  if (!target.cookieStoreId) throw new Error("Session id is required.");

  const currentTab = await getCurrentWebTab();
  const url = getOpenableUrl(currentTab?.url);
  if (!url) throw new Error("Current tab cannot be opened in a session.");

  const tab = await browser.tabs.create({
    active: true,
    cookieStoreId: target.cookieStoreId,
    index: typeof currentTab?.index === "number" ? currentTab.index + 1 : undefined,
    url
  });

  return { tabId: tab.id };
}

async function switchCurrentTabToSession(cookieStoreId) {
  const target = await resolveSessionTarget(cookieStoreId);
  if (!target.cookieStoreId) throw new Error("Session id is required.");

  const currentTab = await getCurrentWebTab();
  const url = getOpenableUrl(currentTab?.url);
  if (!currentTab?.id || !url) throw new Error("Current tab cannot be switched into a session.");

  if (currentTab.cookieStoreId === target.cookieStoreId) {
    await browser.tabs.reload(currentTab.id);
    await upsertSessionRecord(target.recordKey, {
      lastSavedAt: Date.now(),
      lastUrl: url
    });
    return { tabId: currentTab.id, reloaded: true };
  }

  const tab = await browser.tabs.create({
    active: true,
    cookieStoreId: target.cookieStoreId,
    index: currentTab.index,
    url
  });

  await browser.tabs.remove(currentTab.id);
  await upsertSessionRecord(target.recordKey, {
    lastSavedAt: Date.now(),
    lastUrl: url
  });
  return { tabId: tab.id, switched: true };
}

async function openWebTabInSession(cookieStoreId) {
  const target = await resolveSessionTarget(cookieStoreId);
  if (!target.cookieStoreId) throw new Error("Session id is required.");

  const currentTab = await getCurrentWebTab();
  const url = getOpenableUrl(currentTab?.url);
  if (!url) throw new Error("No web tab is available to open in this session.");

  const tab = await browser.tabs.create({
    active: true,
    cookieStoreId: target.cookieStoreId,
    index: typeof currentTab?.index === "number" ? currentTab.index + 1 : undefined,
    openerTabId: currentTab?.id,
    url
  });

  await upsertSessionRecord(target.recordKey, {
    lastSavedAt: Date.now(),
    lastUrl: url
  });

  return { tabId: tab.id, opened: true };
}

async function saveCurrentTabSession(sessionId) {
  const target = await resolveSessionTarget(sessionId);
  const currentTab = await getCurrentWebTab();
  const cookieStoreId = currentTab?.cookieStoreId ?? DEFAULT_COOKIE_STORE_ID;
  const url = getOpenableUrl(currentTab?.url);
  if (!currentTab?.id || !url) {
    throw new Error("Current tab cannot be saved as a session.");
  }

  if (cookieStoreId !== target.cookieStoreId) {
    throw new Error("Switch to this session before saving it.");
  }

  let name = target.recordKey;
  if (target.mode === "isolated") {
    const identity = await browser.contextualIdentities.get(cookieStoreId).catch(() => null);
    if (!identity?.name?.startsWith(SESSION_PREFIX)) {
      throw new Error("Open this site with New + switch first, then log in and save.");
    }
    name = identity.name.slice(SESSION_PREFIX.length);
  } else {
    const registry = await readSessionRegistry();
    name = registry[target.recordKey]?.name ?? "Shared";
  }

  await upsertSessionRecord(target.recordKey, {
    lastSavedAt: Date.now(),
    lastUrl: url,
    mode: target.mode,
    name
  });

  return { ok: true, id: target.recordKey, cookieStoreId, lastUrl: url };
}

async function openUrlInSession(payload) {
  const target = await resolveSessionTarget(payload?.id ?? payload?.cookieStoreId);
  const cookieStoreId = target.cookieStoreId;
  const url = normalizeUrl(payload?.url);
  if (!cookieStoreId) throw new Error("Session id is required.");
  if (!url) throw new Error("URL is required.");

  const tab = await browser.tabs.create({
    active: true,
    cookieStoreId,
    url
  });

  return { tabId: tab.id };
}

async function seedGoogleCookiesForSession(sessionId) {
  const target = await resolveSessionTarget(sessionId);
  if (target.mode !== "isolated") {
    throw new Error("Google cookies can only be seeded into isolated sessions.");
  }

  const result = await copyCookiesBetweenStores({
    fromStoreId: DEFAULT_COOKIE_STORE_ID,
    toStoreId: target.cookieStoreId,
    domains: GOOGLE_COOKIE_DOMAINS
  });

  await upsertSessionRecord(target.recordKey, {
    googleCookiesCopied: result.copied,
    googleSeededAt: Date.now()
  });

  return result;
}

async function testProxy(payload) {
  const proxy = normalizeProxy(payload?.proxy);
  if (!proxy) throw new Error("Invalid proxy.");

  const testId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const startedAt = performance.now();
  activeProxyTests.set(testId, proxy);

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), Number(payload?.timeoutMs ?? 10000));

  try {
    const response = await fetch(`${PROXY_TEST_URL}&ss_proxy_test=${encodeURIComponent(testId)}`, {
      cache: "no-store",
      signal: controller.signal
    });

    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const body = await response.json();
    const result = {
      checkedAt: new Date().toISOString(),
      ip: body.ip ?? null,
      latencyMs: Math.round(performance.now() - startedAt),
      ok: true,
      proxy,
      target: "api.ipify.org"
    };
    await saveProxyResult(proxyKey(proxy), result);
    return result;
  } catch (error) {
    const result = {
      checkedAt: new Date().toISOString(),
      error: error.name === "AbortError" ? "Timed out" : error.message || String(error),
      latencyMs: Math.round(performance.now() - startedAt),
      ok: false,
      proxy,
      target: "api.ipify.org"
    };
    await saveProxyResult(proxyKey(proxy), result);
    return result;
  } finally {
    clearTimeout(timeoutId);
    activeProxyTests.delete(testId);
  }
}

async function assignProxyToWebTab(payload) {
  const proxy = normalizeProxy(payload?.proxy);
  if (!proxy) throw new Error("Invalid proxy.");

  const tab = await getCurrentWebTab();
  if (!tab?.id || !getOpenableUrl(tab.url)) {
    throw new Error("No web tab is available for proxy assignment.");
  }

  tabProxyAssignments.set(tab.id, proxy);
  await browser.tabs.reload(tab.id);

  return {
    ok: true,
    proxy,
    tabId: tab.id,
    title: tab.title ?? "",
    url: tab.url
  };
}

async function clearProxyForWebTab() {
  const tab = await getCurrentWebTab();
  if (!tab?.id) throw new Error("No web tab is available.");

  const cleared = tabProxyAssignments.delete(tab.id);
  if (getOpenableUrl(tab.url)) await browser.tabs.reload(tab.id);

  return {
    cleared,
    ok: true,
    tabId: tab.id,
    title: tab.title ?? "",
    url: tab.url
  };
}

async function clearAllTabProxies() {
  const tabIds = Array.from(tabProxyAssignments.keys());
  tabProxyAssignments.clear();

  const reloaded = [];
  for (const tabId of tabIds) {
    const tab = await browser.tabs.get(tabId).catch(() => null);
    if (!tab || !getOpenableUrl(tab.url)) continue;

    await browser.tabs.reload(tabId).catch(() => null);
    reloaded.push(tabId);
  }

  return {
    cleared: tabIds.length,
    ok: true,
    reloaded
  };
}

async function listTabProxyAssignments() {
  const assignments = [];
  for (const [tabId, proxy] of tabProxyAssignments.entries()) {
    const tab = await browser.tabs.get(tabId).catch(() => null);
    if (!tab) {
      tabProxyAssignments.delete(tabId);
      continue;
    }

    assignments.push({
      proxy,
      tabId,
      title: tab.title ?? "",
      url: tab.url ?? ""
    });
  }
  return assignments;
}

function getOpenableUrl(url) {
  if (!url) return null;
  if (url.startsWith("http://") || url.startsWith("https://")) return url;
  return null;
}

async function getCurrentWebTab() {
  const [activeTab] = await browser.tabs.query({ active: true, currentWindow: true });
  if (getOpenableUrl(activeTab?.url)) {
    rememberTab(activeTab);
    return activeTab;
  }

  if (lastWebTab?.id) {
    const tab = await browser.tabs.get(lastWebTab.id).catch(() => null);
    if (tab && getOpenableUrl(tab.url)) return tab;
  }

  const candidates = await browser.tabs.query({ currentWindow: true });
  const webTab = candidates
    .filter((tab) => getOpenableUrl(tab.url))
    .sort((a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0))[0];

  if (webTab) {
    rememberTab(webTab);
    return webTab;
  }

  return activeTab;
}

async function rememberWebTab(tabId, knownTab) {
  const tab = knownTab ?? await browser.tabs.get(tabId).catch(() => null);
  if (tab && getOpenableUrl(tab.url)) rememberTab(tab);
}

function rememberTab(tab) {
  lastWebTab = {
    id: tab.id,
    windowId: tab.windowId
  };
}

function normalizeUrl(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return null;
  if (/^https?:\/\//i.test(raw)) return raw;
  if (/^[^\s]+\.[^\s]+$/.test(raw)) return `https://${raw}`;
  return `https://www.google.com/search?q=${encodeURIComponent(raw)}`;
}

function normalizeProxy(value) {
  if (!value || typeof value !== "object") return null;
  const ip = String(value.ip ?? value.host ?? "").trim();
  const port = Number(value.port);
  const type = String(value.type ?? "http").toLowerCase();
  if (!ip || !Number.isInteger(port) || port <= 0 || port > 65535) return null;
  if (!["http", "https", "socks4", "socks5", "socks"].includes(type)) return null;
  return { ip, port, type: type === "socks" ? "socks5" : type };
}

function toFirefoxProxyType(type) {
  if (type === "socks5") return "socks";
  return type;
}

function proxyKey(proxy) {
  return `${proxy.type}://${proxy.ip}:${proxy.port}`;
}

async function readSessionRegistry() {
  const data = await browser.storage.local.get(STORAGE_KEY);
  return data[STORAGE_KEY] ?? {};
}

async function writeSessionRegistry(registry) {
  await browser.storage.local.set({ [STORAGE_KEY]: registry });
}

async function readProxyResults() {
  const data = await browser.storage.local.get(PROXY_RESULTS_KEY);
  return data[PROXY_RESULTS_KEY] ?? {};
}

async function saveProxyResult(key, result) {
  const results = await readProxyResults();
  results[key] = result;
  await browser.storage.local.set({ [PROXY_RESULTS_KEY]: results });
}

async function upsertSessionRecord(cookieStoreId, patch) {
  const registry = await readSessionRegistry();
  registry[cookieStoreId] = {
    ...(registry[cookieStoreId] ?? {}),
    ...patch
  };
  await writeSessionRegistry(registry);
}

async function deleteSessionRecord(cookieStoreId) {
  const registry = await readSessionRegistry();
  delete registry[cookieStoreId];
  await writeSessionRegistry(registry);
}

async function copyCookiesBetweenStores({ fromStoreId, toStoreId, domains }) {
  const seen = new Set();
  let copied = 0;
  let failed = 0;

  for (const domain of domains) {
    const cookies = await browser.cookies.getAll({ storeId: fromStoreId, domain });
    for (const cookie of cookies) {
      const key = `${cookie.domain}\n${cookie.path}\n${cookie.name}`;
      if (seen.has(key)) continue;
      seen.add(key);

      try {
        await browser.cookies.set(buildCookieSetDetails(cookie, toStoreId));
        copied += 1;
      } catch (error) {
        failed += 1;
        console.warn("Failed to seed cookie", cookie.domain, cookie.name, error);
      }
    }
  }

  return { copied, failed };
}

function buildCookieSetDetails(cookie, storeId) {
  const details = {
    httpOnly: cookie.httpOnly,
    name: cookie.name,
    path: cookie.path,
    sameSite: cookie.sameSite,
    secure: cookie.secure,
    storeId,
    url: cookieUrl(cookie),
    value: cookie.value
  };

  if (!cookie.hostOnly) details.domain = cookie.domain;
  if (cookie.expirationDate) details.expirationDate = cookie.expirationDate;
  if (cookie.firstPartyDomain) details.firstPartyDomain = cookie.firstPartyDomain;
  if (cookie.partitionKey) details.partitionKey = cookie.partitionKey;

  return details;
}

function cookieUrl(cookie) {
  const protocol = cookie.secure ? "https:" : "http:";
  const host = cookie.domain.startsWith(".") ? cookie.domain.slice(1) : cookie.domain;
  const path = cookie.path?.startsWith("/") ? cookie.path : "/";
  return `${protocol}//${host}${path}`;
}

async function resolveSessionTarget(id) {
  if (!id) throw new Error("Session id is required.");

  const registry = await readSessionRegistry();
  const record = registry[id];
  if (record?.mode === "shared") {
    return {
      cookieStoreId: DEFAULT_COOKIE_STORE_ID,
      mode: "shared",
      recordKey: id
    };
  }

  return {
    cookieStoreId: id,
    mode: "isolated",
    recordKey: id
  };
}

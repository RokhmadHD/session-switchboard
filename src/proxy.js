const state = {
  assignments: [],
  proxies: [],
  results: {},
  testing: new Set()
};

const els = {
  assignments: document.querySelector("#assignments"),
  clearAllProxies: document.querySelector("#clear-all-proxies"),
  clearTabProxy: document.querySelector("#clear-tab-proxy"),
  limit: document.querySelector("#limit"),
  reload: document.querySelector("#reload"),
  rows: document.querySelector("#rows"),
  search: document.querySelector("#search"),
  status: document.querySelector("#status"),
  statusFilter: document.querySelector("#status-filter"),
  summary: document.querySelector("#summary"),
  testFirst: document.querySelector("#test-first"),
  type: document.querySelector("#type")
};

els.clearAllProxies.addEventListener("click", () => clearAllTabProxies().catch(showError));
els.clearTabProxy.addEventListener("click", () => clearCurrentTabProxy().catch(showError));
els.reload.addEventListener("click", () => load().catch(showError));
els.search.addEventListener("input", render);
els.statusFilter.addEventListener("change", render);
els.type.addEventListener("change", render);
els.limit.addEventListener("input", render);
els.testFirst.addEventListener("click", () => testBatch(visibleProxies().slice(0, 20)));

load().catch(showError);

async function load() {
  setStatus("Loading proxy list...");
  const [proxiesResponse, results] = await Promise.all([
    fetch(browser.runtime.getURL("proxy-scraper/proxies.json"), { cache: "no-store" }),
    send("proxy:results")
  ]);

  if (!proxiesResponse.ok) throw new Error(`Cannot load proxies.json: HTTP ${proxiesResponse.status}`);
  state.proxies = await proxiesResponse.json();
  state.results = results;
  await refreshAssignments();
  render();
  setStatus("Ready.");
}

function render() {
  const proxies = visibleProxies();
  const limit = visibleLimit();
  const rows = proxies.slice(0, limit).map(renderRow);

  els.rows.replaceChildren(...rows);
  els.summary.textContent = `${state.proxies.length} loaded · ${proxies.length} matching · showing ${Math.min(limit, proxies.length)}`;
  renderAssignments();
}

function renderRow(proxy) {
  const tr = document.createElement("tr");
  const result = state.results[proxyKey(proxy)];
  const isTesting = state.testing.has(proxyKey(proxy));

  tr.append(
    td(`${proxy.ip}:${proxy.port}`, "mono"),
    td(proxy.type.toUpperCase()),
    td([proxy.country_code, proxy.city].filter(Boolean).join(" · ") || proxy.country || "-"),
    td(proxy.isp || "-", "muted"),
    td(statusBadge(result, isTesting)),
    td(latencyText(result), "mono"),
    actionTd(proxy)
  );

  return tr;
}

function actionTd(proxy) {
  const cell = document.createElement("td");
  const actions = document.createElement("div");
  const test = document.createElement("button");
  const use = document.createElement("button");
  const key = proxyKey(proxy);

  actions.className = "row-actions";

  test.type = "button";
  test.textContent = state.testing.has(key) ? "Testing" : "Test";
  test.disabled = state.testing.has(key);
  test.addEventListener("click", () => testOne(proxy));

  use.type = "button";
  use.textContent = "Use tab";
  use.addEventListener("click", () => assignToCurrentTab(proxy));

  actions.append(test, use);
  cell.append(actions);
  return cell;
}

async function testBatch(proxies) {
  els.testFirst.disabled = true;
  try {
    for (const proxy of proxies) {
      await testOne(proxy);
    }
  } finally {
    els.testFirst.disabled = false;
  }
}

async function testOne(proxy) {
  const key = proxyKey(proxy);
  state.testing.add(key);
  render();

  try {
    const result = await send("proxy:test", { proxy, timeoutMs: 10000 });
    state.results[key] = result;
    setStatus(result.ok
      ? `Live ${key} via ${result.ip} in ${result.latencyMs} ms.`
      : `Dead ${key}: ${result.error}`);
  } catch (error) {
    state.results[key] = {
      checkedAt: new Date().toISOString(),
      error: error.message || String(error),
      ok: false,
      proxy
    };
    showError(error);
  } finally {
    state.testing.delete(key);
    render();
  }
}

async function assignToCurrentTab(proxy) {
  const result = await send("proxy:assignToWebTab", { proxy });
  await refreshAssignments();
  render();
  setStatus(`Assigned ${proxyKey(proxy)} to tab ${result.tabId}; tab reloaded.`);
}

async function clearCurrentTabProxy() {
  const result = await send("proxy:clearWebTab");
  await refreshAssignments();
  render();
  setStatus(result.cleared
    ? `Cleared proxy for tab ${result.tabId}; tab reloaded.`
    : `No proxy assignment found for tab ${result.tabId}.`);
}

async function clearAllTabProxies() {
  const result = await send("proxy:clearAllTabs");
  await refreshAssignments();
  render();
  setStatus(`Cleared ${result.cleared} tab proxy assignment${result.cleared === 1 ? "" : "s"}; reloaded ${result.reloaded.length} tab${result.reloaded.length === 1 ? "" : "s"}.`);
}

async function refreshAssignments() {
  state.assignments = await send("proxy:tabAssignments");
}

function renderAssignments() {
  if (state.assignments.length === 0) {
    els.assignments.textContent = "No tab proxy assigned. Pick a proxy and click Use tab.";
    return;
  }

  els.assignments.replaceChildren(...state.assignments.map((assignment) => {
    const row = document.createElement("div");
    row.className = "assignment-row";

    const proxy = document.createElement("span");
    proxy.className = "mono";
    proxy.textContent = `${proxyKey(assignment.proxy)} ->`;

    const title = document.createElement("span");
    title.className = "assignment-title";
    title.textContent = assignment.title || assignment.url || `Tab ${assignment.tabId}`;
    title.title = assignment.url;

    row.append(proxy, title);
    return row;
  }));
}

function visibleProxies() {
  const query = els.search.value.trim().toLowerCase();
  const type = els.type.value;
  const status = els.statusFilter.value;

  return state.proxies.filter((proxy) => {
    if (type && proxy.type !== type) return false;
    if (query && !haystack(proxy).includes(query)) return false;

    const result = state.results[proxyKey(proxy)];
    if (status === "untested" && result) return false;
    if (status === "live" && !result?.ok) return false;
    if (status === "dead" && (!result || result.ok)) return false;
    return true;
  });
}

function haystack(proxy) {
  return [
    proxy.ip,
    proxy.port,
    proxy.type,
    proxy.country,
    proxy.country_code,
    proxy.city,
    proxy.isp,
    proxy.source
  ].join(" ").toLowerCase();
}

function statusBadge(result, isTesting) {
  const span = document.createElement("span");
  if (isTesting) {
    span.className = "badge badge-testing";
    span.textContent = "Testing";
  } else if (!result) {
    span.className = "badge badge-untested";
    span.textContent = "Untested";
  } else if (result.ok) {
    span.className = "badge badge-live";
    span.textContent = "Live";
  } else {
    span.className = "badge badge-dead";
    span.textContent = "Dead";
    span.title = result.error || "";
  }
  return span;
}

function latencyText(result) {
  if (!result) return "-";
  return result.ok ? `${result.latencyMs} ms` : result.error || "Failed";
}

function td(value, className) {
  const cell = document.createElement("td");
  if (typeof value === "string") {
    cell.textContent = value;
  } else {
    cell.append(value);
  }
  if (className) cell.className = className;
  return cell;
}

function visibleLimit() {
  const value = Number(els.limit.value);
  if (!Number.isFinite(value)) return 100;
  return Math.max(10, Math.min(300, value));
}

function proxyKey(proxy) {
  return `${proxy.type}://${proxy.ip}:${proxy.port}`;
}

function setStatus(message) {
  els.status.textContent = message;
  els.status.style.color = "";
}

function showError(error) {
  els.status.textContent = error.message || String(error);
  els.status.style.color = "#b42318";
}

async function send(type, payload) {
  return browser.runtime.sendMessage({ type, payload });
}

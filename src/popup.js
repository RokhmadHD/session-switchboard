const COLOR_MAP = {
  blue: "#2563eb",
  turquoise: "#0891b2",
  green: "#16a34a",
  yellow: "#ca8a04",
  orange: "#ea580c",
  red: "#dc2626",
  pink: "#db2777",
  purple: "#7c3aed",
  toolbar: "#64748b"
};

const state = {
  sessions: [],
  selectedSessionId: null
};

const els = {
  createForm: document.querySelector("#create-form"),
  openSessionsPage: document.querySelector("#open-sessions-page"),
  openForm: document.querySelector("#open-form"),
  openUrl: document.querySelector("#open-url"),
  proxyCheck: document.querySelector("#proxy-check"),
  refresh: document.querySelector("#refresh"),
  seedGoogle: document.querySelector("#seed-google"),
  sessionMode: document.querySelector("#session-mode"),
  sessionName: document.querySelector("#session-name"),
  sessions: document.querySelector("#sessions"),
  status: document.querySelector("#status"),
  summary: document.querySelector("#summary")
};

els.createForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  await withStatus(async () => {
    const session = await send("sessions:createFromCurrent", {
      mode: els.sessionMode.value,
      name: els.sessionName.value,
      seedGoogle: els.seedGoogle.checked
    });
    state.selectedSessionId = session.id;
    els.sessionName.value = "";
    await loadSessions();
  }, "Session created and opened.");
});

els.sessionMode.addEventListener("change", syncSeedGoogleState);

els.openForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const session = getSelectedSession();
  if (!session) {
    setStatus("Select a session first.", true);
    return;
  }

  await withStatus(async () => {
    await send("sessions:openUrl", {
      id: session.id,
      url: els.openUrl.value
    });
  }, "Opened in selected session.");
});

els.refresh.addEventListener("click", () => {
  loadSessions().catch((error) => setStatus(error.message, true));
});

els.proxyCheck.addEventListener("click", () => {
  browser.runtime.openOptionsPage();
});

els.openSessionsPage.addEventListener("click", () => {
  browser.tabs.create({ url: browser.runtime.getURL("src/sessions.html") });
});

syncSeedGoogleState();
loadSessions().catch((error) => setStatus(error.message, true));

async function loadSessions() {
  state.sessions = await send("sessions:list");
  if (!state.selectedSessionId && state.sessions.length > 0) {
    state.selectedSessionId = state.sessions[0].id;
  }
  if (!state.sessions.some((session) => session.id === state.selectedSessionId)) {
    state.selectedSessionId = state.sessions[0]?.id ?? null;
  }
  render();
}

function render() {
  const totalTabs = state.sessions.reduce((sum, session) => sum + session.tabCount, 0);
  els.summary.textContent = `${state.sessions.length} session${state.sessions.length === 1 ? "" : "s"} · ${totalTabs} tab${totalTabs === 1 ? "" : "s"}`;

  if (state.sessions.length === 0) {
    els.sessions.innerHTML = '<div class="empty">No sessions yet.</div>';
    return;
  }

  els.sessions.replaceChildren(...state.sessions.map(renderSession));
}

function renderSession(session) {
  const root = document.createElement("article");
  root.className = "session";

  const header = document.createElement("div");
  header.className = "session-header";

  const dot = document.createElement("span");
  dot.className = "session-dot";
  dot.style.background = COLOR_MAP[session.color] ?? COLOR_MAP.toolbar;

  const name = document.createElement("span");
  name.className = "session-name";
  name.textContent = session.name;

  const count = document.createElement("span");
  count.className = "tab-count";
  count.textContent = `${session.mode} · ${session.tabCount} tab${session.tabCount === 1 ? "" : "s"}`;

  header.append(dot, name, count);

  const meta = document.createElement("div");
  meta.className = "session-meta";
  meta.textContent = sessionSummary(session);

  const actions = document.createElement("div");
  actions.className = "session-actions";

  const select = document.createElement("button");
  select.type = "button";
  select.textContent = session.id === state.selectedSessionId ? "Selected" : "Select";
  select.addEventListener("click", () => {
    state.selectedSessionId = session.id;
    render();
  });

  const switchCurrent = document.createElement("button");
  switchCurrent.type = "button";
  switchCurrent.textContent = "Switch";
  switchCurrent.addEventListener("click", async () => {
    await withStatus(async () => {
      state.selectedSessionId = session.id;
      await send("sessions:switchCurrent", { id: session.id });
      await loadSessions();
    }, "Switched current tab.");
  });

  const save = document.createElement("button");
  save.type = "button";
  save.textContent = "Save";
  save.addEventListener("click", async () => {
    await withStatus(async () => {
      const result = await send("sessions:saveCurrent", { id: session.id });
      state.selectedSessionId = result.id;
      await loadSessions();
    }, "Session saved.");
  });

  const remove = document.createElement("button");
  remove.className = "danger";
  remove.type = "button";
  remove.title = "Delete session";
  remove.textContent = "×";
  remove.addEventListener("click", async () => {
    if (!confirm(`Delete "${session.name}" and close its tabs?`)) return;

    await withStatus(async () => {
      await send("sessions:remove", { id: session.id });
      await loadSessions();
    }, "Session deleted.");
  });

  actions.append(select, switchCurrent, save, remove);
  root.append(header, meta, actions);
  return root;
}

function getSelectedSession() {
  return state.sessions.find((session) => session.id === state.selectedSessionId);
}

async function send(type, payload) {
  return browser.runtime.sendMessage({ type, payload });
}

async function withStatus(task, successMessage) {
  try {
    els.status.textContent = "";
    await task();
    setStatus(successMessage);
  } catch (error) {
    setStatus(error.message || String(error), true);
  }
}

function setStatus(message, isError = false) {
  els.status.textContent = message;
  els.status.style.color = isError ? "#b42318" : "";
}

function formatSavedTime(timestamp) {
  return new Intl.DateTimeFormat(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    month: "short",
    day: "numeric"
  }).format(new Date(timestamp));
}

function sessionSummary(session) {
  const parts = [];
  parts.push(session.lastSavedAt ? `Saved ${formatSavedTime(session.lastSavedAt)}` : "Not saved yet");
  if (session.googleSeededAt) {
    parts.push(`Google seeded ${session.googleCookiesCopied ?? 0}`);
  }
  return parts.join(" · ");
}

function syncSeedGoogleState() {
  const isIsolated = els.sessionMode.value === "isolated";
  els.seedGoogle.disabled = !isIsolated;
  if (!isIsolated) els.seedGoogle.checked = false;
}

// --- helpers ---
function activeTab() {
  return new Promise(resolve => {
    chrome.tabs.query({ active: true, currentWindow: true }, tabs => resolve(tabs[0]));
  });
}
function escapeHtml(str) {
  return (str || "")
    .replaceAll("&", "&amp;").replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}
function downloadBlob(filename, text, type = "application/json") {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  if (chrome.downloads?.download) chrome.downloads.download({ url, filename });
  else { const a = document.createElement("a"); a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove(); }
}
function toCSV(rows) {
  const esc = v => {
    const s = (v ?? "").toString().replaceAll('"', '""');
    return /[,"\n]/.test(s) ? `"${s}"` : s;
  };
  const header = ["type", "location", "attribute", "length", "tag", "meta", "codeOrCss"];
  const lines = [header.join(",")];
  rows.forEach(r => {
    const meta = [];
    if (r.type === "inlineScript") {
      if (r.attributes?.type) meta.push(`type=${r.attributes.type}`);
      if (r.attributes?.nonce) meta.push(`nonce=${r.attributes.nonce}`);
    }
    if (r.type === "styleBlock") {
      if (r.attributes?.media) meta.push(`media=${r.attributes.media}`);
      if (r.attributes?.nonce) meta.push(`nonce=${r.attributes.nonce}`);
    }
    const codeOrCss =
      r.type === "inlineScript" ? r.code :
      r.type === "styleBlock" || r.type === "styleAttribute" ? r.css :
      r.type === "eventHandler" ? `${r.attribute}="${r.code}"` : "";
    const len =
      r.type === "inlineScript" ? (r.code || "").length :
      r.type === "styleBlock" || r.type === "styleAttribute" ? (r.css || "").length :
      r.type === "eventHandler" ? (r.code || "").length : 0;

    const row = [esc(r.type), esc(r.location || ""), esc(r.attribute || ""), esc(len),
      esc(r.tag || ""), esc(meta.join(" · ")), esc(codeOrCss || "")];
    lines.push(row.join(","));
  });
  return lines.join("\n");
}
function safeHostFromUrl(urlStr) {
  try { return new URL(urlStr).hostname.replaceAll(/[^a-z0-9.-]/gi, "_"); }
  catch { return "page"; }
}
function isBlockedUrl(urlStr) {
  try {
    const u = new URL(urlStr);
    const blockedSchemes = ["chrome:", "chrome-extension:", "edge:", "about:", "moz-extension:"];
    if (blockedSchemes.some(s => u.protocol.startsWith(s))) return true;
    // Chrome Web Store blocks content scripts
    if (u.hostname.endsWith("chromewebstore.google.com")) return true;
    // Built-in PDF viewer is also blocked
    if (u.pathname.endsWith(".pdf") && u.protocol === "chrome:") return true;
    return false;
  } catch { return false; }
}

// --- state ---
let LAST = null;
let CURRENT_FILTERS = { s: true, sb: true, sa: true, ev: true };
let CURRENT_QUERY = "";

// --- render ---
function render(meta, items) {
  LAST = { meta, items };
  const list = document.getElementById("list");
  list.innerHTML = "";

  const scripts = items.filter(x => x.type === "inlineScript");
  const styleBlocks = items.filter(x => x.type === "styleBlock");
  const styleAttrs = items.filter(x => x.type === "styleAttribute");
  const events = items.filter(x => x.type === "eventHandler");

  document.getElementById("meta").innerHTML =
    `<div><strong>${escapeHtml(meta.title || "")}</strong></div>
     <small>${escapeHtml(meta.url)}</small>
     <small>Scanned: ${new Date(meta.scannedAt).toLocaleString()}</small>`;

  document.getElementById("cScripts").textContent = `Scripts: ${scripts.length}`;
  document.getElementById("cStyles").textContent = `Style tags: ${styleBlocks.length}`;
  document.getElementById("cAttrs").textContent = `style="": ${styleAttrs.length}`;
  document.getElementById("cEvents").textContent = `on*: ${events.length}`;

  const all = [
    ...scripts.map(x => ({ ...x, label: "Inline <script>" })),
    ...styleBlocks.map(x => ({ ...x, label: "<style> block" })),
    ...styleAttrs.map(x => ({ ...x, label: "style attribute" })),
    ...events.map(x => ({ ...x, label: "inline event" })),
  ];

  let filtered = all.filter(it => {
    if (!CURRENT_FILTERS.s && it.type === "inlineScript") return false;
    if (!CURRENT_FILTERS.sb && it.type === "styleBlock") return false;
    if (!CURRENT_FILTERS.sa && it.type === "styleAttribute") return false;
    if (!CURRENT_FILTERS.ev && it.type === "eventHandler") return false;
    return true;
  });

  if (CURRENT_QUERY.trim()) {
    const q = CURRENT_QUERY.trim();
    let re; try { re = new RegExp(q, "i"); } catch { re = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"); }
    filtered = filtered.filter(it => {
      const content =
        it.type === "inlineScript" ? it.code :
        it.type === "styleBlock" || it.type === "styleAttribute" ? it.css :
        it.type === "eventHandler" ? `${it.attribute}="${it.code}"` : "";
      return re.test(it.location || "") || re.test(content || "") || re.test(it.label);
    });
  }

  if (!filtered.length) {
    const empty = document.createElement("div");
    empty.className = "empty";
    empty.textContent = "No matching results.";
    list.appendChild(empty);
    document.getElementById("selInfo").textContent = "0 items";
    return;
  }

  document.getElementById("selInfo").textContent = `${filtered.length} item${filtered.length > 1 ? "s" : ""}`;

  filtered.forEach(it => {
    const div = document.createElement("div");
    div.className = "item";
    let preview = "";
    if (it.type === "inlineScript") preview = it.code.slice(0, 2000);
    if (it.type === "styleBlock") preview = it.css.slice(0, 2000);
    if (it.type === "styleAttribute") preview = it.css.slice(0, 2000);
    if (it.type === "eventHandler") preview = `${it.attribute}="${(it.code || "").slice(0, 2000)}"`;

    const metaBits = [];
    if (it.type === "inlineScript") { if (it.attributes?.type) metaBits.push(`type=${it.attributes.type}`); if (it.attributes?.nonce) metaBits.push(`nonce=${it.attributes.nonce}`); }
    if (it.type === "styleBlock") { if (it.attributes?.media) metaBits.push(`media=${it.attributes.media}`); if (it.attributes?.nonce) metaBits.push(`nonce=${it.attributes.nonce}`); }

    div.innerHTML = `
      <div class="row">
        <span class="badge">${it.label}</span>
        ${metaBits.length ? `<span class="muted">${escapeHtml(metaBits.join(" · "))}</span>` : ""}
      </div>
      <div class="loc">${escapeHtml(it.location || "")}</div>
      <div class="preview">${escapeHtml(preview)}</div>
    `;
    list.appendChild(div);
  });
}

// --- content script handshake + fallback inject ---
async function sendScan(tab) {
  // Guard: blocked URLs
  if (!tab?.id || !tab.url) return fail("No active tab.");
  if (isBlockedUrl(tab.url)) {
    return fail("This page blocks extensions. Try another tab (http/https) or a non-Web Store page.");
  }
  // On file:// pages, user must allow access
  if (tab.url.startsWith("file:")) {
    // Nothing we can do from code if permission not enabled
    // User must toggle "Allow access to file URLs" in chrome://extensions
  }

  // Try to ping the content script first
  try {
    const res = await chrome.tabs.sendMessage(tab.id, { action: "scanInline" });
    if (res?.ok) return res;
    throw new Error(res?.error || "Scan failed");
  } catch (e) {
    // If receiving end doesn't exist, inject then retry once
    const lastErr = chrome.runtime.lastError?.message || e.message || "";
    const needsInject = /Receiving end does not exist|Could not establish connection/i.test(lastErr);
    if (!needsInject) throw e;

    await chrome.scripting.executeScript({
      target: { tabId: tab.id, allFrames: false },
      files: ["content.js"]
    });

    // short settle delay then retry
    await new Promise(r => setTimeout(r, 50));
    const res2 = await chrome.tabs.sendMessage(tab.id, { action: "scanInline" });
    if (res2?.ok) return res2;
    throw new Error(res2?.error || "Scan failed");
  }
}

function fail(msg) {
  document.getElementById("meta").innerHTML = `<div style="color:#ef4444">Error: ${escapeHtml(msg)}</div>`;
  document.getElementById("list").innerHTML = `<div class="empty">Unable to scan this page.</div>`;
  return null;
}

// --- scan ---
async function scan() {
  const tab = await activeTab();
  const result = await sendScan(tab).catch(e => {
    const m = chrome.runtime.lastError?.message || e.message || "Unknown error";
    return fail(m);
  });
  if (!result) return;
  render(result.meta, result.items);
}

// --- copy summary (already fixed) ---
async function copySummary() {
  if (!LAST) return;
  const { meta, items } = LAST;
  const s = items.filter(x => x.type === "inlineScript").length;
  const sb = items.filter(x => x.type === "styleBlock").length;
  const sa = items.filter(x => x.type === "styleAttribute").length;
  const ev = items.filter(x => x.type === "eventHandler").length;
  const txt = `Inline Finder summary
URL: ${meta.url}
Title: ${meta.title}
Scanned: ${new Date(meta.scannedAt).toLocaleString()}

Inline <script>: ${s}
<style> blocks: ${sb}
style="" attributes: ${sa}
on* event handlers: ${ev}
`;
  try { await navigator.clipboard.writeText(txt); toast("Summary copied."); }
  catch {
    const ta = document.createElement("textarea"); ta.value = txt; document.body.appendChild(ta);
    ta.style.position = "fixed"; ta.style.left = "-9999px"; ta.select(); document.execCommand("copy"); ta.remove();
    toast("Summary copied.");
  }
}

function toast(message) {
  const el = document.getElementById("selInfo");
  const prev = el.textContent; el.textContent = message; setTimeout(() => (el.textContent = prev), 1400);
}

// --- exports ---
function exportJSON() { if (!LAST) return; const out = JSON.stringify(LAST, null, 2); const safeHost = safeHostFromUrl(LAST.meta.url); downloadBlob(`inline-assets_${safeHost}.json`, out, "application/json"); }
function exportCSV() { if (!LAST) return; const csv = toCSV(LAST.items); const safeHost = safeHostFromUrl(LAST.meta.url); downloadBlob(`inline-assets_${safeHost}.csv`, csv, "text/csv"); }

// --- wire up ---
document.getElementById("scanBtn").addEventListener("click", scan);
document.getElementById("exportJson").addEventListener("click", exportJSON);
document.getElementById("exportCsv").addEventListener("click", exportCSV);
document.getElementById("copySummary").addEventListener("click", copySummary);

document.getElementById("fScripts").addEventListener("change", (e) => { CURRENT_FILTERS.s = e.target.checked; if (LAST) render(LAST.meta, LAST.items); });
document.getElementById("fStyleBlocks").addEventListener("change", (e) => { CURRENT_FILTERS.sb = e.target.checked; if (LAST) render(LAST.meta, LAST.items); });
document.getElementById("fStyleAttrs").addEventListener("change", (e) => { CURRENT_FILTERS.sa = e.target.checked; if (LAST) render(LAST.meta, LAST.items); });
document.getElementById("fEvents").addEventListener("change", (e) => { CURRENT_FILTERS.ev = e.target.checked; if (LAST) render(LAST.meta, LAST.items); });

document.getElementById("search").addEventListener("input", (e) => {
  CURRENT_QUERY = e.target.value || "";
  if (LAST) render(LAST.meta, LAST.items);
});

// Auto-scan on load
document.addEventListener("DOMContentLoaded", scan);

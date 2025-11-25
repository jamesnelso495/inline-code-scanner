(() => {
  // Utility: build a stable, readable CSS selector for an element
  function cssPath(el) {
    if (!el || el.nodeType !== 1) return "";
    const parts = [];
    while (el && el.nodeType === 1 && el !== document.documentElement) {
      let selector = el.nodeName.toLowerCase();
      if (el.id) {
        selector += "#" + CSS.escape(el.id);
        parts.unshift(selector);
        break;
      } else {
        // Add classes (first 2 to keep it short)
        const cls = Array.from(el.classList || []).slice(0, 2).map(c => "." + CSS.escape(c)).join("");
        // Add nth-child to disambiguate among siblings of same tag/class
        const siblings = Array.from(el.parentNode ? el.parentNode.children : []);
        const sameTag = siblings.filter(s => s.nodeName === el.nodeName);
        if (sameTag.length > 1) {
          const index = sameTag.indexOf(el) + 1;
          selector += cls + `:nth-of-type(${index})`;
        } else {
          selector += cls;
        }
      }
      parts.unshift(selector);
      el = el.parentElement;
    }
    parts.unshift("html");
    return parts.join(" > ");
  }

  // Collect inline event handler attributes (on*)
  function getInlineEvents(root) {
    const results = [];
    const all = root.querySelectorAll("*");
    all.forEach(el => {
      const events = Array.from(el.attributes).filter(a => a.name.startsWith("on"));
      if (events.length) {
        events.forEach(attr => {
          results.push({
            type: "eventHandler",
            attribute: attr.name,
            code: attr.value || "",
            location: cssPath(el),
            tag: el.tagName.toLowerCase()
          });
        });
      }
    });
    return results;
  }

  // Collect <script> without src (true "inline" scripts)
  function getInlineScripts(root) {
    const arr = [];
    const scripts = root.querySelectorAll("script:not([src])");
    scripts.forEach(s => {
      arr.push({
        type: "inlineScript",
        attributes: {
          type: s.getAttribute("type") || "",
          nonce: s.getAttribute("nonce") || "",
          "data-*": Array.from(s.attributes)
            .filter(a => a.name.startsWith("data-"))
            .reduce((o, a) => (o[a.name] = a.value, o), {})
        },
        code: s.textContent || "",
        length: (s.textContent || "").length,
        location: cssPath(s)
      });
    });
    return arr;
  }

  // Collect <style> blocks
  function getStyleBlocks(root) {
    const arr = [];
    const styles = root.querySelectorAll("style");
    styles.forEach(st => {
      arr.push({
        type: "styleBlock",
        attributes: {
          media: st.getAttribute("media") || "",
          nonce: st.getAttribute("nonce") || ""
        },
        css: st.textContent || "",
        length: (st.textContent || "").length,
        location: cssPath(st)
      });
    });
    return arr;
  }

  // Collect style="" attributes
  function getStyleAttributes(root) {
    const arr = [];
    const withStyle = root.querySelectorAll("[style]");
    withStyle.forEach(el => {
      arr.push({
        type: "styleAttribute",
        css: el.getAttribute("style") || "",
        length: (el.getAttribute("style") || "").length,
        location: cssPath(el),
        tag: el.tagName.toLowerCase()
      });
    });
    return arr;
  }

  // Traverse open shadow roots as well
  function scanRoot(root) {
    const results = [
      ...getInlineScripts(root),
      ...getStyleBlocks(root),
      ...getStyleAttributes(root),
      ...getInlineEvents(root)
    ];

    // Recurse into *open* shadow roots
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
    let node;
    while ((node = walker.nextNode())) {
      if (node.shadowRoot) {
        results.push(...scanRoot(node.shadowRoot));
      }
    }
    return results;
  }

  // Respond to popup requests
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg && msg.action === "scanInline") {
      try {
        const items = scanRoot(document);
        const meta = {
          url: location.href,
          title: document.title,
          scannedAt: new Date().toISOString(),
          counts: {
            inlineScripts: items.filter(x => x.type === "inlineScript").length,
            styleBlocks: items.filter(x => x.type === "styleBlock").length,
            styleAttributes: items.filter(x => x.type === "styleAttribute").length,
            eventHandlers: items.filter(x => x.type === "eventHandler").length
          }
        };
        sendResponse({ ok: true, meta, items: items });
      } catch (e) {
        sendResponse({ ok: false, error: String(e) });
      }
      // Indicate async response
      return true;
    }
  });
})();

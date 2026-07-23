(() => {
  const KANJI_RE = /[㐀-䶿一-鿿豈-﫿]/;
  const KANJI_ONLY_RE = /^[㐀-䶿一-鿿豈-﫿]+$/;
  // Tags we never touch, even if they contain kanji text.
  const HARD_SKIP_TAGS = new Set([
    "SCRIPT", "STYLE", "NOSCRIPT", "TEXTAREA", "INPUT", "IFRAME", "SVG"
  ]);

  const DEBUG_KEY = "kanjiLinkerDebug";
  const ENABLED_KEY = "kanjiLinkerEnabled";
  let DEBUG = false;
  let ENABLED = true;
  // Every anchor we created or rewired, so a "disable" can put the page back
  // exactly how it found it: {el, kind: "created" | "reused", clickHandler}.
  const managedAnchors = [];

  function log(...args) {
    if (DEBUG) console.log("[Kanji Linker]", ...args);
  }

  if (chrome?.storage?.onChanged) {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local") return;
      if (DEBUG_KEY in changes) {
        DEBUG = !!changes[DEBUG_KEY].newValue;
        console.log("[Kanji Linker] debug logging", DEBUG ? "ON" : "OFF");
      }
      if (ENABLED_KEY in changes) {
        const newEnabled = changes[ENABLED_KEY].newValue !== false;
        if (newEnabled && !ENABLED) {
          ENABLED = true;
          console.log("[Kanji Linker] links ENABLED");
          enableLinks();
        } else if (!newEnabled && ENABLED) {
          ENABLED = false;
          console.log("[Kanji Linker] links DISABLED");
          disableLinks();
        }
      }
    });
  }

  function hasHardSkipAncestor(node) {
    let el = node.nodeType === Node.ELEMENT_NODE ? node : node.parentNode;
    while (el) {
      if (el.nodeType === Node.ELEMENT_NODE) {
        if (HARD_SKIP_TAGS.has(el.tagName)) return true;
        if (el.isContentEditable) return true;
      }
      el = el.parentNode;
    }
    return false;
  }

  function findAncestorAnchor(node) {
    let el = node.parentNode;
    while (el && el.nodeType === Node.ELEMENT_NODE) {
      if (HARD_SKIP_TAGS.has(el.tagName)) return undefined; // hit a hard-skip before any anchor
      if (el.tagName === "A") return el;
      el = el.parentNode;
    }
    return null;
  }

  const MODAL_ID = "kanji-linker-modal-overlay";
  // Kanji Alive's page declares <meta name="viewport" content="width=1210 ...">,
  // i.e. it's a fixed-width layout designed for ~1210 CSS px. Rendering the
  // iframe at panel width clips its right edge; instead we render it at its
  // natural width and scale the whole thing down to fit the panel.
  const KANJI_ALIVE_NATURAL_WIDTH = 1210;
  let restoreOverflow = null;
  let resizeHandler = null;

  function onModalKeydown(e) {
    if (e.key === "Escape") closeKanjiModal();
  }

  function closeKanjiModal() {
    const existing = document.getElementById(MODAL_ID);
    if (existing) existing.remove();
    document.removeEventListener("keydown", onModalKeydown, true);
    if (resizeHandler) {
      window.removeEventListener("resize", resizeHandler);
      resizeHandler = null;
    }
    if (restoreOverflow !== null) {
      document.documentElement.style.overflow = restoreOverflow;
      restoreOverflow = null;
    }
  }

  function openKanjiModal(url) {
    closeKanjiModal();
    log("opening modal for", url);

    const overlay = document.createElement("div");
    overlay.id = MODAL_ID;
    Object.assign(overlay.style, {
      position: "fixed",
      inset: "0",
      background: "rgba(0, 0, 0, 0.6)",
      zIndex: "2147483647",
      display: "flex",
      alignItems: "center",
      justifyContent: "center"
    });
    overlay.addEventListener("click", (e) => {
      if (e.target === overlay) closeKanjiModal();
    });

    const panel = document.createElement("div");
    Object.assign(panel.style, {
      position: "relative",
      width: "min(1100px, 92vw)",
      height: "88vh",
      background: "#fff",
      borderRadius: "8px",
      overflow: "hidden",
      boxShadow: "0 10px 40px rgba(0, 0, 0, 0.5)"
    });

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.textContent = "✕";
    closeBtn.setAttribute("aria-label", "Close");
    Object.assign(closeBtn.style, {
      position: "absolute",
      top: "8px",
      right: "8px",
      zIndex: "1",
      width: "30px",
      height: "30px",
      border: "none",
      borderRadius: "50%",
      background: "#fff",
      color: "#000",
      fontSize: "15px",
      lineHeight: "30px",
      padding: "0",
      cursor: "pointer",
      boxShadow: "0 1px 4px rgba(0, 0, 0, 0.35)"
    });
    closeBtn.addEventListener("click", closeKanjiModal);

    const openNewTab = document.createElement("a");
    openNewTab.href = url;
    openNewTab.target = "_blank";
    openNewTab.rel = "noopener noreferrer";
    openNewTab.textContent = "Open in new tab ↗";
    Object.assign(openNewTab.style, {
      position: "absolute",
      top: "12px",
      left: "12px",
      zIndex: "1",
      background: "#fff",
      padding: "4px 10px",
      borderRadius: "4px",
      fontSize: "12px",
      color: "#333",
      textDecoration: "none",
      boxShadow: "0 1px 4px rgba(0, 0, 0, 0.35)"
    });

    const iframe = document.createElement("iframe");
    iframe.src = url;
    Object.assign(iframe.style, {
      position: "absolute",
      top: "0",
      left: "0",
      border: "none",
      transformOrigin: "top left"
    });

    panel.appendChild(closeBtn);
    panel.appendChild(openNewTab);
    panel.appendChild(iframe);
    overlay.appendChild(panel);
    document.body.appendChild(overlay);

    const fitIframeToPanel = () => {
      const scale = panel.clientWidth / KANJI_ALIVE_NATURAL_WIDTH;
      iframe.style.width = `${KANJI_ALIVE_NATURAL_WIDTH}px`;
      iframe.style.height = `${panel.clientHeight / scale}px`;
      iframe.style.transform = `scale(${scale})`;
      log("fit iframe to panel, scale =", scale);
    };
    fitIframeToPanel();
    resizeHandler = fitIframeToPanel;
    window.addEventListener("resize", resizeHandler);

    restoreOverflow = document.documentElement.style.overflow;
    document.documentElement.style.overflow = "hidden";
    document.addEventListener("keydown", onModalKeydown, true);
  }

  function wireAnchor(a, char, kind) {
    const url = `https://app.kanjialive.com/${char}`;
    a.href = url;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    a.style.textDecoration = "underline";
    a.style.textDecorationStyle = "dotted";
    a.dataset.kanjiLinked = "true";
    const clickHandler = (e) => {
      // Let modified clicks (ctrl/cmd/shift/middle) fall through to normal
      // browser new-tab behavior instead of hijacking them into the modal.
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) {
        log("modified click, letting browser handle ->", url);
        return;
      }
      e.preventDefault();
      e.stopImmediatePropagation();
      log("click ->", url);
      openKanjiModal(url);
    };
    a.addEventListener("click", clickHandler, true); // capture, so we win over the site's own handlers
    managedAnchors.push({ el: a, kind, clickHandler });
    log("wired anchor for", char, "->", url);
  }

  function revertAnchor(entry) {
    const { el, kind, clickHandler } = entry;
    el.removeEventListener("click", clickHandler, true);
    if (kind === "created") {
      if (el.isConnected) el.replaceWith(document.createTextNode(el.textContent));
    } else {
      el.removeAttribute("href");
      el.removeAttribute("target");
      el.removeAttribute("rel");
      el.style.removeProperty("text-decoration");
      el.style.removeProperty("text-decoration-style");
      delete el.dataset.kanjiLinked;
    }
  }

  function linkifyPlainText(textNode) {
    const text = textNode.nodeValue;
    const frag = document.createDocumentFragment();
    let buffer = "";

    const flushBuffer = () => {
      if (buffer) {
        frag.appendChild(document.createTextNode(buffer));
        buffer = "";
      }
    };

    for (const ch of text) {
      if (KANJI_RE.test(ch)) {
        flushBuffer();
        const a = document.createElement("a");
        a.textContent = ch;
        wireAnchor(a, ch, "created");
        frag.appendChild(a);
      } else {
        buffer += ch;
      }
    }
    flushBuffer();

    log("wrapped plain text node", JSON.stringify(text));
    textNode.parentNode.replaceChild(frag, textNode);
  }

  function processTextNode(node) {
    if (!node.isConnected) return;
    const text = node.nodeValue;
    if (!text || !KANJI_RE.test(text)) return;
    if (hasHardSkipAncestor(node)) return;

    const anchor = findAncestorAnchor(node);

    if (anchor === undefined) return; // hit a hard-skip tag before reaching an anchor

    if (anchor) {
      if (anchor.dataset.kanjiLinked) return; // already handled (or already marked skip)

      const existingHref = anchor.getAttribute("href");
      const hasRealHref =
        existingHref && existingHref !== "#" && !existingHref.startsWith("javascript:");
      const trimmed = anchor.textContent.trim();
      const onlyKanji = KANJI_ONLY_RE.test(trimmed);

      if (hasRealHref || !onlyKanji) {
        anchor.dataset.kanjiLinked = "skip";
        log("skipping existing anchor", JSON.stringify(trimmed), { hasRealHref, onlyKanji });
        return;
      }

      const char = [...trimmed][0];
      wireAnchor(anchor, char, "reused");
      return;
    }

    linkifyPlainText(node);
  }

  function collectTextNodes(root) {
    const nodes = [];
    if (root.nodeType === Node.TEXT_NODE) {
      nodes.push(root);
      return nodes;
    }
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (!node.nodeValue || !KANJI_RE.test(node.nodeValue)) {
          return NodeFilter.FILTER_REJECT;
        }
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    let n;
    while ((n = walker.nextNode())) nodes.push(n);
    return nodes;
  }

  function processRoot(root) {
    const nodes = collectTextNodes(root);
    log("scanning root", root, `found ${nodes.length} candidate text node(s)`);
    for (const node of nodes) processTextNode(node);
  }

  let observer = null;

  function handleMutations(mutations) {
    observer.disconnect();
    for (const mutation of mutations) {
      if (mutation.type === "characterData") {
        processTextNode(mutation.target);
        continue;
      }
      for (const added of mutation.addedNodes) {
        if (added.nodeType === Node.TEXT_NODE) {
          processTextNode(added);
        } else if (added.nodeType === Node.ELEMENT_NODE) {
          processRoot(added);
        }
      }
    }
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
  }

  function enableLinks() {
    log("enabling kanji links");
    processRoot(document.body);
    if (!observer) observer = new MutationObserver(handleMutations);
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
  }

  function disableLinks() {
    log("disabling kanji links, reverting", managedAnchors.length, "anchor(s)");
    if (observer) observer.disconnect();
    closeKanjiModal();
    while (managedAnchors.length) {
      revertAnchor(managedAnchors.pop());
    }
  }

  function init() {
    if (!chrome?.storage?.local) {
      enableLinks();
      return;
    }
    chrome.storage.local.get({ [DEBUG_KEY]: false, [ENABLED_KEY]: true }, (res) => {
      DEBUG = !!res[DEBUG_KEY];
      ENABLED = res[ENABLED_KEY] !== false;
      if (DEBUG) console.log("[Kanji Linker] debug logging ON");
      if (ENABLED) {
        enableLinks();
      } else {
        log("links disabled on load, doing nothing");
      }
    });
  }

  init();
})();

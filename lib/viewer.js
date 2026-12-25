// In-page PDF viewer for one evidence file: renders a page, boxes the
// published figures on it, scrolls the current figure into view, and reports
// whether the file's bytes match the hash the release records.

import { openPdf, outlineBox, verifyWholeFile } from "./evidence.js";
import { fmtBytes } from "./model.js";
import { el } from "./dom.js";

const ZOOMS = [0.5, 0.75, 1, 1.5, 2, 3, 4];
const MAX_CANVAS_PIXELS = 24_000_000;
// Boxing the page's other figures reads each one's evidence file, and the
// data Worker counts each file toward the reader's document limits. They are
// checked once the reader stays on a page, so paging through a report does
// not spend the allowance on pages only passed over.
const OTHER_BOXES_DELAY_MS = 700;

export class PdfViewer {
  constructor(root, { onBoxClick, onPageChange } = {}) {
    this.root = root;
    this.onBoxClick = onBoxClick;
    this.onPageChange = onPageChange;
    this.zoom = 1;
    this.seq = 0;
    this.renderTask = null;
    this.opts = null;
    this.entry = null;
    this.preparedUrl = null;

    this.zoomOut = el("button", { class: "btn pv-btn", type: "button", title: "Zoom out", "aria-label": "Zoom out", text: "−", onclick: () => this.stepZoom(-1) });
    this.zoomFit = el("button", { class: "btn pv-btn", type: "button", title: "Fit page width", text: "Fit", onclick: () => this.setZoom(1) });
    this.zoomIn = el("button", { class: "btn pv-btn", type: "button", title: "Zoom in", "aria-label": "Zoom in", text: "+", onclick: () => this.stepZoom(1) });
    const sym = (ch) => el("span", { class: "sym", "aria-hidden": "true", text: `${ch}\uFE0E` });
    this.findBtn = el("button", { class: "btn pv-btn", type: "button", title: "Scroll to outlined figure", onclick: () => this.goToFigure(true) },
      sym("\u{1F3AF}"), "Go to figure");
    this.docBtn = el("button", { class: "btn pv-btn", type: "button", hidden: true, title: "The whole report, with every figure published from it", onclick: () => this.opts?.goToDocument?.() },
      sym("\u{1F4C4}"), "Go to document");
    this.prevBtn = el("button", { class: "btn pv-btn", type: "button", title: "Previous page", "aria-label": "Previous page", text: "‹", onclick: () => this.turn(-1) });
    this.nextBtn = el("button", { class: "btn pv-btn", type: "button", title: "Next page", "aria-label": "Next page", text: "›", onclick: () => this.turn(1) });
    this.pageLabel = el("span", { class: "pv-page", "aria-live": "polite" });
    this.pager = el("span", { class: "pv-pager" }, this.prevBtn, this.pageLabel, this.nextBtn);
    this.toolbar = el("div", { class: "pv-toolbar" }, this.zoomOut, this.zoomFit, this.zoomIn, el("span", { class: "sep" }), this.findBtn, this.docBtn, this.pager);
    this.note = el("div", { class: "pv-note", role: "note", hidden: true });

    this.canvas = el("canvas", { class: "pv-canvas" });
    this.boxLayer = el("div", { class: "pv-boxes" });
    this.message = el("div", { class: "pv-message", role: "status" });
    this.stage = el("div", { class: "pv-stage" }, this.canvas, this.boxLayer);
    this.scroll = el("div", { class: "pv-scroll", tabindex: "0", "aria-label": "Evidence page" }, this.stage, this.message);

    this.verifyText = el("span", { class: "pv-verify-text" });
    this.verifyBtn = el("button", { class: "btn pv-btn", type: "button", hidden: true, text: "Check SHA-256", onclick: () => this.verifyWhole() });
    this.verify = el("div", { class: "pv-verify" }, this.verifyText, this.verifyBtn);

    root.classList.add("pv");
    root.replaceChildren(this.toolbar, this.note, this.scroll, this.verify);

    this.resize = new ResizeObserver(() => {
      const w = this.scroll.clientWidth;
      if (this.opts && w && Math.abs(w - (this.lastWidth || 0)) > 8) {
        clearTimeout(this.resizeTimer);
        this.resizeTimer = setTimeout(() => this.render({ keepScroll: true }), 120);
      }
    });
    this.resize.observe(this.scroll);
  }

  // Hide old evidence synchronously, including its boxes and verification.
  // Keep the stage's dimensions to avoid a resize/scroll feedback loop.
  hideEvidence() {
    this.stage.style.visibility = "hidden";
    this.boxLayer.replaceChildren();
    this.currentBox = null;
    this.note.hidden = true;
    this.findBtn.hidden = true;
    this.pageLabel.textContent = "";
    this.prevBtn.disabled = true;
    this.nextBtn.disabled = true;
    this.showVerification(null);
  }

  // The panel calls this before replacing its heading, even when manifest
  // metadata still needs to resolve. Do not let an old render or verification
  // publish into that new panel during the wait.
  prepare() {
    this.seq += 1;
    this.preparedUrl = this.opts?.url || this.preparedUrl;
    this.opts = null;
    this.entry = null;
    this.pageCount = 0;
    if (this.renderTask) this.renderTask.cancel();
    this.renderTask = null;
    this.hideEvidence();
    this.setStatus("Opening PDF…");
  }

  // opts: { url, sha256, bytes, page, paging, boxesForPage(page) -> [{rects,id,label,current}], focusOnCurrent, goToDocument }
  async show(opts) {
    const sameDoc = (this.opts?.url || this.preparedUrl) === opts.url;
    this.preparedUrl = null;
    this.opts = { ...opts };
    if (!sameDoc) this.zoom = 1;
    this.pager.hidden = !opts.paging;
    this.docBtn.hidden = !opts.goToDocument;
    await this.render({ scrollToFigure: true });
  }

  setZoom(z) {
    this.zoom = z;
    this.render({ scrollToFigure: true });
  }

  stepZoom(dir) {
    const i = ZOOMS.findIndex((z) => z >= this.zoom - 1e-6);
    const next = ZOOMS[Math.max(0, Math.min(ZOOMS.length - 1, (i < 0 ? 2 : i) + dir))];
    this.setZoom(next);
  }

  turn(dir) {
    if (!this.opts || !this.pageCount) return;
    const page = Math.max(1, Math.min(this.pageCount, this.opts.page + dir));
    if (page === this.opts.page) return;
    this.opts.page = page;
    this.onPageChange?.(page);
    this.render({ scrollTop: true });
  }

  goToPage(page) {
    if (!this.opts) return;
    this.opts.page = page;
    this.render({ scrollToFigure: true });
  }

  setStatus(text, kind = "") {
    this.message.textContent = text;
    this.message.className = `pv-message ${kind}`;
    this.message.hidden = !text;
  }

  showVerification(v) {
    this.verifyBtn.hidden = true;
    this.verifyBtn.disabled = false;
    this.verify.className = "pv-verify";
    if (!v) {
      this.verifyText.textContent = "";
      this.verifyText.title = "";
      return;
    }
    const short = v.hash ? v.hash.slice(0, 12) : "";
    if (v.status === "match") {
      this.verify.classList.add("ok");
      this.verifyText.textContent = `✓ SHA-256 ${short}… matches`;
      this.verifyText.title = v.hash;
    } else if (v.status === "mismatch") {
      this.verify.classList.add("bad");
      this.verifyText.textContent = `✗ SHA-256 ${short}… ≠ ${v.expected.slice(0, 12)}…`;
      this.verifyText.title = `got ${v.hash}\nexpected ${v.expected}`;
    } else if (v.status === "partial") {
      this.verifyText.textContent = `Hash not checked (${fmtBytes(v.bytes)})`;
      this.verifyText.title = "";
      this.verifyBtn.hidden = !v.expected;
      this.verifyBtn.textContent = `Check SHA-256 (${fmtBytes(v.bytes)})`;
    } else {
      this.verifyText.textContent = "No hash recorded.";
      this.verifyText.title = "";
    }
  }

  async verifyWhole() {
    const o = this.opts;
    if (!o) return;
    const seq = this.seq;
    const active = () => this.opts === o && this.seq === seq;
    this.verifyBtn.disabled = true;
    try {
      const v = await verifyWholeFile(o.url, o.sha256, o.bytes, (loaded, total) => {
        if (active()) this.verifyText.textContent = `Checking… ${fmtBytes(loaded)}${total ? ` of ${fmtBytes(total)}` : ""}`;
      });
      if (active()) this.showVerification(v);
    } catch (err) {
      if (active()) this.verifyText.textContent = `Check failed: ${err.message}`;
    } finally {
      if (active()) this.verifyBtn.disabled = false;
    }
  }

  async render({ scrollToFigure = false, keepScroll = false, scrollTop = false } = {}) {
    const o = this.opts;
    if (!o) return;
    const seq = ++this.seq;
    const prevScroll = { top: this.scroll.scrollTop, left: this.scroll.scrollLeft, h: this.stage.offsetHeight || 1 };
    this.hideEvidence();
    this.setStatus(this.entry?.url === o.url ? "Rendering PDF…" : "Opening PDF…");
    let entry;
    try {
      entry = await openPdf(o.url, {
        sha256: o.sha256,
        bytes: o.bytes,
        onProgress: (loaded, total) => {
          if (seq === this.seq) this.setStatus(`Downloading ${fmtBytes(loaded)}${total ? ` of ${fmtBytes(total)}` : ""}…`);
        },
      });
      if (seq !== this.seq) return;
      const pageCount = entry.doc.numPages;
      o.page = Math.max(1, Math.min(pageCount, o.page || 1));

      const pagePromise = entry.doc.getPage(o.page);
      const page = entry.failed ? await Promise.race([pagePromise, entry.failed]) : await pagePromise;
      if (seq !== this.seq) return;

      const width = Math.max(200, this.scroll.clientWidth - 2);
      this.lastWidth = this.scroll.clientWidth;
      const base = page.getViewport({ scale: 1 });
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      let scale = (width / base.width) * this.zoom * dpr;
      const pixels = base.width * base.height * scale * scale;
      if (pixels > MAX_CANVAS_PIXELS) scale *= Math.sqrt(MAX_CANVAS_PIXELS / pixels);
      const viewport = page.getViewport({ scale });

      if (this.renderTask) this.renderTask.cancel();
      const canvas = document.createElement("canvas");
      canvas.className = "pv-canvas";
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      canvas.style.width = `${viewport.width / dpr}px`;
      canvas.style.height = `${viewport.height / dpr}px`;
      this.renderTask = page.render({ canvasContext: canvas.getContext("2d", { alpha: false }), viewport });
      const rendered = entry.failed ? Promise.race([this.renderTask.promise, entry.failed]) : this.renderTask.promise;
      await rendered;
      if (seq !== this.seq) return;
      this.renderTask = null;
      this.canvas.replaceWith(canvas);
      this.canvas = canvas;
      this.stage.style.width = canvas.style.width;
      this.stage.style.height = canvas.style.height;
      // Publish canvas, page identity and file verification together. While
      // loading, neither the previous page nor a new hash for it is visible.
      this.entry = { url: o.url };
      this.pageCount = pageCount;
      this.pageLabel.textContent = `Page ${o.page} of ${pageCount}`;
      this.prevBtn.disabled = o.page <= 1;
      this.nextBtn.disabled = o.page >= pageCount;
      this.showVerification(entry.verification);
      this.stage.style.visibility = "";
      this.setStatus("");
      await this.drawBoxes(page, viewport, dpr, seq);
      if (seq !== this.seq) return;

      if (scrollToFigure && this.currentBox) this.goToFigure(false);
      else if (scrollToFigure) this.scroll.scrollTo(0, 0);
      else if (scrollTop) this.scroll.scrollTo(0, 0);
      else if (keepScroll) {
        const ratio = this.stage.offsetHeight / prevScroll.h;
        this.scroll.scrollTo(prevScroll.left * ratio, prevScroll.top * ratio);
      }
    } catch (err) {
      if (seq !== this.seq || err?.name === "RenderingCancelledException") return;
      this.setStatus(`PDF failed: ${err.message || err}`, "err");
    }
  }

  // Boxes come from recorded rectangles. A box with a verify() is drawn only
  // once that check confirms the rectangle sits on the outline in the figure's
  // own evidence file; one that fails is never drawn.
  async drawBoxes(page, viewport, dpr, seq) {
    const o = this.opts;
    const boxes = (o.boxesForPage ? o.boxesForPage(o.page) : []).filter((b) => b.rects?.length);
    this.currentBox = null;
    this.boxLayer.replaceChildren();
    this.findBtn.hidden = true;
    this.note.hidden = true;
    // One box per outlined part; a figure whose words run over two lines has two.
    const place = (b) => {
      const parts = b.rects.map((rect) => placePart(b, rect));
      if (b.current) {
        const left = Math.min(...parts.map((p) => p.css.left));
        const top = Math.min(...parts.map((p) => p.css.top));
        const right = Math.max(...parts.map((p) => p.css.left + p.css.width));
        const bottom = Math.max(...parts.map((p) => p.css.top + p.css.height));
        this.currentBox = { nodes: parts.map((p) => p.node), css: { left, top, width: right - left, height: bottom - top } };
        this.findBtn.hidden = false;
      }
    };
    const placePart = (b, rect) => {
      const px = outlineBox(viewport, page.view, rect);
      const pad = 3;
      const css = {
        left: px.left / dpr - pad,
        top: px.top / dpr - pad,
        width: px.width / dpr + pad * 2,
        height: px.height / dpr + pad * 2,
      };
      const cls = ["pv-box", b.current ? "current" : "other", b.current && o.outlineInFile ? "in-file" : ""].filter(Boolean).join(" ");
      const node = el(b.current ? "div" : "button", {
        class: cls,
        type: b.current ? null : "button",
        title: b.label || "",
        "aria-label": b.current ? null : `Open figure: ${b.label || ""}`,
        "data-figure": b.id,
        "data-canvas-box": JSON.stringify([px.left, px.top, px.width, px.height].map((v) => Math.round(v))),
        onclick: b.current ? null : () => this.onBoxClick?.(b.id),
      });
      Object.assign(node.style, {
        left: `${css.left}px`,
        top: `${css.top}px`,
        width: `${css.width}px`,
        height: `${css.height}px`,
      });
      this.boxLayer.append(node);
      return { node, css };
    };
    const pending = [];
    for (const b of boxes) {
      if (!b.verify) {
        place(b);
        continue;
      }
      const start = b.current ? Promise.resolve() : new Promise((resolve) => setTimeout(resolve, OTHER_BOXES_DELAY_MS));
      const check = start.then(() => (seq === this.seq ? b.verify() : null)).then(
        (res) => {
          if (seq !== this.seq) return;
          if (res?.agrees) place(b);
          else if (b.current) this.showNote(o.mismatchNote || "No box: recorded rectangle doesn't match outline.");
        },
        () => {
          if (seq === this.seq && b.current) this.showNote("No box: outline check failed.");
        },
      );
      if (b.current) pending.push(check);
    }
    await Promise.all(pending);
  }

  showNote(text) {
    this.note.textContent = text;
    this.note.hidden = false;
  }

  goToFigure(flash) {
    const box = this.currentBox;
    if (!box) return;
    const s = this.scroll;
    s.scrollTo({
      left: Math.max(0, box.css.left + box.css.width / 2 - s.clientWidth / 2),
      top: Math.max(0, box.css.top + box.css.height / 2 - s.clientHeight / 2),
    });
    for (const n of box.nodes) {
      n.classList.remove("flash");
      if (flash !== false || this.opts?.outlineInFile) {
        void n.offsetWidth;
        n.classList.add("flash");
      }
    }
  }

  clear() {
    this.prepare();
    this.preparedUrl = null;
    this.setStatus("");
  }
}

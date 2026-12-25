import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { PdfViewer } from "../lib/viewer.js";
import { setDataFetch } from "../lib/evidence.js";

// No private data or PDF worker is needed for the synchronous loading state.
// Real canvas switching is exercised through the browser entrypoint.
function oldEvidence() {
  const classes = new Set(["ok"]);
  const fake = Object.assign(Object.create(PdfViewer.prototype), {
    opts: {url: "https://example.test/old.pdf", sha256: "", bytes: 4, page: 7},
    entry: {url: "https://example.test/old.pdf"}, preparedUrl: null, seq: 9, pageCount: 10,
    stage: {style: {visibility: ""}}, currentBox: {old: true},
    boxLayer: {replaceChildren() {this.empty = true;}}, note: {hidden: false}, findBtn: {hidden: false},
    pageLabel: {textContent: "Page 7 of 10"}, prevBtn: {disabled: false}, nextBtn: {disabled: false},
    verifyBtn: {hidden: false, disabled: false}, verifyText: {textContent: "old verified hash", title: "old hash"},
    verify: {className: "pv-verify ok", classList: {add(c) {classes.add(c);}}},
    message: {textContent: "", hidden: true, className: ""},
    renderTask: {cancel(){fake.cancelled = true;}}
  });
  return fake;
}

test("preparing a new panel invalidates and hides previous evidence and controls", () => {
  const v = oldEvidence();
  v.prepare();
  assert.equal(v.seq, 10);
  assert.equal(v.opts, null);
  assert.equal(v.entry, null);
  assert.equal(v.preparedUrl, "https://example.test/old.pdf");
  assert.equal(v.pageCount, 0);
  assert.equal(v.renderTask, null);
  assert.equal(v.cancelled, true);
  assert.equal(v.stage.style.visibility, "hidden");
  assert.equal(v.currentBox, null);
  assert.equal(v.boxLayer.empty, true);
  assert.equal(v.note.hidden, true);
  assert.equal(v.findBtn.hidden, true);
  assert.equal(v.pageLabel.textContent, "");
  assert.equal(v.prevBtn.disabled, true);
  assert.equal(v.nextBtn.disabled, true);
  assert.equal(v.verify.className, "pv-verify");
  assert.equal(v.verifyText.textContent, "");
  assert.equal(v.verifyText.title, "");
  assert.equal(v.verifyBtn.hidden, true);
  assert.equal(v.message.hidden, false);
  v.clear();
  assert.equal(v.preparedUrl, null);
  assert.equal(v.message.hidden, true);
});

test("a full-file check from the previous panel cannot alter the new panel", async () => {
  const v = oldEvidence(), text = "test", hash = createHash("sha256").update(text).digest("hex");
  v.opts.sha256 = hash;
  let resolve;
  setDataFetch(() => new Promise(r => {resolve = r;}));
  const pending = v.verifyWhole();
  assert.equal(v.verifyBtn.disabled, true);
  v.prepare();
  // A new render may publish its own hash before this old request finishes.
  v.verifyText.textContent = "new hash";
  v.verifyText.title = "new hash";
  v.verifyBtn.disabled = true;
  resolve(new Response(text));
  await pending;
  assert.equal(v.verifyText.textContent, "new hash");
  assert.equal(v.verifyText.title, "new hash");
  assert.equal(v.verifyBtn.disabled, true);
  setDataFetch((url, init) => fetch(url, init));
});

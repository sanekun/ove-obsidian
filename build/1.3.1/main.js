"use strict";
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/main.ts
var main_exports = {};
__export(main_exports, {
  default: () => OvePlugin
});
module.exports = __toCommonJS(main_exports);
var import_obsidian = require("obsidian");
var VIEW_TYPE_OVE = "ove-dna-view";
var VIEW_TYPE_OVE_MULTI = "ove-multi-view";
var SUPPORTED_EXTENSIONS = ["dna", "gb", "gbk", "fasta", "fa"];
var DEFAULT_SETTINGS = {
  viewType: "sequence",
  defaultViewOptions: {
    readOnly: true,
    showCutSites: false,
    showFeatures: true,
    showPrimers: false,
    showParts: false
  }
};
var OvePlugin = class extends import_obsidian.Plugin {
  constructor() {
    super(...arguments);
    this.scriptLoadPromise = null;
  }
  async onload() {
    await this.loadSettings();
    this.registerView(VIEW_TYPE_OVE, (leaf) => new OveView(leaf, this));
    this.registerView(VIEW_TYPE_OVE_MULTI, (leaf) => new OveMultiView(leaf, this));
    this.registerExtensions(SUPPORTED_EXTENSIONS, VIEW_TYPE_OVE);
    this.addSettingTab(new OveSettingTab(this.app, this));
    this.addCommand({
      id: "open-ove-multi-view",
      name: "Open OVE Multi View",
      callback: () => this.activateMultiView()
    });
  }
  async onunload() {
    this.app.workspace.detachLeavesOfType(VIEW_TYPE_OVE);
    this.app.workspace.detachLeavesOfType(VIEW_TYPE_OVE_MULTI);
  }
  async activateMultiView() {
    const existing = this.app.workspace.getLeavesOfType(VIEW_TYPE_OVE_MULTI);
    if (existing.length > 0) {
      this.app.workspace.revealLeaf(existing[0]);
      return;
    }
    const leaf = this.app.workspace.getLeaf("tab");
    await leaf.setViewState({ type: VIEW_TYPE_OVE_MULTI, active: true });
    this.app.workspace.revealLeaf(leaf);
  }
  async loadSettings() {
    const data = await this.loadData() || {};
    this.settings = Object.assign({}, DEFAULT_SETTINGS, data, {
      defaultViewOptions: Object.assign({}, DEFAULT_SETTINGS.defaultViewOptions, data.defaultViewOptions)
    });
  }
  async saveSettings() {
    await this.saveData(this.settings);
  }
  // Fixes OVE's own hardcoded default: its per-editor `readOnly` redux state defaults
  // to `true` regardless of `withPreviewMode`, so it must be set explicitly here.
  buildDefaultEditorOptions() {
    const o = this.settings.defaultViewOptions;
    return {
      readOnly: o.readOnly,
      annotationVisibility: {
        cutsites: o.showCutSites,
        features: o.showFeatures,
        primers: o.showPrimers,
        parts: o.showParts
      }
    };
  }
  // --- Shared script/style loading, used by both OveView and OveMultiView ---
  async ensureScriptsLoaded() {
    if (document.getElementById("ove-bioparser-script") && document.getElementById("ove-umd-script")) {
      return;
    }
    if (this.scriptLoadPromise) {
      return this.scriptLoadPromise;
    }
    this.scriptLoadPromise = this.injectScripts().catch((e) => {
      this.scriptLoadPromise = null;
      throw e;
    });
    await this.scriptLoadPromise;
  }
  async readAsset(filename) {
    const adapter = this.app.vault.adapter;
    return adapter.read((0, import_obsidian.normalizePath)(this.manifest.dir + "/assets/" + filename));
  }
  async injectStyles() {
    if (!document.getElementById("ove-stylesheet")) {
      const css = await this.readAsset("ove.css");
      const style = document.createElement("style");
      style.id = "ove-stylesheet";
      style.textContent = `@layer ove { ${css} }`;
      document.head.appendChild(style);
    }
  }
  async injectScripts() {
    if (!document.getElementById("ove-bioparser-script")) {
      const js = await this.readAsset("bioparser2.umd.js");
      const script = document.createElement("script");
      script.id = "ove-bioparser-script";
      script.textContent = `(function(module,exports,require){${js}})(undefined,undefined,undefined);`;
      document.head.appendChild(script);
      if (!window.bioParsers) throw new Error("bioparser2.umd.js did not define window.bioParsers");
    }
    if (!document.getElementById("ove-umd-script")) {
      const js = await this.readAsset("index.umd.js");
      const script = document.createElement("script");
      script.id = "ove-umd-script";
      script.textContent = `(function(module,exports,require){${js}})(undefined,undefined,undefined);`;
      document.head.appendChild(script);
      if (typeof window.createVectorEditor !== "function") throw new Error("index.umd.js did not define window.createVectorEditor");
    }
  }
  // --- Shared file parsing, used by both OveView and OveMultiView ---
  async parseSequenceFile(file) {
    const ext = file.extension.toLowerCase();
    try {
      if (ext === "gb" || ext === "gbk") {
        const text = await this.app.vault.read(file);
        const result = window.bioParsers.genbankToJson(text);
        const parsed = result[0]?.parsedSequence ?? null;
        return parsed ? { sequenceData: parsed, snapgeneRawBlocks: null } : null;
      } else if (ext === "fasta" || ext === "fa") {
        const text = await this.app.vault.read(file);
        const result = window.bioParsers.fastaToJson(text);
        const parsed = result[0]?.parsedSequence ?? null;
        return parsed ? { sequenceData: parsed, snapgeneRawBlocks: null } : null;
      } else if (ext === "dna") {
        const buffer = await this.app.vault.readBinary(file);
        const result = await window.bioParsers.snapgeneToJson(
          new Uint8Array(buffer),
          { fileName: file.basename }
        );
        const parsed = result[0]?.parsedSequence ?? null;
        if (!parsed) return null;
        const snapgeneRawBlocks = parsed._snapgeneRawBlocks ?? null;
        delete parsed._snapgeneRawBlocks;
        return { sequenceData: parsed, snapgeneRawBlocks };
      }
    } catch (e) {
      console.error("OVE: parse error", e);
    }
    return null;
  }
};
var OveView = class extends import_obsidian.FileView {
  constructor(leaf, plugin) {
    super(leaf);
    this.editor = null;
    this.snapgeneRawBlocks = null;
    this.plugin = plugin;
  }
  getViewType() {
    return VIEW_TYPE_OVE;
  }
  getDisplayText() {
    return this.file?.name ?? "OpenVectorEditor";
  }
  getIcon() {
    return "file";
  }
  canAcceptExtension(extension) {
    return SUPPORTED_EXTENSIONS.includes(extension.toLowerCase());
  }
  async onLoadFile(file) {
    this.contentEl.empty();
    this.editor = null;
    this.snapgeneRawBlocks = null;
    try {
      await this.plugin.ensureScriptsLoaded();
    } catch (e) {
      console.error("OVE: failed to load scripts", e);
      new import_obsidian.Notice("OVE: Failed to load editor scripts \u2014 check the console");
      this.contentEl.createEl("p", { text: "Failed to load editor scripts: " + e.message });
      return;
    }
    await this.plugin.injectStyles();
    const parsed = await this.plugin.parseSequenceFile(file);
    if (!parsed) {
      new import_obsidian.Notice("OVE: Failed to parse file");
      this.contentEl.createEl("p", { text: "Failed to parse file: " + file.name });
      return;
    }
    this.snapgeneRawBlocks = parsed.snapgeneRawBlocks;
    this.renderEditor(parsed.sequenceData, file.extension.toLowerCase());
  }
  onUnloadFile(_file) {
    this.contentEl.empty();
    this.contentEl.style.cssText = "";
    this.editor = null;
    this.snapgeneRawBlocks = null;
    document.getElementById("ove-stylesheet")?.remove();
  }
  buildPanelsConfig(viewType) {
    if (viewType === "split") {
      return [
        [{ id: "circular", name: "Circular Map", active: true }],
        [
          { id: "sequence", name: "Sequence Map", active: true },
          { id: "properties", name: "Properties", active: false }
        ]
      ];
    }
    return [
      [
        { id: "sequence", name: "Sequence Map", active: viewType === "sequence" },
        { id: "circular", name: "Circular Map", active: viewType === "circular" },
        { id: "properties", name: "Properties", active: false }
      ]
    ];
  }
  renderEditor(sequenceData, ext) {
    this.contentEl.empty();
    this.contentEl.style.cssText = "display:flex;flex-direction:column;height:100%;padding:0;overflow:hidden;";
    const btn = this.contentEl.createEl("button", {
      text: "Save",
      cls: "ove-save-button"
    });
    btn.addEventListener("click", () => this.saveFile(ext));
    const container = this.contentEl.createDiv({ cls: "ove-container" });
    container.style.cssText = "flex:1;min-height:0;overflow:hidden;";
    const defaultEditorOptions = this.plugin.buildDefaultEditorOptions();
    this.editor = window.createVectorEditor(container, {
      withPreviewMode: false,
      editorName: "ove-obsidian-editor",
      showMenuBar: true,
      readOnly: defaultEditorOptions.readOnly,
      annotationVisibility: defaultEditorOptions.annotationVisibility
    });
    this.editor.updateEditor({
      sequenceData,
      readOnly: defaultEditorOptions.readOnly,
      annotationVisibility: defaultEditorOptions.annotationVisibility,
      panelsShown: this.buildPanelsConfig(this.plugin.settings.viewType)
    });
  }
  async saveFile(ext) {
    if (!this.editor || !this.file) return;
    const sequenceData = this.editor.getState()["sequenceData"];
    try {
      if (ext === "dna") {
        const dataWithBlocks = Object.assign({}, sequenceData, { _snapgeneRawBlocks: this.snapgeneRawBlocks });
        const bytes = window.bioParsers.jsonToSnapgene(dataWithBlocks);
        await this.app.vault.modifyBinary(this.file, bytes);
      } else if (ext === "gb" || ext === "gbk") {
        const content = window.bioParsers.jsonToGenbank(sequenceData);
        await this.app.vault.modify(this.file, content);
      } else if (ext === "fasta" || ext === "fa") {
        const content = window.bioParsers.jsonToFasta(sequenceData);
        await this.app.vault.modify(this.file, content);
      }
      new import_obsidian.Notice(`Saved: ${this.file.name}`);
    } catch (e) {
      console.error("OVE: save error", e);
      new import_obsidian.Notice(`Save failed: ${e.message}`);
    }
  }
};
var COMPLEMENT = { A: "T", T: "A", G: "C", C: "G" };
function reverseComplement(seq) {
  let out = "";
  for (let i = seq.length - 1; i >= 0; i--) out += COMPLEMENT[seq[i]] || seq[i];
  return out;
}
function smithWaterman(a, b, { match = 2, mismatch = -1, gap = -2 } = {}) {
  const n = a.length, m = b.length;
  const score = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  let maxScore = 0, maxI = 0, maxJ = 0;
  for (let i2 = 1; i2 <= n; i2++) {
    for (let j2 = 1; j2 <= m; j2++) {
      const diag = score[i2 - 1][j2 - 1] + (a[i2 - 1] === b[j2 - 1] ? match : mismatch);
      const up = score[i2 - 1][j2] + gap;
      const left = score[i2][j2 - 1] + gap;
      score[i2][j2] = Math.max(0, diag, up, left);
      if (score[i2][j2] > maxScore) {
        maxScore = score[i2][j2];
        maxI = i2;
        maxJ = j2;
      }
    }
  }
  let i = maxI, j = maxJ, alignedA = "", alignedB = "";
  while (i > 0 && j > 0 && score[i][j] > 0) {
    if (score[i][j] === score[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? match : mismatch)) {
      alignedA = a[i - 1] + alignedA;
      alignedB = b[j - 1] + alignedB;
      i--;
      j--;
    } else if (score[i][j] === score[i - 1][j] + gap) {
      alignedA = a[i - 1] + alignedA;
      alignedB = "-" + alignedB;
      i--;
    } else {
      alignedA = "-" + alignedA;
      alignedB = b[j - 1] + alignedB;
      j--;
    }
  }
  return { alignedA, alignedB, score: maxScore, aStart: i, aEnd: maxI - 1, bStart: j, bEnd: maxJ - 1 };
}
var SequenceFileSuggestModal = class extends import_obsidian.FuzzySuggestModal {
  constructor(app, onChoose) {
    super(app);
    this.onChoose = onChoose;
    this.setPlaceholder("Choose a sequence file to add as a tab...");
  }
  getItems() {
    return this.app.vault.getFiles().filter((f) => SUPPORTED_EXTENSIONS.includes(f.extension.toLowerCase()));
  }
  getItemText(file) {
    return file.path;
  }
  onChooseItem(file) {
    this.onChoose(file);
  }
};
var AddQueryModal = class extends import_obsidian.Modal {
  constructor(app, onSubmit) {
    super(app);
    this.onSubmit = onSubmit;
  }
  onOpen() {
    const { contentEl } = this;
    contentEl.createEl("h3", { text: "Add Query Sequence" });
    contentEl.createEl("div", { text: "Query name" });
    const nameInput = contentEl.createEl("input", { attr: { placeholder: "query" } });
    nameInput.style.width = "100%";
    contentEl.createEl("div", { text: "Query sequence (raw, unaligned, any length)", attr: { style: "margin-top:8px;" } });
    const seqInput = contentEl.createEl("textarea", { attr: { placeholder: "ATGC..." } });
    seqInput.style.cssText = "width:100%;height:150px;margin-top:4px;";
    const submitBtn = contentEl.createEl("button", { text: "Align & Show", cls: "mod-cta" });
    submitBtn.style.marginTop = "12px";
    submitBtn.addEventListener("click", () => {
      const name = nameInput.value.trim() || "query";
      const seq = seqInput.value.trim().toUpperCase().replace(/[^ATGC]/g, "");
      this.close();
      this.onSubmit(name, seq);
    });
  }
  onClose() {
    this.contentEl.empty();
  }
};
var OveMultiView = class extends import_obsidian.ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.tabs = [];
    this.currentActiveTab = null;
    this.nextEditorId = 0;
    this.blankTabCounter = 0;
    this.alignment = null;
    this.alignmentVisible = true;
    this.emptyStateEl = null;
    this.plugin = plugin;
    this.alignmentId = "ove-multi-alignment-" + Math.floor(Math.random() * 1e9);
  }
  getViewType() {
    return VIEW_TYPE_OVE_MULTI;
  }
  getDisplayText() {
    return "OVE Multi View";
  }
  getIcon() {
    return "layers";
  }
  async onOpen() {
    this.contentEl.empty();
    this.contentEl.style.cssText = "display:flex;flex-direction:column;height:100%;padding:0;overflow:hidden;";
    try {
      await this.plugin.ensureScriptsLoaded();
      await this.plugin.injectStyles();
    } catch (e) {
      console.error("OVE: failed to load scripts", e);
      new import_obsidian.Notice("OVE: Failed to load editor scripts \u2014 check the console");
      this.contentEl.createEl("p", { text: "Failed to load editor scripts: " + e.message });
      return;
    }
    this.buildUI();
  }
  async onClose() {
    for (const tab of this.tabs) {
      tab.resizeObserver?.disconnect();
      try {
        tab.editor?.close();
      } catch {
      }
    }
    this.tabs = [];
  }
  buildUI() {
    const tabBarRow = this.contentEl.createDiv();
    tabBarRow.style.cssText = "display:flex;align-items:center;gap:4px;background:var(--background-secondary);padding:6px;flex-shrink:0;";
    this.tabBarEl = tabBarRow.createDiv();
    this.tabBarEl.style.cssText = "display:flex;gap:4px;flex:1;overflow-x:auto;";
    const addQueryBtn = tabBarRow.createEl("button", { text: "Add Query", cls: "ove-toolbar-btn" });
    addQueryBtn.addEventListener("click", () => {
      new AddQueryModal(this.app, (name, seq) => this.handleQuerySubmitted(name, seq)).open();
    });
    const toggleBtn = tabBarRow.createEl("button", { text: "Alignment", cls: "ove-toolbar-btn active" });
    toggleBtn.addEventListener("click", () => {
      this.alignmentVisible = !this.alignmentVisible;
      this.alignmentViewEl.style.display = this.alignmentVisible ? "" : "none";
      toggleBtn.toggleClass("active", this.alignmentVisible);
    });
    tabBarRow.createDiv({ cls: "ove-toolbar-divider" });
    const addBlankTabBtn = tabBarRow.createEl("button", { text: "+", cls: "ove-toolbar-btn" });
    addBlankTabBtn.setAttr("aria-label", "Add empty tab");
    addBlankTabBtn.addEventListener("click", () => this.addBlankTab());
    const addFileTabBtn = tabBarRow.createEl("button", { text: "Open File...", cls: "ove-toolbar-btn" });
    addFileTabBtn.setAttr("aria-label", "Open sequence file as a tab");
    addFileTabBtn.addEventListener("click", () => this.promptAddFile());
    this.panesEl = this.contentEl.createDiv();
    this.panesEl.style.cssText = "position:relative;flex:1;min-height:0;";
    this.alignmentViewEl = this.contentEl.createDiv({ cls: "ove-multiview-editor-surface" });
    this.alignmentViewEl.style.cssText = "width:100%;height:35vh;flex-shrink:0;border-top:2px solid var(--background-modifier-border);";
    try {
      this.alignment = window.createAlignmentView(this.alignmentViewEl, { id: this.alignmentId });
    } catch (e) {
      console.error("OVE: failed to create alignment view", e);
      new import_obsidian.Notice("OVE: Failed to create alignment viewer \u2014 check the console");
    }
    this.showEmptyState();
  }
  showEmptyState() {
    if (this.emptyStateEl) return;
    this.emptyStateEl = this.tabBarEl.createEl("span", {
      text: 'No sequences open \u2014 click + for a blank tab or "Open File..." to load one',
      attr: { style: "color:var(--text-muted);padding:4px 8px;" }
    });
  }
  promptAddFile() {
    new SequenceFileSuggestModal(this.app, async (file) => {
      const parsed = await this.plugin.parseSequenceFile(file);
      if (!parsed) {
        new import_obsidian.Notice(`OVE: Failed to parse ${file.name}`);
        return;
      }
      this.addTab(file.name, parsed.sequenceData, file);
    }).open();
  }
  addBlankTab() {
    this.blankTabCounter++;
    const name = `Untitled-${this.blankTabCounter}`;
    this.addTab(name, { sequence: "", circular: false, name }, null);
  }
  addTab(name, sequenceData, file) {
    this.emptyStateEl?.remove();
    this.emptyStateEl = null;
    const tabBtn = this.tabBarEl.createEl("button", { cls: "ove-tab-btn" });
    tabBtn.createSpan({ text: name, cls: "ove-tab-label" });
    const closeBtn = tabBtn.createSpan({ text: "\xD7", cls: "ove-tab-close", attr: { "aria-label": "Close tab" } });
    const pane = this.panesEl.createDiv();
    pane.style.cssText = "position:absolute;inset:0;display:none;flex-direction:column;";
    const vectorEditorNode = pane.createDiv({ cls: "ove-multiview-editor-surface" });
    vectorEditorNode.style.cssText = "width:100%;flex:1;min-height:0;";
    const tab = {
      file,
      name,
      sequenceData,
      pane,
      vectorEditorNode,
      tabBtn,
      closeBtn,
      editor: null,
      resizeObserver: null,
      lastHeight: 0
    };
    tabBtn.addEventListener("click", (e) => {
      if (e.target === closeBtn) return;
      this.activateTab(tab);
    });
    closeBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      this.closeTab(tab);
    });
    this.tabs.push(tab);
    this.activateTab(tab);
  }
  closeTab(tab) {
    const idx = this.tabs.indexOf(tab);
    if (idx === -1) return;
    tab.resizeObserver?.disconnect();
    try {
      tab.editor?.close();
    } catch {
    }
    tab.pane.remove();
    tab.tabBtn.remove();
    this.tabs.splice(idx, 1);
    if (this.currentActiveTab === tab) {
      this.currentActiveTab = null;
      if (this.tabs.length > 0) {
        this.activateTab(this.tabs[Math.min(idx, this.tabs.length - 1)]);
      }
    }
    if (this.tabs.length === 0) {
      this.showEmptyState();
    }
  }
  activateTab(tab) {
    this.currentActiveTab = tab;
    this.tabs.forEach((t) => {
      const active = t === tab;
      t.pane.style.display = active ? "flex" : "none";
      t.tabBtn.toggleClass("active-tab", active);
    });
    if (!tab.editor) {
      this.mountEditor(tab);
    }
  }
  // IMPORTANT: OVE's own height calculation does `document.querySelector(".veEditor")`
  // -- the FIRST such element anywhere in the document, not "this" instance -- and reads
  // ITS parentNode.clientHeight. With multiple editor instances on one page, every
  // instance after the first ends up measuring off the first tab's node, which reports
  // 0 whenever that tab is hidden. Passing an explicit `height` prop short-circuits that
  // lookup entirely -- but that prop is only read once at mount, so a later resize has
  // to be handled by fully closing (unmount + remove) and re-creating with the new
  // height. Sequence content itself lives in the shared redux store keyed by
  // editorName, so it survives the remount.
  mountEditor(tab, height) {
    const h = height ?? tab.vectorEditorNode.clientHeight;
    const editorName = `ove-multi-${this.nextEditorId++}`;
    const defaultEditorOptions = this.plugin.buildDefaultEditorOptions();
    try {
      tab.editor = window.createVectorEditor(tab.vectorEditorNode, {
        withPreviewMode: false,
        editorName,
        showMenuBar: true,
        readOnly: defaultEditorOptions.readOnly,
        annotationVisibility: defaultEditorOptions.annotationVisibility,
        height: h
      });
      tab.editor.updateEditor({
        sequenceData: tab.sequenceData,
        panelsShown: [[{ id: "sequence", name: "Sequence Map", active: true }]],
        readOnly: defaultEditorOptions.readOnly,
        annotationVisibility: defaultEditorOptions.annotationVisibility,
        height: h
      });
      tab.lastHeight = h;
      if (!tab.resizeObserver) {
        const ro = new ResizeObserver(() => {
          const newH = tab.vectorEditorNode.clientHeight;
          if (newH > 0 && newH !== tab.lastHeight) {
            this.remountEditor(tab, newH);
          }
        });
        ro.observe(tab.vectorEditorNode);
        tab.resizeObserver = ro;
      }
    } catch (e) {
      console.error("OVE: failed to render tab", e);
      new import_obsidian.Notice(`OVE: failed to render ${tab.name}: ${e.message}`);
    }
  }
  remountEditor(tab, height) {
    const previousState = tab.editor?.getState();
    try {
      tab.editor?.close();
    } catch {
    }
    tab.pane.appendChild(tab.vectorEditorNode);
    this.mountEditor(tab, height);
    if (previousState?.sequenceData) {
      tab.editor?.updateEditor({
        sequenceData: previousState.sequenceData,
        readOnly: previousState.readOnly,
        annotationVisibility: previousState.annotationVisibility,
        height
      });
    }
  }
  // Reference = whatever tab is currently active; Query = typed into the modal above.
  handleQuerySubmitted(queryName, querySeq) {
    const activeTab = this.currentActiveTab;
    if (!activeTab || !activeTab.editor) {
      new import_obsidian.Notice("OVE: no active tab with a sequence loaded");
      return;
    }
    if (!this.alignment) {
      new import_obsidian.Notice("OVE: alignment viewer failed to initialize");
      return;
    }
    if (!querySeq) {
      new import_obsidian.Notice("OVE: query sequence must be non-empty A/T/G/C");
      return;
    }
    const state = activeTab.editor.getState();
    const refSeqRaw = state?.sequenceData?.["sequence"];
    const refName = state?.sequenceData?.["name"] || activeTab.name;
    if (!refSeqRaw) {
      new import_obsidian.Notice("OVE: active tab has no sequence loaded yet");
      return;
    }
    const refSeq = refSeqRaw.toUpperCase();
    const revCompSeq = reverseComplement(querySeq);
    const forward = smithWaterman(refSeq, querySeq);
    const reverse = smithWaterman(refSeq, revCompSeq);
    const isReverse = reverse.score > forward.score;
    const best = isReverse ? reverse : forward;
    const queryForDisplay = isReverse ? revCompSeq : querySeq;
    const { alignedA, alignedB, score, aStart, aEnd, bStart, bEnd } = best;
    if (score === 0) {
      new import_obsidian.Notice(`OVE: no local match found between "${refName}" and "${queryName}" (tried both strands)`);
      return;
    }
    const displayName = queryName + (isReverse ? " (revcomp)" : "");
    const pairwiseAlignments = [
      [
        {
          sequenceData: { sequence: refSeq, name: refName, features: [] },
          alignmentData: { sequence: alignedA, name: refName, matchStart: aStart, matchEnd: aEnd }
        },
        {
          sequenceData: { sequence: queryForDisplay, name: displayName, features: [] },
          alignmentData: { sequence: alignedB, name: displayName, matchStart: bStart, matchEnd: bEnd }
        }
      ]
    ];
    try {
      this.alignment.updateAlignment({ id: this.alignmentId, pairwiseAlignments });
      new import_obsidian.Notice(`OVE: aligned "${refName}" vs "${queryName}" (score=${score}, ${isReverse ? "reverse" : "forward"} strand)`);
      if (!this.alignmentVisible) {
        this.alignmentVisible = true;
        this.alignmentViewEl.style.display = "";
      }
    } catch (e) {
      console.error("OVE: alignment update failed", e);
      new import_obsidian.Notice("OVE: alignment update failed: " + e.message);
    }
  }
};
var OveSettingTab = class extends import_obsidian.PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }
  display() {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.createEl("h2", { text: "OpenVectorEditor Settings" });
    new import_obsidian.Setting(containerEl).setName("Default view type").setDesc("Initial panel layout when opening a sequence file.").addDropdown(
      (drop) => drop.addOption("sequence", "Sequence only").addOption("circular", "Circular map only").addOption("split", "Split (circular + sequence)").setValue(this.plugin.settings.viewType).onChange(async (value) => {
        this.plugin.settings.viewType = value;
        await this.plugin.saveSettings();
      })
    );
    containerEl.createEl("h3", { text: "Default view options" });
    containerEl.createEl("p", {
      text: "Which editor toggles start ON when a file or Multi View tab is opened.",
      cls: "setting-item-description"
    });
    const toggleSetting = (key, name, desc) => {
      new import_obsidian.Setting(containerEl).setName(name).setDesc(desc).addToggle(
        (toggle) => toggle.setValue(this.plugin.settings.defaultViewOptions[key]).onChange(async (value) => {
          this.plugin.settings.defaultViewOptions[key] = value;
          await this.plugin.saveSettings();
        })
      );
    };
    toggleSetting("readOnly", "Read Only", "Start the editor in Read Only mode.");
    toggleSetting("showCutSites", "Show Cut Sites", "Start with Show Cut Sites enabled.");
    toggleSetting("showFeatures", "Show Features", "Start with Show Features enabled.");
    toggleSetting("showPrimers", "Show Primers", "Start with Show Primers enabled.");
    toggleSetting("showParts", "Show Parts", "Start with Show Parts enabled.");
  }
};

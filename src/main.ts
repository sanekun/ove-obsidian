import {
  App,
  FileSystemAdapter,
  FileView,
  FuzzySuggestModal,
  ItemView,
  Modal,
  Notice,
  Plugin,
  PluginSettingTab,
  Setting,
  TFile,
  WorkspaceLeaf,
  normalizePath,
} from "obsidian";

const VIEW_TYPE_OVE = "ove-dna-view";
const VIEW_TYPE_OVE_MULTI = "ove-multi-view";
const SUPPORTED_EXTENSIONS = ["dna", "gb", "gbk", "fasta", "fa"];

interface OveDefaultViewOptions {
  readOnly: boolean;
  showCutSites: boolean;
  showFeatures: boolean;
  showPrimers: boolean;
  showParts: boolean;
}

interface OveSettings {
  viewType: "sequence" | "circular" | "split";
  defaultViewOptions: OveDefaultViewOptions;
}

const DEFAULT_SETTINGS: OveSettings = {
  viewType: "sequence",
  defaultViewOptions: {
    readOnly: true,
    showCutSites: false,
    showFeatures: true,
    showPrimers: false,
    showParts: false,
  },
};

// Globals injected by bioparser2.umd.js and index.umd.js
declare global {
  interface Window {
    createVectorEditor: (node: HTMLElement | string, options: object) => OveEditor;
    createAlignmentView: (node: HTMLElement, options: object) => OveAlignmentEditor;
    bioParsers: {
      genbankToJson: (text: string) => ParseResult[];
      fastaToJson: (text: string) => ParseResult[];
      snapgeneToJson: (buffer: Uint8Array, options: { fileName: string }) => Promise<ParseResult[]>;
      jsonToGenbank: (json: object) => string;
      jsonToFasta: (json: object) => string;
      jsonToSnapgene: (json: object) => Uint8Array;
    };
  }
}

interface ParseResult {
  parsedSequence: Record<string, unknown>;
}

interface OveEditor {
  updateEditor: (options: object) => void;
  getState: () => {
    sequenceData: Record<string, unknown>;
    readOnly?: boolean;
    annotationVisibility?: Record<string, boolean>;
  };
  close: () => void;
}

interface OveAlignmentEditor {
  updateAlignment: (options: object) => void;
  getState: () => Record<string, unknown>;
}

interface ParsedSequenceFile {
  sequenceData: Record<string, unknown>;
  snapgeneRawBlocks: Record<number, Uint8Array> | null;
}

export default class OvePlugin extends Plugin {
  settings: OveSettings;
  private scriptLoadPromise: Promise<void> | null = null;

  async onload() {
    await this.loadSettings();

    this.registerView(VIEW_TYPE_OVE, (leaf) => new OveView(leaf, this));
    this.registerView(VIEW_TYPE_OVE_MULTI, (leaf) => new OveMultiView(leaf, this));

    this.registerExtensions(SUPPORTED_EXTENSIONS, VIEW_TYPE_OVE);

    this.addSettingTab(new OveSettingTab(this.app, this));

    this.addCommand({
      id: "open-ove-multi-view",
      name: "Open OVE Multi View",
      callback: () => this.activateMultiView(),
    });
  }

  async onunload() {
    this.app.workspace.detachLeavesOfType(VIEW_TYPE_OVE);
    this.app.workspace.detachLeavesOfType(VIEW_TYPE_OVE_MULTI);
  }

  async activateMultiView(): Promise<void> {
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
    const data = (await this.loadData()) || {};
    this.settings = Object.assign({}, DEFAULT_SETTINGS, data, {
      defaultViewOptions: Object.assign({}, DEFAULT_SETTINGS.defaultViewOptions, data.defaultViewOptions),
    });
  }

  async saveSettings() {
    await this.saveData(this.settings);
  }

  // Fixes OVE's own hardcoded default: its per-editor `readOnly` redux state defaults
  // to `true` regardless of `withPreviewMode`, so it must be set explicitly here.
  buildDefaultEditorOptions(): { readOnly: boolean; annotationVisibility: Record<string, boolean> } {
    const o = this.settings.defaultViewOptions;
    return {
      readOnly: o.readOnly,
      annotationVisibility: {
        cutsites: o.showCutSites,
        features: o.showFeatures,
        primers: o.showPrimers,
        parts: o.showParts,
      },
    };
  }

  // --- Shared script/style loading, used by both OveView and OveMultiView ---

  async ensureScriptsLoaded(): Promise<void> {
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

  private async readAsset(filename: string): Promise<string> {
    const adapter = this.app.vault.adapter as FileSystemAdapter;
    return adapter.read(normalizePath(this.manifest.dir + "/assets/" + filename));
  }

  async injectStyles(): Promise<void> {
    if (!document.getElementById("ove-stylesheet")) {
      const css = await this.readAsset("ove.css");
      const style = document.createElement("style");
      style.id = "ove-stylesheet";
      style.textContent = `@layer ove { ${css} }`;
      document.head.appendChild(style);
    }
  }

  private async injectScripts(): Promise<void> {
    // Inject scripts as inline content, masking module/exports/require so the UMD
    // bundle skips the CommonJS path and falls back to assigning globals on window.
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

  async parseSequenceFile(file: TFile): Promise<ParsedSequenceFile | null> {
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
        const snapgeneRawBlocks = (parsed._snapgeneRawBlocks as Record<number, Uint8Array>) ?? null;
        delete parsed._snapgeneRawBlocks;
        return { sequenceData: parsed, snapgeneRawBlocks };
      }
    } catch (e) {
      console.error("OVE: parse error", e);
    }
    return null;
  }
}

class OveView extends FileView {
  plugin: OvePlugin;
  private editor: OveEditor | null = null;
  private snapgeneRawBlocks: Record<number, Uint8Array> | null = null;

  constructor(leaf: WorkspaceLeaf, plugin: OvePlugin) {
    super(leaf);
    this.plugin = plugin;
  }

  getViewType(): string {
    return VIEW_TYPE_OVE;
  }

  getDisplayText(): string {
    return this.file?.name ?? "OpenVectorEditor";
  }

  getIcon(): string {
    return "file";
  }

  canAcceptExtension(extension: string): boolean {
    return SUPPORTED_EXTENSIONS.includes(extension.toLowerCase());
  }

  async onLoadFile(file: TFile): Promise<void> {
    this.contentEl.empty();
    this.editor = null;
    this.snapgeneRawBlocks = null;

    try {
      await this.plugin.ensureScriptsLoaded();
    } catch (e) {
      console.error("OVE: failed to load scripts", e);
      new Notice("OVE: Failed to load editor scripts — check the console");
      this.contentEl.createEl("p", { text: "Failed to load editor scripts: " + (e as Error).message });
      return;
    }

    await this.plugin.injectStyles();

    const parsed = await this.plugin.parseSequenceFile(file);
    if (!parsed) {
      new Notice("OVE: Failed to parse file");
      this.contentEl.createEl("p", { text: "Failed to parse file: " + file.name });
      return;
    }
    this.snapgeneRawBlocks = parsed.snapgeneRawBlocks;

    this.renderEditor(parsed.sequenceData, file.extension.toLowerCase());
  }

  onUnloadFile(_file: TFile): void {
    this.contentEl.empty();
    this.contentEl.style.cssText = "";
    this.editor = null;
    this.snapgeneRawBlocks = null;
    document.getElementById("ove-stylesheet")?.remove();
  }

  private buildPanelsConfig(viewType: string): object[][] {
    if (viewType === "split") {
      return [
        [{ id: "circular", name: "Circular Map", active: true }],
        [
          { id: "sequence", name: "Sequence Map", active: true },
          { id: "properties", name: "Properties", active: false },
        ],
      ];
    }
    return [
      [
        { id: "sequence", name: "Sequence Map", active: viewType === "sequence" },
        { id: "circular", name: "Circular Map", active: viewType === "circular" },
        { id: "properties", name: "Properties", active: false },
      ],
    ];
  }

  private renderEditor(sequenceData: Record<string, unknown>, ext: string): void {
    this.contentEl.empty();

    this.contentEl.style.cssText = "display:flex;flex-direction:column;height:100%;padding:0;overflow:hidden;";

    const btn = this.contentEl.createEl("button", {
      text: "Save",
      cls: "ove-save-button",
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
      annotationVisibility: defaultEditorOptions.annotationVisibility,
    });

    this.editor.updateEditor({
      sequenceData,
      readOnly: defaultEditorOptions.readOnly,
      annotationVisibility: defaultEditorOptions.annotationVisibility,
      panelsShown: this.buildPanelsConfig(this.plugin.settings.viewType),
    });
  }

  private async saveFile(ext: string): Promise<void> {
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
      new Notice(`Saved: ${this.file.name}`);
    } catch (e) {
      console.error("OVE: save error", e);
      new Notice(`Save failed: ${(e as Error).message}`);
    }
  }
}

// --- Alignment helpers (pure functions, no plugin/view state) ---

const COMPLEMENT: Record<string, string> = { A: "T", T: "A", G: "C", C: "G" };

function reverseComplement(seq: string): string {
  let out = "";
  for (let i = seq.length - 1; i >= 0; i--) out += COMPLEMENT[seq[i]] || seq[i];
  return out;
}

interface SmithWatermanResult {
  alignedA: string;
  alignedB: string;
  score: number;
  aStart: number;
  aEnd: number;
  bStart: number;
  bEnd: number;
}

// Smith-Waterman (local pairwise alignment): finds the best-scoring LOCAL region
// instead of forcing the whole sequences to align end-to-end -- the right choice
// when the query is only expected to match a subregion of the reference (e.g. a
// fragment copied out of a plasmid), not two roughly-equal-length sequences.
function smithWaterman(
  a: string,
  b: string,
  { match = 2, mismatch = -1, gap = -2 }: { match?: number; mismatch?: number; gap?: number } = {}
): SmithWatermanResult {
  const n = a.length, m = b.length;
  const score: number[][] = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  let maxScore = 0, maxI = 0, maxJ = 0;
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const diag = score[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? match : mismatch);
      const up = score[i - 1][j] + gap;
      const left = score[i][j - 1] + gap;
      score[i][j] = Math.max(0, diag, up, left);
      if (score[i][j] > maxScore) { maxScore = score[i][j]; maxI = i; maxJ = j; }
    }
  }
  let i = maxI, j = maxJ, alignedA = "", alignedB = "";
  while (i > 0 && j > 0 && score[i][j] > 0) {
    if (score[i][j] === score[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? match : mismatch)) {
      alignedA = a[i - 1] + alignedA; alignedB = b[j - 1] + alignedB; i--; j--;
    } else if (score[i][j] === score[i - 1][j] + gap) {
      alignedA = a[i - 1] + alignedA; alignedB = "-" + alignedB; i--;
    } else {
      alignedA = "-" + alignedA; alignedB = b[j - 1] + alignedB; j--;
    }
  }
  // 0-indexed, inclusive [start, end] range of the local match within each raw sequence.
  return { alignedA, alignedB, score: maxScore, aStart: i, aEnd: maxI - 1, bStart: j, bEnd: maxJ - 1 };
}

// --- OVE Multi View: several sequences open at once as internal tabs, plus a
// local-alignment panel that aligns a pasted query against whichever tab is active.
// This is entirely separate from OveView/VIEW_TYPE_OVE above -- opening a file still
// behaves exactly as before; this is only reachable via the "Open OVE Multi View"
// command, and files are added to it explicitly with the "+" button.

interface MultiViewTab {
  file: TFile | null; // null for a blank tab created via "+" (not backed by a vault file)
  name: string;
  sequenceData: Record<string, unknown>;
  pane: HTMLElement;
  vectorEditorNode: HTMLElement;
  tabBtn: HTMLElement;
  closeBtn: HTMLElement;
  editor: OveEditor | null;
  resizeObserver: ResizeObserver | null;
  lastHeight: number;
}

class SequenceFileSuggestModal extends FuzzySuggestModal<TFile> {
  private onChoose: (file: TFile) => void;

  constructor(app: App, onChoose: (file: TFile) => void) {
    super(app);
    this.onChoose = onChoose;
    this.setPlaceholder("Choose a sequence file to add as a tab...");
  }

  getItems(): TFile[] {
    return this.app.vault.getFiles().filter((f) => SUPPORTED_EXTENSIONS.includes(f.extension.toLowerCase()));
  }

  getItemText(file: TFile): string {
    return file.path;
  }

  onChooseItem(file: TFile): void {
    this.onChoose(file);
  }
}

class AddQueryModal extends Modal {
  private onSubmit: (name: string, seq: string) => void;

  constructor(app: App, onSubmit: (name: string, seq: string) => void) {
    super(app);
    this.onSubmit = onSubmit;
  }

  onOpen(): void {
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

  onClose(): void {
    this.contentEl.empty();
  }
}

class OveMultiView extends ItemView {
  plugin: OvePlugin;
  private tabs: MultiViewTab[] = [];
  private currentActiveTab: MultiViewTab | null = null;
  private nextEditorId = 0;
  private blankTabCounter = 0;
  private alignment: OveAlignmentEditor | null = null;
  private alignmentId: string;
  private tabBarEl!: HTMLElement;
  private panesEl!: HTMLElement;
  private alignmentViewEl!: HTMLElement;
  private alignmentVisible = true;
  private emptyStateEl: HTMLElement | null = null;

  constructor(leaf: WorkspaceLeaf, plugin: OvePlugin) {
    super(leaf);
    this.plugin = plugin;
    this.alignmentId = "ove-multi-alignment-" + Math.floor(Math.random() * 1e9);
  }

  getViewType(): string {
    return VIEW_TYPE_OVE_MULTI;
  }

  getDisplayText(): string {
    return "OVE Multi View";
  }

  getIcon(): string {
    return "layers";
  }

  async onOpen(): Promise<void> {
    this.contentEl.empty();
    this.contentEl.style.cssText = "display:flex;flex-direction:column;height:100%;padding:0;overflow:hidden;";

    try {
      await this.plugin.ensureScriptsLoaded();
      await this.plugin.injectStyles();
    } catch (e) {
      console.error("OVE: failed to load scripts", e);
      new Notice("OVE: Failed to load editor scripts — check the console");
      this.contentEl.createEl("p", { text: "Failed to load editor scripts: " + (e as Error).message });
      return;
    }

    this.buildUI();
  }

  async onClose(): Promise<void> {
    for (const tab of this.tabs) {
      tab.resizeObserver?.disconnect();
      try {
        tab.editor?.close();
      } catch {
        // ignore -- node may already be gone
      }
    }
    this.tabs = [];
  }

  private buildUI(): void {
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
      new Notice("OVE: Failed to create alignment viewer — check the console");
    }

    this.showEmptyState();
  }

  private showEmptyState(): void {
    if (this.emptyStateEl) return;
    this.emptyStateEl = this.tabBarEl.createEl("span", {
      text: 'No sequences open — click + for a blank tab or "Open File..." to load one',
      attr: { style: "color:var(--text-muted);padding:4px 8px;" },
    });
  }

  private promptAddFile(): void {
    new SequenceFileSuggestModal(this.app, async (file) => {
      const parsed = await this.plugin.parseSequenceFile(file);
      if (!parsed) {
        new Notice(`OVE: Failed to parse ${file.name}`);
        return;
      }
      this.addTab(file.name, parsed.sequenceData, file);
    }).open();
  }

  private addBlankTab(): void {
    this.blankTabCounter++;
    const name = `Untitled-${this.blankTabCounter}`;
    this.addTab(name, { sequence: "", circular: false, name }, null);
  }

  private addTab(name: string, sequenceData: Record<string, unknown>, file: TFile | null): void {
    this.emptyStateEl?.remove();
    this.emptyStateEl = null;

    const tabBtn = this.tabBarEl.createEl("button", { cls: "ove-tab-btn" });
    tabBtn.createSpan({ text: name, cls: "ove-tab-label" });
    const closeBtn = tabBtn.createSpan({ text: "×", cls: "ove-tab-close", attr: { "aria-label": "Close tab" } });

    const pane = this.panesEl.createDiv();
    pane.style.cssText = "position:absolute;inset:0;display:none;flex-direction:column;";

    const vectorEditorNode = pane.createDiv({ cls: "ove-multiview-editor-surface" });
    vectorEditorNode.style.cssText = "width:100%;flex:1;min-height:0;";

    const tab: MultiViewTab = {
      file,
      name,
      sequenceData,
      pane,
      vectorEditorNode,
      tabBtn,
      closeBtn,
      editor: null,
      resizeObserver: null,
      lastHeight: 0,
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

  private closeTab(tab: MultiViewTab): void {
    const idx = this.tabs.indexOf(tab);
    if (idx === -1) return;

    tab.resizeObserver?.disconnect();
    try {
      tab.editor?.close();
    } catch {
      // ignore -- node may already be gone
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

  private activateTab(tab: MultiViewTab): void {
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
  private mountEditor(tab: MultiViewTab, height?: number): void {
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
        height: h,
      });
      tab.editor.updateEditor({
        sequenceData: tab.sequenceData,
        panelsShown: [[{ id: "sequence", name: "Sequence Map", active: true }]],
        readOnly: defaultEditorOptions.readOnly,
        annotationVisibility: defaultEditorOptions.annotationVisibility,
        height: h,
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
      new Notice(`OVE: failed to render ${tab.name}: ${(e as Error).message}`);
    }
  }

  private remountEditor(tab: MultiViewTab, height: number): void {
    const previousState = tab.editor?.getState();
    try {
      tab.editor?.close(); // unmounts AND removes vectorEditorNode from the DOM
    } catch {
      // ignore -- node may already be gone
    }
    tab.pane.appendChild(tab.vectorEditorNode);
    this.mountEditor(tab, height);
    if (previousState?.sequenceData) {
      // Preserve whatever the user toggled at runtime (readOnly, annotationVisibility),
      // not just the config defaults mountEditor() just re-applied.
      tab.editor?.updateEditor({
        sequenceData: previousState.sequenceData,
        readOnly: previousState.readOnly,
        annotationVisibility: previousState.annotationVisibility,
        height,
      });
    }
  }

  // Reference = whatever tab is currently active; Query = typed into the modal above.
  private handleQuerySubmitted(queryName: string, querySeq: string): void {
    const activeTab = this.currentActiveTab;
    if (!activeTab || !activeTab.editor) {
      new Notice("OVE: no active tab with a sequence loaded");
      return;
    }
    if (!this.alignment) {
      new Notice("OVE: alignment viewer failed to initialize");
      return;
    }
    if (!querySeq) {
      new Notice("OVE: query sequence must be non-empty A/T/G/C");
      return;
    }

    const state = activeTab.editor.getState();
    const refSeqRaw = state?.sequenceData?.["sequence"] as string | undefined;
    const refName = (state?.sequenceData?.["name"] as string | undefined) || activeTab.name;
    if (!refSeqRaw) {
      new Notice("OVE: active tab has no sequence loaded yet");
      return;
    }

    // GenBank files commonly store the sequence with mixed case (lowercase backbone,
    // uppercase CDS regions); the query above is already forced to uppercase, so the
    // reference must be too, or every lowercase reference position compares as a
    // mismatch even on an exact copy-paste.
    const refSeq = refSeqRaw.toUpperCase();

    // Try both strands -- a fragment copied off the reverse strand of the reference
    // will never align cleanly forward-only, and looks like a messy, gap-riddled false
    // match instead of an outright failure, which is misleading.
    const revCompSeq = reverseComplement(querySeq);
    const forward = smithWaterman(refSeq, querySeq);
    const reverse = smithWaterman(refSeq, revCompSeq);
    const isReverse = reverse.score > forward.score;
    const best = isReverse ? reverse : forward;
    const queryForDisplay = isReverse ? revCompSeq : querySeq;
    const { alignedA, alignedB, score, aStart, aEnd, bStart, bEnd } = best;

    if (score === 0) {
      new Notice(`OVE: no local match found between "${refName}" and "${queryName}" (tried both strands)`);
      return;
    }

    const displayName = queryName + (isReverse ? " (revcomp)" : "");
    // Only the matched CORE (with internal gaps) + matchStart/matchEnd is needed --
    // the library reconstructs full-length tracks from these, padding with each
    // sequence's own unmatched flanks and with "-" outside the matched region.
    const pairwiseAlignments = [
      [
        {
          sequenceData: { sequence: refSeq, name: refName, features: [] },
          alignmentData: { sequence: alignedA, name: refName, matchStart: aStart, matchEnd: aEnd },
        },
        {
          sequenceData: { sequence: queryForDisplay, name: displayName, features: [] },
          alignmentData: { sequence: alignedB, name: displayName, matchStart: bStart, matchEnd: bEnd },
        },
      ],
    ];

    try {
      this.alignment.updateAlignment({ id: this.alignmentId, pairwiseAlignments });
      new Notice(`OVE: aligned "${refName}" vs "${queryName}" (score=${score}, ${isReverse ? "reverse" : "forward"} strand)`);
      if (!this.alignmentVisible) {
        this.alignmentVisible = true;
        this.alignmentViewEl.style.display = "";
      }
    } catch (e) {
      console.error("OVE: alignment update failed", e);
      new Notice("OVE: alignment update failed: " + (e as Error).message);
    }
  }
}

class OveSettingTab extends PluginSettingTab {
  plugin: OvePlugin;

  constructor(app: App, plugin: OvePlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    containerEl.createEl("h2", { text: "OpenVectorEditor Settings" });

    new Setting(containerEl)
      .setName("Default view type")
      .setDesc("Initial panel layout when opening a sequence file.")
      .addDropdown((drop) =>
        drop
          .addOption("sequence", "Sequence only")
          .addOption("circular", "Circular map only")
          .addOption("split", "Split (circular + sequence)")
          .setValue(this.plugin.settings.viewType)
          .onChange(async (value) => {
            this.plugin.settings.viewType = value as OveSettings["viewType"];
            await this.plugin.saveSettings();
          })
      );

    containerEl.createEl("h3", { text: "Default view options" });
    containerEl.createEl("p", {
      text: "Which editor toggles start ON when a file or Multi View tab is opened.",
      cls: "setting-item-description",
    });

    const toggleSetting = (key: keyof OveDefaultViewOptions, name: string, desc: string) => {
      new Setting(containerEl)
        .setName(name)
        .setDesc(desc)
        .addToggle((toggle) =>
          toggle.setValue(this.plugin.settings.defaultViewOptions[key]).onChange(async (value) => {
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
}

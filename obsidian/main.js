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
var DEFAULT_SETTINGS = {
  viewType: "sequence"
};
var OvePlugin = class extends import_obsidian.Plugin {
  async onload() {
    await this.loadSettings();
    this.registerView(VIEW_TYPE_OVE, (leaf) => new OveView(leaf, this));
    this.registerExtensions(["dna", "gb", "gbk", "fasta", "fa"], VIEW_TYPE_OVE);
    this.addSettingTab(new OveSettingTab(this.app, this));
  }
  async onunload() {
    this.app.workspace.detachLeavesOfType(VIEW_TYPE_OVE);
  }
  async loadSettings() {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
  }
  async saveSettings() {
    await this.saveData(this.settings);
  }
};
var OveView = class extends import_obsidian.FileView {
  constructor(leaf, plugin) {
    super(leaf);
    this.editor = null;
    this.scriptLoadPromise = null;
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
    return ["dna", "gb", "gbk", "fasta", "fa"].includes(extension.toLowerCase());
  }
  async onLoadFile(file) {
    this.contentEl.empty();
    this.editor = null;
    this.snapgeneRawBlocks = null;
    try {
      await this.ensureScriptsLoaded();
    } catch (e) {
      console.error("OVE: failed to load scripts", e);
      new import_obsidian.Notice("OVE: Failed to load editor scripts \u2014 check the console");
      this.contentEl.createEl("p", { text: "Failed to load editor scripts: " + e.message });
      return;
    }
    await this.injectStyles();
    const sequenceData = await this.parseFile(file);
    if (!sequenceData) {
      new import_obsidian.Notice("OVE: Failed to parse file");
      this.contentEl.createEl("p", { text: "Failed to parse file: " + file.name });
      return;
    }
    this.renderEditor(sequenceData, file.extension.toLowerCase());
  }
  onUnloadFile(_file) {
    this.contentEl.empty();
    this.contentEl.style.cssText = "";
    this.editor = null;
    this.snapgeneRawBlocks = null;
    document.getElementById("ove-stylesheet")?.remove();
  }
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
    return adapter.read((0, import_obsidian.normalizePath)(this.plugin.manifest.dir + "/assets/" + filename));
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
  async parseFile(file) {
    const ext = file.extension.toLowerCase();
    try {
      if (ext === "gb" || ext === "gbk") {
        const text = await this.app.vault.read(file);
        const result = window.bioParsers.genbankToJson(text);
        return result[0]?.parsedSequence ?? null;
      } else if (ext === "fasta" || ext === "fa") {
        const text = await this.app.vault.read(file);
        const result = window.bioParsers.fastaToJson(text);
        return result[0]?.parsedSequence ?? null;
      } else if (ext === "dna") {
        const buffer = await this.app.vault.readBinary(file);
        const result = await window.bioParsers.snapgeneToJson(
          new Uint8Array(buffer),
          { fileName: file.basename }
        );
        const parsed = result[0]?.parsedSequence ?? null;
        if (parsed) {
          this.snapgeneRawBlocks = parsed._snapgeneRawBlocks ?? null;
          delete parsed._snapgeneRawBlocks;
        }
        return parsed;
      }
    } catch (e) {
      console.error("OVE: parse error", e);
    }
    return null;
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
    container.style.cssText = "flex:1;min-height:0;overflow:hidden;background-color:white;";
    this.editor = window.createVectorEditor(container, {
      withPreviewMode: false,
      editorName: "ove-obsidian-editor",
      showMenuBar: true
    });
    this.editor.updateEditor({
      sequenceData,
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
  }
};

import { App, FileSystemAdapter, FileView, Notice, Plugin, PluginSettingTab, Setting, TFile, WorkspaceLeaf, normalizePath } from "obsidian";

const VIEW_TYPE_OVE = "ove-dna-view";

interface OveSettings {
  viewType: "sequence" | "circular" | "split";
}

const DEFAULT_SETTINGS: OveSettings = {
  viewType: "sequence",
};

// Globals injected by bioparser2.umd.js and index.umd.js
declare global {
  interface Window {
    createVectorEditor: (node: HTMLElement | string, options: object) => OveEditor;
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
  getState: () => { sequenceData: Record<string, unknown> };
}

export default class OvePlugin extends Plugin {
  settings: OveSettings;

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
}

class OveView extends FileView {
  plugin: OvePlugin;
  private editor: OveEditor | null = null;
  private scriptLoadPromise: Promise<void> | null = null;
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
    return ["dna", "gb", "gbk", "fasta", "fa"].includes(extension.toLowerCase());
  }

  async onLoadFile(file: TFile): Promise<void> {
    this.contentEl.empty();
    this.editor = null;
    this.snapgeneRawBlocks = null;

    try {
      await this.ensureScriptsLoaded();
    } catch (e) {
      console.error("OVE: failed to load scripts", e);
      new Notice("OVE: Failed to load editor scripts — check the console");
      this.contentEl.createEl("p", { text: "Failed to load editor scripts: " + (e as Error).message });
      return;
    }

    await this.injectStyles();

    const sequenceData = await this.parseFile(file);
    if (!sequenceData) {
      new Notice("OVE: Failed to parse file");
      this.contentEl.createEl("p", { text: "Failed to parse file: " + file.name });
      return;
    }

    this.renderEditor(sequenceData, file.extension.toLowerCase());
  }

  onUnloadFile(_file: TFile): void {
    this.contentEl.empty();
    this.contentEl.style.cssText = "";
    this.editor = null;
    this.snapgeneRawBlocks = null;
    document.getElementById("ove-stylesheet")?.remove();
  }

  private async ensureScriptsLoaded(): Promise<void> {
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
    return adapter.read(normalizePath(this.plugin.manifest.dir + "/assets/" + filename));
  }

  private async injectStyles(): Promise<void> {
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

  private async parseFile(file: TFile): Promise<Record<string, unknown> | null> {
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
          this.snapgeneRawBlocks = parsed._snapgeneRawBlocks as Record<number, Uint8Array> ?? null;
          delete parsed._snapgeneRawBlocks;
        }
        return parsed;
      }
    } catch (e) {
      console.error("OVE: parse error", e);
    }
    return null;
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
    container.style.cssText = "flex:1;min-height:0;overflow:hidden;background-color:white;";

    this.editor = window.createVectorEditor(container, {
      withPreviewMode: false,
      editorName: "ove-obsidian-editor",
      showMenuBar: true,
    });

    this.editor.updateEditor({
      sequenceData,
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
  }
}

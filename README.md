# openvectoreditor in obsidian

Generate [openvectoreditor](https://github.com/TeselaGen/tg-oss/tree/master/packages/ove) view when open dna format in obsidian.

refer to ove (https://github.com/TeselaGen/tg-oss/tree/master/packages/ove)

Immigrated by [ove-vscode](https://github.com/sanekun/ove-vscode) with Claude.

<!-- ![ove-obsidian](assets/ove-obsidian.png) -->

## Installation

Copy `main.js`, `styles.css`, and `manifest.json` to your vault plugin folder:

```
<vault>/.obsidian/plugins/ove-obsidian/
```

Enable **OVE Obsidian** in Settings → Community plugins.

## Features

- Support `.dna`, `.fa`, `.fasta`, `.gb`, `.gbk` format
- Select DNA file → automatically opens in OpenVectorEditor
- Save file with custom button (not support `.dna`)
- Configurable default view type: `sequence`, `circular`, or `split`

## Known Issues

- `.dna` (SnapGene) files are read-only — binary format cannot be saved back

## Release Notes

refer to [Changelog](CHANGELOG.md)

### 1.2.0

- Port from ove-vscode to Obsidian plugin
- Lazy load UMD scripts on first file open
- Add settings tab for default view type

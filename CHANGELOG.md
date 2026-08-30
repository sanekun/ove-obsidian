## 1.3.1

- **Fix: dark theme leaking into the OVE canvas** — OVE assumes a light background and doesn't set its own text color everywhere, so Obsidian's dark-theme text color was cascading down into the OVE-mounted subtree (both the single-file view and Multi View) and becoming unreadable against OVE's own white background. Text color is now pinned on the OVE-owned containers regardless of the active Obsidian theme.
- **New setting: Default view options** — choose which editor toggles (Read Only, Show Cut Sites, Show Features, Show Primers, Show Parts) start ON when a file or Multi View tab opens. Default: Read Only, Show Features. Also fixes OVE's own hardcoded default (the editor previously always started in Read Only mode, since OVE's `readOnly` redux state defaults to `true` internally regardless of `withPreviewMode`).
- **Multi View: tab close button** — each tab now has an "×" to close it; closing the active tab switches to a neighboring one. (Internally, tab tracking moved from index-based to tab-object-based so closing a tab can't desync the remaining tabs' identities.)
- **Multi View: "+" split into two actions** — "+" now creates a blank, immediately-editable tab (paste a sequence directly in); "Open File..." is the original file-picker flow.
- **Multi View: toolbar reorganized** — "Add Query Sequence"/"Hide Alignment Viewer" moved up into the tab bar row (shortened to "Add Query"/"Alignment"), separated from the tab-adding actions by a divider, instead of sitting on their own row below.
- **Multi View: tabs have their own visual style** — bordered, distinct background, with an accent-colored underline + bold label on whichever tab is active.

## 1.3.0

- Add "Open OVE Multi View" command: a separate view for holding several sequences open at once as internal tabs, each with its own independent, state-preserving editor instance (switching tabs doesn't reset in-progress work)
- Add a local (Smith-Waterman) pairwise alignment panel inside the Multi View — pick a query sequence, align it against whichever tab is currently active (checks both strands, case-insensitive), and view the result in an alignment viewer
- Add a "+" button in the Multi View to pick any vault `.dna`/`.gb`/`.gbk`/`.fasta`/`.fa` file as a new tab
- The existing single-file "open with OVE" behavior (`OveView`) is unchanged — this is purely additive, reachable only via the new command

## 1.2.1

- Fix OVE CSS bleeding into Obsidian global styles by wrapping injected stylesheet in `@layer ove`

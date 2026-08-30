## 1.3.0

- Add "Open OVE Multi View" command: a separate view for holding several sequences open at once as internal tabs, each with its own independent, state-preserving editor instance (switching tabs doesn't reset in-progress work)
- Add a local (Smith-Waterman) pairwise alignment panel inside the Multi View — pick a query sequence, align it against whichever tab is currently active (checks both strands, case-insensitive), and view the result in an alignment viewer
- Add a "+" button in the Multi View to pick any vault `.dna`/`.gb`/`.gbk`/`.fasta`/`.fa` file as a new tab
- The existing single-file "open with OVE" behavior (`OveView`) is unchanged — this is purely additive, reachable only via the new command

## 1.2.1

- Fix OVE CSS bleeding into Obsidian global styles by wrapping injected stylesheet in `@layer ove`

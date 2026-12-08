# Nucleas adaptations

The source revision is recorded in UPSTREAM.json. The Nucleas host is maintained separately in public/three-d.

- Viewer retains its ResizeObserver for lifecycle cleanup.
- Replacing a model disposes its geometries, original materials/textures, skeleton helper and mixer cache.
- Optional `preserveTransform` avoids upstream normalization changing saved asset scale and placement on each reopen.
- The host stops the upstream continuous animation loop, renders idle interactions on demand, caps visible playback at 30fps and suspends hidden windows.
- Nucleas accepts bounded, self-contained GLB imports only. Upstream local servers, shell hooks, engine installers and arbitrary command forwarding are not imported.

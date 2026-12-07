# Simulator catalogue

The active inventory (`web-kin.json`, `phone-kin.json`, `web-t3.json`, `aliases.json`) is derived from source on demand and cached by input content hash under `node_modules/.cache/kin-sim/catalogue/` (gitignored). Nothing generated is committed.

```sh
node scripts/kin-sim/catalogue/generate.ts          # force-rebuild the local cache
node scripts/kin-sim/catalogue/generate.ts --stats  # read-only census without writing
vp test run scripts/kin-sim/catalogue/*.test.ts
```

Use `readCatalogue()` and `readAliases()` rather than reading cache files directly: they ensure the cache matches the current source inputs and preserve metadata. A desktop build can also show web-rendered entries; the `surface` identifies the renderer, not the build. Product categories and build counts can overlap. Neither a source anchor nor a role grant is evidence of a capture, a working scenario, or access to a particular record.

The gallery uses the active inventory by default; pass `--catalogue <run dir>/catalogue` to use a historical run's inventory instead.

Use `resolveCover` for a single legacy claim and `canonicalCovers` when counting. `aliases.json` distinguishes equivalent IDs from removed ones. An exclusion is an explained resolution, never credit for an adjacent screen. Keep that distinction when reporting recipe, witness or capture status. The report can be built without a live instance.

Web candidate discovery preserves the original scanner's ID order. It is not the oracle: source selection, conditional rendering, failure forwarding and equivalence filtering run before admitting an entry. Causal RPC attribution walks the selected expression and its bindings; unresolved indirection is not grounds to cite a method just because it appears elsewhere in the file. Add reviewed boundary cases in `boundaries.ts` or annotate the relevant screen input rather than expanding a whole failure or cardinality matrix mechanically.

# Simulator catalogue

Generate the current inventory from the checkout, then check that the committed output is current:

```sh
node scripts/kin-sim/catalogue/generate.ts
vp fmt scripts/kin-sim/catalogue
node scripts/kin-sim/catalogue/generate.ts --check
vp test run scripts/kin-sim/catalogue/*.test.ts
```

Use `generate.ts --stats` for a read-only census, or `--check --stats` to also verify the tracked files.

The active files are `web-kin.json` (including the native desktop shell), `phone-kin.json` and `web-t3.json`. Use `readCatalogue()` rather than importing the arrays: it selects the active inventory and preserves metadata. A desktop build can also show web-rendered entries; the `surface` identifies the renderer, not the build. Product categories and build counts can overlap. Neither a source anchor nor a role grant is evidence of a capture, a working scenario, or access to a particular record.

`web.json` and `phone.json` are the frozen compatibility inputs for original scenario definitions and old runs. Do not add states to them. Check in the new inventory and its generator together. Do not use the old files as the denominator. The gallery uses the active inventory by default; pass `--catalogue <run dir>/catalogue` to use a historical run's inventory instead.

Use `resolveCover` for a single legacy claim and `canonicalCovers` when counting. `aliases.json` distinguishes equivalent IDs from removed ones. An exclusion is an explained resolution, never credit for an adjacent screen. Keep that distinction when reporting recipe, witness or capture status. The report can be built without a live instance.

Web candidate discovery preserves the original scanner's ID order. It is not the oracle: source selection, conditional rendering, failure forwarding and equivalence filtering run before admitting an entry. Causal RPC attribution walks the selected expression and its bindings; unresolved indirection is not grounds to cite a method just because it appears elsewhere in the file. Add reviewed boundary cases in `boundaries.ts` or annotate the relevant screen input rather than expanding a whole failure or cardinality matrix mechanically.

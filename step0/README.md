# Step 0

The smallest module that shows Blood can live in an AudioWorklet. Built with Blood 0.0.28.

```sh
(cd blood && blood build step0.root --target wasm32-unknown-unknown --emit cdylib --lto full -o ../step0.wasm)
node check-node.mjs      # exports, imports, shared memory, what an allocation budget does
node check-worklet.mjs   # the same module inside AudioWorkletGlobalScope (needs Playwright)
```

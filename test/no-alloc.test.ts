import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import wabtInit from "wabt";

// Blood does not track allocation in its types: a function that allocates looks the same to a caller and
// passes `blood check`. So this reads the built module instead and follows every call the audio thread can make.
const wabt = await wabtInit();
// A copy, because wabt reads the whole memory behind a Node buffer, which can be larger than the file.
const bytes = new Uint8Array(readFileSync(new URL("../src/analyser.wasm", import.meta.url)));
const text = wabt.readWasm(bytes, { readDebugNames: false }).toText({ foldExprs: false, inlineExport: false });

const bodies = new Map<number, string>();
for (const f of text.split(/\n(?=  \(func )/).slice(1)) bodies.set(Number(/\(func \(;(\d+);\)/.exec(f)![1]), f.split(/\n  \((?!func)/)[0]!);
/** Every function an indirect call could land on. */
const table = [...text.matchAll(/^  \(elem [^\n]*? func ([\d ]+)\)/gm)].flatMap((m) => m[1]!.trim().split(" ").map(Number));
const exported = (name: string) => Number(new RegExp(`\\(export "${name}" \\(func (\\d+)\\)`).exec(text)![1]);

function reachable(from: number): Set<number> {
  const seen = new Set<number>(), todo = [from];
  while (todo.length) {
    const f = todo.pop()!;
    if (seen.has(f)) continue;
    seen.add(f);
    for (const [, callee] of bodies.get(f)!.matchAll(/^\s+(?:return_)?call (\d+)/gm)) todo.push(Number(callee));
    if (/^\s+(?:return_)?call_indirect/m.test(bodies.get(f)!)) todo.push(...table);
  }
  return seen;
}

test("the module needs nothing from its host", () => {
  assert.deepEqual(WebAssembly.Module.imports(new WebAssembly.Module(bytes)), []);
});

for (const start of ["an_process", "an_choir"]) {
  test(`nothing \`${start}\` can call allocates or grows memory`, () => {
    const reach = reachable(exported(start));
    for (const name of ["blood_alloc", "blood_free"]) assert.ok(!reach.has(exported(name)), `${name} is reachable`);
    for (const f of reach) assert.doesNotMatch(bodies.get(f)!, /memory\.grow|call_ref/, `function ${f}`);
  });
}

test("the walk does find the allocator where it is used", () => {
  const reach = reachable(exported("blood_alloc"));
  assert.ok([...reach].some((f) => bodies.get(f)!.includes("memory.grow")), "blood_alloc should reach memory.grow");
});

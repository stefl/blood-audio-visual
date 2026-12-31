import {createServer} from "node:http";import {readFileSync} from "node:fs";
import {createRequire} from "node:module";const {chromium}=createRequire(import.meta.url)("playwright");
const f={"/":["page/index.html","text/html"],"/worklet.js":["page/worklet.js","text/javascript"],"/step0.wasm":["step0.wasm","application/wasm"]};
const srv=createServer((q,r)=>{const x=f[q.url.split("?")[0]];if(!x){r.writeHead(404);return r.end()}
 const h={"content-type":x[1]};if(srv.iso){h["cross-origin-opener-policy"]="same-origin";h["cross-origin-embedder-policy"]="require-corp"}
 r.writeHead(200,h);r.end(readFileSync(new URL(x[0],import.meta.url)))}).listen(8123);
const b=await chromium.launch({args:["--autoplay-policy=no-user-gesture-required"]});
console.log("chromium",b.version());
for(const iso of [true,false]){srv.iso=iso;const p=await(await b.newContext()).newPage();p.on("console",m=>console.log(m.text()));
 await p.goto("http://localhost:8123/?"+iso);
 console.log("isolated headers",iso,JSON.stringify(await p.evaluate(async()=>{
  const module=await WebAssembly.compileStreaming(fetch("/step0.wasm"));const ac=new AudioContext();
  await ac.audioWorklet.addModule("/worklet.js");const sab=self.crossOriginIsolated?new SharedArrayBuffer(16):null;
  const n=new AudioWorkletNode(ac,"s0",{processorOptions:{module,sab}});const out=[];
  const osc=ac.createOscillator();osc.connect(n).connect(ac.destination);osc.start();
  await Promise.race([new Promise((r,j)=>{n.onprocessorerror=()=>j(new Error("processorerror"));n.port.onmessage=e=>{out.push(e.data);if(e.data.done)r()}}),new Promise((_,j)=>setTimeout(()=>j(new Error("timeout "+JSON.stringify(out)+ac.state)),8000))]);
  await ac.resume();out.push({gpu:!!navigator.gpu,sampleRate:ac.sampleRate,sabValue:sab&&new Float32Array(sab)[0]});await ac.close();return out}),null,1))}
await b.close();srv.close();

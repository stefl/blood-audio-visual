import {readFileSync} from "node:fs";
const m=new WebAssembly.Module(readFileSync(new URL("step0.wasm",import.meta.url)));
console.log("imports",WebAssembly.Module.imports(m),"exports",WebAssembly.Module.exports(m).map(e=>e.name+":"+e.kind).join(" "));
for(const f of ["s0_process","s0_process_allocating","s0_guarded","s0_guarded_allocating"]){
 const e=new WebAssembly.Instance(m,{}).exports,n=128,p=e.blood_alloc(n*4,16)>>>0,s=e.blood_alloc((n+1)*4,16)>>>0;
 new Float32Array(e.memory.buffer,s,n+1).fill(0);new Float32Array(e.memory.buffer,p,n).fill(1);
 let r; try{for(let i=0;i<20000;i++)r=e[f](p,n,s,n+1)}catch(x){r=String(x)}
 let msg="";try{const q=e.__blood_last_trap_ptr()>>>0;msg=q?Buffer.from(new Uint8Array(e.memory.buffer,q,80)).toString("latin1").replace(/[^ -~]+/g,"|"):""}catch(x){msg=String(x)}
 console.log(f,r,"mem",e.memory.buffer.byteLength,"state",new Float32Array(e.memory.buffer,s,3).join(),"trap:",msg);
}

class S0 extends AudioWorkletProcessor{
 constructor(o){super();
  const mod=o.processorOptions.module;
  const e=this.e=new WebAssembly.Instance(mod,{}).exports;
  this.n=0;this.blocks=0;this.sizes=new Set();this.sab=o.processorOptions.sab&&new Float32Array(o.processorOptions.sab);
  this.grow0=e.memory.buffer.byteLength;
  this.port.postMessage({ctor:true,isModule:mod instanceof WebAssembly.Module,imports:WebAssembly.Module.imports(mod).length,
   performance:typeof performance,perfNow:typeof performance!=="undefined"&&typeof performance.now,dateNow:typeof Date.now,isolated:globalThis.crossOriginIsolated,sabType:typeof SharedArrayBuffer});
 }
 process(ins,outs){const x=ins[0][0];if(!x)return true;const n=x.length;this.sizes.add(n);
  if(n!==this.n){this.n=n;this.p=this.e.blood_alloc(n*4,16)>>>0;this.s=this.e.blood_alloc((n+1)*4,16)>>>0;
   this.vi=new Float32Array(this.e.memory.buffer,this.p,n);this.vs=new Float32Array(this.e.memory.buffer,this.s,n+1);this.vs.fill(0);}
  this.vi.set(x);const r=this.e.s0_process(this.p,n,this.s,n+1);
  let q=0;for(let i=0;i<n;i++)q+=x[i]*x[i];q=Math.sqrt(q/n);
  this.maxErr=Math.max(this.maxErr||0,Math.abs(q-r));
  if(this.sab)this.sab[0]=r;
  for(let c=0;c<outs[0].length;c++)outs[0][c].set(ins[0][c]||x);
  if(++this.blocks===400)this.port.postMessage({done:true,rms:r,jsRms:q,maxErr:this.maxErr,sizes:[...this.sizes],mem0:this.grow0,mem1:this.e.memory.buffer.byteLength});
  return true}
}
registerProcessor("s0",S0);

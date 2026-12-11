// The owner's Master EQ artifact (attachment of 2026-12-10, daw-artifacts-source.zip,
// master-eq.html, SHA-256 ac93a010fa61bb36e279a8ff102f981376ed04a77fc311510d2a99a506a7d311, the
// same file as reference/demos/master-eq.html): its FFT (lines 328–336, inside its `DSP`) and its
// EQ engine (`EQDSP`, lines 497–604: the analysis, the band curves, the dynamics and the
// zero-phase render), then its `cleanNode` (line 739), kept only to prove that the Master EQ
// makes what the artifact makes (meq-parity.test.ts). Those lines are copied unchanged below
// this header; `TAU` and `D` stand in for the rest of its `DSP` (the PAN+ engine), and
// `artifactPrep` for its `prepNodes` (lines 742–745), which reads the page's state. Nothing here
// runs in the app.
/* eslint-disable */
const TAU = Math.PI * 2;
// ---------- FFT (radix 2, Float32 storage) ----------
const twc={};
function tw(n){let t=twc[n];if(t)return t;const h=n>>1,c=new Float32Array(h),s=new Float32Array(h);for(let i=0;i<h;i++){const a=-TAU*i/n;c[i]=Math.cos(a);s[i]=Math.sin(a)}return twc[n]=[c,s]}
function fft(re,im,inv){const n=re.length;
 for(let i=1,j=0;i<n;i++){let bit=n>>1;for(;j&bit;bit>>=1)j^=bit;j^=bit;if(i<j){let t=re[i];re[i]=re[j];re[j]=t;t=im[i];im[i]=im[j];im[j]=t}}
 const[c,s]=tw(n);
 for(let len=2;len<=n;len<<=1){const half=len>>1,step=n/len;
  for(let i=0;i<n;i+=len){for(let k=0,ti=0;k<half;k++,ti+=step){const wr=c[ti],wi=inv?-s[ti]:s[ti],a=i+k,b=a+half,xr=re[b]*wr-im[b]*wi,xi=re[b]*wi+im[b]*wr;re[b]=re[a]-xr;im[b]=im[a]-xi;re[a]+=xr;im[a]+=xi}}}
 if(inv){const f=1/n;for(let i=0;i<n;i++){re[i]*=f;im[i]*=f}}}
const D = { fft };
// EQ engine for the Master EQ demo. Evaluated on the main thread and, through toString(), inside workers.
// Analysis: 1/6-octave band levels (density per bin) per frame, for Mid and Side. Rendering: linear-phase, zero-phase STFT filtering
// of the whole loop (circular indexing, so the loop wraps seamlessly), with per-frame gains for dynamic nodes.
function EQDSP(D){
"use strict";
const FS=48000,TAU=Math.PI*2,SQ=Math.SQRT1_2,LOG24K=Math.log(24000);
const clamp=(v,a,b)=>v<a?a:v>b?b:v;
const ss=t=>{t=clamp(t,0,1);return t*t*(3-2*t)};
const hann=n=>{const w=new Float32Array(n);for(let i=0;i<n;i++)w[i]=.5-.5*Math.cos(TAU*i/n);return w};

// ---------- analysis bands: 1/6 octave, 25 Hz .. 18.1 kHz centres (58 bands) ----------
const NW=16384,HOP=4800,NB=58,FLOOR=-140;
const FC=new Float64Array(NB),KA=new Int32Array(NB),KB=new Int32Array(NB);
{const df=FS/NW;for(let j=0;j<NB;j++){FC[j]=25*Math.pow(2,j/6);const lo=FC[j]*Math.pow(2,-1/12),hi=FC[j]*Math.pow(2,1/12);let a=Math.ceil(lo/df),b=Math.ceil(hi/df);if(b-a<4){a=Math.round(FC[j]/df-2);b=a+4}KA[j]=a;KB[j]=b}}
const bandOf=f=>clamp(Math.round(6*Math.log2(f/25)),0,NB-1);
const WA=hann(NW);let SW2=0;for(let i=0;i<NW;i++)SW2+=WA[i]*WA[i];

// L, R: loop (circ) or a longer track; R null for mono. Level = 10 log10( mean over the band's bins of |X|^2 / sum(w^2) ), M = (L+R)/sqrt2, S = (L-R)/sqrt2.
// White noise of variance v reads 10 log10 v in every band. Returns {nF,nB,m,s,hop}; s is null for mono.
function analyse(L,R,o){o=o||{};const N=L.length,circ=!!o.circ;let hop=o.hop||HOP,nF,c0;
 if(circ){nF=Math.floor(N/hop);c0=0}else{if(N<NW)throw new Error('too short to analyse');if(o.maxFrames)hop=Math.max(hop,Math.ceil((N-NW)/(o.maxFrames-1)));nF=Math.floor((N-NW)/hop)+1;c0=NW/2}
 const m=new Float32Array(nF*NB),s=R?new Float32Array(nF*NB):null,re=new Float32Array(NW),im=new Float32Array(NW),inv=1/SW2;
 for(let j=0;j<nF;j++){const i0=c0+j*hop-NW/2;
  for(let n=0;n<NW;n++){let ix=i0+n;if(ix<0)ix+=N;else if(ix>=N)ix-=N;const w=WA[n];if(R){re[n]=(L[ix]+R[ix])*SQ*w;im[n]=(L[ix]-R[ix])*SQ*w}else{re[n]=L[ix]*w;im[n]=0}}
  D.fft(re,im,false);
  for(let b=0;b<NB;b++){let pm=0,ps=0;for(let k=KA[b];k<KB[b];k++){const k2=NW-k,a=re[k]+re[k2],c=im[k]-im[k2];pm+=a*a+c*c;if(R){const d=re[k]-re[k2],e=im[k]+im[k2];ps+=d*d+e*e}}
   const nb=(KB[b]-KA[b])*4;m[j*NB+b]=10*Math.log10(pm/nb*inv+1e-14);if(R)s[j*NB+b]=10*Math.log10(ps/nb*inv+1e-14)}}
 return{nF,nB:NB,m,s,hop}}

// ---------- EQ node model ----------
// node: {type:'bell'|'ls'|'hs'|'lc'|'hc', f, g, q, slope (12|24|48 for cuts), p:'b'|'m'|'s', on, dyn, mode:'louder'|'quieter', thr, range}
// Analog-prototype magnitudes (RBJ shelves and bell, Butterworth cuts), in dB. The render is zero-phase, so these are the exact magnitude targets.
function nodeDb(n,f,g){const x=f/n.f;
 switch(n.type){
  case'bell':{const A=Math.pow(10,g/40),u=1-x*x,a=x*A/n.q,b=x/(A*n.q);return 10*Math.log10((u*u+a*a)/(u*u+b*b))}
  case'ls':{const A=Math.pow(10,g/40),r=Math.sqrt(A)/n.q,x2=x*x,nr=A-x2,ni=r*x,dr=1-A*x2;return 20*Math.log10(A)+10*Math.log10((nr*nr+ni*ni)/(dr*dr+ni*ni))}
  case'hs':{const A=Math.pow(10,g/40),r=Math.sqrt(A)/n.q,x2=x*x,nr=1-A*x2,ni=r*x,dr=A-x2;return 20*Math.log10(A)+10*Math.log10((nr*nr+ni*ni)/(dr*dr+ni*ni))}
  case'lc':{if(x<=0)return-300;const o=(n.slope||24)/6;return-10*Math.log10(1+Math.pow(1/x,2*o))}
  case'hc':{const o=(n.slope||24)/6;return-10*Math.log10(1+Math.pow(x,2*o))}}
 return 0}
const isCut=n=>n.type==='lc'||n.type==='hc';
const GN=1536,GF=new Float64Array(GN);for(let i=0;i<GN;i++)GF[i]=Math.pow(24000,i/(GN-1));
// which nodes act on a path. mono = a single path; 'lr' processing has one shared path ('b' nodes only); 'ms' has Mid and Side paths
function pathNodes(nodes,path,proc,mono){const r=[];for(let j=0;j<nodes.length;j++){const n=nodes[j];if(n.on===false)continue;
 if(proc==='ms'||mono){if(n.p==='b'||n.p===path||(mono&&n.p==='m'))r.push(n)}else if(n.p==='b')r.push(n)}return r}
// sum of node curves (dB) on the log grid; gains[j] overrides node j's gain (dynamic nodes)
function curveOn(nodes,gains,out){out=out||new Float32Array(GN);out.fill(0);
 for(let j=0;j<nodes.length;j++){const n=nodes[j],g=gains?gains[j]:n.g;for(let i=0;i<GN;i++)out[i]+=nodeDb(n,GF[i],g)}return out}
const sampleGrid=(c,f)=>{const p=clamp(Math.log(Math.max(f,1))/LOG24K*(GN-1),0,GN-1.001),i=Math.floor(p);return c[i]*(1-(p-i))+c[i+1]*(p-i)};

// ---------- dynamic nodes: detector series and gain smoothing ----------
// level series (dB) of the band nearest f, power-averaged over the neighbouring bands
function detLevel(a,path,f){const arr=path==='s'&&a.s?a.s:a.m,b=bandOf(f),lo=Math.max(0,b-1),hi=Math.min(NB-1,b+1),o=new Float32Array(a.nF);
 for(let j=0;j<a.nF;j++){let p=0;for(let k=lo;k<=hi;k++)p+=Math.pow(10,arr[j*NB+k]/10);o[j]=10*Math.log10(p/(hi-lo+1)+1e-14)}return o}
// 0..1 activity per analysis frame: 6 dB knee around the threshold, quick release, a short look-ahead (the render is offline, so it can anticipate)
function dynSeries(lev,thr,mode,kf,kb){kf=kf==null?.5:kf;kb=kb==null?.6:kb;const n=lev.length,raw=new Float32Array(n),f=new Float32Array(n),d=new Float32Array(n);
 for(let i=0;i<n;i++){const t=ss((lev[i]-thr+3)/6);raw[i]=mode==='quieter'?1-t:t}
 let a=0;for(let p=0;p<2;p++)for(let i=0;i<n;i++){a=Math.max(raw[i],a*(1-kf));if(p===1)f[i]=a}
 a=0;for(let p=0;p<2;p++)for(let i=n-1;i>=0;i--){a=Math.max(raw[i],a*(1-kb));if(p===1)d[i]=Math.max(f[i],a)}
 return d}
// effective gain of a node at analysis frame j (fractional frames interpolate)
const effGain=(n,d,u)=>{if(!n.dyn||!d)return n.g;const nA=d.length,i0=Math.floor(u),fr=u-i0,a=d[((i0%nA)+nA)%nA],b=d[(((i0+1)%nA)+nA)%nA];return n.g+n.range*(a*(1-fr)+b*fr)};

// ---------- rendering ----------
const binMaps={};
function binMap(F){let m=binMaps[F];if(m)return m;const h=F/2,i0=new Int32Array(h+1),fr=new Float32Array(h+1);
 for(let k=0;k<=h;k++){const f=Math.max(k*FS/F,1),p=clamp(Math.log(f)/LOG24K*(GN-1),0,GN-1.001);i0[k]=Math.floor(p);fr[k]=p-i0[k]}return binMaps[F]=m={i0,fr}}
function toBins(dbGrid,F,amount,out){const bm=binMap(F),h=F/2;for(let k=0;k<=h;k++){const i=bm.i0[k],t=bm.fr[k];out[k]=Math.pow(10,amount*(dbGrid[i]*(1-t)+dbGrid[i+1]*t)/20)}return out}
const winCache={};
function render(m){const src=m.src,mono=!src.L,L=mono?src.x:src.L,R=mono?null:src.R,N=L.length,proc=m.proc,amount=m.amount==null?1:m.amount,nodes=m.nodes,draft=m.quality==='draft';
 const W=draft?2048:8192,F=draft?4096:16384,H=draft?1024:2048,off=(F-W)/2,norm=2*H/W,nR=Math.ceil(N/H),h2=F/2;
 const w=winCache[W]||(winCache[W]=hann(W)),nA=m.nAna,aHop=m.anaHop;
 const ms=proc==='ms'&&!mono,pm=pathNodes(nodes,'m',proc,mono),ps=ms?pathNodes(nodes,'s',proc,mono):null;
 const stat=(list)=>list.filter(n=>!(n.dyn&&n.dm&&!isCut(n))),dynl=(list)=>list.filter(n=>n.dyn&&n.dm&&!isCut(n));
 const bM=curveOn(stat(pm),null),dM=dynl(pm),bS=ms?curveOn(stat(ps),null):null,dS=ms?dynl(ps):[];
 const tmp=new Float32Array(GN),Hm=new Float32Array(h2+1),Hs=ms?new Float32Array(h2+1):null,hasDyn=dM.length+dS.length>0;
 const re=new Float32Array(F),im=new Float32Array(F);
 const oa=new Float32Array(N),ob=mono?null:new Float32Array(N);
 const upd=(base,dl,which,out,u)=>{tmp.set(base);for(const n of dl){const d=which==='s'?n.ds||n.dm:n.dm;const g=effGain(n,d,u);for(let i=0;i<GN;i++)tmp[i]+=nodeDb(n,GF[i],g)}toBins(tmp,F,amount,out)};
 if(!hasDyn){toBins(bM,F,amount,Hm);if(ms)toBins(bS,F,amount,Hs)}
 for(let r=0;r<nR;r++){const c=r*H,u=c/aHop;
  if(hasDyn){upd(bM,dM,'m',Hm,u);if(ms)upd(bS,dS,'s',Hs,u)}
  re.fill(0);im.fill(0);const i0=c-W/2;
  for(let n=0;n<W;n++){let ix=i0+n;if(ix<0)ix+=N;else if(ix>=N)ix-=N;const wv=w[n];
   if(mono){re[off+n]=L[ix]*wv}else if(ms){re[off+n]=(L[ix]+R[ix])*SQ*wv;im[off+n]=(L[ix]-R[ix])*SQ*wv}else{re[off+n]=L[ix]*wv;im[off+n]=R[ix]*wv}}
  D.fft(re,im,false);
  if(!ms){for(let k=0;k<F;k++){const g=Hm[k<=h2?k:F-k];re[k]*=g;im[k]*=g}}
  else{for(let k=0;k<=h2;k++){const k2=(F-k)&(F-1),A=(Hm[k]+Hs[k])/2,B=(Hm[k]-Hs[k])/2,a=re[k],b=im[k],c2=re[k2],d=im[k2];
    re[k]=A*a+B*c2;im[k]=A*b-B*d;if(k2!==k){re[k2]=A*c2+B*a;im[k2]=A*d-B*b}}}
  D.fft(re,im,true);const o0=c-F/2;
  for(let n=0;n<F;n++){let ix=o0+n;if(ix<0)ix+=N;else if(ix>=N)ix-=N;
   if(mono)oa[ix]+=re[n]*norm;else if(ms){const mm=re[n]*norm,sd=im[n]*norm;oa[ix]+=(mm+sd)*SQ;ob[ix]+=(mm-sd)*SQ}else{oa[ix]+=re[n]*norm;ob[ix]+=im[n]*norm}}}
 return mono?{x:oa}:{L:oa,R:ob}}

// ---------- analysis / reference jobs (worker side) ----------
const BINP={az:0,el:0,dist:1.2,spread:60,itd:1,ild:1,head:1,pinna:1,fb:1,colour:.4,room:.2,roomSize:.4,anchor:0,dcue:1,air:1,near:1,seed:11};
function excerpt(a,len){const n=a.length;if(n<=len)return a;const s=Math.floor((n-len)/2);return a.slice(s,s+len)}
// m.src: {x} mono | {L,R}; m.fmt: 'mono' | 'stereo' | 'bin'; m.loop: true for the loop itself (circular analysis)
function anaJob(m){const s=m.src,mono=!s.L,circ=!!m.loop;let L=mono?s.x:s.L,R=mono?null:s.R;const o={circ,maxFrames:m.maxFrames};
 if(m.fmt==='mono'){if(R){const x=new Float32Array(L.length);for(let i=0;i<x.length;i++)x[i]=(L[i]+R[i])/2;L=x;R=null}return analyse(L,R,o)}
 if(m.fmt==='stereo')return analyse(L,R,o);
 // binaural: render a (<=20 s) excerpt through the HRTF set, then analyse the ears
 if(!circ){const len=Math.min(L.length,20*FS);L=excerpt(L,len);if(R)R=excerpt(R,len)}
 const p=Object.assign({},BINP,m.p||{});if(!R)p.spread=0;
 const out=D.genBinaural({fs:FS,p,src:R?{L,R}:{x:L},set:'kemar',setData:m.setData});
 return analyse(out.L,out.R,{circ:true,hop:HOP})}
function job(m){switch(m.kind){case'eq':return render(m);case'ana':return anaJob(m)}throw new Error('unknown job '+m.kind)}
return{FS,NB,NW,HOP,FC,KA,KB,GN,GF,bandOf,analyse,nodeDb,isCut,pathNodes,curveOn,sampleGrid,detLevel,dynSeries,effGain,render,anaJob,job,BINP,FLOOR}}

// The artifact's line 621 makes its engine as `E`, which cleanNode reads.
const E = EQDSP(D);

const cleanNode=n=>({type:n.type,f:n.f,g:n.g,q:n.q,slope:n.slope,p:n.p,on:n.on,dyn:!!(n.dyn&&!E.isCut(n)),mode:n.mode,thr:n.thr,range:n.range});

/** The artifact's `prepNodes` for one format: each node's render-ready copy, a dynamic one with
 *  its detector series on the path it acts on (`dm`, and in Mid/Side `ds` for Side). */
export function artifactPrep(nodes, ana, proc, mono) {
  const ms = !mono && proc === "ms";
  return nodes.map((n) => {
    const c = cleanNode(n);
    if (c.dyn && ana) {
      c.dm = E.dynSeries(E.detLevel(ana, (ms && c.p === "s") ? "s" : "m", c.f), c.thr, c.mode);
      c.ds = ms && (c.p === "b" || c.p === "s") ? E.dynSeries(E.detLevel(ana, "s", c.f), c.thr, c.mode) : c.dm;
    }
    return c;
  });
}

export const artifactEq = E;

/** The artifact's `afterOf` (its lines 747–757) for one format, its globals as arguments: the
 *  levels after the EQ from the analysis `o` and the render-ready nodes (`artifactPrep`'s). */
export function artifactAfter(o, nodes, proc, amount, mono) {
  const NB = E.NB, ms = !mono && proc === "ms", pm = E.pathNodes(nodes, 'm', proc, mono), ps = ms ? E.pathNodes(nodes, 's', proc, mono) : pm;
  const gmat=(list,which)=>{const g=new Float32Array(o.nF*NB),st=new Float32Array(NB);
  for(let b=0;b<NB;b++){let s=0;for(const n of list)if(!n.dyn)s+=E.nodeDb(n,E.FC[b],n.g);st[b]=s}
  const dn=list.filter(n=>n.dyn);
  for(let j=0;j<o.nF;j++)for(let b=0;b<NB;b++){let s=st[b];for(const n of dn)s+=E.nodeDb(n,E.FC[b],E.effGain(n,which==='s'?(n.ds||n.dm):n.dm,j));g[j*NB+b]=s*amount}
  return g};
  const gm=gmat(pm,'m'),gs=ms?gmat(ps,'s'):gm,n=o.nF*NB,m=new Float32Array(n),s=o.s?new Float32Array(n):null;
  for(let i=0;i<n;i++){m[i]=o.m[i]+gm[i];if(s)s[i]=o.s[i]+gs[i]}
  return { nF: o.nF, nB: NB, m, s };
}

/** The artifact's Side relative to Mid tile (its line 1031): dB over the whole loop. */
export function artifactSideTile(c) {
  const NB = E.NB;
  const w=c=>{const nb=E.KB.map((b,j)=>b-E.KA[j]);let m=0,s=0;for(let j=0;j<c.nF;j++)for(let b=0;b<NB;b++){m+=nb[b]*Math.pow(10,c.m[j*NB+b]/10);s+=nb[b]*Math.pow(10,c.s[j*NB+b]/10)}return 10*Math.log10((s+1e-12)/(m+1e-12))};
  return w(c);
}

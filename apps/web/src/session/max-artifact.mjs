// The owner's Maximizer artifact (attachment of 2026-12-10, daw-artifacts-source.zip,
// maximizer.html, SHA-256 f47d627a135fcee5dcb5c29f2dc9c07f9d25821195252880e66669e510026fbc, the
// same file as reference/demos/maximizer.html): its Maximizer engine (`MAXDSP`, lines 466–584:
// K-weighted loudness, Lift and Squeeze in the loudness domain, the true-peak limiter with Push
// or Target, and the measurements of the result), kept only to prove that the Maximizer makes
// what the artifact makes (max-parity.test.ts). Those lines are copied unchanged below this
// header; the engine never reads its `D` argument. Nothing here runs in the app.
/* eslint-disable */
function MAXDSP(D){
"use strict";
const FS=48000,SEG=4800,HOP=960;
const clamp=(v,a,b)=>v<a?a:v>b?b:v;
const ss=t=>{t=clamp(t,0,1);return t*t*(3-2*t)};
const KW1=[1.53512485958697,-2.69169618940638,1.19839281085285,-1.69065929318241,0.73248077421585],KW2=[1,-2,1,-1.99004745483398,0.99007225036621];
const dbOf=p=>-0.691+10*Math.log10(p+1e-12);
const FEEL={tight:{win:.2,rel:.04},natural:{win:.4,rel:.1},slow:{win:1,rel:.25}};
const KNEE=6,LIFTMAX=12;

// ---------- loudness ----------
// BS.1770 K-weighting, run circularly (the filter is warmed up on the end of the loop)
function kwCirc(x){const N=x.length,y=new Float32Array(N);let x1=0,x2=0,y1=0,y2=0,u1=0,u2=0,z1=0,z2=0;
 const run=(i0,i1,wr)=>{for(let i=i0;i<i1;i++){const v=x[i],s=KW1[0]*v+KW1[1]*x1+KW1[2]*x2-KW1[3]*y1-KW1[4]*y2;x2=x1;x1=v;y2=y1;y1=s;
  const o=KW2[0]*s+KW2[1]*u1+KW2[2]*u2-KW2[3]*z1-KW2[4]*z2;u2=u1;u1=s;z2=z1;z1=o;if(wr)y[i]=o}};
 run(Math.max(0,N-24000),N,false);run(0,N,true);return y}
// per-sample K-weighted power, channels summed; mono (R null or R===L) counts as dual mono
function powK(L,R){const N=L.length,a=kwCirc(L),pw=new Float64Array(N);
 if(!R||R===L){for(let i=0;i<N;i++)pw[i]=2*a[i]*a[i]}else{const b=kwCirc(R);for(let i=0;i<N;i++)pw[i]=a[i]*a[i]+b[i]*b[i]}return pw}
// mean power per 100 ms
function segOf(pw){const n=Math.floor(pw.length/SEG),o=new Float64Array(n);for(let k=0;k<n;k++){let t=0;for(let i=k*SEG,e=i+SEG;i<e;i++)t+=pw[i];o[k]=t/SEG}return o}
const blocks=seg=>{const n=seg.length,z=new Float64Array(n);for(let k=0;k<n;k++)z[k]=(seg[k]+seg[(k+1)%n]+seg[(k+2)%n]+seg[(k+3)%n])/4;return z};
// gated integrated loudness over circular 400 ms blocks
function integ(seg){const z=blocks(seg);let s=0,c=0;for(let k=0;k<z.length;k++)if(dbOf(z[k])>-70){s+=z[k];c++}if(!c)return-70;
 const thr=dbOf(s/c)-10;let s2=0,c2=0;for(let k=0;k<z.length;k++)if(dbOf(z[k])>thr){s2+=z[k];c2++}return c2?dbOf(s2/c2):-70}
function momentary(seg){const z=blocks(seg),o=new Float32Array(z.length);for(let k=0;k<z.length;k++)o[k]=dbOf(z[k]);return o}
// loudness range (EBU 3342): 3 s windows, relative gate -20 LU, 10th to 95th percentile
function lra(seg){const n=seg.length,w=30,z=[];for(let k=0;k<n;k++){let t=0;for(let j=0;j<w;j++)t+=seg[(k+j)%n];z.push(t/w)}
 let s=0,c=0;for(const v of z)if(dbOf(v)>-70){s+=v;c++}if(c<2)return 0;const thr=dbOf(s/c)-20,a=[];for(const v of z){const d=dbOf(v);if(d>thr)a.push(d)}
 if(a.length<2)return 0;a.sort((p,q)=>p-q);const at=q=>{const i=q*(a.length-1),j=Math.floor(i),f=i-j;return a[j]*(1-f)+(a[Math.min(j+1,a.length-1)])*f};return at(.95)-at(.1)}
// sliding-window loudness (dB): window [c-(win-ahead), c+ahead) around each frame centre c = k*hop; the circular prefix sum handles the wrap
function levOf(pw,hop,win,ahead){const N=pw.length,P=new Float64Array(N+1);for(let i=0;i<N;i++)P[i+1]=P[i]+pw[i];const T=P[N],nf=Math.floor(N/hop),o=new Float32Array(nf);
 const ps=i=>{const q=Math.floor(i/N);return q*T+P[i-q*N]};
 for(let k=0;k<nf;k++){const c=k*hop;o[k]=dbOf((ps(c+ahead)-ps(c-(win-ahead)))/win)}return o}
const aheadOf=win=>Math.min(Math.round(win*.25),4800);

// ---------- Lift and Squeeze: static curve in the loudness domain ----------
// quadratic knee: 0 for u <= -K/2, u for u >= K/2
const kneeUp=(u,K)=>u<=-K/2?0:u>=K/2?u:(u+K/2)*(u+K/2)/(2*K);
// boost limit: linear up to 60% of the maximum, then a smooth approach (tanh) to it
const softcap=(x,M)=>{const m=.6*M;return x<=m?x:m+(M-m)*Math.tanh((x-m)/(M-m))};
// p: {lift:{on,amt,thr,floor}, sq:{on,amt,thr}}. Returns gains in dB for a level in dB.
function liftAt(L,l){if(!l.on||l.amt<=0)return 0;return softcap(.75*l.amt*kneeUp(l.thr-L,KNEE),LIFTMAX)*ss((L-(l.floor-6))/6)}
function squeezeAt(L,s){if(!s.on||s.amt<=0)return 0;return-.75*s.amt*kneeUp(L-s.thr,KNEE)}
function lsGain(lev,p){const n=lev.length,gl=new Float32Array(n),gs=new Float32Array(n);for(let i=0;i<n;i++){gl[i]=liftAt(lev[i],p.lift);gs[i]=squeezeAt(lev[i],p.sq)}return{gl,gs}}
const curveAt=(L,p)=>L+liftAt(L,p.lift)+squeezeAt(L,p.sq);
// apply a per-frame dB gain with linear-in-dB interpolation between frames (circular)
function applyGain(L,R,gdb,hop,oL,oR){const nf=gdb.length,N=L.length;
 for(let k=0;k<nf;k++){const g0=gdb[k],g1=gdb[(k+1)%nf],G0=Math.pow(10,g0/20),r=Math.pow(10,(g1-g0)/20/hop);let g=G0;const i0=k*hop,i1=Math.min(N,i0+hop);
  for(let i=i0;i<i1;i++){oL[i]=L[i]*g;if(R)oR[i]=R[i]*g;g*=r}}}

// ---------- limiter ----------
// reduction (dB) for a peak (dB) with a quadratic knee of width K centred on the ceiling C: the output never exceeds C
function limRed(pk,C,K){if(K<.05)return Math.max(0,pk-C);const o=pk-(C-K/2);return o<=0?0:o<K?o*o/(2*K):o-K/2}
// 8x oversampled peak (true peak): 48-tap Hann-windowed sinc, seven inter-sample phases. Samples whose neighbourhood is far below the level of interest are skipped.
const TPH=24,TPT=2*TPH,TPO=8;
const TPW=(()=>{const w=[];for(let p=1;p<TPO;p++){const f=p/TPO,a=new Float64Array(TPT);let s=0;for(let j=0;j<TPT;j++){const t=(j-(TPH-1))-f,sc=Math.abs(t)<1e-9?1:Math.sin(Math.PI*t)/(Math.PI*t);a[j]=sc*(.5+.5*Math.cos(Math.PI*t/TPH));s+=a[j]}for(let j=0;j<TPT;j++)a[j]/=s;w.push(a)}return w})();
function tpAccum(x,out,skip){const N=x.length,xp=new Float32Array(N+TPT),c=TPH-1;for(let j=0;j<N+TPT;j++)xp[j]=x[((j-c)%N+N)%N];
 for(let n=0;n<N;n++){let m=Math.abs(xp[n+c]);
  const h=Math.max(Math.abs(xp[n+c-2]),Math.abs(xp[n+c-1]),m,Math.abs(xp[n+c+1]),Math.abs(xp[n+c+2]),Math.abs(xp[n+c+3]));
  if(h>=skip){for(let p=0;p<TPO-1;p++){const w=TPW[p];let a=0;for(let j=0;j<TPT;j++)a+=w[j]*xp[n+j];a=Math.abs(a);if(a>m)m=a}}
  if(m>out[n])out[n]=m}}
function tpSeries(L,R,skip){skip=skip==null?.01:skip;const o=new Float32Array(L.length);tpAccum(L,o,skip);if(R&&R!==L)tpAccum(R,o,skip);return o}
function samplePk(L,R){const N=L.length,o=new Float32Array(N);for(let i=0;i<N;i++){let m=Math.abs(L[i]);if(R){const r=Math.abs(R[i]);if(r>m)m=r}o[i]=m}return o}
// circular sliding minimum over +-W samples
function slidingMin(a,W){const N=a.length,M=N+2*W,ext=new Float64Array(M),o=new Float64Array(N),dq=new Int32Array(M);
 for(let j=0;j<M;j++)ext[j]=a[(((j-W)%N)+N)%N];let h=0,t=0;
 for(let j=0;j<M;j++){const v=ext[j];while(t>h&&ext[dq[t-1]]>=v)t--;dq[t++]=j;if(dq[h]<j-2*W)h++;if(j>=2*W)o[j-2*W]=ext[dq[h]]}return o}
function boxCirc(a,r){const N=a.length,o=new Float64Array(N),w=2*r+1;let s=0;for(let k=-r;k<=r;k++)s+=a[(k+N)%N];
 for(let n=0;n<N;n++){o[n]=s/w;s+=a[(n+r+1)%N]-a[(((n-r)%N)+N)%N]}return o}
// release: the gain may only recover toward 1 at a limited rate (exponential). Two passes around the loop settle the state.
function release(g,rc){const N=g.length,o=new Float64Array(N);let prev=1;for(let p=0;p<2;p++)for(let n=0;n<N;n++){let v=g[n];const r=prev+(1-prev)*rc;if(r<v)v=r;prev=v;if(p===1)o[n]=v}return o}
// linear gain per sample (<= 1), or null if nothing reaches the knee. pk: linear peak per sample before the push gain Gp.
// Required gain -> min over +-3r -> three boxes of radius r (so the result never exceeds the requirement) -> release.
function limGain(pk,Gp,C,K,r,rc){const N=pk.length,thr=Math.pow(10,(K<.05?C:C-K/2)/20),req=new Float64Array(N);let any=false;
 for(let n=0;n<N;n++){const v=pk[n]*Gp;if(v>thr){const red=limRed(20*Math.log10(v),C,K);if(red>0){req[n]=Math.pow(10,-red/20);any=true;continue}}req[n]=1}
 if(!any)return null;const m=slidingMin(req,3*r);let g=boxCirc(m,r);g=boxCirc(g,r);g=boxCirc(g,r);return release(g,rc)}
const limParams=(lim,fe)=>{const soft=clamp(lim.soft,0,1),W=Math.round((.0015+.0085*soft)*FS);return{C:lim.ceil,K:10*soft,r:Math.floor(W/3),rc:1-Math.exp(-1/(fe.rel*FS))}};

// ---------- render ----------
// m.src: {x} | {L,R}; m.p: {feel, lift, sq, lim:{on,mode:'push'|'target',push,target,ceil,soft}}; m.quality: 'draft' | 'final'
function render(m){
 const src=m.src,mono=!src.L,L=mono?src.x:src.L,R=mono?null:src.R,N=L.length,p=m.p,draft=m.quality==='draft',fe=FEEL[p.feel]||FEEL.natural,lim=p.lim;
 const win=Math.round(fe.win*FS),ahead=aheadOf(win),pw=powK(L,R),lev=levOf(pw,HOP,win,ahead),g=lsGain(lev,p),nf=lev.length,tot=new Float32Array(nf);
 for(let k=0;k<nf;k++)tot[k]=g.gl[k]+g.gs[k];
 const yL=new Float32Array(N),yR=mono?null:new Float32Array(N);applyGain(L,R,tot,HOP,yL,yR);
 const oL=new Float32Array(N),oR=mono?null:new Float32Array(N);let push=0,reached=true,gl2=null,pkIn=null;
 const glim=new Float32Array(nf);let limMax=0,limAvg=0;
 if(!lim.on){oL.set(yL);if(oR)oR.set(yR)}
 else{
  const P=limParams(lim,fe),pkT=draft?samplePk(yL,yR):tpSeries(yL,yR),pwY=powK(yL,yR),nS=Math.floor(N/SEG);
  // loudness of the limited output without re-filtering: K-weighted power of y times the squared gain
  const ev=(pu)=>{const Gp=Math.pow(10,pu/20),gg=limGain(pkT,Gp,P.C,P.K,P.r,P.rc),seg=new Float64Array(nS);
   for(let k=0;k<nS;k++){let t=0;const i0=k*SEG,i1=i0+SEG;if(gg){for(let i=i0;i<i1;i++)t+=pwY[i]*gg[i]*gg[i]}else{for(let i=i0;i<i1;i++)t+=pwY[i]}seg[k]=t/SEG*Gp*Gp}
   return{g:gg,l:integ(seg)}};
  let cur=null;
  if(lim.mode==='target'){
   const T=lim.target,base=integ(segOf(pwY)),tol=draft?.15:.04,maxIt=draft?2:7;let pa=clamp(T-base,-12,24),r=ev(pa),fa=r.l-T,pb=pa,fb=fa,it=0;cur={p:pa,g:r.g};
   while(it<maxIt&&Math.abs(fa)>tol){let pn;const d=fa-fb;pn=Math.abs(d)>1e-4&&pa!==pb?pa-fa*(pa-pb)/d:pa-fa/.8;pn=clamp(pn,-12,24);if(pn===pa)break;pb=pa;fb=fa;pa=pn;r=ev(pa);fa=r.l-T;cur={p:pa,g:r.g};it++}
   push=cur.p;reached=Math.abs(fa)<=Math.max(tol,.1)}
  else{push=clamp(lim.push,-12,24);cur={p:push,g:limGain(pkT,Math.pow(10,push/20),P.C,P.K,P.r,P.rc)}}
  const write=(c)=>{const Gp=Math.pow(10,c.p/20),gg=c.g;if(gg){for(let i=0;i<N;i++){const k=Gp*gg[i];oL[i]=yL[i]*k;if(oR)oR[i]=yR[i]*k}}else{for(let i=0;i<N;i++){oL[i]=yL[i]*Gp;if(oR)oR[i]=yR[i]*Gp}}};
  write(cur);
  // exact check of the target on the real output, and one correction
  if(lim.mode==='target'&&!draft){const e=integ(segOf(powK(oL,oR)))-lim.target;
   if(Math.abs(e)>.05){const pn=clamp(cur.p-e/.8,-12,24);if(pn!==cur.p){cur={p:pn,g:limGain(pkT,Math.pow(10,pn/20),P.C,P.K,P.r,P.rc)};push=pn;write(cur);const e2=integ(segOf(powK(oL,oR)))-lim.target;reached=Math.abs(e2)<=.15}}}
  gl2=cur.g;
  // traces: reduction per frame (mean dB), peak into the limiter per 100 ms
  if(gl2){let sum=0;for(let k=0;k<nf;k++){let t=0;for(let i=k*HOP,e=i+HOP;i<e;i++){const v=gl2[i];if(v<1)t+=20*Math.log10(v)}glim[k]=t/HOP;sum+=t;if(-glim[k]>limMax)limMax=-glim[k]}limAvg=-sum/N;
   // the true maximum reduction (not the frame mean)
   let mn=1;for(let i=0;i<N;i++)if(gl2[i]<mn)mn=gl2[i];limMax=Math.max(limMax,-20*Math.log10(mn))}
  pkIn=new Float32Array(Math.floor(N/SEG));const Gp=Math.pow(10,push/20);for(let k=0;k<pkIn.length;k++){let mx=0;for(let i=k*SEG,e=i+SEG;i<e;i++){const v=pkT[i];if(v>mx)mx=v}pkIn[k]=20*Math.log10(mx*Gp+1e-9)}
 }
 // measurements on the real output
 const pwO=powK(oL,oR),segO=segOf(pwO),outLev=levOf(pwO,HOP,win,ahead),pkO=draft?samplePk(oL,oR):tpSeries(oL,oR,lim.on?.3*Math.pow(10,lim.ceil/20):.01);
 let tp=0;const pkOut=new Float32Array(Math.floor(N/SEG));for(let k=0;k<pkOut.length;k++){let mx=0;for(let i=k*SEG,e=i+SEG;i<e;i++){const v=pkO[i];if(v>mx)mx=v}if(mx>tp)tp=mx;pkOut[k]=20*Math.log10(mx+1e-9)}
 return{out:mono?{x:oL}:{L:oL,R:oR},push,reached,integOut:integ(segO),seg:Float32Array.from(segO),outLev,glim,limMax,limAvg,pkIn,pkOut,tpOut:20*Math.log10(tp+1e-9),tpExact:!draft}}
function job(m){switch(m.kind){case'max':return render(m)}throw new Error('unknown job '+m.kind)}
return{FS,SEG,HOP,FEEL,KNEE,LIFTMAX,kwCirc,powK,segOf,integ,momentary,lra,levOf,aheadOf,kneeUp,softcap,liftAt,squeezeAt,lsGain,curveAt,applyGain,limRed,limParams,tpSeries,samplePk,slidingMin,boxCirc,release,limGain,render,job,dbOf}}
export const artifactMax = MAXDSP(null);

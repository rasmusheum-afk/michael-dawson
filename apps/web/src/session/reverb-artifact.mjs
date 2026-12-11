// The owner's Quad Reverb artifact (attachment of 2026-12-10, daw-artifacts-source.zip,
// quad-reverb.html, SHA-256 a210990c8ef365980536f52cf08f6f046f8968c79b2d8a4d1395fe64f25853f7):
// its four engines, its negotiation, its render pipeline and its remix, kept only to prove that
// Reverb makes what the artifact makes (reverb-parity.test.ts). Lines 195–404 (the DSP core),
// 406–411, 417–419, 424–459, 461–468, 490, 507–513, 515–529, 533–555, 561–585 and 588–616 of that
// file are copied unchanged below this header; the header stands in for the page around them (the
// sample rate, now a setting, the worker pool, which runs each job on this thread, the audio
// buffers, playback and the drawing). Nothing here runs in the app.
/* eslint-disable */
let FS = 48000;
const MAXSRC = 20;
const assets = new Map();
let local = null;
const Pool = { run: async (msg, needs) => { local = local || Runner(D); msg.assets = (needs || []).map((k) => ({ key: k, data: assets.get(k) })); return local(msg); } };
const uiStatus = () => {}, uiReady = () => {}, uiAgree = () => {}, uiStage = () => {}, uiInfo = () => {}, uiSource = () => {}, scheduleRender = () => {};
const audioBuf = (L, R) => ({ L, R });
const Play = { lv: {}, out: null, buf: {}, stop() {}, setBuffers(mix, wet) { this.out = { mix, wet }; } };
function DSP(){
"use strict";
const TAU=Math.PI*2,LN1000=Math.log(1000);
const clamp=(v,a,b)=>v<a?a:v>b?b:v;
function rng(seed){let a=seed>>>0;return()=>{a=(a+0x6D2B79F5)>>>0;let t=Math.imul(a^(a>>>15),1|a);t=(t+Math.imul(t^(t>>>7),61|t))^t;return((t^(t>>>14))>>>0)/4294967296}}
function randn(r){let u=0;while(u===0)u=r();const v=r();return Math.sqrt(-2*Math.log(u))*Math.cos(TAU*v)}

// ---------- FFT (radix 2, Float32 storage) ----------
const twc={};
function tw(n){let t=twc[n];if(t)return t;const h=n>>1,c=new Float32Array(h),s=new Float32Array(h);for(let i=0;i<h;i++){const a=-TAU*i/n;c[i]=Math.cos(a);s[i]=Math.sin(a)}return twc[n]=[c,s]}
function fft(re,im,inv){const n=re.length;
 for(let i=1,j=0;i<n;i++){let bit=n>>1;for(;j&bit;bit>>=1)j^=bit;j^=bit;if(i<j){let t=re[i];re[i]=re[j];re[j]=t;t=im[i];im[i]=im[j];im[j]=t}}
 const[c,s]=tw(n);
 for(let len=2;len<=n;len<<=1){const half=len>>1,step=n/len;
  for(let i=0;i<n;i+=len){for(let k=0,ti=0;k<half;k++,ti+=step){const wr=c[ti],wi=inv?-s[ti]:s[ti],a=i+k,b=a+half,xr=re[b]*wr-im[b]*wi,xi=re[b]*wi+im[b]*wr;re[b]=re[a]-xr;im[b]=im[a]-xi;re[a]+=xr;im[a]+=xi}}}
 if(inv){const f=1/n;for(let i=0;i<n;i++){re[i]*=f;im[i]*=f}}}
function unit(a){let e=0;for(let i=0;i<a.length;i++)e+=a[i]*a[i];const g=e>0?1/Math.sqrt(e):1;for(let i=0;i<a.length;i++)a[i]*=g;return a}
function hann(n){const w=new Float32Array(n);for(let i=0;i<n;i++)w[i]=0.5-0.5*Math.cos(TAU*i/n);return w}
function sqrtHann(n){const w=new Float32Array(n);for(let i=0;i<n;i++)w[i]=Math.sqrt(0.5-0.5*Math.cos(TAU*i/n));return w}
function endFade(L,R,fs,sec){const n=Math.min(L.length,Math.round(sec*fs));for(let i=0;i<n;i++){const u=i/n,g=0.5+0.5*Math.cos(Math.PI*u),j=L.length-n+i;L[j]*=g;if(R&&j<R.length)R[j]*=g}}

// ---------- time-frequency synthesis: noise with a prescribed spectrogram ----------
function tfSynth(len,fs,seed,magFn){
 const Nw=1024,hop=256,half=Nw/2,r=rng(seed),win=hann(Nw),out=new Float32Array(len),re=new Float32Array(Nw),im=new Float32Array(Nw),nF=Math.ceil(len/hop)+1;
 for(let m=0;m<nF;m++){const tau=m*hop/fs;re.fill(0);im.fill(0);
  for(let k=1;k<half;k++){const a=magFn(k*fs/Nw,tau,k);if(!(a>0))continue;const ph=TAU*r(),c=a*Math.cos(ph),s=a*Math.sin(ph);re[k]=c;im[k]=s;re[Nw-k]=c;im[Nw-k]=-s}
  fft(re,im,true);const base=m*hop-half;
  for(let i=0;i<Nw;i++){const j=base+i;if(j>=0&&j<len)out[j]+=re[i]*win[i]}}
 return out}

// ---------- Room: image-source early reflections in a shoebox ----------
function genRoom(p,fs){
 const{W,D,H,sx,sy,lx,ly,surf,spread,order}=p,c=343,sz=1.5,lz=1.6,sp=spread/100*0.5,beta=0.96-0.5*surf/100,kap=0.985-0.12*surf/100,M=Math.min(order+1,7);
 const ax=(Lx,s0)=>{const a=[];for(let m=-M;m<=M;m++)for(let q=0;q<2;q++){const n=Math.abs(2*m-q);if(n>order)continue;a.push({p:2*m*Lx+(q?-s0:s0),n})}return a};
 const X=ax(W,sx),Y=ax(D,sy),Z=ax(H,sz),eL=[lx-sp/2,ly,lz],eR=[lx+sp/2,ly,lz],dirL=Math.hypot(sx-eL[0],sy-eL[1],sz-eL[2]),dirR=Math.hypot(sx-eR[0],sy-eR[1],sz-eR[2]),taps=[];
 let maxT=0;
 for(const a of X)for(const b of Y){if(a.n+b.n>order)continue;for(const z of Z){const N=a.n+b.n+z.n;if(N===0||N>order)continue;
  const dl=Math.hypot(a.p-eL[0],b.p-eL[1],z.p-eL[2]),dr=Math.hypot(a.p-eR[0],b.p-eR[1],z.p-eR[2]),g=Math.pow(beta,N);
  const tl=Math.max(0,(dl-dirL)/c*fs),tr=Math.max(0,(dr-dirR)/c*fs);taps.push([tl,tr,g*dirL/Math.max(dl,0.4),g*dirR/Math.max(dr,0.4),N]);maxT=Math.max(maxT,tl,tr)}}
 const len=Math.ceil(maxT)+64,L=new Float32Array(len),R=new Float32Array(len),K=16;
 const put=(a,pos,amp,fc)=>{const i0=Math.floor(pos),fr=pos-i0,wc=2*fc/fs,ks=new Float32Array(2*K);let norm=0;
  for(let k=-K+1;k<=K;k++){const x=k-fr,v=(x===0?wc:Math.sin(Math.PI*wc*x)/(Math.PI*x))*(0.5+0.5*Math.cos(Math.PI*x/(K+1)));ks[k+K-1]=v;norm+=v}
  if(!(norm>0))return;for(let k=-K+1;k<=K;k++){const j=i0+k;if(j>=0&&j<a.length)a[j]+=amp*ks[k+K-1]/norm}};
 for(const[tl,tr,gl,gr,N]of taps){const fc=Math.max(1800,18000*Math.pow(kap,N));put(L,tl,gl,fc);put(R,tr,gr,fc)}
 return{L:unit(L),R:unit(R),lead:0,taps:taps.length}}

// ---------- Hall: feedback delay network with Householder mixing ----------
function nextPrime(n){const ok=x=>{if(x<2)return false;for(let i=2;i*i<=x;i++)if(x%i===0)return false;return true};while(!ok(n))n++;return n}
function genHall(p,fs){
 const N=p.lines,T=p.T,len=Math.round(Math.min(20,T*1.2+0.25)*fs),ls=1.6-0.9*p.density,dmin=0.017*ls,dmax=0.083*ls,dl=new Int32Array(N),used=new Set();
 for(let i=0;i<N;i++){let t=nextPrime(Math.round(fs*dmin*Math.pow(dmax/dmin,i/(N-1))));while(used.has(t))t=nextPrime(t+1);used.add(t);dl[i]=t}
 const dep=p.motion*10*fs/48000,modMax=Math.ceil(dep)+2,bufs=[],mk=new Int32Array(N),wp=new Int32Array(N);
 for(let i=0;i<N;i++){let sz=1;while(sz<dl[i]+modMax+8)sz<<=1;bufs.push(new Float32Array(sz));mk[i]=sz-1}
 const r=rng(p.seed||7),rate=new Float64Array(N),ph=new Float64Array(N),sgn=new Float32Array(N),gM=new Float64Array(N),rL=new Float64Array(N),rH=new Float64Array(N);
 for(let i=0;i<N;i++){rate[i]=(0.15+0.75*r())*TAU/fs;ph[i]=TAU*r();sgn[i]=r()<0.5?-1:1;const d=dl[i]/fs;gM[i]=Math.pow(10,-3*d/T);rL[i]=Math.pow(10,-3*d/(T*p.lowMult))/gM[i];rH[i]=Math.pow(10,-3*d/(T*p.highMult))/gM[i]}
 const aLo=1-Math.exp(-TAU*100/fs),aHi=1-Math.exp(-TAU*3000/fs),lpL=new Float64Array(N),lpH=new Float64Array(N),f=new Float64Array(N);
 const apN=[142,107,379,277].map(v=>Math.max(8,Math.round(v*fs/44100))),apB=apN.map(n=>new Float32Array(n)),apP=[0,0,0,0],gap=0.12+0.58*p.density;
 const L=new Float32Array(len),R=new Float32Array(len),inG=1/Math.sqrt(N),oG=Math.sqrt(2/N);
 for(let n=0;n<len;n++){
  let x=n===0?1:0;
  for(let s=0;s<4;s++){const b=apB[s],q=apP[s],y0=b[q],v=x-gap*y0;b[q]=v;x=y0+gap*v;apP[s]=q+1===b.length?0:q+1}
  let sum=0,aL=0,aR=0;
  for(let i=0;i<N;i++){
   const d=dl[i]+(dep>0?dep*Math.sin(rate[i]*n+ph[i]):0),pr=wp[i]-d,i0=Math.floor(pr),fr=pr-i0,b=bufs[i],m=mk[i];
   const ym1=b[(i0-1)&m],y0=b[i0&m],y1=b[(i0+1)&m],y2=b[(i0+2)&m];
   const o=ym1*(-fr*(fr-1)*(fr-2)/6)+y0*((fr+1)*(fr-1)*(fr-2)/2)+y1*(-(fr+1)*fr*(fr-2)/2)+y2*((fr+1)*fr*(fr-1)/6);
   if((i&1)===0)aL+=sgn[i]*o;else aR+=sgn[i]*o;
   lpL[i]+=aLo*(o-lpL[i]);const a=o+(rL[i]-1)*lpL[i];lpH[i]+=aHi*(a-lpH[i]);f[i]=gM[i]*(a+(rH[i]-1)*(a-lpH[i]));sum+=f[i]}
  const hs=2*sum/N;
  for(let i=0;i<N;i++){bufs[i][wp[i]&mk[i]]=f[i]-hs+inG*x;wp[i]++}
  L[n]=aL*oG;R[n]=aR*oG}
 const bn=Math.round(p.build/1000*fs);for(let n=0;n<Math.min(len,bn);n++){const u=n/bn,g=u*u*(3-2*u);L[n]*=g;R[n]*=g}
 endFade(L,R,fs,0.1);
 return{L:unit(L),R:unit(R),lead:0}}

// ---------- Plate and spring ----------
function genPlate(p,fs){
 const T=p.T,tone=p.tone,len=Math.round(Math.min(10,T*1.25+0.1)*fs),slope=0.28-0.4*tone,dist=Math.hypot(p.dx-p.px,p.dy-p.py),delta=(0.2+2.5*dist)*1e-3,col=p.colour,spring=p.mode==='spring';
 const mk=seed=>{const r=rng(seed),jit=new Float32Array(512);for(let k=0;k<512;k++)jit[k]=Math.pow(10,randn(r)*4/20);
  return(f,tau,k)=>{
   let amp=1/Math.sqrt(1+Math.pow(180/f,4))/Math.sqrt(1+Math.pow(f/17000,6));
   amp*=Math.min(8,Math.pow(f/3000,0.45*tone))*(1+0.5*col*Math.cos(TAU*f*delta+1.3))*jit[k];
   if(spring){const Tr=0.043,rho=Math.pow(10,-3*Tr/T),g=0.028*Math.pow(clamp(1-f/4500,0,1),1.5);let env=0.15*Math.exp(-6.9078*tau/T);
    const q0=Math.floor((tau-g)/Tr);for(let q=q0-1;q<=q0+1;q++){if(q<0)continue;const d=(tau-g-q*Tr)/0.007;env+=Math.pow(rho,q)*Math.exp(-d*d)}return amp*env}
   const d=p.splash*0.04/Math.sqrt(Math.max(f,60)/1000),t=tau-d;if(t<0)return 0;
   const Tf=Math.max(0.05,T*Math.exp(-slope*Math.log(Math.max(f,100)/1000)));return amp*Math.min(1,t/0.004)*Math.exp(-6.9078*t/Tf)}};
 const L=tfSynth(len,fs,(p.seed||3)*2+1,mk((p.seed||3)*2+11)),R=tfSynth(len,fs,(p.seed||3)*2+2,mk((p.seed||3)*2+12));
 endFade(L,R,fs,0.08);return{L:unit(L),R:unit(R),lead:0}}

// ---------- Space: library of synthetic spaces, and the IR sculptor ----------
const LIB={stairwell:{T:4.2,slope:.18,pre:.012,build:.02,ds:.037,ne:24,ea:.55,fl:160,fh:14000},church:{T:7,slope:.5,pre:.045,build:.14,ds:0,ne:0,ea:0,fl:90,fh:9000},tunnel:{T:3.3,slope:.28,pre:.02,build:.03,ds:.11,ne:14,ea:.7,fl:60,fh:11000},tiled:{T:1.7,slope:0,pre:.005,build:.004,ds:0,ne:0,ea:0,fl:200,fh:18000},cave:{T:9,slope:.75,pre:.08,build:.22,ds:.21,ne:9,ea:.35,fl:70,fh:6000}};
function libIR(name,fs){const sp=LIB[name]||LIB.church,len=Math.round(Math.min(12,sp.T*1.15)*fs),out=[];
 for(let c=0;c<2;c++){const seed=101+c*17+name.length,r=rng(seed),jit=new Float32Array(512);for(let k=0;k<512;k++)jit[k]=Math.pow(10,randn(r)*3/20);
  out.push(tfSynth(len,fs,seed*3,(f,tau,k)=>{const t=tau-sp.pre;if(t<0)return 0;
   const A=jit[k]/Math.sqrt(1+Math.pow(sp.fl/f,4))/Math.sqrt(1+Math.pow(f/sp.fh,4)),Tf=Math.max(.08,sp.T*Math.exp(-sp.slope*Math.log(Math.max(f,80)/1000)));
   let env=Math.exp(-6.9078*t/Tf)*Math.min(1,t/sp.build+0.02);
   if(sp.ne){const k0=Math.round(t/sp.ds);for(let q=k0-1;q<=k0+1;q++){if(q<1||q>sp.ne)continue;const d=(t-q*sp.ds)/.006;env+=sp.ea*Math.exp(-6.9078*q*sp.ds/Tf)*Math.exp(-d*d)}}
   return A*env}))}
 endFade(out[0],out[1],fs,0.1);return{L:out[0],R:out[1]}}
function resample(x,ratio){const n=Math.max(8,Math.floor(x.length/ratio)),o=new Float32Array(n);
 for(let i=0;i<n;i++){const p=i*ratio,i0=Math.floor(p),f=p-i0,a=x[Math.max(0,i0-1)],b=x[i0]||0,c=x[i0+1]||0,d=x[i0+2]||0;
  o[i]=b+0.5*f*(c-a+f*(2*a-5*b+4*c-d+f*(3*(b-c)+d-a)))}return o}
function stretchTF(x,s,seed){
 if(x.length<4096)return x;const Nw=2048,hop=512,half=Nw/2,F=Math.ceil(x.length/hop)+1,win=sqrtHann(Nw),mags=new Float32Array(F*(half+1)),re=new Float32Array(Nw),im=new Float32Array(Nw);
 for(let m=0;m<F;m++){const base=m*hop-half;re.fill(0);im.fill(0);for(let i=0;i<Nw;i++){const j=base+i;if(j>=0&&j<x.length)re[i]=x[j]*win[i]}fft(re,im,false);for(let k=0;k<=half;k++)mags[m*(half+1)+k]=Math.hypot(re[k],im[k])}
 const outLen=Math.round(x.length*s),Fo=Math.ceil(outLen/hop)+1,out=new Float32Array(outLen),r=rng(seed);
 for(let m=0;m<Fo;m++){const p=m/s,i0=Math.min(F-1,Math.floor(p)),i1=Math.min(F-1,i0+1),f=p-Math.floor(p);re.fill(0);im.fill(0);
  for(let k=0;k<=half;k++){const a=mags[i0*(half+1)+k]*(1-f)+mags[i1*(half+1)+k]*f,ph=k===0||k===half?0:TAU*r();re[k]=a*Math.cos(ph);im[k]=a*Math.sin(ph);if(k>0&&k<half){re[Nw-k]=re[k];im[Nw-k]=-im[k]}}
  fft(re,im,true);const base=m*hop-half;for(let i=0;i<Nw;i++){const j=base+i;if(j>=0&&j<outLen)out[j]+=re[i]*win[i]*0.5}}
 return out}
function tilt(x,tone,fs){
 if(Math.abs(tone)<0.02)return x;let Nf=1;while(Nf<x.length)Nf<<=1;const re=new Float32Array(Nf),im=new Float32Array(Nf);re.set(x);fft(re,im,false);
 for(let k=0;k<=Nf>>1;k++){const g=Math.pow(10,clamp(tone*4.5*Math.log2(Math.max(k*fs/Nf,20)/1000),-24,24)/20);re[k]*=g;im[k]*=g;if(k>0&&k<Nf>>1){re[Nf-k]*=g;im[Nf-k]*=g}}
 fft(re,im,true);return re.slice(0,x.length)}
function shapeSpace(m){
 const fs=m.fs;let ch=[m.baseL,m.baseR];const n0=ch[0].length,a=Math.floor(m.trimS*n0),b=Math.max(a+256,Math.floor(m.trimE*n0));
 ch=ch.map(x=>Float32Array.from(x.subarray(a,Math.min(b,x.length))));const nn=ch[0].length,e=m.env;
 for(const x of ch)for(let i=0;i<nn;i++){const u=i/Math.max(1,nn-1)*3,k=Math.min(2,Math.floor(u)),f=u-k,s=0.5-0.5*Math.cos(Math.PI*f);x[i]*=Math.pow(10,(e[k]*(1-s)+e[k+1]*s)/20)}
 if(Math.abs(m.pitch)>0.01){const ratio=Math.pow(2,m.pitch/12);ch=ch.map(x=>resample(x,ratio))}
 if(Math.abs(m.stretch-1)>0.02)ch=ch.map((x,i)=>stretchTF(x,m.stretch,(m.seed||5)+i));
 const cap=Math.round(20*fs);ch=ch.map(x=>x.length>cap?x.subarray(0,cap):x).map(x=>tilt(x,m.tone,fs));
 let lead=0,L=ch[0],R=ch[1];
 if(m.swell>0.01){lead=Math.min(L.length,Math.round(2.5*fs));const ph=m.swell*Math.PI/2,cn=Math.cos(ph),sn=Math.sin(ph),oL=new Float32Array(lead+L.length),oR=new Float32Array(lead+R.length);
  for(let i=0;i<L.length;i++){oL[lead+i]=cn*L[i];oR[lead+i]=cn*R[i]}
  for(let i=0;i<lead;i++){oL[i]+=sn*L[lead-1-i];oR[i]+=sn*R[lead-1-i]}L=oL;R=oR}
 else{L=Float32Array.from(L);R=Float32Array.from(R)}
 endFade(L,R,fs,0.05);return{L:unit(L),R:unit(R),lead}}

// ---------- Territory: age window applied to an engine's response ----------
// gains: 129 samples over u = ln(age/5ms)/ln(4000), age 5 ms .. 20 s
function ageWin(ir,fs,gains){const{L,R,lead}=ir,n=L.length,la=Math.log(4000);
 for(let i=0;i<n;i++){const age=Math.max(0.005,(i>=lead?i-lead:lead-i)/fs),u=clamp(Math.log(age/0.005)/la,0,1)*128,k=Math.min(127,Math.floor(u)),g=gains[k]*(1-(u-k))+gains[k+1]*(u-k);L[i]*=g;R[i]*=g}
 return ir}
function freqGainAt(fg,f){const u=clamp(Math.log(Math.max(f,20)/20)/LN1000,0,1)*(fg.length-1),k=Math.min(fg.length-2,Math.floor(u));return fg[k]*(1-(u-k))+fg[k+1]*(u-k)}

// ---------- Convolution of the source with a stereo response (one packed FFT per engine) ----------
let cache={id:-1,Nf:0,Xr:null,Xi:null};
function convolve(src,ir,fg,fs,N){
 const hL=ir.L,hR=ir.R,lead=ir.lead,Lh=Math.max(hL.length,hR.length);let Nf=1;while(Nf<N+Lh)Nf<<=1;
 if(cache.id!==src.id||cache.Nf!==Nf){const re=new Float32Array(Nf),im=new Float32Array(Nf);re.set(src.x.subarray(0,N));fft(re,im,false);cache={id:src.id,Nf,Xr:re,Xi:im}}
 const Zr=new Float32Array(Nf),Zi=new Float32Array(Nf),Xr=cache.Xr,Xi=cache.Xi;Zr.set(hL);Zi.set(hR);fft(Zr,Zi,false);
 const half=Nf>>1,mask=Nf-1;
 for(let k=0;k<=half;k++){const k2=(Nf-k)&mask,ar=Zr[k],ai=Zi[k],br=Zr[k2],bi=Zi[k2],lr=(ar+br)/2,li=(ai-bi)/2,rr=(ai+bi)/2,ri=-(ar-br)/2,g=freqGainAt(fg,k*fs/Nf),xr=Xr[k],xi=Xi[k];
  const ylr=(xr*lr-xi*li)*g,yli=(xr*li+xi*lr)*g,yrr=(xr*rr-xi*ri)*g,yri=(xr*ri+xi*rr)*g;
  Zr[k]=ylr-yri;Zi[k]=yli+yrr;if(k2!==k){Zr[k2]=ylr+yri;Zi[k2]=-yli+yrr}}
 fft(Zr,Zi,true);
 const yl=new Float32Array(N),yr=new Float32Array(N),tot=N+Lh;let t=-lead;t%=N;if(t<0)t+=N;
 for(let j=0;j<tot;j++){yl[t]+=Zr[j];yr[t]+=Zi[j];if(++t===N)t=0}
 return{L:yl,R:yr}}

// per-stem band energies for the Stage (64 log bands, 40 Hz .. 16 kHz)
const NB=64;
function bandMap(L,R,fs){const Nw=4096,hop=2048,F=Math.max(1,Math.floor((L.length-Nw)/hop)+1),w=hann(Nw),re=new Float32Array(Nw),im=new Float32Array(Nw),out=new Float32Array(F*NB),edge=new Int32Array(NB+1);
 for(let b=0;b<=NB;b++)edge[b]=Math.max(1,Math.round(40*Math.pow(400,b/NB)*Nw/fs));
 for(let m=0;m<F;m++){const o=m*hop;for(let i=0;i<Nw;i++){re[i]=0.5*(L[o+i]+R[o+i])*w[i];im[i]=0}fft(re,im,false);
  for(let b=0;b<NB;b++){let s=0,c=0;const a=edge[b],e=Math.max(a+1,edge[b+1]);for(let k=a;k<e&&k<Nw/2;k++){s+=re[k]*re[k]+im[k]*im[k];c++}out[m*NB+b]=c?s/c:0}}
 return{map:out,F}}

// ---------- Carve: lookahead spectral masking between engine responses ----------
function carve(irs,order,depth,fs){
 const Nw=1024,hop=256,half=Nw/2,nb=half+1,win=sqrtHann(Nw);let maxLead=0,maxLen=0;
 for(const ir of irs){maxLead=Math.max(maxLead,ir.lead);maxLen=Math.max(maxLen,ir.L.length-ir.lead)}
 const F=Math.ceil((maxLead+maxLen)/hop)+6,re=new Float32Array(Nw),im=new Float32Array(Nw),S=[];
 for(let e=0;e<irs.length;e++){const ir=irs[e],off=ir.lead-maxLead,s=new Float32Array(F*nb);
  for(let m=0;m<F;m++){const base=(m-3)*hop-half+off;for(let i=0;i<Nw;i++){const j=base+i;if(j>=0&&j<ir.L.length){re[i]=ir.L[j]*win[i];im[i]=ir.R[j]*win[i]}else{re[i]=0;im[i]=0}}
   fft(re,im,false);for(let k=0;k<nb;k++){const k2=(Nw-k)&(Nw-1);s[m*nb+k]=0.5*(re[k]*re[k]+im[k]*im[k]+re[k2]*re[k2]+im[k2]*im[k2])}}
  // 3 frames x 5 bins box smoothing
  const t=new Float32Array(s.length);
  for(let m=0;m<F;m++)for(let k=0;k<nb;k++){let a=0,c=0;for(let d=-2;d<=2;d++){const kk=k+d;if(kk>=0&&kk<nb){a+=s[m*nb+kk];c++}}t[m*nb+k]=a/c}
  for(let m=0;m<F;m++)for(let k=0;k<nb;k++){let a=0,c=0;for(let d=-1;d<=1;d++){const mm=m+d;if(mm>=0&&mm<F){a+=t[mm*nb+k];c++}}s[m*nb+k]=a/c}
  S.push(s)}
 const out=irs.map(ir=>({L:ir.L,R:ir.R,lead:ir.lead}));
 for(let pos=1;pos<order.length;pos++){const e=order[pos],ir=irs[e],off=ir.lead-maxLead,oL=new Float32Array(ir.L.length),oR=new Float32Array(ir.R.length);
  for(let m=0;m<F;m++){const base=(m-3)*hop-half+off;let any=false;
   for(let i=0;i<Nw;i++){const j=base+i;if(j>=0&&j<ir.L.length){re[i]=ir.L[j]*win[i];im[i]=ir.R[j]*win[i];any=true}else{re[i]=0;im[i]=0}}
   if(!any)continue;fft(re,im,false);
   for(let k=0;k<nb;k++){let mk=0;for(let q=0;q<pos;q++)mk+=S[order[q]][m*nb+k];const ratio=10*Math.log10((mk+1e-18)/(S[e][m*nb+k]+1e-18)),g=Math.pow(10,-12*depth*clamp((ratio+6)/12,0,1)/20);
    re[k]*=g;im[k]*=g;if(k>0&&k<half){re[Nw-k]*=g;im[Nw-k]*=g}}
   fft(re,im,true);for(let i=0;i<Nw;i++){const j=base+i;if(j>=0&&j<ir.L.length){oL[j]+=re[i]*win[i]*0.5;oR[j]+=im[i]*win[i]*0.5}}}
  out[e]={L:oL,R:oR,lead:ir.lead}}
 return out}

// ---------- Agreement between engines (100-800 Hz, first 0.4 s) ----------
function biquad(type,fc,fs,Q){const w=TAU*fc/fs,cw=Math.cos(w),sw=Math.sin(w),al=sw/(2*Q);let b0,b1,b2;
 if(type==='lp'){b0=(1-cw)/2;b1=1-cw;b2=b0}else{b0=(1+cw)/2;b1=-(1+cw);b2=b0}const a0=1+al;return[b0/a0,b1/a0,b2/a0,-2*cw/a0,(1-al)/a0]}
function biquadRun(x,c){let x1=0,x2=0,y1=0,y2=0;for(let i=0;i<x.length;i++){const xi=x[i],y=c[0]*xi+c[1]*x1+c[2]*x2-c[3]*y1-c[4]*y2;x2=x1;x1=xi;y2=y1;y1=y;x[i]=y}return x}
function zeroPhase(x,c){biquadRun(x,c);x.reverse();biquadRun(x,c);x.reverse();return x}
function agreement(irs,fs){
 const n=Math.round(0.4*fs),sig=irs.map(ir=>{const s=new Float32Array(n);for(let i=0;i<n;i++){const j=ir.lead+i;s[i]=j<ir.L.length?0.5*(ir.L[j]+ir.R[j]):0}
  biquadRun(s,biquad('hp',100,fs,.707));biquadRun(s,biquad('lp',800,fs,.707));return s}),R=48,rho=[],lag=[],pol=[];
 for(let a=0;a<irs.length;a++){rho.push([]);lag.push([]);pol.push([]);
  for(let b=0;b<irs.length;b++){if(a===b){rho[a].push(1);lag[a].push(0);pol[a].push(1);continue}
   let ea=0,eb=0;for(let i=0;i<n;i++){ea+=sig[a][i]*sig[a][i];eb+=sig[b][i]*sig[b][i]}const den=Math.sqrt(ea*eb)||1;let best=0,bl=0;
   for(let l=-R;l<=R;l++){let c=0;for(let i=Math.max(0,l);i<Math.min(n,n+l);i++)c+=sig[a][i]*sig[b][i-l];if(Math.abs(c)>Math.abs(best)){best=c;bl=l}}
   rho[a].push(Math.abs(best)/den);lag[a].push(bl);pol[a].push(best<0?-1:1)}}
 return{rho,lag,pol}}

// ---------- job dispatcher ----------
// Runner(D) keeps an asset store (the source, library impulse responses) so each worker receives them once.
function job(m){
 switch(m.kind){
  case'ir':{let r;if(m.e==='room')r=genRoom(m.p,m.fs);else if(m.e==='hall')r=genHall(m.p,m.fs);else if(m.e==='plate')r=genPlate(m.p,m.fs);else r=shapeSpace({...m.p,fs:m.fs,baseL:m.baseL,baseR:m.baseR});
   return{L:r.L,R:r.R,lead:r.lead}}
  case'lib':{const b=libIR(m.name,m.fs);return{L:b.L,R:b.R}}
  case'conv':{const N=m.src.x.length,st=convolve(m.src,m.ir,m.fg,m.fs,N),bm=bandMap(st.L,st.R,m.fs);let pw=0;for(let i=0;i<N;i++)pw+=0.5*(st.L[i]*st.L[i]+st.R[i]*st.R[i]);return{L:st.L,R:st.R,map:bm.map,F:bm.F,pw:pw/N}}
  case'carve':return{irs:carve(m.irs,m.order,m.depth,m.fs)};
 }
 throw new Error('unknown job '+m.kind)}
return{fft,job,biquadRun,ageWin,genRoom,genHall,genPlate,shapeSpace,libIR,LIB,freqGainAt,convolve,bandMap,carve,agreement,biquad,zeroPhase,unit,rng,NB,tfSynth}
}
function Runner(D){const store={};
 return function(m){
  if(m.assets)for(const a of m.assets){if(a.key.indexOf('src:')===0)for(const k of Object.keys(store))if(k.indexOf('src:')===0)delete store[k];store[a.key]=a.data}
  if(m.kind==='conv')m.src=store[m.srcKey];
  if(m.kind==='ir'&&m.e==='space'){const b=store[m.baseKey];m.baseL=b.L;m.baseR=b.R}
  return D.job(m)}}
const ENG=[{id:'room',name:'Room',v:'--c0'},{id:'hall',name:'Hall',v:'--c1'},{id:'plate',name:'Plate',v:'--c2'},{id:'space',name:'Space',v:'--c3'}];
const clamp=(v,a,b)=>v<a?a:v>b?b:v;
const D=DSP();
const NODES=6;
// territory shares per node, engine order [room, hall, plate, space]
function defShares(kind){
 if(kind==='age')return[[.55,.05,.30,.10],[.40,.15,.30,.15],[.15,.30,.30,.25],[.05,.40,.20,.35],[.02,.45,.13,.40],[.01,.47,.12,.40]];
 return Array.from({length:NODES},()=>[.25,.25,.25,.25])}
function baseState(){return{
 room:{size:.5,absorb:45,spread:50,sx:.25,sy:.5,lx:.72,ly:.5},
 hall:{T:2.6,density:.7,motion:.35,low:1.15,high:.6,build:25},
 plate:{mode:'plate',T:1.7,tone:.2,splash:.3,colour:.4,dx:.3,dy:.35,px:.7,py:.65},
 space:{lib:'church',trimS:0,trimE:1,env:[0,0,0,0],stretch:1,pitch:0,tone:0,swell:0},
 bal:{x:.5,y:.5},trim:[0,0,0,0],mute:[0,0,0,0],solo:[0,0,0,0],order:[0,1,2,3],
 age:defShares('age'),freq:defShares('freq'),
 macro:{size:0,tone:0},
 neg:{carve:.35,align:0,clar:3,hold:90,hp:20,lp:20000,width:1,pre:0,mix:.3,match:1}}}
let S=baseState();
const UI={simple:false,stage:'song',busy:[0,0,0,0],phase:'',err:'',sel:-1};
const PRESETS={
 'Warm hall':{hall:{T:2.8,low:1.3,high:.5,build:30},bal:{x:.62,y:.5},neg:{mix:.3}},
 'Small booth':{room:{size:.12,absorb:70},hall:{T:.7,high:.4},plate:{T:.5},space:{lib:'tiled',stretch:.8},bal:{x:.2,y:.28},neg:{mix:.22,carve:.25}},
 'Steel plate':{plate:{T:2.4,tone:.4,splash:.25,colour:.6},hall:{T:1.2},bal:{x:.15,y:.82},neg:{mix:.32,hp:150}},
 'Cathedral':{hall:{T:6.5,low:1.4,high:.4,build:60},space:{lib:'church'},bal:{x:.85,y:.6},neg:{mix:.4,pre:35}},
 'Cinematic swell':{hall:{T:5,build:90},space:{lib:'cave',swell:.55,stretch:.9,tone:-.2},bal:{x:.8,y:.85},neg:{mix:.45,pre:-80,clar:4}}};
function merge(a,b){for(const k in b){if(b[k]&&typeof b[k]==='object'&&!Array.isArray(b[k]))merge(a[k],b[k]);else a[k]=b[k]}return a}

// ---------- territory: monotone cubic boundaries, equal-power gains ----------
function pchip(y){const n=y.length,d=[],m=new Array(n);for(let i=0;i<n-1;i++)d[i]=y[i+1]-y[i];
 m[0]=d[0];m[n-1]=d[n-2];for(let i=1;i<n-1;i++)m[i]=d[i-1]*d[i]<=0?0:2/(1/d[i-1]+1/d[i]);
 return u=>{const x=clamp(u,0,1)*(n-1),i=Math.min(n-2,Math.floor(x)),t=x-i,t2=t*t,t3=t2*t;return(2*t3-3*t2+1)*y[i]+(t3-2*t2+t)*m[i]+(-2*t3+3*t2)*y[i+1]+(t3-t2)*m[i+1]}}
// cumulative boundary nodes (3 curves x NODES) in the current stack order
function cumNodes(kind){const sh=S[kind],o=S.order,c=[[],[],[]];for(let j=0;j<NODES;j++){let a=0;for(let k=0;k<3;k++){a+=sh[j][o[k]];c[k][j]=a}}return c}
// share of each engine at position u (0..1), after enforcing monotone ordering of the boundaries
function sharesAt(fn,u){const o=S.order,c1=clamp(fn[0](u),0,1),c2=clamp(Math.max(fn[1](u),c1),0,1),c3=clamp(Math.max(fn[2](u),c2),0,1),s=[0,0,0,0];
 s[o[0]]=c1;s[o[1]]=c2-c1;s[o[2]]=c3-c2;s[o[3]]=1-c3;return s}
function terrGains(kind){const fn=cumNodes(kind).map(pchip),g=[0,1,2,3].map(()=>new Float32Array(129));
 for(let i=0;i<129;i++){const s=sharesAt(fn,i/128);for(let e=0;e<4;e++)g[e][i]=Math.sqrt(4*s[e])}return g}
function hashArr(a){let h=2166136261;for(let i=0;i<a.length;i++){h^=Math.round(a[i]*4000)+8000;h=Math.imul(h,16777619)}return(h>>>0).toString(36)}
// ---------- effective engine parameters (macros applied) ----------
function eff(){const m=S.macro,sz=m.size,tn=m.tone,r=S.room,h=S.hall,p=S.plate,sp=S.space;
 const rs=clamp(r.size+.22*sz,0,1),W=5+35*rs,Dd=W*.68,H=3+9*rs;
 return[
  {W,D:Dd,H,sx:r.sx*W,sy:r.sy*Dd,lx:r.lx*W,ly:r.ly*Dd,surf:clamp(r.absorb-25*tn,0,100),spread:r.spread,order:5},
  {lines:32,T:clamp(h.T*Math.pow(2,sz),.3,12),density:h.density,motion:h.motion,lowMult:clamp(h.low*Math.pow(2,-.5*tn),.3,3),highMult:clamp(h.high*Math.pow(2,tn),.15,2),build:h.build,seed:7},
  {T:clamp(p.T*Math.pow(2,.8*sz),.3,8),tone:clamp(p.tone+.5*tn,-1,1),splash:p.splash,colour:p.colour,dx:p.dx,dy:p.dy,px:p.px,py:p.py,mode:p.mode,seed:3},
  {lib:sp.lib,trimS:sp.trimS,trimE:sp.trimE,env:sp.env.slice(),stretch:clamp(sp.stretch*Math.pow(2,.8*sz),.4,3),pitch:sp.pitch,tone:clamp(sp.tone+.5*tn,-1,1),swell:sp.swell,seed:5}]}
let SRC=null,srcId=0;
const KW1=[1.53512485958697,-2.69169618940638,1.19839281085285,-1.69065929318241,0.73248077421585],KW2=[1,-2,1,-1.99004745483398,0.99007225036621];
function kwf(x){const y=Float32Array.from(x);D.biquadRun(y,KW1);D.biquadRun(y,KW2);return y}
function loudness(L,R){const a=kwf(L),b=kwf(R),seg=4800,ns=Math.floor(L.length/seg),e=new Float64Array(ns);
 for(let s=0;s<ns;s++){let t=0;for(let i=s*seg,n=i+seg;i<n;i++)t+=a[i]*a[i]+b[i]*b[i];e[s]=t/seg}
 const z=[];for(let s=0;s+3<ns;s++)z.push((e[s]+e[s+1]+e[s+2]+e[s+3])/4);if(!z.length)return-70;
 const lk=v=>-.691+10*Math.log10(v+1e-12);let n=0,sum=0;for(const v of z)if(lk(v)>-70){sum+=v;n++}if(!n)return-70;
 const thr=lk(sum/n)-10;let n2=0,s2=0;for(const v of z)if(lk(v)>thr){s2+=v;n2++}return n2?lk(s2/n2):-70}
function setSource(o,fade){
 let{L,R}=o;const N=Math.min(L.length,MAXSRC*FS);UI.note=L.length>N?'Using the first '+MAXSRC+' s of the file. ':'';if(L.length>N){L=L.slice(0,N);R=R.slice(0,N)}
 if(fade){const n=Math.round(.003*FS);for(let i=0;i<n;i++){const g=i/n;L[i]*=g;R[i]*=g;L[N-1-i]*=g;R[N-1-i]*=g}}
 const mono=new Float32Array(N);for(let i=0;i<N;i++)mono[i]=.5*(L[i]+R[i]);
 const id=++srcId,bm=D.bandMap(L,R,FS);assets.set('src:'+id,{id,x:mono});
 for(const k of[...assets.keys()])if(k.indexOf('src:')===0&&k!=='src:'+id)assets.delete(k);
 // dry level in 2 ms blocks (10 ms RMS) for Clarity
 const blk=96,nb=Math.ceil(N/blk),lvl=new Float32Array(nb),sq=new Float32Array(nb);
 for(let b=0;b<nb;b++){let s=0;for(let i=b*blk,e=Math.min(N,i+blk);i<e;i++)s+=mono[i]*mono[i];sq[b]=s/blk}
 for(let b=0;b<nb;b++){let s=0,c=0;for(let d=-2;d<=2;d++){const k=(b+d+nb)%nb;s+=sq[k];c++}lvl[b]=10*Math.log10(s/c+1e-12)}
 const srt=Float32Array.from(lvl).sort(),ref=srt[Math.floor(srt.length*.95)];
 SRC={id,name:o.name,L,R,mono,N,dur:N/FS,map:bm.map,F:bm.F,lvl,ref,loud:loudness(L,R),buf:audioBuf(L,R)};
 let mx=-1e9;for(let i=0;i<bm.map.length;i++)if(bm.map[i]>mx)mx=bm.map[i];SRC.mapMax=mx;
 C.stem=[null,null,null,null];Play.stop();Play.buf.orig=SRC.buf;Play.buf.mix=null;Play.buf.wet=null;Play.off=0;
 uiSource();scheduleRender(0)}
// ---------- render pipeline ----------
const C={raw:[null,null,null,null],win:[null,null,null,null],stem:[null,null,null,null],carved:null,agree:null,impulse:null,fin:null};
const bases={},basePending={};let baseVer=1;
function ensureBase(name){if(bases[name])return Promise.resolve(bases[name]);
 if(!basePending[name])basePending[name]=Pool.run({kind:'lib',name,fs:FS}).then(r=>{const b={L:r.L,R:r.R,ver:++baseVer};bases[name]=b;assets.set('base:'+name+':'+b.ver,{L:b.L,R:b.R});delete basePending[name];return b});
 return basePending[name]}
function setFileBase(L,R){const b={L,R,ver:++baseVer};bases.file=b;assets.set('base:file:'+b.ver,{L:b.L,R:b.R})}
function busy(e,d){UI.busy[e]+=d;uiStatus()}
async function buildRaw(e,E,key){busy(e,1);try{
 const msg={kind:'ir',e:ENG[e].id,p:E[e],fs:FS};let needs=[];
 if(e===3){const b=bases[E[3].lib];msg.baseKey='base:'+E[3].lib+':'+b.ver;needs=[msg.baseKey]}
 const r=await Pool.run(msg,needs);C.raw[e]={key,L:r.L,R:r.R,lead:r.lead}}finally{busy(e,-1)}}
function shiftIR(ir,lag,pol){let L=ir.L,R=ir.R,lead=ir.lead;
 if(pol<0){L=Float32Array.from(L,v=>-v);R=Float32Array.from(R,v=>-v)}
 if(lag>0){const nL=new Float32Array(L.length+lag),nR=new Float32Array(R.length+lag);nL.set(L,lag);nR.set(R,lag);L=nL;R=nR}
 else if(lag<0){lead=Math.min(L.length-1,lead-lag)}
 return{L,R,lead}}
function impulseCurves(fin,E){const NBn=110,out=[];
 for(let e=0;e<4;e++){const ir=fin[e],ev=new Float64Array(NBn);
  for(let i=0;i<ir.L.length;i++){const age=Math.max(.005,Math.abs(i-ir.lead)/FS),u=Math.log(age/.005)/Math.log(4000);if(u>=1)continue;const b=Math.floor(u*NBn);ev[b]+=.5*(ir.L[i]*ir.L[i]+ir.R[i]*ir.R[i])}
  const c=new Float32Array(NBn);for(let b=0;b<NBn;b++){const t0=.005*Math.pow(4000,b/NBn),t1=.005*Math.pow(4000,(b+1)/NBn);c[b]=ev[b]/(t1-t0)}out.push(c)}
 return out}
let rendering=false,dirty=false,renderT=0,remixT=0,firstDone=false;
async function renderOnce(){
 if(!SRC)return;const sid=SRC.id,E=eff();UI.phase='engines';uiStatus();
 await ensureBase(E[3].lib);if(sid!==SRC.id)return;
 const bv=bases[E[3].lib].ver,ageG=terrGains('age'),frqG=terrGains('freq'),ageK=ageG.map(hashArr),frqK=frqG.map(hashArr);
 const rawK=[0,1,2,3].map(e=>JSON.stringify(E[e])+(e===3?'#'+E[3].lib+bv:''));
 await Promise.all([0,1,2,3].map(e=>C.raw[e]&&C.raw[e].key===rawK[e]?0:buildRaw(e,E,rawK[e])));
 const winK=[0,1,2,3].map(e=>rawK[e]+'|'+ageK[e]);
 for(let e=0;e<4;e++)if(!C.win[e]||C.win[e].key!==winK[e]){const r=C.raw[e],L=Float32Array.from(r.L),R=Float32Array.from(r.R);D.ageWin({L,R,lead:r.lead},FS,ageG[e]);C.win[e]={key:winK[e],L,R,lead:r.lead}}
 let fin;const depth=S.neg.carve,order=S.order.slice();
 if(depth>.004){const ck=winK.join('&')+'|'+depth.toFixed(3)+'|'+order.join();
  if(!C.carved||C.carved.key!==ck){UI.phase='carve';[0,1,2,3].forEach(e=>busy(e,1));
   try{const r=await Pool.run({kind:'carve',irs:C.win.map(w=>({L:w.L,R:w.R,lead:w.lead})),order,depth,fs:FS});C.carved={key:ck,irs:r.irs}}finally{[0,1,2,3].forEach(e=>busy(e,-1))}}
  fin=[0,1,2,3].map(e=>order.indexOf(e)===0?{key:winK[e],L:C.win[e].L,R:C.win[e].R,lead:C.win[e].lead}:{key:ck+'#'+e,L:C.carved.irs[e].L,R:C.carved.irs[e].R,lead:C.carved.irs[e].lead})}
 else fin=C.win.map(w=>({key:w.key,L:w.L,R:w.R,lead:w.lead}));
 const agK=fin.map(f=>f.key).join('|');
 if(!C.agree||C.agree.key!==agK)C.agree={key:agK,...D.agreement(fin.map(f=>({L:f.L,R:f.R,lead:f.lead})),FS)};
 const ag=C.agree,ref=order[0];
 if(S.neg.align)for(let e=0;e<4;e++){if(e===ref)continue;const rho=ag.rho[ref][e],lag=ag.lag[ref][e],pol=ag.pol[ref][e];if(rho>=.2&&(lag!==0||pol<0)){const s=shiftIR(fin[e],lag,pol);s.key=fin[e].key+'|a'+lag+','+pol;fin[e]=s}}
 C.fin=fin;C.impulse=impulseCurves(fin,E);uiAgree();if(UI.stage==='impulse')uiStage();
 UI.phase='convolve';uiStatus();
 const stK=fin.map((f,e)=>f.key+'|'+frqK[e]+'|'+sid);
 await Promise.all([0,1,2,3].map(async e=>{if(C.stem[e]&&C.stem[e].key===stK[e])return;busy(e,1);
  try{const f=fin[e],r=await Pool.run({kind:'conv',srcKey:'src:'+sid,ir:{L:f.L,R:f.R,lead:f.lead},fg:frqG[e],fs:FS},['src:'+sid]);if(sid===SRC.id)C.stem[e]={key:stK[e],L:r.L,R:r.R,map:r.map,F:r.F,pw:r.pw}}finally{busy(e,-1)}}));
 if(sid!==SRC.id)return;
 if(!dirty){remix();if(!firstDone){firstDone=true;uiReady()}}}
function weights(){const x=S.bal.x,y=S.bal.y,w=[Math.sqrt((1-x)*(1-y)),Math.sqrt(x*(1-y)),Math.sqrt((1-x)*y),Math.sqrt(x*y)],any=S.solo.some(v=>v);
 return w.map((v,e)=>(S.mute[e]||(any&&!S.solo[e]))?0:v*Math.pow(10,S.trim[e]/20))}
function clarityDepth(amount,holdMs){const lvl=SRC.lvl,nb=lvl.length,ref=SRC.ref,tg=new Float32Array(nb),la=new Float32Array(nb),dep=new Float32Array(nb);
 for(let b=0;b<nb;b++){const u=clamp((lvl[b]-(ref-35))/25,0,1);tg[b]=amount*u*u*(3-2*u)}
 for(let b=0;b<nb;b++){let m=0;for(let k=0;k<=8;k++){const v=tg[(b+k)%nb];if(v>m)m=v}la[b]=m}
 const rel=Math.exp(-2/120),hold=Math.round(holdMs/2);let d=0,hc=0;
 for(let pass=0;pass<2;pass++)for(let b=0;b<nb;b++){const v=la[b];if(v>=d){d=v;hc=hold}else if(hc>0)hc--;else d*=rel;if(pass===1)dep[b]=d}
 return dep}
let lastInfo={g:1,Lo:0,Lm:0};
function remix(){
 if(!SRC||!C.stem.every(Boolean))return;
 const N=SRC.N,w=weights(),n=S.neg,wl=new Float32Array(N),wr=new Float32Array(N);
 for(let e=0;e<4;e++)if(w[e]>1e-5){const st=C.stem[e],g=w[e],a=st.L,b=st.R;for(let i=0;i<N;i++){wl[i]+=a[i]*g;wr[i]+=b[i]*g}}
 if(n.hp>22){const c=D.biquad('hp',n.hp,FS,.707);D.zeroPhase(wl,c);D.zeroPhase(wr,c)}
 if(n.lp<19500){const c=D.biquad('lp',n.lp,FS,.707);D.zeroPhase(wl,c);D.zeroPhase(wr,c)}
 if(Math.abs(n.width-1)>.01)for(let i=0;i<N;i++){const m=.5*(wl[i]+wr[i]),s=.5*(wl[i]-wr[i])*n.width;wl[i]=m+s;wr[i]=m-s}
 let pl=wl,pr=wr;const sh=Math.round(n.pre*FS/1000);
 if(sh!==0){pl=new Float32Array(N);pr=new Float32Array(N);const k=((sh%N)+N)%N;for(let i=0;i<N;i++){const j=(i+k)%N;pl[j]=wl[i];pr[j]=wr[i]}}
 if(n.clar>.05){const dep=clarityDepth(n.clar,n.hold),blk=96,nb=dep.length,gb=new Float32Array(nb+1);for(let b=0;b<nb;b++)gb[b]=Math.pow(10,-dep[b]/20);gb[nb]=gb[0];
  for(let b=0;b<nb;b++){const g0=gb[b],g1=gb[b+1],st=(g1-g0)/blk;let g=g0;for(let i=b*blk,e=Math.min(N,i+blk);i<e;i++){pl[i]*=g;pr[i]*=g;g+=st}}}
 const a=n.mix*Math.PI/2,dg=Math.cos(a),wg=Math.sin(a),dl=SRC.L,dr=SRC.R,ml=new Float32Array(N),mr=new Float32Array(N);
 for(let i=0;i<N;i++){ml[i]=dg*dl[i]+wg*pl[i];mr[i]=dg*dr[i]+wg*pr[i]}
 const Lo=SRC.loud,Lm=loudness(ml,mr);let g=n.match?Math.pow(10,(Lo-Lm)/20):1;g=clamp(g,.125,8);
 let pk=0,pw=0;for(let i=0;i<N;i++){pk=Math.max(pk,Math.abs(ml[i]),Math.abs(mr[i]));pw=Math.max(pw,Math.abs(pl[i]),Math.abs(pr[i]))}
 const top=Math.max(pk*g,pw*wg*g,.001),att=Math.min(1,.97/top);
 for(let i=0;i<N;i++){pl[i]*=wg;pr[i]*=wg}
 lastInfo={g,Lo,Lm,att};
 Play.lv={orig:att,mix:g*att,wet:g*att};Play.setBuffers(audioBuf(ml,mr),audioBuf(pl,pr));
 S._wetGain=wg;uiInfo();uiStage()}

/** The artifact on a source (both channels, at `fs`) with its state merged over `baseState()`,
 *  and, for the Space's 'file', the file's two sides: the mix and the wet at its mix level, the
 *  final engine responses, how they agree and the impulse curves. */
export async function artifactReverb(L, R, fs, state, file) {
  FS = fs;
  S = merge(baseState(), state);
  for (const k of Object.keys(bases)) delete bases[k];
  for (const k of Object.keys(basePending)) delete basePending[k];
  for (const k of [...assets.keys()]) assets.delete(k);
  local = null;
  C.raw = [null, null, null, null];
  C.win = [null, null, null, null];
  C.stem = [null, null, null, null];
  C.carved = null;
  C.agree = null;
  C.impulse = null;
  C.fin = null;
  if (file) setFileBase(file.L, file.R);
  setSource({ name: "source", L, R }, false);
  await renderOnce();
  return { mix: [Play.out.mix.L, Play.out.mix.R], wet: [Play.out.wet.L, Play.out.wet.R], fin: C.fin, raw: C.raw, agree: C.agree, impulse: C.impulse, info: lastInfo, ref: SRC.ref };
}

/** The artifact's own DSP functions (its `DSP()`). */
export const artifactDsp = D;

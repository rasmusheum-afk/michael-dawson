// The owner's Spectrogram Noise Editor artifact (attachment of 2026-12-10, daw-artifacts-source.zip,
// spectrogram-noise-editor.html, SHA-256 2868ebea196a2333016d4ad417973d26faf27b96cad84bcb379d480dffc8bfa8,
// the same file as reference/demos/spectrogram-noise-editor.html): its DSP (`NRDSP`: the noise
// model, the render, the measurements, the display spectrograms and the model rows), kept only to
// prove that the Noise editor makes what the artifact makes (noise-parity.test.ts). Lines 342–530
// of that file are copied unchanged below this header, then its defaults and render presets
// (lines 578 and 596); `artifactParams` stands in for its `paramsFor`, which reads the page's
// state. The header stands in for the page around them (the demo material, the worker pool,
// playback and the drawing). Nothing here runs in the app.
/* eslint-disable */
// ================= Spectrogram noise editor: DSP =================
// Offline, whole-file STFT noise subtraction. Evaluated on the main thread and, through toString(), inside workers.
//  1. noise model: per-bin noise power measured in the user's noise areas (robust mean over frames), tonal-aware light smoothing,
//     log-frequency interpolation across pitches that were not sampled
//  2. gain: decision-directed a priori SNR with a time constant, MMSE log-spectral amplitude gain, a second pass (two-step) that removes
//     the one-frame lag at onsets, gain floor from the chosen reduction, optional frequency smoothing against time aliasing
//  3. render mask: raised-cosine feathered rectangles in time and pitch; the applied gain is G^M, so the edges fade instead of cutting
//  4. weighted overlap-add (Hann analysis and synthesis, hop N/8) on a mirror-padded signal; only the change is added back, so audio
//     outside the mask is returned bit-exact
function NRDSP(){
"use strict";
const TAU=Math.PI*2,FS=48000;
const clamp=(v,a,b)=>v<a?a:v>b?b:v;

// ---------- FFT (radix 2, Float64) ----------
const twc={};
function tw(n){let t=twc[n];if(t)return t;const h=n>>1,c=new Float64Array(h),s=new Float64Array(h);for(let i=0;i<h;i++){const a=-TAU*i/n;c[i]=Math.cos(a);s[i]=Math.sin(a)}return twc[n]=[c,s]}
function fft(re,im,inv){const n=re.length;
 for(let i=1,j=0;i<n;i++){let bit=n>>1;for(;j&bit;bit>>=1)j^=bit;j^=bit;if(i<j){let t=re[i];re[i]=re[j];re[j]=t;t=im[i];im[i]=im[j];im[j]=t}}
 const[c,s]=tw(n);
 for(let len=2;len<=n;len<<=1){const half=len>>1,step=n/len;
  for(let i=0;i<n;i+=len){for(let k=0,ti=0;k<half;k++,ti+=step){const wr=c[ti],wi=inv?-s[ti]:s[ti],a=i+k,b=a+half,xr=re[b]*wr-im[b]*wi,xi=re[b]*wi+im[b]*wr;re[b]=re[a]-xr;im[b]=im[a]-xi;re[a]+=xr;im[a]+=xi}}}
 if(inv){const f=1/n;for(let i=0;i<n;i++){re[i]*=f;im[i]*=f}}}
const winC={};
function hann(N){let w=winC[N];if(w)return w;w=new Float64Array(N);for(let i=0;i<N;i++)w[i]=.5-.5*Math.cos(TAU*i/N);return winC[N]=w}

// ---------- exponential integral for the log-spectral amplitude gain (Abramowitz and Stegun 5.1.53 and 5.1.56) ----------
function e1(x){
 if(x<=1){return -Math.log(x)+(-.57721566+x*(.99999193+x*(-.24991055+x*(.05519968+x*(-.00976004+x*.00107857)))))}
 const x2=x*x;return Math.exp(-x)/x*((x2+2.334733*x+.250621)/(x2+3.330657*x+1.681534))}
function lsaGain(xi,gam){const a=xi/(1+xi),v=a*gam;if(v>40)return a;const g=a*Math.exp(.5*e1(Math.max(v,1e-12)));return g>1?1:g}

// ---------- framing ----------
// frame m covers padded samples [m*hop, m*hop+N); padded index i is original index i-N, mirrored beyond the ends
function nFrames(n,N,hop){return Math.floor((N+n-1)/hop)+1}
function mirrorPad(x,N,nfr,hop){const n=x.length,Lp=(nfr-1)*hop+N,y=new Float32Array(Lp),per=Math.max(1,2*(n-1));
 for(let i=0;i<Lp;i++){let j=i-N;j=((j%per)+per)%per;if(j>=n)j=per-j;y[i]=x[j]}return y}
const frameT=(m,N,hop)=>(m*hop+N/2-N)/FS;            // centre time in seconds
function fwd2(xl,xr,s,N,win,re,im){for(let i=0;i<N;i++){const w=win[i];re[i]=xl[s+i]*w;im[i]=xr[s+i]*w}fft(re,im,false)}
const smooth=(d,w)=>{if(w<=1e-9)return d>=0?1:0;if(d<=-w*.5)return 0;if(d>=w*.5)return 1;return .5+.5*Math.sin(Math.PI*d/w)};

// ---------- display spectrogram: log frequency rows, dB re a full-scale sine, stored as bytes over -120..0 dB ----------
const DBMIN=-120;
function rowMap(rows,Nd,fmin,fmax){const nb=Nd/2+1,df=FS/Nd,k0=new Int32Array(rows),k1=new Int32Array(rows),fr=new Float32Array(rows);
 for(let r=0;r<rows;r++){const lo=fmin*Math.pow(fmax/fmin,r/rows)/df,hi=fmin*Math.pow(fmax/fmin,(r+1)/rows)/df;
  const a=Math.max(1,Math.ceil(lo)),b=Math.min(nb-1,Math.ceil(hi)-1);
  if(b>=a&&hi-lo>=1){k0[r]=a;k1[r]=b;fr[r]=-1}else{const kc=clamp((lo+hi)/2,1,nb-2),i=Math.floor(kc);k0[r]=i;k1[r]=i+1;fr[r]=kc-i}}
 return{k0,k1,fr}}
// a minus b (b optional): the removed noise is x minus the processed signal
function specDisplay(aL,aR,bL,bR,cols,rows,Nd,fmin,fmax){
 const n=aL.length,win=hann(Nd),nb=Nd/2+1,re=new Float64Array(Nd),im=new Float64Array(Nd),rm=rowMap(rows,Nd,fmin,fmax),out=new Uint8Array(cols*rows),P=new Float64Array(nb),ref=(Nd/4)*(Nd/4),per=Math.max(1,2*(n-1));
 for(let c=0;c<cols;c++){
  const s0=Math.round((c+.5)*n/cols-Nd/2);
  for(let i=0;i<Nd;i++){let j=s0+i;j=((j%per)+per)%per;if(j>=n)j=per-j;const w=win[i];re[i]=(bL?aL[j]-bL[j]:aL[j])*w;im[i]=(bR?aR[j]-bR[j]:aR[j])*w}
  fft(re,im,false);
  for(let k=0;k<nb;k++){const k2=(Nd-k)&(Nd-1),xlr=(re[k]+re[k2])*.5,xli=(im[k]-im[k2])*.5,xrr=(im[k]+im[k2])*.5,xri=-(re[k]-re[k2])*.5;P[k]=(xlr*xlr+xli*xli+xrr*xrr+xri*xri)*.5/ref}
  for(let r=0;r<rows;r++){let db;const a=rm.k0[r],b=rm.k1[r];
   if(rm.fr[r]<0){let s=0;for(let k=a;k<=b;k++)s+=P[k];db=10*Math.log10(s/(b-a+1)+1e-13)}
   else{const d0=10*Math.log10(P[a]+1e-13),d1=10*Math.log10(P[b]+1e-13);db=d0+(d1-d0)*rm.fr[r]}
   out[r*cols+c]=clamp(Math.round((db-DBMIN)/-DBMIN*255),0,255)}}
 return out}

// ---------- noise model ----------
// frames lying inside the noise areas, with the bins each of them is allowed to contribute to
function regionBins(r,N){const nb=N/2+1,df=FS/N;let k0=Math.ceil(r.f0/df),k1=Math.floor(r.f1/df);if(k1<k0){k0=k1=Math.round((r.f0+r.f1)/2/df)}
 // the bottom and top rows of the display stand for everything below 20 Hz and above 22 kHz
 if(r.f0<=20.5)k0=0;if(r.f1>=21900)k1=nb-1;return[clamp(k0,0,nb-1),clamp(k1,0,nb-1)]}
function collectFrames(L,R,regs,N,hop){
 const n=L.length,nfr=nFrames(n,N,hop),nb=N/2+1,win=hann(N),sel=[],cov=[];
 const xl=mirrorPad(L,N,nfr,hop),xr=mirrorPad(R,N,nfr,hop),flag=new Int32Array(nfr).fill(-1);
 const frames=[];   // frame index and the list of regions it belongs to
 regs.forEach((r,ri)=>{const a=r.t0*FS,b=r.t1*FS;let list=[];
  for(let m=0;m<nfr;m++){const st=m*hop-N;if(st>=a&&st+N<=b)list.push(m)}
  if(!list.length){for(let m=0;m<nfr;m++){const tc=m*hop-N/2;if(tc>=a&&tc<=b)list.push(m)}}
  for(const m of list){if(flag[m]<0){flag[m]=frames.length;frames.push({m,rs:[]})}frames[flag[m]].rs.push(ri)}});
 let stride=1;if(frames.length>700)stride=Math.ceil(frames.length/700);
 const use=frames.filter((f,i)=>i%stride===0),nu=use.length,PL=new Float32Array(nu*nb),PR=new Float32Array(nu*nb),C=new Uint8Array(nu*nb),re=new Float64Array(N),im=new Float64Array(N);
 const rb=regs.map(r=>regionBins(r,N));
 use.forEach((f,u)=>{fwd2(xl,xr,f.m*hop,N,win,re,im);const o=u*nb;
  for(let k=0;k<nb;k++){const k2=(N-k)&(N-1),xlr=(re[k]+re[k2])*.5,xli=(im[k]-im[k2])*.5,xrr=(im[k]+im[k2])*.5,xri=-(re[k]-re[k2])*.5;PL[o+k]=xlr*xlr+xli*xli;PR[o+k]=xrr*xrr+xri*xri}
  for(const ri of f.rs){const[a,b]=rb[ri];for(let k=a;k<=b;k++)C[o+k]=1}});
 return{nu,nb,PL,PR,C,stride,total:frames.length}}
const CAPK=4,CAPBIAS=1-Math.exp(-CAPK*Math.LN2);   // exponential data: the median is ln2 times the mean; the cap is 4 medians
function robustMean(v,cnt){const a=v.slice(0,cnt).sort(),med=cnt&1?a[(cnt-1)>>1]:.5*(a[cnt/2-1]+a[cnt/2]),cap=CAPK*med;let s=0;for(let i=0;i<cnt;i++)s+=a[i]>cap?cap:a[i];return s/cnt/CAPBIAS}
// returns per-bin power of both channels, which bins were measured, and how many independent frames stand behind them
function estimate(L,R,regs,N,hop,opt){
 const nb=N/2+1,minF=opt.minFrames||3,cf=collectFrames(L,R,regs,N,hop),{nu,PL,PR,C}=cf;
 const lamL=new Float64Array(nb),lamR=new Float64Array(nb),meas=new Uint8Array(nb),neff=new Float32Array(nb),bufL=new Float64Array(nu),bufR=new Float64Array(nu);
 for(let k=0;k<nb;k++){let c=0;for(let u=0;u<nu;u++)if(C[u*nb+k]){bufL[c]=PL[u*nb+k];bufR[c]=PR[u*nb+k];c++}
  if(c>=minF){lamL[k]=robustMean(bufL,c);lamR[k]=robustMean(bufR,c);meas[k]=1;neff[k]=c*cf.stride*hop/N}}
 // tonal-aware smoothing: a bin that agrees with its neighbours (as noise does) is averaged with them, a line or a skirt is left alone
 const sm=(lam)=>{const o=new Float64Array(nb);
  for(let k=0;k<nb;k++){if(!meas[k]){o[k]=lam[k];continue}let s=0,w=0;for(let d=-2;d<=2;d++){const j=k+d;if(j<0||j>=nb||!meas[j])continue;const q=3-Math.abs(d);s+=q*lam[j];w+=q}
   const m=s/w,dd=Math.abs(10*Math.log10((lam[k]+1e-30)/(m+1e-30))),a=clamp((4-dd)/2,0,1);o[k]=Math.exp(a*Math.log(m+1e-30)+(1-a)*Math.log(lam[k]+1e-30))}return o};
 const sL=sm(lamL),sR=sm(lamR);
 // extend: log-frequency interpolation in dB between measured bins, flat beyond the outermost ones; off means no model there
 const act=new Uint8Array(nb),ext=new Uint8Array(nb);let first=-1,last=-1;for(let k=0;k<nb;k++)if(meas[k]){if(first<0)first=k;last=k}
 if(first>=0){
  const lf=k=>Math.log2(Math.max(k,.5));
  const reach=opt.extend>0?opt.extend:0;   // octaves beyond a measured bin that the model may be extended; farther bins are left alone
  const fill=(lam,mark)=>{let p=-1;for(let k=0;k<nb;k++){if(meas[k]){p=k;continue}
    let q=-1;for(let j=k+1;j<nb;j++)if(meas[j]){q=j;break}
    let v;if(p>=0&&q>=0){const a=Math.log(lam[p]),b=Math.log(lam[q]),t=(lf(k)-lf(p))/(lf(q)-lf(p));v=Math.exp(a+(b-a)*t)}else if(p>=0)v=lam[p];else v=lam[q];
    lam[k]=v;if(mark){const d=Math.min(p>=0?lf(k)-lf(p):1e9,q>=0?lf(q)-lf(k):1e9);if(d<=reach)act[k]=1}}};
  for(let k=0;k<nb;k++)if(meas[k])act[k]=1;
  fill(sL,true);fill(sR,false);
  for(let k=0;k<nb;k++)ext[k]=meas[k]?0:1}
 let nm=[];for(let k=0;k<nb;k++)if(meas[k])nm.push(neff[k]);nm.sort((a,b)=>a-b);
 return{lamL:sL,lamR:sR,meas,act,ext,neff:nm.length?nm[nm.length>>1]:0,cover:nm.length/nb,frames:cf.total,used:cf.nu}}

// ---------- the render ----------
function maskTables(regs,N,P){const nb=N/2+1,df=FS/N,out=[],wS=P.fpitch;
 for(const r of regs){const ff=new Float32Array(nb);for(let k=0;k<nb;k++){const f=Math.max(k,.5)*df;ff[k]=smooth(12*Math.log2(f/r.f0),wS)*smooth(12*Math.log2(r.f1/f),wS)}out.push({r,ff})}
 return out}
function render(L,R,regs,P){
 const n=L.length,N=P.N,hop=P.hop,nb=N/2+1,nfr=nFrames(n,N,hop),win=hann(N),norm=.375*N/hop;
 const nreg=regs.filter(r=>r.kind==='noise'),areg=regs.filter(r=>r.kind==='apply');
 const est=nreg.length?estimate(L,R,nreg,N,hop,P):null;
 if(!est)return{yL:Float32Array.from(L),yR:Float32Array.from(R),est:null};
 const xl=mirrorPad(L,N,nfr,hop),xr=mirrorPad(R,N,nfr,hop),oL=new Float64Array(xl.length),oR=new Float64Array(xl.length),re=new Float64Array(N),im=new Float64Array(N);
 const sens=Math.pow(10,P.sens/10),floor=Math.pow(10,-P.reduction/20),xmin=floor*floor,bk=new Float64Array(nb);for(let k=0;k<nb;k++){const f=Math.max(k,.5)*FS/N;bk[k]=Math.exp(-hop/FS/(P.tau/1000*(1+(P.lfSlow!=null?P.lfSlow:.5)*clamp(Math.log2(400/f),0,3))))}
 const ex=P.expand!=null?P.expand:Math.max(1,(P.reduction-6)/8),mt=P.scope==='areas'?maskTables(areg,N,P):null,mv=new Float32Array(nb),GL=new Float64Array(nb),GR=new Float64Array(nb),SL=new Float64Array(nb),SR=new Float64Array(nb);
 const A1=new Float64Array(nb),A2=new Float64Array(nb),act=est.act,lamL=est.lamL,lamR=est.lamR,linked=!!P.linked,tsnr=P.tsnr!==false,smf=P.smoothF===true;
 const XLr=new Float64Array(nb),XLi=new Float64Array(nb),XRr=new Float64Array(nb),XRi=new Float64Array(nb);
 for(let m=0;m<nfr;m++){
  fwd2(xl,xr,m*hop,N,win,re,im);
  for(let k=0;k<nb;k++){const k2=(N-k)&(N-1);XLr[k]=(re[k]+re[k2])*.5;XLi[k]=(im[k]-im[k2])*.5;XRr[k]=(im[k]+im[k2])*.5;XRi[k]=-(re[k]-re[k2])*.5}
  // gains
  for(let k=0;k<nb;k++){
   if(!act[k]){GL[k]=GR[k]=1;continue}const beta=bk[k];
   const pl=XLr[k]*XLr[k]+XLi[k]*XLi[k],pr=XRr[k]*XRr[k]+XRi[k]*XRi[k];
   if(linked){const g=(pl+pr)/((lamL[k]+lamR[k])*sens+1e-30);let xi=beta*A1[k]+(1-beta)*Math.max(g-1,0);if(xi<xmin)xi=xmin;
    let G=lsaGain(xi,g);if(tsnr){const x2=G*G*g;G=x2/(1+x2)}if(G<.5)G=.5*Math.pow(G*2,ex);if(G<floor)G=floor;A1[k]=G*G*g;GL[k]=GR[k]=G}
   else{const gl=pl/(lamL[k]*sens+1e-30),gr=pr/(lamR[k]*sens+1e-30);
    let xl_=beta*A1[k]+(1-beta)*Math.max(gl-1,0),xr_=beta*A2[k]+(1-beta)*Math.max(gr-1,0);if(xl_<xmin)xl_=xmin;if(xr_<xmin)xr_=xmin;
    let a=lsaGain(xl_,gl),b=lsaGain(xr_,gr);if(tsnr){let x2=a*a*gl;a=x2/(1+x2);x2=b*b*gr;b=x2/(1+x2)}if(a<.5)a=.5*Math.pow(a*2,ex);if(b<.5)b=.5*Math.pow(b*2,ex);if(a<floor)a=floor;if(b<floor)b=floor;A1[k]=a*a*gl;A2[k]=b*b*gr;GL[k]=a;GR[k]=b}}
  // light smoothing of the gain over frequency (limits the time-domain length of the filter)
  if(smf){let pl=GL[0],pr=GR[0];for(let k=1;k<nb-1;k++){const cl=GL[k],cr=GR[k];GL[k]=.25*pl+.5*cl+.25*GL[k+1];GR[k]=.25*pr+.5*cr+.25*GR[k+1];pl=cl;pr=cr}}
  // render mask for this frame
  const tc=frameT(m,N,hop);let any=false;
  if(!mt){mv.fill(1);any=true}
  else{mv.fill(0);for(const t of mt){const ft=smooth(tc-t.r.t0,P.ftime/1000)*smooth(t.r.t1-tc,P.ftime/1000);if(ft<1e-4)continue;const ff=t.ff;for(let k=0;k<nb;k++){const v=ft*ff[k];if(v>mv[k]){mv[k]=v;any=true}}}}
  if(!any)continue;
  // change only: (G^M - 1) times the spectrum, packed back into one complex frame (left real, right imaginary)
  for(let k=0;k<nb;k++){const M=mv[k];let dl=0,dr=0;
   if(M>0){dl=(M>=.9999?GL[k]:Math.exp(M*Math.log(GL[k])))-1;dr=linked?dl:((M>=.9999?GR[k]:Math.exp(M*Math.log(GR[k])))-1);}
   const ylr=dl*XLr[k],yli=dl*XLi[k],yrr=dr*XRr[k],yri=dr*XRi[k];
   re[k]=ylr-yri;im[k]=yli+yrr;if(k>0&&k<nb-1){const k2=N-k;re[k2]=ylr+yri;im[k2]=-yli+yrr}}
  fft(re,im,true);
  const s=m*hop;for(let i=0;i<N;i++){const w=win[i];oL[s+i]+=re[i]*w;oR[s+i]+=im[i]*w}}
 const yL=new Float32Array(n),yR=new Float32Array(n),g=1/norm;
 for(let i=0;i<n;i++){yL[i]=L[i]+oL[i+N]*g;yR[i]=R[i]+oR[i+N]*g}
 return{yL,yR,est}}

// ---------- measurements ----------
function energyDb(a,b,i0,i1){let e=0;for(let i=i0;i<i1;i++){const d=b?a[i]-b[i]:a[i];e+=d*d}return e}
// energy inside the noise areas, from the STFT of a signal (the same frames and bins the model was taken from)
function areaEnergy(L,R,regs,N,hop){const cf=collectFrames(L,R,regs,N,hop);let e=0;for(let u=0;u<cf.nu;u++)for(let k=0;k<cf.nb;k++)if(cf.C[u*cf.nb+k])e+=cf.PL[u*cf.nb+k]+cf.PR[u*cf.nb+k];return e/Math.max(1,cf.nu)}
// the model as display rows (dB re full-scale sine at display size Nd): value, measured flag
function modelRows(est,N,rows,Nd,fmin,fmax){const nb=N/2+1,df=FS/N,val=new Float32Array(rows),meas=new Uint8Array(rows),cv=new Uint8Array(rows),refd=(Nd/4)*(Nd/4);
 for(let r=0;r<rows;r++){const fc=fmin*Math.pow(fmax/fmin,(r+.5)/rows),kc=clamp(fc/df,0,nb-1),i=Math.min(nb-2,Math.floor(kc)),t=kc-i;
  const p=.5*(est.lamL[i]+est.lamR[i]),q=.5*(est.lamL[i+1]+est.lamR[i+1]),a=10*Math.log10(p+1e-30),b=10*Math.log10(q+1e-30),db=a+(b-a)*t;
  // power per bin scales with the window length; refer it to the display size
  val[r]=db+10*Math.log10(Nd/N)-10*Math.log10(refd);meas[r]=est.meas[Math.round(kc)]?1:0;cv[r]=est.act[Math.round(kc)]?1:0}
 return{val,meas,cv}}

// ---------- jobs (worker entry) ----------
const ROWS=360,COLS=1200,NDISP=4096,FMIN=20,FMAX=22000;
function job(m,store){
 if(m.kind==='spec'){const a=store[m.a+':L'],b=store[m.a+':R'],c=m.b?store[m.b+':L']:null,d=m.b?store[m.b+':R']:null;
  return{q:specDisplay(a,b,c,d,COLS,ROWS,NDISP,FMIN,FMAX),cols:COLS,rows:ROWS}}
 if(m.kind==='render'){
  const x=store['x:L'],y=store['x:R'],t0=Date.now(),r=render(x,y,m.regions,m.params),out={yL:r.yL,yR:r.yR};
  if(r.est){const N=m.params.N,hop=m.params.hop,nreg=m.regions.filter(g=>g.kind==='noise'),mr=modelRows(r.est,N,ROWS,NDISP,FMIN,FMAX);
   // the reduction is measured where the subtraction really happens: the parts of the samples that lie inside the apply areas
   let meas=nreg;if(m.params.scope==='areas'){meas=[];for(const n of nreg)for(const a of m.regions)if(a.kind==='apply'){const q={kind:'noise',t0:Math.max(n.t0,a.t0),t1:Math.min(n.t1,a.t1),f0:Math.max(n.f0,a.f0),f1:Math.min(n.f1,a.f1)};if(q.t1-q.t0>.02&&q.f1>q.f0*1.05)meas.push(q)}}
   out.model={val:mr.val,meas:mr.meas,cv:mr.cv,neff:r.est.neff,cover:r.est.cover,frames:r.est.frames};
   out.noiseRed=null;if(meas.length){const ein=areaEnergy(x,y,meas,N,hop),eout=areaEnergy(r.yL,r.yR,meas,N,hop);out.noiseRed=10*Math.log10((eout+1e-30)/(ein+1e-30))}}
  {let ex=0,ey=0;for(let i=0;i<x.length;i++){ex+=x[i]*x[i]+y[i]*y[i];ey+=out.yL[i]*out.yL[i]+out.yR[i]*out.yR[i]}out.lvl=10*Math.log10((ey+1e-20)/(ex+1e-20))}
  const cl=m.truth?store['c:L']:null,cr=m.truth?store['c:R']:null;
  if(cl){const n=x.length;let sc=0,e0=0,e1=0,m0=0,m1=0;const a=Math.round(2.4*FS),b=Math.round(17*FS);
   for(let i=0;i<n;i++){const c=.5*(cl[i]*cl[i]+cr[i]*cr[i]);sc+=c;const d0=.5*((x[i]-cl[i])**2+(y[i]-cr[i])**2),d1=.5*((out.yL[i]-cl[i])**2+(out.yR[i]-cr[i])**2);e0+=d0;e1+=d1;if(i>=a&&i<b){m0+=d0;m1+=d1}}
   let sm=0;for(let i=a;i<b;i++)sm+=.5*(cl[i]*cl[i]+cr[i]*cr[i]);
   out.snr0=10*Math.log10(sc/(e0+1e-30));out.snr1=10*Math.log10(sc/(e1+1e-30));out.msnr0=10*Math.log10(sm/(m0+1e-30));out.msnr1=10*Math.log10(sm/(m1+1e-30))}
  out.specY=specDisplay(out.yL,out.yR,null,null,COLS,ROWS,NDISP,FMIN,FMAX);out.specR=specDisplay(x,y,out.yL,out.yR,COLS,ROWS,NDISP,FMIN,FMAX);
  out.ms=Date.now()-t0;return out}
 throw new Error('unknown job '+m.kind)}
return{fft,hann,e1,lsaGain,nFrames,mirrorPad,specDisplay,rowMap,collectFrames,estimate,render,areaEnergy,modelRows,job,ROWS,COLS,NDISP,FMIN,FMAX,FS}
}
const DEF={reduction:24,sens:0,tau:150,linked:true,ftime:40,fpitch:.5,extend:1};
const PRESET={draft:{N:4096,hop:1024},final:{N:8192,hop:512}};

/** The artifact's `paramsFor(q)` with its state passed in: the settings `P`, and whether any
 *  area is an apply area. */
export function artifactParams(q, P, anyApply) {
  return Object.assign({}, P, PRESET[q], { scope: anyApply ? "areas" : "whole", minFrames: 3, tsnr: true, smoothF: false });
}
export const artifactNoise = NRDSP();
export const ARTIFACT_DEF = DEF;
export const ARTIFACT_PRESET = PRESET;

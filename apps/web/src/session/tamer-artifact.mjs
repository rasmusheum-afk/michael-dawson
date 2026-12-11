// The owner's High-End Tamer artifact (attachment of 2026-12-10, daw-artifacts-source.zip,
// high-end-tamer.html, SHA-256 96f8fb4cfabda9cd71cbaa9064a11f9a1aaff553a68108a8bec380ce2b4d9433):
// its DSP (`TMDSP`: the render, the cut and spectrum pictures and the markers), kept only to prove
// that the Spectral Attenuator makes what the artifact makes (tamer-parity.test.ts). Lines 293–421
// of that file are copied unchanged below this header; the header stands in for the page around
// them (the demo material, the worker pool, playback and the drawing), and the exports at the end
// name what the test calls. Nothing here runs in the app.
/* eslint-disable */
function TMDSP(){
"use strict";
const TAU=Math.PI*2,FS=48000;
const clamp=(v,a,b)=>v<a?a:v>b?b:v;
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
function nFrames(n,N,hop){return Math.floor((N+n-1)/hop)+1}
function mirrorPad(x,N,nfr,hop){const n=x.length,Lp=(nfr-1)*hop+N,y=new Float32Array(Lp),per=Math.max(1,2*(n-1));
 for(let i=0;i<Lp;i++){let j=i-N;j=((j%per)+per)%per;if(j>=n)j=per-j;y[i]=x[j]}return y}
function fwd2(xl,xr,s,N,win,re,im){for(let i=0;i<N;i++){const w=win[i];re[i]=xl[s+i]*w;im[i]=xr[s+i]*w}fft(re,im,false)}

// ---------- display spectrogram: log frequency rows from DF0 to DF1, dB re a full-scale sine as bytes over -120..0 ----------
const COLS=800,ROWS=240,DF0=1000,DF1=20000,NDISP=4096,DBMIN=-120;
function rowMap(rows,Nd){const nb=Nd/2+1,df=FS/Nd,k0=new Int32Array(rows),k1=new Int32Array(rows),fr=new Float32Array(rows);
 for(let r=0;r<rows;r++){const lo=DF0*Math.pow(DF1/DF0,r/rows)/df,hi=DF0*Math.pow(DF1/DF0,(r+1)/rows)/df,a=Math.max(1,Math.ceil(lo)),b=Math.min(nb-1,Math.ceil(hi)-1);
  if(b>=a&&hi-lo>=1){k0[r]=a;k1[r]=b;fr[r]=-1}else{const kc=clamp((lo+hi)/2,1,nb-2),i=Math.floor(kc);k0[r]=i;k1[r]=i+1;fr[r]=kc-i}}
 return{k0,k1,fr}}
function specDisplay(aL,aR,bL,bR){
 const n=aL.length,Nd=NDISP,win=hann(Nd),nb=Nd/2+1,re=new Float64Array(Nd),im=new Float64Array(Nd),rm=rowMap(ROWS,Nd),out=new Uint8Array(COLS*ROWS),P=new Float64Array(nb),ref=(Nd/4)*(Nd/4),per=Math.max(1,2*(n-1));
 for(let c=0;c<COLS;c++){const s0=Math.round((c+.5)*n/COLS-Nd/2);
  for(let i=0;i<Nd;i++){let j=s0+i;j=((j%per)+per)%per;if(j>=n)j=per-j;const w=win[i];re[i]=(bL?aL[j]-bL[j]:aL[j])*w;im[i]=(bR?aR[j]-bR[j]:aR[j])*w}
  fft(re,im,false);
  for(let k=0;k<nb;k++){const k2=(Nd-k)&(Nd-1),a=(re[k]+re[k2])*.5,b=(im[k]-im[k2])*.5,c2=(im[k]+im[k2])*.5,d=(re[k]-re[k2])*.5;P[k]=(a*a+b*b+c2*c2+d*d)*.5/ref}
  for(let r=0;r<ROWS;r++){let db;const a=rm.k0[r],b=rm.k1[r];
   if(rm.fr[r]<0){let s=0;for(let k=a;k<=b;k++)s+=P[k];db=10*Math.log10(s/(b-a+1)+1e-13)}else{const d0=10*Math.log10(P[a]+1e-13),d1=10*Math.log10(P[b]+1e-13);db=d0+(d1-d0)*rm.fr[r]}
   out[r*COLS+c]=clamp(Math.round((db-DBMIN)/-DBMIN*255),0,255)}}
 return out}

// ---------- the tamer ----------
// P: {N,hop,depth 0..1,sens 0..1,speed 0..1,sharp (octaves),lo,hi,linked,maxCut}
const thrOf=s=>8*Math.pow(.25,s);                       // 8 dB at the lowest sensitivity, 2 dB at the highest
const tauOf=sp=>.8*Math.pow(.025/.8,sp);                // 800 ms (smooth) down to 25 ms (quick), in seconds
function render(L,R,P){
 const n=L.length,N=P.N,hop=P.hop,nb=N/2+1,df=FS/N,nfr=nFrames(n,N,hop),win=hann(N),norm=.375*N/hop;
 const w=P.sharp||1/8,inner=w*1.0,outer=w*3.6,edgeO=1/3;
 // bins that matter: the range plus the room the baseline and the edge fades need
 const kA=Math.max(2,Math.floor(P.lo/Math.pow(2,.9)/df)),kB=Math.min(nb-1,Math.ceil(P.hi*Math.pow(2,.9)/df)),nw=kB-kA+1;
 const xl=mirrorPad(L,N,nfr,hop),xr=mirrorPad(R,N,nfr,hop),re=new Float64Array(N),im=new Float64Array(N),nch=P.linked?1:2;
 // pass 1: power spectra
 const PW=[];for(let c=0;c<nch;c++)PW.push(new Float32Array(nfr*nw));
 for(let m=0;m<nfr;m++){fwd2(xl,xr,m*hop,N,win,re,im);
  for(let k=kA;k<=kB;k++){const k2=(N-k)&(N-1),a=(re[k]+re[k2])*.5,b=(im[k]-im[k2])*.5,c=(im[k]+im[k2])*.5,d=(re[k]-re[k2])*.5,pl=a*a+b*b,pr=c*c+d*d,o=m*nw+k-kA;
   if(nch===1)PW[0][o]=.5*(pl+pr);else{PW[0][o]=pl;PW[1][o]=pr}}}
 // pass 2: smooth over time in both directions
 const aco=Math.exp(-hop/FS/tauOf(P.speed)),S=[];
 for(let c=0;c<nch;c++){const p=PW[c],f=new Float32Array(p.length),s=new Float32Array(p.length);
  for(let j=0;j<nw;j++){let v=p[j];for(let m=0;m<nfr;m++){const o=m*nw+j;v=aco*v+(1-aco)*p[o];f[o]=v}
   v=p[(nfr-1)*nw+j];for(let m=nfr-1;m>=0;m--){const o=m*nw+j;v=aco*v+(1-aco)*p[o];s[o]=.5*(f[o]+v)}}
  S.push(s)}
 // pass 3: excess and cut for every frame and bin
 const h=Math.pow(2,w/2),ix=(k,e)=>Math.round(k*Math.pow(2,e)),T=thrOf(P.sens),kn=2,cmax=P.maxCut;
 const tb=[];for(let k=kA;k<=kB;k++){const cl=(v)=>clamp(v,kA,kB);
  tb.push([cl(Math.round(k/h)),cl(Math.round(k*h)),cl(ix(k,-outer)),cl(ix(k,-inner)),cl(ix(k,inner)),cl(ix(k,outer)),(ix(k,-inner)>=kA),(ix(k,inner)<=kB)])}
 // range weight: raised cosine over a third of an octave, 0.5 at the edge
 const rw=new Float32Array(nw);for(let j=0;j<nw;j++){const f=(kA+j)*df,a=Math.log2(f/P.lo)/edgeO,b=Math.log2(P.hi/f)/edgeO,sm=t=>t<=-.5?0:t>=.5?1:.5+.5*Math.sin(Math.PI*t);rw[j]=sm(a)*sm(b)}
 const CUT=[];for(let c=0;c<nch;c++)CUT.push(new Float32Array(nfr*nw));const DBG=P.dbg?(P.dbg.E=new Float32Array(nch*nfr*nw)):null;
 const cs=new Float64Array(nw+1),lf=new Float64Array(nw),cl=new Float64Array(nw+1);
 for(let c=0;c<nch;c++){const s=S[c],cut=CUT[c];
  for(let m=0;m<nfr;m++){const o=m*nw;cs[0]=0;for(let j=0;j<nw;j++)cs[j+1]=cs[j]+s[o+j];
   for(let j=0;j<nw;j++){const t=tb[j],a=t[0]-kA,b=t[1]-kA;lf[j]=10*Math.log10((cs[b+1]-cs[a])/(b-a+1)+1e-20)}
   cl[0]=0;for(let j=0;j<nw;j++)cl[j+1]=cl[j]+lf[j];
   for(let j=0;j<nw;j++){if(rw[j]<=1e-4)continue;const t=tb[j];let sum=0,cnt=0;
    if(t[6]){const a=t[2]-kA,b=t[3]-kA;if(b>=a){sum+=cl[b+1]-cl[a];cnt+=b-a+1}}
    if(t[7]){const a=t[4]-kA,b=t[5]-kA;if(b>=a){sum+=cl[b+1]-cl[a];cnt+=b-a+1}}
    if(!cnt)continue;const E0=lf[j]-sum/cnt;if(DBG)DBG[(c*nfr+m)*nw+j]=E0;const E=E0-T;let v=E<=-kn?0:E<kn?(E+kn)*(E+kn)/(4*kn):E;
    v*=P.depth*(P.k||2)*rw[j];cut[o+j]=cmax*Math.tanh(v/cmax)}}}
 // pass 4: apply, adding back only the change
 const oL=new Float64Array(xl.length),oR=new Float64Array(xl.length),G0=new Float64Array(nb),G1=new Float64Array(nb);
 for(let m=0;m<nfr;m++){
  let any=false;for(let c=0;c<nch&&!any;c++){const o=m*nw,cut=CUT[c];for(let j=0;j<nw;j++)if(cut[o+j]>.02){any=true;break}}
  if(!any)continue;
  fwd2(xl,xr,m*hop,N,win,re,im);
  // unpack both channels, scale, pack again
  const o=m*nw;G0.fill(1);G1.fill(1);
  for(let j=0;j<nw;j++){const g0=Math.pow(10,-CUT[0][o+j]/20),g1=nch===1?g0:Math.pow(10,-CUT[1][o+j]/20);G0[kA+j]=g0;G1[kA+j]=g1}
  for(let k=0;k<nb;k++){const k2=(N-k)&(N-1),xlr=(re[k]+re[k2])*.5,xli=(im[k]-im[k2])*.5,xrr=(im[k]+im[k2])*.5,xri=-(re[k]-re[k2])*.5,d0=G0[k]-1,d1=G1[k]-1,ylr=d0*xlr,yli=d0*xli,yrr=d1*xrr,yri=d1*xri;
   re[k]=ylr-yri;im[k]=yli+yrr;if(k>0&&k<nb-1){const q=N-k;re[q]=ylr+yri;im[q]=-yli+yrr}}
  fft(re,im,true);const s=m*hop;for(let i=0;i<N;i++){const wv=win[i];oL[s+i]+=re[i]*wv;oR[s+i]+=im[i]*wv}}
 const yL=new Float32Array(n),yR=new Float32Array(n),g=1/norm;
 for(let i=0;i<n;i++){yL[i]=L[i]+oL[i+N]*g;yR[i]=R[i]+oR[i+N]*g}
 return{yL,yR,CUT,nw,kA,nfr,N,hop,df}}

// ---------- results for the display ----------
// the cut as display rows and columns, in tenths of a dB
function cutDisplay(r,n){const{CUT,nw,kA,nfr,N,hop,df}=r,out=new Uint8Array(COLS*ROWS),rows=[];
 for(let q=0;q<ROWS;q++){const lo=DF0*Math.pow(DF1/DF0,q/ROWS)/df,hi=DF0*Math.pow(DF1/DF0,(q+1)/ROWS)/df;let a=Math.max(kA,Math.round(lo)),b=Math.min(kA+nw-1,Math.max(a,Math.round(hi)-1));rows.push([a-kA,Math.max(b-kA,a-kA)])}
 for(let c=0;c<COLS;c++){const tc=(c+.5)*n/COLS,m=clamp(Math.round((tc+N/2)/hop),0,nfr-1),o=m*nw;
  for(let q=0;q<ROWS;q++){const[a,b]=rows[q];if(a>=nw||b<0)continue;let v=0;for(const cut of CUT){let s=0,cnt=0;for(let j=Math.max(0,a);j<=Math.min(nw-1,b);j++){s+=cut[o+j];cnt++}if(cnt&&s/cnt>v)v=s/cnt}
   out[q*COLS+c]=clamp(Math.round(v*10),0,255)}}
 return out}
// typical cut per frequency over the whole file, and the strongest persistent resonances
function markers(r){const{CUT,nw,kA,nfr,df}=r,avg=new Float64Array(nw);let cnt=0;
 for(let m=0;m<nfr;m+=2){let any=false;for(let j=0;j<nw;j++)for(const cut of CUT)if(cut[m*nw+j]>.02){any=true}if(!any)continue;cnt++;for(let j=0;j<nw;j++){let v=0;for(const cut of CUT)v=Math.max(v,cut[m*nw+j]);avg[j]+=v}}
 if(!cnt)return[];for(let j=0;j<nw;j++)avg[j]/=nfr/2;
 const sm=new Float64Array(nw),hw=Math.max(1,Math.round(nw*0.004));for(let j=0;j<nw;j++){let s=0,c=0;for(let d=-hw;d<=hw;d++){const i=j+d;if(i>=0&&i<nw){s+=avg[i];c++}}sm[j]=s/c}
 // a peak can be a flat top: take the centre of the part above 60 % of its height, weighted in log frequency
 const pk=[];for(let j=1;j<nw-1;j++)if(sm[j]>=sm[j-1]&&sm[j]>sm[j+1]&&sm[j]>.7){let a=j,b=j;while(a>0&&sm[a-1]>=sm[j]*.6&&j-a<nw*.03)a--;while(b<nw-1&&sm[b+1]>=sm[j]*.6&&b-j<nw*.03)b++;
  let sw=0,sx=0;for(let i=a;i<=b;i++){sw+=sm[i];sx+=sm[i]*Math.log((kA+i)*df)}pk.push([sm[j],Math.exp(sx/sw)])}
 pk.sort((a,b)=>b[0]-a[0]);const out=[];for(const[v,f]of pk){if(out.every(o=>Math.abs(Math.log2(o.f/f))>.3))out.push({f,db:v});if(out.length>=4)break}
 return out.sort((a,b)=>a.f-b.f)}
// long-term spectrum in 1/6 octave bands from 1.5 to 18 kHz (dB), for the demo-only distance to the intended mix
function ltBands(L,R){const N=4096,win=hann(N),re=new Float64Array(N),im=new Float64Array(N),nb=N/2+1,df=FS/N,acc=new Float64Array(nb);let c=0;
 for(let s=0;s+N<=L.length;s+=2048){for(let i=0;i<N;i++){re[i]=L[s+i]*win[i];im[i]=R[s+i]*win[i]}fft(re,im,false);for(let k=0;k<nb;k++){const k2=(N-k)&(N-1),a=(re[k]+re[k2])*.5,b=(im[k]-im[k2])*.5,cc=(im[k]+im[k2])*.5,d=(re[k]-re[k2])*.5;acc[k]+=a*a+b*b+cc*cc+d*d}c++}
 const out=[];for(let f=1500;f<18000;f*=Math.pow(2,1/6)){const a=Math.round(f/df),b=Math.max(a,Math.round(f*Math.pow(2,1/6)/df)-1);let s=0;for(let k=a;k<=b;k++)s+=acc[k];out.push(10*Math.log10(s/((b-a+1)*c)+1e-20))}
 return out}
const meanAbs=(a,b)=>{let s=0;for(let i=0;i<a.length;i++)s+=Math.abs(a[i]-b[i]);return s/a.length};

// ---------- jobs ----------
function job(m,store){
 if(m.kind==='spec'){const a=m.a;return{q:specDisplay(store[a+':L'],store[a+':R'],m.b?store[m.b+':L']:null,m.b?store[m.b+':R']:null)}}
 if(m.kind==='render'){const t0=Date.now(),x=store['x:L'],y=store['x:R'],r=render(x,y,m.params),out={yL:r.yL,yR:r.yR};
  out.cutQ=cutDisplay(r,x.length);out.marks=markers(r);
  out.specY=specDisplay(out.yL,out.yR,null,null);
  let pk=0,sum=0,cnt=0;for(const cut of r.CUT)for(let i=0;i<cut.length;i++){if(cut[i]>pk)pk=cut[i];if(cut[i]>.02){sum+=cut[i];cnt++}}
  out.peakCut=pk;out.meanCut=cnt?sum/cnt:0;
  let ex=0,ey=0;for(let i=0;i<x.length;i++){ex+=x[i]*x[i]+y[i]*y[i];ey+=out.yL[i]*out.yL[i]+out.yR[i]*out.yR[i]}out.lvl=10*Math.log10((ey+1e-20)/(ex+1e-20));
  if(m.truth){const rl=store['r:L'],rr=store['r:R'],bx=ltBands(x,y),by=ltBands(out.yL,out.yR),br=ltBands(rl,rr);out.dist0=meanAbs(bx,br);out.dist1=meanAbs(by,br)}
  out.ms=Date.now()-t0;return out}
 throw new Error('unknown job '+m.kind)}
return{fft,hann,render,cutDisplay,markers,ltBands,specDisplay,job,thrOf,tauOf,COLS,ROWS,DF0,DF1,FS}
}
const TM = TMDSP();
/** The artifact's render, its cut picture, markers and spectrum picture, and its `job`'s figures. */
export const artifactTamer = TM;
/** The artifact's settings for a render (its `paramsFor('final')`), from its own state names. */
export function artifactParams(S) {
  const PRESET = { print: { N: 4096, draft: 1024, final: 512 }, live: { N: 2048, draft: 512, final: 512 } };
  const pr = PRESET[S.print ? "print" : "live"];
  return { N: pr.N, hop: pr.final, depth: S.depth / 100, sens: S.sens / 2, speed: S.speed / 100, sharp: S.sharp, lo: S.lo, hi: S.hi, linked: S.linked, maxCut: 12 };
}

// The owner's Quad Chorus artifact (attachment of 2026-12-10, daw-artifacts-source.zip,
// quad-chorus.html, SHA-256 c45e910fb89657bbc8fdde0d61c9f2f75b33b2a5b3f32a8b63688a94f6759809):
// its four modules, its territory filter, its render pipeline and its remix, kept only to prove
// that Chorus makes what the artifact makes (chorus-parity.test.ts). Lines 204–387 (the DSP core),
// 400–401, 404–405, 408–421, 430, 433–445, 448–465, 518–524, 540–546, 552–568 and 571–604 of that
// file are copied unchanged below this header; the header stands in for the page around them (the
// sample rate, now a setting, the worker pool, which runs each job on this thread, the audio
// buffers and the drawing). Nothing here runs in the app.
/* eslint-disable */
let FS = 48000;
const BPM = 100;
let SRC = null, srcId = 0;
const uiStatus = () => {}, uiCollision = () => {}, uiReady = () => {}, uiInfo = () => {}, uiStage = () => {};
const Pool = { run: async (msg) => D.job(msg.kind === "mod" && !msg.x ? { ...msg, x: SRC.mono } : msg) };
const audioBuf = (L, R) => ({ L, R });
const Play = { lv: {}, out: null, setBuffers(mix, wet, mono) { this.out = { mix, wet, mono }; } };
function DSP(){
"use strict";
const TAU=Math.PI*2,LN1000=Math.log(1000),C_AIR=343;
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
function sqrtHann(n){const w=new Float32Array(n);for(let i=0;i<n;i++)w[i]=Math.sqrt(0.5-0.5*Math.cos(TAU*i/n));return w}

// ---------- biquads ----------
function biquad(type,fc,fs,Q){const w=TAU*fc/fs,cw=Math.cos(w),sw=Math.sin(w),al=sw/(2*Q);let b0,b1,b2;
 if(type==='lp'){b0=(1-cw)/2;b1=1-cw;b2=b0}else{b0=(1+cw)/2;b1=-(1+cw);b2=b0}const a0=1+al;return[b0/a0,b1/a0,b2/a0,-2*cw/a0,(1-al)/a0]}
function biquadRun(x,c){let x1=0,x2=0,y1=0,y2=0;for(let i=0;i<x.length;i++){const xi=x[i],y=c[0]*xi+c[1]*x1+c[2]*x2-c[3]*y1-c[4]*y2;x2=x1;x1=xi;y2=y1;y1=y;x[i]=y}return x}
function zeroPhase(x,c){biquadRun(x,c);x.reverse();biquadRun(x,c);x.reverse();return x}

// ---------- fractional reads: 8-point windowed sinc, circular, 512 phases ----------
const TAPS=8,PH=512;
const SINC=(()=>{const t=new Float32Array((PH+1)*TAPS);for(let p=0;p<=PH;p++){const fr=p/PH;let s=0;
 for(let k=0;k<TAPS;k++){const x=(k-3)-fr,sc=Math.abs(x)<1e-9?1:Math.sin(Math.PI*x)/(Math.PI*x),v=sc*(0.5+0.5*Math.cos(Math.PI*x/4));t[p*TAPS+k]=v;s+=v}
 for(let k=0;k<TAPS;k++)t[p*TAPS+k]/=s}return t})();
function rd(x,N,p){let i0=Math.floor(p);const ph=(p-i0)*PH,ip=ph|0,w=ph-ip,o=ip*TAPS;i0=((i0%N)+N)%N;let s=0;const b=i0-3;
 if(b>=0&&b+7<N){for(let k=0;k<TAPS;k++)s+=(SINC[o+k]*(1-w)+SINC[o+TAPS+k]*w)*x[b+k]}
 else{for(let k=0;k<TAPS;k++){let j=(b+k)%N;if(j<0)j+=N;s+=(SINC[o+k]*(1-w)+SINC[o+TAPS+k]*w)*x[j]}}
 return s}
// linear read of a control-rate array at fractional index, circular
function cr(a,pos){const L=a.length;let i=Math.floor(pos);const f=pos-i;i=((i%L)+L)%L;const j=i+1===L?0:i+1;return a[i]*(1-f)+a[j]*f}

// ---------- helpers ----------
// band-limited noise at a control rate, zero mean, unit RMS, periodic over the array
function bpNoise(L,rate,fc,Q,seed){const r=rng(seed),x=new Float32Array(L);for(let i=0;i<L;i++)x[i]=randn(r);
 const w=TAU*clamp(fc,0.02,rate*0.4)/rate,sw=Math.sin(w),cw=Math.cos(w),al=sw/(2*Q),a0=1+al,b0=al/a0,b2=-al/a0,a1=-2*cw/a0,a2=(1-al)/a0,y=new Float32Array(L);
 let x1=0,x2=0,y1=0,y2=0;for(let pass=0;pass<3;pass++)for(let i=0;i<L;i++){const xi=x[i],yo=b0*xi+b2*x2-a1*y1-a2*y2;x2=x1;x1=xi;y2=y1;y1=yo;if(pass===2)y[i]=yo}
 let m=0;for(let i=0;i<L;i++)m+=y[i];m/=L;let e=0;for(let i=0;i<L;i++){y[i]-=m;e+=y[i]*y[i]}const g=e>0?1/Math.sqrt(e/L):0;for(let i=0;i<L;i++)y[i]*=g;return y}
function rmsOf(L,R){let e=0;const n=L.length;for(let i=0;i<n;i++)e+=L[i]*L[i]+(R?R[i]*R[i]:0);return Math.sqrt(e/(n*(R?2:1)))}
function normTo(L,R,target){const r=rmsOf(L,R),g=r>0?target/r:1;for(let i=0;i<L.length;i++){L[i]*=g;R[i]*=g}}
function lpFilt(L,R,fc,fs){const c=biquad('lp',fc,fs,.707);biquadRun(L,c);if(R)biquadRun(R,c)}
function sat(L,R,drive){const g=1+drive,n=1/Math.tanh(g);for(let i=0;i<L.length;i++){L[i]=Math.tanh(g*L[i])*n;if(R)R[i]=Math.tanh(g*R[i])*n}}
function phraseGaps(x,N,fs){const blk=Math.round(.01*fs),nb=Math.floor(N/blk),lv=new Float32Array(nb);
 for(let b=0;b<nb;b++){let s=0;for(let i=b*blk,e=i+blk;i<e;i++)s+=x[i]*x[i];lv[b]=10*Math.log10(s/blk+1e-12)}
 const srt=Float32Array.from(lv).sort(),ref=srt[Math.floor(srt.length*.95)],thr=ref-38,gaps=[];let a=-1;
 for(let b=0;b<=nb;b++){const q=b<nb&&lv[b]<thr;if(q&&a<0)a=b;else if(!q&&a>=0){if(b-a>=6)gaps.push({a:a*.01,b:b*.01});a=-1}}
 return gaps}
const tr200=(D,N,fs,pitch)=>{const n=Math.ceil(N/fs*200),dly=new Float32Array(n),pit=new Float32Array(n),L=D.length,cs=L/(N/fs*200);
 for(let i=0;i<n;i++){const p=i*cs;dly[i]=cr(D,p)/fs*1000;pit[i]=pitch?pitch(p):0}return{dly,pit}};

// ---------- Doubler: a copy read from a second "machine" whose speed wows ----------
function genDoubler(x,N,fs,p){
 const dur=N/fs,rate=1000,Lc=Math.ceil(dur*rate),D=new Float32Array(Lc),base=p.delay*fs/1000;let pitchFn=null;
 if(p.mode==='tape'){
  const w=bpNoise(Lc,rate,p.rate,1.2,p.seed*7+1),f=bpNoise(Lc,rate,7.5,1.5,p.seed*7+2),I=new Float64Array(Lc);let acc=0,m=0;
  for(let i=0;i<Lc;i++){const s=(p.wow*w[i]+p.flutter*f[i])/1731;acc+=s/rate;I[i]=acc;m+=acc}m/=Lc;
  for(let i=0;i<Lc;i++)D[i]=base-(I[i]-m)*fs;
  pitchFn=q=>{const i=Math.floor(q);return 1731*(p.wow*w[i%Lc]+p.flutter*f[i%Lc])/1731}}
 else{
  const gaps=phraseGaps(x,N,fs),K=gaps.length,r=rng(p.seed*13+5),off=[];for(let k=0;k<K;k++)off.push(p.scatter*(2*r()-1)*fs/1000);
  if(K===0)D.fill(base);
  else for(let i=0;i<Lc;i++){const t=i/rate;let ks=K-1;for(let k=0;k<K;k++){if(gaps[k].a<=t)ks=k;else break}
   const g=gaps[ks],prev=(ks-1+K)%K,len=Math.max(.02,Math.min(p.slew/1000,g.b-g.a-.01)),u=clamp((t-(g.a+.005))/len,0,1),s=u*u*(3-2*u),inGap=t>=g.a;
   D[i]=base+(inGap?off[prev]*(1-s)+off[ks]*s:off[ks])}
  pitchFn=q=>{const i=Math.floor(q),j=Math.min(Lc-1,i+1);return -1731*(D[j]-D[i])/(fs/rate)}}
 const L=new Float32Array(N),R=new Float32Array(N),y=new Float32Array(N),k=fs/rate;
 for(let n=0;n<N;n++)y[n]=rd(x,N,n-cr(D,n/k));
 if(p.age>.01){const c=biquad('lp',16000*Math.pow(.3,p.age),fs,.707);biquadRun(y,c);sat(y,null,p.age*2.2);
  const r2=rng(p.seed*3+9),amp=rmsOf(x)*Math.pow(10,(-80+30*p.age)/20);let lp=0;for(let n=0;n<N;n++){lp+=.5*(randn(r2)-lp);y[n]+=amp*lp}}
 const a=(p.pan+1)*Math.PI/4,gl=Math.cos(a),gr=Math.sin(a);for(let n=0;n<N;n++){L[n]=y[n]*gl;R[n]=y[n]*gr}
 normTo(L,R,rmsOf(x));
 return{L,R,mean:p.delay,trace:tr200(D,N,fs,pitchFn)}}

// ---------- Chorus: modulated delay voices ----------
function chorusVoices(p,dur){const V=p.voices,out=[],r=rng(p.seed*11+3),ph0=TAU*r();
 for(let v=0;v<V;v++){const c0=Math.max(1,Math.round(p.rate*dur)),cyc=p.rate*dur<1?p.rate*dur:Math.max(1,c0+(V>1?(v%3)-1:0)),f=cyc/dur;
  out.push({f,ph:ph0+TAU*v/V,center:p.delay*(V>1?1+.18*(v/(V-1)-.5):1)})}
 return out}
function lfo(th,shape){const s=Math.sin(th),u=((th/TAU)%1+1)%1,t=u<.25?4*u:u<.75?2-4*u:4*u-4;return(1-shape)*s+shape*t}
function genChorus(x,N,fs,p){
 const dur=N/fs,V=p.voices,vs=chorusVoices(p,dur),L=new Float32Array(N),R=new Float32Array(N),g=1/Math.sqrt(V),fb=p.fb;
 const mn=1.2*fs/1000;
 for(let v=0;v<V;v++)for(let ch=0;ch<2;ch++){const o=vs[v],w=TAU*o.f/fs,ph=o.ph+ch*Math.PI*p.stereo,c=o.center*fs/1000,dp=p.depth*fs/1000,tgt=ch?R:L;
  if(Math.abs(fb)<.01){for(let n=0;n<N;n++){const d=Math.max(mn,c+dp*lfo(w*n+ph,.25));tgt[n]+=g*rd(x,N,n-d)}}
  else{const buf=new Float32Array(N);for(let pass=0;pass<2;pass++)for(let n=0;n<N;n++){const d=Math.max(mn,c+dp*lfo(w*n+ph,.25)),y=rd(buf,N,n-d);buf[n]=x[n]+fb*y;if(pass===1)tgt[n]+=g*y}}}
 if(p.char>.01){lpFilt(L,R,19000*Math.pow(.27,p.char),fs);sat(L,R,p.char*1.6);const r2=rng(p.seed+77),amp=rmsOf(x)*Math.pow(10,(-78+28*p.char)/20);for(let n=0;n<N;n++){L[n]+=amp*randn(r2);R[n]+=amp*randn(r2)}}
 normTo(L,R,rmsOf(x));
 return{L,R,mean:p.delay,trace:{}}}

// ---------- Choir: voices with bounded pitch and timing wander, plus formant spread ----------
function formantBank(x,N,fs,semis){
 const Nw=2048,hop=512,half=1024,win=sqrtHann(Nw),F=Math.ceil(N/hop),SR=new Float32Array(F*(half+1)),SI=new Float32Array(F*(half+1)),LE=new Float32Array(F*(half+1)),
  re=new Float32Array(Nw),im=new Float32Array(Nw),r2=new Float32Array(Nw),i2=new Float32Array(Nw),Q=48;
 for(let m=0;m<F;m++){const base=m*hop-half;for(let i=0;i<Nw;i++){let j=(base+i)%N;if(j<0)j+=N;re[i]=x[j]*win[i];im[i]=0}
  fft(re,im,false);const o=m*(half+1);
  for(let k=0;k<=half;k++){SR[o+k]=re[k];SI[o+k]=im[k];const lm=Math.log(Math.hypot(re[k],im[k])+1e-5);r2[k]=lm;if(k>0&&k<half)r2[Nw-k]=lm;i2[k]=0;if(k>0&&k<half)i2[Nw-k]=0}
  fft(r2,i2,true);for(let q=Q+1;q<Nw-Q;q++)r2[q]=0;for(let q=0;q<Nw;q++)i2[q]=0;fft(r2,i2,false);
  for(let k=0;k<=half;k++)LE[o+k]=r2[k]}
 return semis.map(semi=>{if(Math.abs(semi)<.05)return x;const ratio=Math.pow(2,semi/12),out=new Float32Array(N);
  for(let m=0;m<F;m++){const o=m*(half+1);
   for(let k=0;k<=half;k++){const q=k/ratio,i0=Math.min(half-1,Math.floor(q)),fr=Math.min(1,q-i0),w=LE[o+i0]*(1-fr)+LE[o+i0+1]*fr,gn=Math.exp(clamp(w-LE[o+k],-2.3,2.3));
    re[k]=SR[o+k]*gn;im[k]=SI[o+k]*gn;if(k>0&&k<half){re[Nw-k]=re[k];im[Nw-k]=-im[k]}}
   im[0]=0;im[half]=0;fft(re,im,true);const base=m*hop-half;
   for(let i=0;i<Nw;i++){let j=(base+i)%N;if(j<0)j+=N;out[j]+=re[i]*win[i]*.5}}
  return out})}
function choirVoices(p,dur){const V=p.voices,r=rng(p.seed*101+7),vs=[],order=[],o2=[];for(let v=0;v<V;v++){order.push({v,k:r()});o2.push({v,k:r()})}order.sort((a,b)=>a.k-b.k);o2.sort((a,b)=>a.k-b.k);
 const binOf=[];o2.forEach((e,i)=>{binOf[e.v]=Math.round(((i/Math.max(1,V-1))*2-1)*2)});
 for(let rank=0;rank<V;rank++){const v=order[rank].v,rr=rng(p.seed*1000+v*17+1),bin=binOf[v];
  vs[v]={rank,pan:p.width*((rank/Math.max(1,V-1))*2-1)*(.85+.15*rr()),lvl:Math.pow(10,(rr()-.5)*3/20),base:12+(p.shift||0)+p.scatter*rr(),bin,wf:.25+.7*rr(),vr:p.vibRate*(.9+.2*rr()),ph:TAU*rr(),seed:p.seed*1000+v}}
 return vs}
function genChoir(x,N,fs,p){
 const dur=N/fs,V=p.voices,vs=choirVoices(p,dur),rate=500,Lc=Math.ceil(dur*rate),L=new Float32Array(N),R=new Float32Array(N),k=fs/rate,g=1/Math.sqrt(V);
 const step=p.formant/2,bins=[-2,-1,0,1,2],semis=bins.map(b=>b*step),used=bins.map(b=>vs.some(v=>v.bin===b)),
  warped=formantBank(x,N,fs,semis.map((s,i)=>used[i]?s:0));
 const cents=[],meta=[];
 for(let v=0;v<V;v++){const o=vs[v],src=warped[bins.indexOf(o.bin)],wn=bpNoise(Lc,rate,o.wf,1,o.seed+3),en=bpNoise(Lc,rate,.4,1,o.seed+5),D=new Float32Array(Lc),I=new Float64Array(Lc);
  let acc=0,m=0;for(let i=0;i<Lc;i++){acc+=p.detune*wn[i]/1731/rate;I[i]=acc;m+=acc}m/=Lc;
  const cyc=Math.max(1,Math.round(o.vr*dur)),f=cyc/dur,A=p.vib/1731/(TAU*f)*fs,w=TAU*f/rate,base=o.base*fs/1000;
  for(let i=0;i<Lc;i++)D[i]=base-(I[i]-m)*fs+A*(.9+.3*en[i])*Math.sin(w*i+o.ph);
  const a=(o.pan+1)*Math.PI/4,gl=Math.cos(a)*o.lvl*g,gr=Math.sin(a)*o.lvl*g;
  for(let n=0;n<N;n++){const y=rd(src,N,n-cr(D,n/k));L[n]+=y*gl;R[n]+=y*gr}
  const tn=Math.ceil(dur*50),cv=new Float32Array(tn),cs=Lc/tn;for(let i=0;i<tn;i++){const q=Math.floor(i*cs),j=(q+1)%Lc;cv[i]=-1731*(D[j]-D[q])/k}
  cents.push(cv);meta.push({pan:o.pan,lvl:o.lvl,bin:o.bin,rank:o.rank,base:o.base})}
 if(p.air>.1){const h=Float32Array.from(L),h2=Float32Array.from(R),c=biquad('hp',6000,fs,.707),gn=Math.pow(10,p.air/20)-1;biquadRun(h,c);biquadRun(h2,c);for(let n=0;n<N;n++){L[n]+=h[n]*gn;R[n]+=h2[n]*gn}}
 normTo(L,R,rmsOf(x));
 return{L,R,mean:12+(p.shift||0)+p.scatter/2,trace:{cents},meta}}

// ---------- Leslie: crossover, drive, two rotors with inertia, Doppler, beaming, two microphones ----------
const RPS={hornS:.8,hornF:6.7,drumS:.67,drumF:5.7};
function leslieRotors(segs,N,fs,inertia,seed){
 const r=rng(seed*31+2),tH=.35*inertia,tD=1.6*inertia,aH=1-Math.exp(-1/(fs*tH)),aD=1-Math.exp(-1/(fs*tD)),wH=new Float32Array(N),wD=new Float32Array(N);
 const tgt=(s,slow,fast)=>s===0?0:s===1?slow:fast;let si=0,h=tgt(segs[0].v,RPS.hornS,RPS.hornF),d=tgt(segs[0].v,RPS.drumS,RPS.drumF),sh=0,sd=0;
 for(let n=0;n<N;n++){const t=n/fs;while(si+1<segs.length&&segs[si+1].t<=t)si++;const v=segs[si].v;
  h+=(tgt(v,RPS.hornS,RPS.hornF)-h)*aH;d+=(tgt(v,RPS.drumS,RPS.drumF)-d)*aD;wH[n]=h;wD[n]=d;sh+=h;sd+=d}
 const kH=Math.abs(sh/fs)>=1?Math.round(sh/fs)/(sh/fs):1,kD=Math.abs(sd/fs)>=1?Math.round(sd/fs)/(sd/fs):1;
 if(kH!==1)for(let n=0;n<N;n++)wH[n]*=kH;if(kD!==1)for(let n=0;n<N;n++)wD[n]*=kD;
 return{wH,wD,th0:TAU*r(),td0:TAU*r()}}
function overdrive2(x,amount){const N=x.length,g=1+7*amount,nrm=1/Math.tanh(g),z=new Float32Array(2*N);
 for(let n=0;n<N;n++){z[2*n]=Math.tanh(g*x[n])*nrm;z[2*n+1]=Math.tanh(g*rd(x,N,n+.5))*nrm}
 const K=15,h=new Float32Array(2*K+1);let s=0;for(let k=-K;k<=K;k++){const v=(k===0?.5:Math.sin(Math.PI*k/2)/(Math.PI*k))*(.5+.5*Math.cos(Math.PI*k/(K+1)));h[k+K]=v;s+=v}for(let k=0;k<h.length;k++)h[k]/=s;
 const y=new Float32Array(N);for(let n=0;n<N;n++){let a=0;for(let k=-K;k<=K;k++){const j=((2*n-k)%(2*N)+2*N)%(2*N);a+=h[k+K]*z[j]}y[n]=a}return y}
function genLeslie(x,N,fs,p){
 const segs=p.segs.length?p.segs:[{t:0,v:1}];let src=x;if(p.drive>.01)src=overdrive2(x,p.drive);
 const lo=Float32Array.from(src),c1=biquad('lp',p.xover,fs,.707);biquadRun(lo,c1);biquadRun(lo,c1);const hi=new Float32Array(N);for(let n=0;n<N;n++)hi[n]=src[n]-lo[n];
 const ro=leslieRotors(segs,N,fs,p.inertia,p.seed),rH=.2,rD=.18,hg=Math.pow(10,p.balance*6/20),dg=Math.pow(10,-p.balance*6/20),mics=p.mics,L=new Float32Array(N),R=new Float32Array(N),out=[L,R];
 let th=ro.th0,td=ro.td0,lp0=0,lp1=0;const kfs=fs/C_AIR,sm=TAU/fs;let dsum=0;
 const angH=new Float32Array(Math.ceil(N/fs*100)),angD=new Float32Array(angH.length),rpsH=new Float32Array(angH.length),rpsD=new Float32Array(angH.length),hop=Math.round(fs/100);
 const lps=[0,0];
 for(let n=0;n<N;n++){
  const ch=Math.cos(th),sh=Math.sin(th),cd=Math.cos(td),sd=Math.sin(td);
  if(n%hop<1){const i=Math.round(n/hop);if(i<angH.length){angH[i]=th;angD[i]=td;rpsH[i]=ro.wH[n];rpsD[i]=ro.wD[n]}}
  for(let m=0;m<2;m++){const mx=mics[m].x,my=mics[m].y;
   let hx=rH*ch,hy=rH*sh,ex=mx-hx,ey=my-hy,dist=Math.sqrt(ex*ex+ey*ey),dir=(ex*ch+ey*sh)/dist,u=(1+dir)/2;
   const dH=dist*kfs,gH=(.18+.82*Math.pow(u,1.5))/Math.max(dist,.3),fc=2800+9000*u,a=1-Math.exp(-TAU*fc/fs);
   let y=rd(hi,N,n-dH)*gH*hg;lps[m]+=a*(y-lps[m]);y=lps[m];
   let dx=rD*cd,dy=rD*sd;ex=mx-dx;ey=my-dy;const dist2=Math.sqrt(ex*ex+ey*ey),u2=(1+(ex*cd+ey*sd)/dist2)/2,dD=dist2*kfs,gD=(.55+.45*u2)/Math.max(dist2,.3);
   y+=rd(lo,N,n-dD)*gD*dg;out[m][n]+=y;dsum+=dH+dD}
  th+=ro.wH[n]*sm;td+=ro.wD[n]*sm}
 const hp=biquad('hp',70,fs,.707),lq=biquad('lp',9500,fs,.707);for(const o of out){biquadRun(o,hp);biquadRun(o,lq)}
 normTo(L,R,rmsOf(x));
 return{L,R,mean:dsum/(N*4)/fs*1000,trace:{angH,angD,rpsH,rpsD}}}

// ---------- territory filter: zero-phase frequency gain on a looped stem (padded so the loop edge is exact) ----------
function freqGainAt(fg,f){const u=clamp(Math.log(Math.max(f,20)/20)/LN1000,0,1)*(fg.length-1),k=Math.min(fg.length-2,Math.floor(u));return fg[k]*(1-(u-k))+fg[k+1]*(u-k)}
function applyFG(L,R,fg,fs){const N=L.length,P=Math.round(.3*fs);let Nf=1;while(Nf<N+2*P)Nf<<=1;const re=new Float32Array(Nf),im=new Float32Array(Nf);
 for(let i=0;i<N+2*P;i++){const j=((i-P)%N+N)%N;re[i]=L[j];im[i]=R[j]}
 fft(re,im,false);const half=Nf>>1,mask=Nf-1;
 for(let k=0;k<=half;k++){const g=freqGainAt(fg,k*fs/Nf),k2=(Nf-k)&mask;re[k]*=g;im[k]*=g;if(k2!==k){re[k2]*=g;im[k2]*=g}}
 fft(re,im,true);const oL=new Float32Array(N),oR=new Float32Array(N);for(let i=0;i<N;i++){oL[i]=re[i+P];oR[i]=im[i+P]}return{L:oL,R:oR}}

// ---------- job dispatcher ----------
function job(m){
 switch(m.kind){
  case'mod':{const x=m.x,N=x.length;
   if(m.m===0)return genDoubler(x,N,m.fs,m.p);if(m.m===1)return genChoir(x,N,m.fs,m.p);if(m.m===2)return genChorus(x,N,m.fs,m.p);return genLeslie(x,N,m.fs,m.p)}
  case'filt':return applyFG(m.L,m.R,m.fg,m.fs);
 }
 throw new Error('unknown job '+m.kind)}
return{fft,job,biquad,biquadRun,zeroPhase,rng,rd,cr,genDoubler,genChorus,genChoir,genLeslie,formantBank,applyFG,chorusVoices,lfo,leslieRotors,phraseGaps,rmsOf,freqGainAt,RPS,bpNoise}
}
const clamp=(v,a,b)=>v<a?a:v>b?b:v;
const D=DSP();
const SYNC=[{n:'4 bars',hz:BPM/60/16},{n:'2 bars',hz:BPM/60/8},{n:'1 bar',hz:BPM/60/4},{n:'1/2',hz:BPM/60/2},{n:'1/4',hz:BPM/60},{n:'1/8',hz:BPM/60*2}];
function snapNote(hz){let b=SYNC[0],d=1e9;for(const s of SYNC){const e=Math.abs(Math.log(hz/s.hz));if(e<d){d=e;b=s}}return b}
const NODES=6;
function defShares(){return Array.from({length:NODES},()=>[.25,.25,.25,.25])}
const flatLane=()=>[{u:0,db:0},{u:1,db:0}];
function baseState(){return{
 pow:[1,1,1,1],
 dbl:{mode:'tape',delay:28,wow:10,rate:.6,flutter:2,age:.25,scatter:25,slew:200,pan:.6,seed:1},
 cho:{voices:8,detune:12,scatter:22,vib:10,vibRate:5.6,formant:1.5,width:.8,air:1,takes:[1],take:0},
 chr:{rate:.7,depth:2.5,delay:13,voices:2,stereo:1,char:.25,fb:0,sync:0},
 les:{segs:[{u:0,v:1},{u:.375,v:2},{u:.75,v:1}],inertia:1,balance:0,drive:.2,xover:800,mics:[{x:-.6,y:.7},{x:.6,y:.7}]},
 bal:{x:.5,y:.5},trim:[0,0,0,0],mute:[0,0,0,0],solo:[0,0,0,0],feed:[0,0,0,0],order:[0,1,2,3],
 freq:defShares(),lanes:[flatLane(),flatLane(),flatLane(),flatLane()],
 neg:{center:0,separate:0,monoSafe:0,hp:100,lp:20000,width:1,mix:.45,match:1}}}
let S=baseState();
const UI={simple:true,busy:[0,0,0,0],phase:'',err:'',note:'',preset:null,selSeg:-1};
function merge(a,b){for(const k in b){if(b[k]&&typeof b[k]==='object'&&!Array.isArray(b[k]))merge(a[k],b[k]);else a[k]=Array.isArray(b[k])?b[k].slice():b[k]}return a}
function pchip(y){const n=y.length,d=[],m=new Array(n);for(let i=0;i<n-1;i++)d[i]=y[i+1]-y[i];
 m[0]=d[0];m[n-1]=d[n-2];for(let i=1;i<n-1;i++)m[i]=d[i-1]*d[i]<=0?0:2/(1/d[i-1]+1/d[i]);
 return u=>{const x=clamp(u,0,1)*(n-1),i=Math.min(n-2,Math.floor(x)),t=x-i,t2=t*t,t3=t2*t;return(2*t3-3*t2+1)*y[i]+(t3-2*t2+t)*m[i]+(-2*t3+3*t2)*y[i+1]+(t3-t2)*m[i+1]}}
function pchipN(xs,ys){const n=xs.length;if(n===1)return()=>ys[0];const h=[],d=[],m=new Array(n);
 for(let i=0;i<n-1;i++){h[i]=Math.max(1e-9,xs[i+1]-xs[i]);d[i]=(ys[i+1]-ys[i])/h[i]}
 m[0]=d[0];m[n-1]=d[n-2];for(let i=1;i<n-1;i++){if(d[i-1]*d[i]<=0)m[i]=0;else{const w1=2*h[i]+h[i-1],w2=h[i]+2*h[i-1];m[i]=(w1+w2)/(w1/d[i-1]+w2/d[i])}}
 return x=>{if(x<=xs[0])return ys[0];if(x>=xs[n-1])return ys[n-1];let i=0;while(i<n-2&&x>xs[i+1])i++;const t=(x-xs[i])/h[i],t2=t*t,t3=t2*t;return(2*t3-3*t2+1)*ys[i]+(t3-2*t2+t)*h[i]*m[i]+(-2*t3+3*t2)*ys[i+1]+(t3-t2)*h[i]*m[i+1]}}
function cumNodes(){const sh=S.freq,o=S.order,c=[[],[],[]];for(let j=0;j<NODES;j++){let a=0;for(let k=0;k<3;k++){a+=sh[j][o[k]];c[k][j]=a}}return c}
function sharesAt(fn,u){const o=S.order,c1=clamp(fn[0](u),0,1),c2=clamp(Math.max(fn[1](u),c1),0,1),c3=clamp(Math.max(fn[2](u),c2),0,1),s=[0,0,0,0];
 s[o[0]]=c1;s[o[1]]=c2-c1;s[o[2]]=c3-c2;s[o[3]]=1-c3;return s}
function terrGains(){const fn=cumNodes().map(pchip),g=[0,1,2,3].map(()=>new Float32Array(129));
 for(let i=0;i<129;i++){const s=sharesAt(fn,i/128);for(let e=0;e<4;e++)g[e][i]=Math.sqrt(4*s[e])}return g}
function hashArr(a){let h=2166136261;for(let i=0;i<a.length;i++){h^=Math.round(a[i]*4000)+8000;h=Math.imul(h,16777619)}return(h>>>0).toString(36)}
const LES_EST=2.7;
function centersMs(){const d=S.dbl,c=S.cho,h=S.chr;return[d.delay,12+c.scatter/2,h.delay,LES_EST]}
function spreadsMs(){const d=S.dbl,c=S.cho,h=S.chr;return[d.mode==='tape'?2+d.wow*.25:d.scatter/2,2+c.scatter/2,h.depth,.6]}
function sepOffsets(){const off=[0,0,0,0];if(!S.neg.separate)return off;const c=centersMs(),sp=spreadsMs(),placed=[],need=(a,b)=>Math.max(5,1.18*Math.sqrt(sp[a]*sp[a]+sp[b]*sp[b]+2.25));
 for(const m of[0,3])if(S.pow[m])placed.push({m,c:c[m]});
 for(const m of[2,1].filter(m=>S.pow[m]).sort((a,b)=>c[a]-c[b])){const lo=m===2?3-c[m]:-9,hi=m===2?38-c[m]:26;let pick=0,found=false;
  for(let d=0;d<=26&&!found;d++)for(const o of d?[d,-d]:[0]){if(o<lo||o>hi)continue;if(placed.every(p=>Math.abs(c[m]+o-p.c)>=need(m,p.m))){pick=o;found=true;break}}
  off[m]=pick;placed.push({m,c:c[m]+pick})}
 return off}
function eff(){const dur=SRC?SRC.dur:19.2,d=S.dbl,c=S.cho,h=S.chr,l=S.les,off=sepOffsets();
 return[
  {mode:d.mode,delay:d.delay,wow:d.wow,rate:d.rate,flutter:d.flutter,age:d.age,scatter:d.scatter,slew:d.slew,pan:d.pan,seed:d.seed},
  {voices:c.voices,detune:c.detune,scatter:c.scatter,vib:c.vib,vibRate:c.vibRate,formant:c.formant,width:c.width,air:c.air,seed:c.takes[c.take],shift:off[1]},
  {rate:h.sync?snapNote(h.rate).hz:h.rate,depth:h.depth,delay:Math.min(38,h.delay+off[2]),voices:h.voices,stereo:h.stereo,char:h.char,fb:h.fb,seed:3},
  {segs:l.segs.map(s=>({t:s.u*dur,v:s.v})),inertia:l.inertia,balance:l.balance,drive:l.drive,xover:l.xover,mics:l.mics.map(m=>({x:m.x,y:m.y})),seed:5}]}
function collision(){const c=centersMs(),off=sepOffsets(),sp=spreadsMs(),m=[];for(let a=0;a<4;a++){m.push([]);for(let b=0;b<4;b++){
 if(a===b||!S.pow[a]||!S.pow[b]){m[a].push(0);continue}const dd=(c[a]+off[a])-(c[b]+off[b]),v=sp[a]*sp[a]+sp[b]*sp[b]+2.25;m[a].push(Math.exp(-dd*dd/(2*v)))}}return m}
function srcOf(m){if(!S.feed[m])return-1;for(let j=m-1;j>=0;j--)if(S.pow[j])return j;return-1}
const KW1=[1.53512485958697,-2.69169618940638,1.19839281085285,-1.69065929318241,0.73248077421585],KW2=[1,-2,1,-1.99004745483398,0.99007225036621];
function kwf(x){const y=Float32Array.from(x);D.biquadRun(y,KW1);D.biquadRun(y,KW2);return y}
function loudness(L,R){const a=kwf(L),b=kwf(R),seg=4800,ns=Math.floor(L.length/seg),e=new Float64Array(ns);
 for(let s=0;s<ns;s++){let t=0;for(let i=s*seg,n=i+seg;i<n;i++)t+=a[i]*a[i]+b[i]*b[i];e[s]=t/seg}
 const z=[];for(let s=0;s+3<ns;s++)z.push((e[s]+e[s+1]+e[s+2]+e[s+3])/4);if(!z.length)return-70;
 const lk=v=>-.691+10*Math.log10(v+1e-12);let n=0,sum=0;for(const v of z)if(lk(v)>-70){sum+=v;n++}if(!n)return-70;
 const thr=lk(sum/n)-10;let n2=0,s2=0;for(const v of z)if(lk(v)>thr){s2+=v;n2++}return n2?lk(s2/n2):-70}
const C={raw:[[],[],[],[]],stem:[[],[],[],[]],cur:[null,null,null,null]};
const cap=m=>m===1?4:1;
function cget(list,key){const i=list.findIndex(e=>e.key===key);if(i<0)return null;const e=list.splice(i,1)[0];list.push(e);return e}
function cput(list,e,m){list.push(e);while(list.length>cap(m))list.shift()}
function busy(e,d){UI.busy[e]+=d;uiStatus()}
function monoOf(r){const N=r.L.length,x=new Float32Array(N);for(let i=0;i<N;i++)x[i]=.5*(r.L[i]+r.R[i]);return x}
let rendering=false,dirty=false,renderT=0,remixT=0,firstDone=false;
async function renderOnce(){
 if(!SRC)return;const sid=SRC.id,E=eff(),fg=terrGains(),fk=fg.map(hashArr),flat=fg.map(g=>g.every(v=>Math.abs(v-1)<.002)),done=[],raw=[];UI.phase='modules';uiStatus();
 for(let m=0;m<4;m++){if(!S.pow[m]){done[m]=Promise.resolve();continue}
  done[m]=(async()=>{const j=srcOf(m);let inKey='dry'+sid,x=null;
   if(j>=0){await done[j];const rj=raw[j];if(!rj)return;inKey='fed:'+rj.key;x=rj.mono||(rj.mono=monoOf(rj))}
   const rk=JSON.stringify(E[m])+'|'+inKey;let r=cget(C.raw[m],rk);
   if(!r){busy(m,1);try{const msg={kind:'mod',m,p:E[m],fs:FS};let needs=[];if(x)msg.x=x;else{msg.srcKey='src:'+sid;needs=[msg.srcKey]}
     const res=await Pool.run(msg,needs);r={key:rk,L:res.L,R:res.R,mean:res.mean,trace:res.trace,meta:res.meta};cput(C.raw[m],r,m)}finally{busy(m,-1)}}
   raw[m]=r;const sk=rk+'|'+fk[m];let st=cget(C.stem[m],sk);
   if(!st){if(flat[m])st={key:sk,L:r.L,R:r.R,mean:r.mean,trace:r.trace,meta:r.meta};
    else{busy(m,1);try{const f=await Pool.run({kind:'filt',L:r.L,R:r.R,fg:fg[m],fs:FS});st={key:sk,L:f.L,R:f.R,mean:r.mean,trace:r.trace,meta:r.meta}}finally{busy(m,-1)}}
    cput(C.stem[m],st,m)}
   C.cur[m]=st})()}
 await Promise.all(done);if(sid!==SRC.id)return;
 for(let m=0;m<4;m++)if(!S.pow[m])C.cur[m]=null;
 uiCollision();
 if(!dirty){remix();if(!firstDone){firstDone=true;uiReady()}}}
function weights(){const x=S.bal.x,y=S.bal.y,raw=[Math.sqrt((1-x)*(1-y)),Math.sqrt(x*(1-y)),Math.sqrt((1-x)*y),Math.sqrt(x*y)],any=[0,1,2,3].some(m=>S.pow[m]&&S.solo[m]);
 const act=[0,1,2,3].map(m=>S.pow[m]&&!S.mute[m]&&(!any||S.solo[m])?1:0);let e=0;for(let m=0;m<4;m++)if(act[m])e+=raw[m]*raw[m];
 return raw.map((v,m)=>act[m]?(e>1e-6?v/Math.sqrt(e):1/Math.sqrt(act.reduce((a,b)=>a+b,0)))*Math.pow(10,S.trim[m]/20):0)}
function laneBlocks(m,N){const nodes=S.lanes[m];if(nodes.every(n=>Math.abs(n.db)<.05))return null;const f=pchipN(nodes.map(n=>n.u),nodes.map(n=>n.db)),blk=96,nb=Math.ceil(N/blk),g=new Float32Array(nb+1);
 for(let b=0;b<=nb;b++)g[b]=Math.pow(10,f(clamp(b*blk/N,0,1))/20);return g}
// whole-clip fold-down check on the wet bus, optionally limiting side energy per band (low < 300 Hz, mid < 3 kHz, high)
function monoCheck(wl,wr,amount){const N=wl.length,a1=1-Math.exp(-2*Math.PI*300/FS),a2=1-Math.exp(-2*Math.PI*3000/FS),eM=[0,0,0],eS=[0,0,0];
 let lm1=0,lm2=0,ls1=0,ls2=0;
 for(let i=0;i<N;i++){const m=.5*(wl[i]+wr[i]),s=.5*(wl[i]-wr[i]);lm1+=a1*(m-lm1);lm2+=a2*(m-lm2);ls1+=a1*(s-ls1);ls2+=a2*(s-ls2);
  const m0=lm1,m1=lm2-lm1,m2=m-lm2,s0=ls1,s1=ls2-ls1,s2=s-ls2;eM[0]+=m0*m0;eM[1]+=m1*m1;eM[2]+=m2*m2;eS[0]+=s0*s0;eS[1]+=s1*s1;eS[2]+=s2*s2}
 const loss=eM.map((v,b)=>10*Math.log10((v+1e-12)/(v+eS[b]+1e-12)));
 if(amount>.01){const A=12-11*amount,k=Math.pow(10,A/10)-1,g=eS.map((v,b)=>Math.min(1,Math.sqrt(eM[b]*k/(v+1e-12))));
  lm1=lm2=ls1=ls2=0;for(let i=0;i<N;i++){const m=.5*(wl[i]+wr[i]),s=.5*(wl[i]-wr[i]);lm1+=a1*(m-lm1);lm2+=a2*(m-lm2);ls1+=a1*(s-ls1);ls2+=a2*(s-ls2);
   const s2=g[0]*ls1+g[1]*(ls2-ls1)+g[2]*(s-ls2);wl[i]=m+s2;wr[i]=m-s2}}
 const tot=10*Math.log10((eM[0]+eM[1]+eM[2]+1e-12)/(eM[0]+eM[1]+eM[2]+eS[0]+eS[1]+eS[2]+1e-12));return{low:loss[0],mid:loss[1],high:loss[2],tot,g:amount>.01?null:null}}
let lastInfo={g:1,Lo:0,Lm:0};
function remix(){
 if(!SRC)return;const N=SRC.N,w=weights(),n=S.neg,wl=new Float32Array(N),wr=new Float32Array(N);
 for(let m=0;m<4;m++){const st=C.cur[m];if(!st||w[m]<1e-5)continue;const sh=(n.center&&m!==0)?((Math.round(st.mean*FS/1000)%N)+N)%N:0,ln=laneBlocks(m,N),a=st.L,b=st.R,g=w[m];let j=sh;
  if(!ln){for(let i=0;i<N;i++){wl[i]+=a[j]*g;wr[i]+=b[j]*g;if(++j===N)j=0}}
  else{const blk=96;for(let bI=0;bI*blk<N;bI++){const g0=ln[bI]*g,g1=ln[bI+1]*g,st2=(g1-g0)/blk;let gg=g0;for(let i=bI*blk,e=Math.min(N,i+blk);i<e;i++){wl[i]+=a[j]*gg;wr[i]+=b[j]*gg;gg+=st2;if(++j===N)j=0}}}}
 const pre=monoCheck(wl,wr,n.monoSafe);UI.monoPre=pre;UI.mono=n.monoSafe>.01?monoCheck(wl,wr,0):pre;
 if(n.hp>22){const c=D.biquad('hp',n.hp,FS,.707);D.zeroPhase(wl,c);D.zeroPhase(wr,c)}
 if(n.lp<19500){const c=D.biquad('lp',n.lp,FS,.707);D.zeroPhase(wl,c);D.zeroPhase(wr,c)}
 if(Math.abs(n.width-1)>.01)for(let i=0;i<N;i++){const m=.5*(wl[i]+wr[i]),s=.5*(wl[i]-wr[i])*n.width;wl[i]=m+s;wr[i]=m-s}
 const a=n.mix*Math.PI/2,dg=Math.cos(a),wg=Math.sin(a),dl=SRC.L,dr=SRC.R,ml=new Float32Array(N),mr=new Float32Array(N);
 for(let i=0;i<N;i++){ml[i]=dg*dl[i]+wg*wl[i];mr[i]=dg*dr[i]+wg*wr[i]}
 const Lo=SRC.loud,Lm=loudness(ml,mr);let g=n.match?Math.pow(10,(Lo-Lm)/20):1;g=clamp(g,.125,8);
 let pk=0,pw=0;for(let i=0;i<N;i++){pk=Math.max(pk,Math.abs(ml[i]),Math.abs(mr[i]));pw=Math.max(pw,Math.abs(wl[i]),Math.abs(wr[i]))}
 const att=Math.min(1,.97/Math.max(pk*g,pw*wg*g,.001));
 for(let i=0;i<N;i++){wl[i]*=wg;wr[i]*=wg}
 const mo=new Float32Array(N);for(let i=0;i<N;i++)mo[i]=.5*(ml[i]+mr[i]);
 lastInfo={g,Lo,Lm,att};Play.lv={orig:att,mix:g*att,wet:g*att,mono:g*att};Play.setBuffers(audioBuf(ml,mr),audioBuf(wl,wr),audioBuf(mo,mo));
 S._wetGain=wg;uiInfo();uiStage()}

/** The artifact on a source (both channels, at `fs`) with its state merged over `baseState()`:
 *  each module's stem as the pipeline keeps it, the mix and the wet at its mix level, and what the
 *  window reads (Separate's offsets, the overlaps, the fold-down and the loudness). */
export async function artifactChorus(L, R, fs, state) {
  FS = fs;
  S = merge(baseState(), state);
  for (const k of ["raw", "stem"]) for (const list of C[k]) list.length = 0;
  C.cur = [null, null, null, null];
  const N = L.length;
  const mono = new Float32Array(N);
  for (let i = 0; i < N; i++) mono[i] = 0.5 * (L[i] + R[i]);
  SRC = { id: ++srcId, L, R, mono, N, dur: N / FS, loud: loudness(L, R) };
  await renderOnce();
  return {
    stems: C.cur.map((s) => (s ? { L: s.L, R: s.R, mean: s.mean, trace: s.trace, meta: s.meta } : null)),
    mix: [Play.out.mix.L, Play.out.mix.R],
    wet: [Play.out.wet.L, Play.out.wet.R],
    sep: sepOffsets(),
    collision: collision(),
    mono: UI.mono,
    monoPre: UI.monoPre,
    info: lastInfo,
    gains: terrGains(),
  };
}

/** The artifact's own DSP functions, for one module or the territory filter alone. */
export const artifactDsp = D;

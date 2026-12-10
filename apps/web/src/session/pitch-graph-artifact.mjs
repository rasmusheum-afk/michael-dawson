// The owner's "Loom P: pitch graph" artifact (attachment of 2026-12-10, daw-artifacts-source.zip,
// loom-p-pitch-graph.html, SHA-256 dd7d4cb5f391c4d2e6884d35d7012c3ee406077fe75cfc2418282e4c383ad591):
// its analysis and harmonic engine, kept only to prove that Pitch renders what the artifact
// renders (pitch-parity.test.ts). Lines 111, 116–134, 147–149 and 189–250 of that file are copied
// unchanged below this header; the header stands in for the page around them (the document, the
// audio context, the progress messages). Nothing here runs in the app.
/* eslint-disable */
const HOP = .01;
const st = { curves: [], chords: [] };
const V = {};
let off = 0, mode = 0, formant = 0;
const num = (id) => (id === "fmt" ? formant : 0);
const msg = () => {};
const tk = async () => {};
const recolor = () => {};
const halt = () => {};
const syncAB = () => {};
const $ = () => ({ disabled: false });
const ac = {
  createBuffer(n, len, fs) {
    const ch = Array.from({ length: n }, () => new Float32Array(len));
    return { numberOfChannels: n, length: len, sampleRate: fs, copyToChannel: (c, i) => ch[i].set(c), getChannelData: (i) => ch[i] };
  },
};
function setMono() {
 st.mono=new Float32Array(st.len);for(let i=0;i<st.len;i++){let s=0;for(const c of st.chs)s+=c[i];st.mono[i]=s/st.chs.length}
}
async function analyze(){
 const x=st.mono,fs=st.fs,dec=Math.max(1,Math.round(fs/11025)),sr=fs/dec,n=Math.floor(x.length/dec),y=new Float32Array(n);
 for(let i=0;i<n;i++){let s=0;for(let j=0;j<dec;j++)s+=x[i*dec+j];y[i]=s/dec}
 const hop=Math.round(HOP*fs),nF=Math.floor(x.length/hop),Wn=Math.round(.03*sr),tmin=Math.max(2,Math.floor(sr/1000)),tmax=Math.floor(sr/65),d=new Float32Array(tmax+2),P=new Float32Array(nF).fill(NaN),A=new Float32Array(nF);
 for(let i=0;i<nF;i++){
  if(i%250===0){msg('Analysing pitch… '+Math.round(100*i/nF)+'%');await tk()}
  const c=Math.round(i*hop/dec),s=c-(Wn>>1);let e=0,cn=0;
  for(let j=0;j<Wn*dec;j+=3){const k=s*dec+j;if(k>=0&&k<x.length){e+=x[k]*x[k];cn++}}
  A[i]=10*Math.log10(e/(cn||1)+1e-12);if(A[i]<-50||s<0||s+Wn+tmax+2>=n)continue;
  for(let t=1;t<=tmax;t++){let sum=0;for(let j=0;j<Wn;j++){const q=y[s+j]-y[s+j+t];sum+=q*q}d[t]=sum}
  let run=0,best=-1;for(let t=1;t<=tmax;t++){run+=d[t];d[t]=d[t]*t/(run||1)}
  for(let t=tmin;t<tmax;t++){if(d[t]<.15){while(t+1<tmax&&d[t+1]<d[t])t++;best=t;break}}
  if(best<0)continue;const a=d[best-1],b=d[best],cc=d[best+1],den=a-2*b+cc,tau=best+(den>1e-12?.5*(a-cc)/den:0);
  P[i]=69+12*Math.log2(sr/tau/440)}
 const B=new Float32Array(nF).fill(NaN);
 for(let i=0;i<nF;i++)if(!isNaN(P[i])){let s=0,c=0;for(let j=Math.max(0,i-5);j<=Math.min(nF-1,i+5);j++)if(!isNaN(P[j])&&Math.abs(P[j]-P[i])<1.5){s+=P[j];c++}B[i]=s/c}
 st.P=P;st.A=A;st.B=B;st.nF=nF;let f=0;while(f<nF&&isNaN(P[f]))f++;
 const vs=[];for(let i=0;i<nF;i++)if(!isNaN(P[i]))vs.push(P[i]);vs.sort((a,b)=>a-b);const md=vs.length?vs[vs.length>>1]:60;
 V.m0=md-14;V.m1=md+14;V.t0=Math.max(0,f*HOP-.5);V.t1=V.t0+6;off=V.t0;recolor();msg(vs.length?'Pitch analysed. Add chords, draw curves, then Render.':'No pitched content above -50 dB was found.')}
function cEval(nd,t){const n=nd.length;let i=0;while(i<n-2&&nd[i+1].t<=t)i++;const p0=nd[Math.max(0,i-1)],p1=nd[i],p2=nd[i+1],p3=nd[Math.min(n-1,i+2)];
 const dt=p2.t-p1.t||1e-6,m1=(p2.m-p0.m)/((p2.t-p0.t)||1e-6),m2=(p3.m-p1.m)/((p3.t-p1.t)||1e-6),u=Math.min(1,Math.max(0,(t-p1.t)/dt)),u2=u*u,u3=u2*u;
 return(2*u3-3*u2+1)*p1.m+(u3-2*u2+u)*dt*m1+(-2*u3+3*u2)*p2.m+(u3-u2)*dt*m2}
async function renderHarm(){
 if(!st.curves.length){msg('Draw at least one curve first.');return}
 ['#rb','#dlb','#pp'].forEach(s=>$(s).disabled=true);halt();
 const fs=st.fs,len=st.len,nF=st.nF,nch=st.chs.length,beta=num('fmt')/100,hop=Math.round(.0025*fs),HZ=m=>440*Math.pow(2,(m-69)/12),sm=x=>x<=0?0:x>=1?1:x*x*(3-2*x),FMAX=Math.min(14000,.45*fs);
 const bridge=a=>{const o=Float32Array.from(a);for(let i=0;i<nF;){if(!isNaN(o[i])){i++;continue}let j=i;while(j<nF&&isNaN(a[j]))j++;if(i>0&&j<nF&&j-i<=6)for(let k=i;k<j;k++)o[k]=a[i-1]+(a[j]-a[i-1])*(k-i+1)/(j-i+1);i=j}return o};
 const Pr=bridge(st.P),Br=bridge(st.B),runs=[];
 for(let i=0;i<nF;){if(isNaN(Pr[i])){i++;continue}let j=i;while(j<nF&&!isNaN(Pr[j]))j++;runs.push([i,j-1]);i=j}
 const act=runs.filter(([a,b])=>st.curves.some(c=>c.n[0].t<=(b+1)*HOP&&c.n[c.n.length-1].t>=a*HOP));
 if(!act.length){msg('The curves do not overlap any detected pitch.');return}
 const Bi=t=>{const f=Math.min(nF-1,Math.max(0,t/HOP)),a=Math.floor(f),b=Math.min(nF-1,a+1),u=f-a,x=Br[a],y=Br[b];return isNaN(x)?y:isNaN(y)?x:x*(1-u)+y*u};
 const shiftAt=t=>{for(const c of st.curves){const nd=c.n,tA=nd[0].t,tB=nd[nd.length-1].t;if(t>=tA&&t<=tB){const bb=Bi(t);return isNaN(bb)?0:(cEval(nd,t)-bb)*100*sm(Math.min(t-tA,tB-t)/.02)}}return 0};
 const out=st.chs.map(c=>Float32Array.from(c)),xm=st.mono;let ri=0;
 for(const [r0,r1] of act){
  ri++;const tag=`Stretch ${ri}/${act.length}: `,pad=Math.round(.02*fs),i0=Math.max(0,Math.round(r0*HOP*fs)-pad),i1=Math.min(len,Math.round((r1+1)*HOP*fs)+pad),n=i1-i0,nT=Math.floor((n-1)/hop)+2;
  const tt=j=>(i0+j*hop)/fs,pm=t=>{const f=Math.min(r1,Math.max(r0,t/HOP)),a=Math.floor(f),b=Math.min(r1,a+1),u=f-a;return Pr[a]*(1-u)+Pr[b]*u};
  /* 1. exact pitch: maximise the coherent energy of the first harmonics around the tracker's estimate */
  const f0=new Float64Array(nT);
  for(let j=0;j<nT;j++){
   if(j%16===0){msg(tag+'tracking the exact pitch… '+Math.round(100*j/nT)+'%');await tk()}
   const fm=HZ(pm(tt(j))),nc=i0+j*hop,Hn=Math.max(8,Math.round(1.5*fs/fm)),Kr=Math.max(1,Math.min(10,Math.floor(5000/fm))),a0=Math.max(0,nc-Hn),a1=Math.min(len-1,nc+Hn),xw=new Float64Array(a1-a0+1),sr=new Float64Array(Kr+1),si=new Float64Array(Kr+1);
   for(let u=a0;u<=a1;u++)xw[u-a0]=xm[u]*.5*(1+Math.cos(Math.PI*(u-nc)/Hn));
   const Sat=f=>{const w=2*Math.PI*f/fs,c=Math.cos(w),s=Math.sin(w);sr.fill(0);si.fill(0);let zr=Math.cos(w*(nc-a0)),zi=Math.sin(w*(nc-a0));
    for(let u=a0;u<=a1;u++){const v=xw[u-a0];let pr=zr,pi=zi;for(let k=1;k<=Kr;k++){sr[k]+=v*pr;si[k]+=v*pi;const t=pr*zr-pi*zi;pi=pr*zi+pi*zr;pr=t}const t2=zr*c+zi*s;zi=zi*c-zr*s;zr=t2}
    let S=0;for(let k=1;k<=Kr;k++)S+=sr[k]*sr[k]+si[k]*si[k];return S};
   let be=0,bs=-1;for(let m=-3;m<=3;m++){const S=Sat(fm*(1+m*.005));if(S>bs){bs=S;be=m*.005}}
   const c0=be;let e0=c0,b0=-1,sv=[];for(let m=-4;m<=4;m++){const S=Sat(fm*(1+c0+m*.001));sv.push(S);if(S>b0){b0=S;e0=c0+m*.001}}
   const ib=Math.round((e0-c0)/.001)+4;if(ib>0&&ib<8){const a=sv[ib-1],b=sv[ib],c=sv[ib+1],d=a-2*b+c;if(d<0)e0+=.001*.5*(a-c)/d}
   f0[j]=fm*(1+e0)}
  const f0m=Float64Array.from(f0);for(let j=1;j<nT-1;j++){const a=f0[j-1],b=f0[j],c=f0[j+1];f0m[j]=Math.max(Math.min(a,b),Math.min(Math.max(a,b),c))}
  for(let j=1;j<nT-1;j++)f0[j]=(f0m[j-1]+f0m[j]+f0m[j+1])/3;
  /* phase functions: original phi and shifted phi' */
  const Sj=new Float64Array(nT);for(let j=0;j<nT;j++)Sj[j]=shiftAt(tt(j));
  const ph=new Float64Array(n),CP=new Float64Array(n),SP=new Float64Array(n),CQ=new Float64Array(n),SQ=new Float64Array(n);let p=0,q=0;
  for(let u=0;u<n;u++){const jf=u/hop,j=Math.min(nT-2,Math.floor(jf)),fr=jf-j,f=f0[j]*(1-fr)+f0[j+1]*fr,rho=Math.pow(2,(Sj[j]*(1-fr)+Sj[j+1]*fr)/1200);ph[u]=p;CP[u]=Math.cos(p);SP[u]=Math.sin(p);CQ[u]=Math.cos(q);SQ[u]=Math.sin(q);p+=2*Math.PI*f/fs;q+=2*Math.PI*f*rho/fs}
  /* 2. harmonic analysis in the phase domain */
  let fmin=1e9;for(let j=0;j<nT;j++)if(f0[j]<fmin)fmin=f0[j];
  const Kmax=Math.max(2,Math.min(200,Math.floor(FMAX/fmin))),KK=Kmax+1,PH=3*Math.PI,AR=[],AI=[],BR=[],BI=[];
  for(let c=0;c<nch;c++){AR.push(new Float32Array(nT*KK));AI.push(new Float32Array(nT*KK));BR.push(new Float32Array(nT*KK));BI.push(new Float32Array(nT*KK))}
  let lo=0,hi=0;
  for(let j=0;j<nT;j++){
   if(j%8===0){msg(tag+'analysing every harmonic… '+Math.round(100*j/nT)+'%');await tk()}
   const pc=ph[Math.min(n-1,j*hop)];while(lo<n-1&&ph[lo]<pc-PH)lo++;if(hi<lo)hi=lo;while(hi<n-1&&ph[hi+1]<=pc+PH)hi++;
   const Kj=Math.min(Kmax,Math.floor(FMAX/f0[j])),rj=Math.pow(2,Sj[j]/1200);let wq=1;
   for(let c=0;c<nch;c++){const sr=new Float64Array(Kj+1),si=new Float64Array(Kj+1),x=st.chs[c];let sw=0,ex=0;
    for(let u=lo;u<=hi;u++){const w=.5*(1+Math.cos(Math.PI*(ph[u]-pc)/PH)),xv=x[i0+u],xw=w*xv;sw+=w;ex+=w*xv*xv;const zr=CP[u],zi=-SP[u];let pr=zr,pi=zi;for(let k=1;k<=Kj;k++){sr[k]+=xw*pr;si[k]+=xw*pi;const t=pr*zr-pi*zi;pi=pr*zi+pi*zr;pr=t}}
    if(sw<1e-9)continue;const ar=new Float64Array(Kj+1),ai=new Float64Array(Kj+1),la=new Float64Array(Kj+1),ls=new Float64Array(Kj+1);let eh=0;
    for(let k=1;k<=Kj;k++){ar[k]=2*sr[k]/sw;ai[k]=2*si[k]/sw;eh+=(ar[k]*ar[k]+ai[k]*ai[k])/2;la[k]=Math.log(Math.hypot(ar[k],ai[k])+1e-9)}
    if(c===0){const tj=tt(j);wq=sm((eh/(ex/sw+1e-12)-.15)/.45)*sm(Math.min(tj-r0*HOP,(r1+1)*HOP-tj)/.03)}
    const hw=Math.max(1,Math.round(100/f0[j]));for(let k=1;k<=Kj;k++){let a=0,m=0;for(let i=Math.max(1,k-hw);i<=Math.min(Kj,k+hw);i++){a+=la[i];m++}ls[k]=a/m}
    const env=x=>{x=Math.min(Kj,Math.max(1,x));const a=Math.floor(x),b=Math.min(Kj,a+1);return ls[a]+(ls[b]-ls[a])*(x-a)};
    for(let k=1;k<=Kj;k++){const o=j*KK+k;AR[c][o]=wq*ar[k];AI[c][o]=wq*ai[k];
     const G=k*f0[j]*rj>=.47*fs?0:Math.min(20,Math.max(.05,Math.exp(env(k*Math.pow(rj,1-beta))-ls[k])));BR[c][o]=wq*ar[k]*G;BI[c][o]=wq*ai[k]*G}}}
  /* 3. re-synthesis on phi' and output = input + (new harmonics - old harmonics) */
  for(let c=0;c<nch;c++){const o=out[c],ar=AR[c],ai=AI[c],br=BR[c],bi=BI[c];
   for(let u=0;u<n;u++){
    if(u%40000===0){msg(tag+'synthesising channel '+(c+1)+'/'+nch+'… '+Math.round(100*u/n)+'%');await tk()}
    const jf=u/hop,j=Math.min(nT-2,Math.floor(jf)),fr=jf-j,b0=j*KK,b1=b0+KK,zr=CP[u],zi=SP[u],wr=CQ[u],wi=SQ[u];let pr=zr,pi=zi,qr=wr,qi=wi,d=0;
    for(let k=1;k<=Kmax;k++){const a1=ar[b0+k]+(ar[b1+k]-ar[b0+k])*fr,a2=ai[b0+k]+(ai[b1+k]-ai[b0+k])*fr,c1=br[b0+k]+(br[b1+k]-br[b0+k])*fr,c2=bi[b0+k]+(bi[b1+k]-bi[b0+k])*fr;
     d+=c1*qr-c2*qi-a1*pr+a2*pi;let t=pr*zr-pi*zi;pi=pr*zi+pi*zr;pr=t;t=qr*wr-qi*wi;qi=qr*wi+qi*wr;qr=t}
    o[i0+u]+=d}}}
 const ob=ac.createBuffer(nch,len,fs);out.forEach((c,i)=>ob.copyToChannel(c,i));st.outBuf=ob;mode=1;syncAB();
 msg('Rendered '+act.length+' pitched stretch'+(act.length>1?'es':'')+'. Switch between Original and Rendered to compare.')}

/** Analyse `chs` (Float32Array per channel) at `fs`, then render `curves` ([{ n: [{ t, m }] }],
 *  seconds and MIDI notes) with formants following by `formantPct` (0 to 100). Returns the
 *  analysis and the rendered channels (null when the curves touched no pitched stretch). */
export async function artifactPitch(chs, fs, curves, formantPct) {
  st.fs = fs; st.len = chs[0].length; st.chs = chs; st.outBuf = null; st.curves = [];
  setMono();
  await analyze();
  st.curves = curves; formant = formantPct;
  await renderHarm();
  const out = st.outBuf ? Array.from({ length: chs.length }, (_, i) => st.outBuf.getChannelData(i)) : null;
  return { P: st.P, A: st.A, B: st.B, out };
}

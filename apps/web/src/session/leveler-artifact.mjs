// The owner's "Loom: loudness leveler" artifact (attachment of 2026-12-10,
// daw-artifacts-source.zip, loom-loudness-leveler.html, SHA-256
// bb32510362820746d3f5a8de8682b830d2804b857672e83a68583f3d807ebb3a): its loudness measure, gain
// curve and render, kept only to prove that Smart-rider's Leveler makes what the artifact makes
// (leveler-parity.test.ts). Lines 87–113 and 124–144 of that file are copied unchanged below this
// header; the header stands in for the page around them (the controls, the audio context, the
// messages and the drawing). Nothing here runs in the app.
/* eslint-disable */
const GATE = -70;
let VALUES = {}, useOut = false;
const st = {};
const $ = (sel) => {
  const id = sel.slice(1);
  if (id in VALUES) return { value: VALUES[id] };
  return { disabled: false, textContent: "" };
};
const msg = () => {};
const tick = async () => {};
const halt = () => {};
const syncAB = () => {};
const showStats = () => {};
const draw = () => {};
const ac = {
  createBuffer(n, len, fs) {
    const ch = Array.from({ length: n }, () => new Float32Array(len));
    return { numberOfChannels: n, length: len, sampleRate: fs, copyToChannel: (c, i) => ch[i].set(c), getChannelData: (i) => ch[i] };
  },
};
/* ---------- Analysis: K-weighting (BS.1770) and loudness at 1 ms resolution ---------- */
function coefs(fs){let K=Math.tan(Math.PI*1681.974450955533/fs),Q=.7071752369554196,Vh=Math.pow(10,3.999843853973347/20),Vb=Math.pow(Vh,.4996667741545416),a=1+K/Q+K*K;
 const s1=[(Vh+Vb*K/Q+K*K)/a,2*(K*K-Vh)/a,(Vh-Vb*K/Q+K*K)/a,2*(K*K-1)/a,(1-K/Q+K*K)/a];
 K=Math.tan(Math.PI*38.13547087602444/fs);Q=.5003270373238773;a=1+K/Q+K*K;
 return[s1,[1,-2,1,2*(K*K-1)/a,(1-K/Q+K*K)/a]]}
function bq(x,c){const y=new Float32Array(x.length);let x1=0,x2=0,y1=0,y2=0;for(let i=0;i<x.length;i++){const v=x[i],o=c[0]*v+c[1]*x1+c[2]*x2-c[3]*y1-c[4]*y2;x2=x1;x1=v;y2=y1;y1=o;y[i]=o}return y}
function energy(chs,fs){const N=chs[0].length,n=Math.ceil(N*1000/fs),E=new Float64Array(n),C=new Float64Array(n),k=fs/1000,c=coefs(fs);
 chs.forEach(x=>{const y=bq(bq(x,c[0]),c[1]);for(let i=0;i<N;i++)E[(i/k)|0]+=y[i]*y[i]});
 for(let i=0;i<N;i++)C[(i/k)|0]++;return{E,C}}
function lufs(E,C,W){const n=E.length,L=new Float32Array(n);let s=0,c=0;
 for(let i=0;i<n;i++){s+=E[i];c+=C[i];if(i>=W){s-=E[i-W];c-=C[i-W]}L[i]=-.691+10*Math.log10(s/c+1e-12)}return L}
function mm(L,m,mu){let s=0,c=0;for(let i=0;i<L.length;i++)if(m[i]){s+=mu===undefined?L[i]:Math.abs(L[i]-mu);c++}return c?s/c:0}

/* ---------- Gain curve: Gaussian-smoothed control points joined by cubic Bézier segments ---------- */
function curve(raw,K,tens,look){const n=raw.length,m=Math.ceil(n/K)+3,c=new Float64Array(m),R=Math.ceil(2.5*K);
 for(let j=0;j<m;j++){let s=0,w=0;for(let d=-R;d<=R;d++){const i=j*K+d;if(i<0||i>=n)continue;const q=Math.exp(-.5*d*d/(K*K));s+=raw[i]*q;w+=q}c[j]=w?s/w:0}
 const G=new Float32Array(n);
 for(let i=0;i<n;i++){const j=(i/K)|0,u=i/K-j,v=1-u,p0=c[Math.max(j-1,0)],p1=c[j],p2=c[j+1],p3=c[j+2],
  b1=p1+tens*(p2-p0)/6,b2=p2-tens*(p3-p1)/6;G[i]=v*v*v*p1+3*v*v*u*b1+3*v*u*u*b2+u*u*u*p2}
 const S=new Float32Array(n+1);for(let i=0;i<n;i++)S[i]=G[Math.min(i+look,n-1)];S[n]=S[n-1];return S}
function apply(chs,fs,S){const N=chs[0].length,k=fs/1000,lin=S.map(v=>Math.pow(10,v/20)),out=chs.map(()=>new Float32Array(N));let pk=0;
 for(let i=0;i<N;i++){const t=i/k,j=t|0,f=t-j,g=lin[j]*(1-f)+lin[Math.min(j+1,lin.length-1)]*f;
  for(let c=0;c<chs.length;c++){const v=chs[c][i]*g;out[c][i]=v;const a=Math.abs(v);if(a>pk)pk=a}}
 return{out,pk}}

function computeL(){const W=+$('#wn').value;st.L0=lufs(st.E,st.C,W);st.mask=Array.from(st.L0,v=>v>GATE);
 st.mean=mm(st.L0,st.mask);st.mad0=mm(st.L0,st.mask,st.mean);st.out=st.outBuf=st.S=st.res=null;useOut=false;syncAB();st.rev=(st.rev||0)+1}
/* ---------- Render ---------- */
async function render(){
 const div=+$('#div').value,K=+$('#sp').value,tens=+$('#tn').value,look=+$('#la').value,tgt=1/div,W=+$('#wn').value;
 ['#rb','#dlb','#pp'].forEach(s=>$(s).disabled=true);halt();
 let s=1-tgt,res,L2,S;
 for(let it=0;it<4;it++){
  msg('Pass '+(it+1)+': building gain curve and processing…');await tick();
  const raw=new Float32Array(st.n);
  for(let i=0;i<st.n;i++)raw[i]=st.mask[i]?Math.max(-18,Math.min(18,-s*(st.L0[i]-st.mean))):0;
  S=curve(raw,K,tens,look);res=apply(st.chs,st.fs,S);
  const e=energy(res.out,st.fs);L2=lufs(e.E,st.C,W);
  const r=mm(L2,st.mask,mm(L2,st.mask))/st.mad0;res.r=r;
  if(Math.abs(r-tgt)<.006||it==3)break;
  s=Math.min(2.5,s*(1-tgt)/Math.max(1-r,.05))}
 let guard=0;if(res.pk>.99){const g=.99/res.pk;res.out.forEach(c=>{for(let i=0;i<c.length;i++)c[i]*=g});guard=20*Math.log10(g);L2=L2.map(v=>v+guard)}
 const ob=ac.createBuffer(st.chs.length,st.chs[0].length,st.fs);res.out.forEach((c,i)=>ob.copyToChannel(c,i));
 let gmin=0,gmax=0;for(const v of S){if(v<gmin)gmin=v;if(v>gmax)gmax=v}
 Object.assign(st,{out:res.out,outBuf:ob,S,L2,gmax:Math.max(-gmin,gmax),res:{r:res.r,mean2:mm(L2,st.mask),mad2:mm(L2,st.mask,mm(L2,st.mask)),gmin,gmax,guard}});
 st.rev++;useOut=true;syncAB();showStats();draw();
 ['#rb','#dlb','#pp'].forEach(s=>$(s).disabled=false);$('#dlb').disabled=!st.outBuf;
 msg('Done. Toggle Original and Processed to compare.')}

/** Load `chs` as the artifact's load() does after decoding (line 120), then press Render with
 *  the controls at `values` (the artifact's ids: div, sp, tn, la, wn). */
export async function artifactLevel(chs, fs, values) {
  VALUES = values;
  for (const k of Object.keys(st)) delete st[k];
  st.chs = chs;
  st.fs = fs;
  const e=energy(st.chs,st.fs);st.E=e.E;st.C=e.C;st.n=e.E.length;
  computeL();
  await render();
  return { out: st.out, L0: st.L0, L2: st.L2, S: st.S, mean: st.mean, mad0: st.mad0, res: st.res };
}

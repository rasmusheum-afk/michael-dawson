// The owner's "Loom C: LUFS compressor and gate" artifact (attachment of 2026-12-10,
// daw-artifacts-source.zip, loom-c-lufs-compressor-gate.html, SHA-256
// e8dd9539e90b985b7854a3c98799f7b9929d0323ee3b122793e4bff3bd3b806c): its controls, curves,
// loudness measure and render, kept only to prove that the Compressor renders what the artifact
// renders (comp-parity.test.ts). Lines 87–95, 98–108, 110–111 and 122–135 of that file are copied
// unchanged below this header; the header stands in for the page around them (the controls, the
// audio context, the messages and the drawing). Nothing here runs in the app.
/* eslint-disable */
let VALUES = {}, AUTO = false, useOut = false;
const st = {};
const V = {};
const $ = (sel) => {
  const id = sel.slice(1);
  if (id === "au") return { checked: AUTO };
  if (id in VALUES) return { value: VALUES[id] };
  return { disabled: false, textContent: "" };
};
const msg = () => {};
const tick = async () => {};
const halt = () => {};
const syncAB = () => {};
const showStats = () => {};
const draw = () => {};
const tf = () => {};
const ac = {
  createBuffer(n, len, fs) {
    const ch = Array.from({ length: n }, () => new Float32Array(len));
    return { numberOfChannels: n, length: len, sampleRate: fs, copyToChannel: (c, i) => ch[i].set(c), getChannelData: (i) => ch[i] };
  },
};
const P=[['Compressor'],
['cT','Threshold',-60,0,.5,-24,' LUFS'],['cR','Ratio',1,20,.1,3,':1'],['cW','Knee level (width)',0,24,.5,8,' LU'],['cQ','Knee Q (curve shape)',1,4,.1,2,''],
['cA','Attack',0,300,1,30,' ms'],['cL','Release',5,1500,5,250,' ms'],['la','Lookahead',0,100,1,20,' ms'],
['Gate'],['gT','Threshold',-80,-20,.5,-50,' LUFS'],['gD','Range',0,80,1,30,' dB'],['gW','Knee width',0,12,.5,3,' LU'],['gA','Attack (opening)',0,200,1,10,' ms'],['gL','Release (closing)',5,2000,5,300,' ms'],
['Output'],['wn','Measuring window',50,400,50,200,' ms'],['mx','Dry/wet',0,100,1,100,'%'],['mk','Manual makeup',-12,18,.5,0,' dB']];
const rd=()=>Object.fromEntries(P.filter(r=>r.length>1).map(r=>[r[0],+($('#'+r[0])?.value??r[5])]));
const gC=(x,p)=>{const k=1/p.cR-1,W=Math.max(p.cW,1e-6),a=p.cT-p.cW/2,u=(x-a)/W;return u<=0?0:u<1?k*W/p.cQ*Math.pow(u,p.cQ):k*(W/p.cQ+(x-a-W))};
const gG=(x,p)=>{const W=Math.max(p.gW,1e-6),u=Math.max(0,Math.min(1,(p.gT+p.gW/2-x)/W));return -p.gD*u*u*(3-2*u)};
const mixdB=(g,m)=>20*Math.log10((1-m)+m*Math.pow(10,g/20));
function coefs(fs){let K=Math.tan(Math.PI*1681.974450955533/fs),Q=.7071752369554196,Vh=Math.pow(10,3.999843853973347/20),Vb=Math.pow(Vh,.4996667741545416),a=1+K/Q+K*K;
 const s1=[(Vh+Vb*K/Q+K*K)/a,2*(K*K-Vh)/a,(Vh-Vb*K/Q+K*K)/a,2*(K*K-1)/a,(1-K/Q+K*K)/a];
 K=Math.tan(Math.PI*38.13547087602444/fs);Q=.5003270373238773;a=1+K/Q+K*K;return[s1,[1,-2,1,2*(K*K-1)/a,(1-K/Q+K*K)/a]]}
function bq(x,c){const y=new Float32Array(x.length);let x1=0,x2=0,y1=0,y2=0;for(let i=0;i<x.length;i++){const v=x[i],o=c[0]*v+c[1]*x1+c[2]*x2-c[3]*y1-c[4]*y2;x2=x1;x1=v;y2=y1;y1=o;y[i]=o}return y}
function energy(chs,fs){const N=chs[0].length,n=Math.ceil(N*1000/fs),E=new Float64Array(n),C=new Float64Array(n),k=fs/1000,c=coefs(fs);
 chs.forEach(x=>{const y=bq(bq(x,c[0]),c[1]);for(let i=0;i<N;i++)E[(i/k)|0]+=y[i]*y[i]});for(let i=0;i<N;i++)C[(i/k)|0]++;return{E,C}}
function lufs(E,C,W){const n=E.length,L=new Float32Array(n);let s=0,c=0;for(let i=0;i<n;i++){s+=E[i];c+=C[i];if(i>=W){s-=E[i-W];c-=C[i-W]}L[i]=-.691+10*Math.log10(s/c+1e-12)}return L}
function mm(L,m,mu){let s=0,c=0;for(let i=0;i<L.length;i++)if(m[i]){s+=mu===undefined?L[i]:Math.abs(L[i]-mu);c++}return c?s/c:0}
function apply(chs,fs,lin){const N=chs[0].length,k=fs/1000,out=chs.map(()=>new Float32Array(N));let pk=0;
 for(let i=0;i<N;i++){const t=i/k,j=t|0,f=t-j,g=lin[j]*(1-f)+lin[Math.min(j+1,lin.length-1)]*f;
  for(let c=0;c<chs.length;c++){const v=chs[c][i]*g;out[c][i]=v;const a=Math.abs(v);if(a>pk)pk=a}}return{out,pk}}
function computeL(){const W=+$('#wn').value;st.L0=lufs(st.E,st.C,W);st.mask=Array.from(st.L0,v=>v>-70);st.mean=mm(st.L0,st.mask);st.mad0=mm(st.L0,st.mask,st.mean);
 let h=-120;for(let i=0;i<st.n;i++)if(st.L0[i]>h)h=st.L0[i];st.hi=h+2;st.out=st.outBuf=st.S=st.L2=st.res=null;useOut=false;syncAB();st.rev=(st.rev||0)+1}
async function render(){
 const p=rd(),m=p.mx/100,n=st.n;['#rb','#dlb','#pp'].forEach(s=>$(s).disabled=true);halt();msg('Compressing…');await tick();
 const kc=t=>t<=0?0:Math.exp(-1/t),ca=kc(p.cA),cr=kc(p.cL),ga=kc(p.gA),gl=kc(p.gL),G=new Float32Array(n);let sc=0,sg2=0;
 for(let i=0;i<n;i++){const x=st.L0[i],tc=gC(x,p),tg=gG(x,p),k1=tc<sc?ca:cr,k2=tg>sg2?ga:gl;sc=k1*sc+(1-k1)*tc;sg2=k2*sg2+(1-k2)*tg;G[i]=sc+sg2}
 const lin=new Float32Array(n+1);let mn=0;
 for(let i=0;i<=n;i++){const g=G[Math.min(i+p.la,n-1)];lin[i]=(1-m)+m*Math.pow(10,g/20);const d=20*Math.log10(lin[i]);if(d<mn)mn=d}
 const res=apply(st.chs,st.fs,lin);msg('Matching gain…');await tick();
 const e=energy(res.out,st.fs);let s0=0,s1=0;for(let i=0;i<n;i++){s0+=st.E[i];s1+=e.E[i]}
 const mkdB=$('#au').checked?10*Math.log10((s0+1e-12)/(s1+1e-12)):p.mk,mk=Math.pow(10,mkdB/20),pk=res.pk*mk,sc2=pk>.99?.99/pk:1,guard=20*Math.log10(sc2),f=mk*sc2;
 res.out.forEach(c=>{for(let i=0;i<c.length;i++)c[i]*=f});
 const L2=lufs(e.E,st.C,+$('#wn').value).map(v=>v+mkdB+guard),ob=ac.createBuffer(st.chs.length,st.chs[0].length,st.fs);res.out.forEach((c,i)=>ob.copyToChannel(c,i));
 const S=new Float32Array(n+1);let gx=0;for(let i=0;i<=n;i++){S[i]=20*Math.log10(lin[i])+mkdB+guard;gx=Math.max(gx,Math.abs(S[i]))}
 Object.assign(st,{out:res.out,outBuf:ob,S,L2,gmax:gx,res:{mkdB,guard,gr:mn,mean2:mm(L2,st.mask),mad2:mm(L2,st.mask,mm(L2,st.mask))}});
 st.rev++;useOut=true;syncAB();showStats();draw();tf();['#rb','#dlb','#pp'].forEach(s=>$(s).disabled=false);msg('Done. Toggle Original and Processed to compare.')}

/** Load `chs` as the artifact's load() does after decoding (line 118), then press Render with
 *  the controls at `values` (the artifact's ids: cT, cR, … mk) and Auto gain-match `auto`. */
export async function artifactCompress(chs, fs, values, auto) {
  VALUES = values;
  AUTO = auto;
  for (const k of Object.keys(st)) delete st[k];
  st.chs = chs;
  st.fs = fs;
  const e=energy(st.chs,st.fs);st.E=e.E;st.C=e.C;st.n=e.E.length;
  computeL();
  await render();
  return { out: st.out, L0: st.L0, L2: st.L2, S: st.S, mean: st.mean, mad0: st.mad0, gmax: st.gmax, res: st.res };
}

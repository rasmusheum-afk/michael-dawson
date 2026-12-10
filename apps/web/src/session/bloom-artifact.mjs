// The owner's "Loom B: sympathetic resonance" artifact (attachment of 2026-12-10,
// daw-artifacts-source.zip, loom-b-bloom.html, SHA-256
// 4aded343b1c3a984530a02224a8399ad836f8ddb8ea31e9695eca4b520c7d4a8): its render and its export's
// blend, kept only to prove that Bloom makes what the artifact makes (bloom-parity.test.ts).
// Lines 93, 97, 106–131 and 179–185 of that file are copied unchanged below this header; the
// header stands in for the page around them (the controls, the audio context, the messages, the
// drawing and the zip). Nothing here runs in the app.
/* eslint-disable */
let VALUES = {};
const st = {}, A = { dmp: [], bia: [], q: [], dec: [] }, pc = {};
let mode = 0, captured = null;
const $ = (sel) => {
  const id = sel.slice(1);
  if (id === "dmpOn") return { checked: !!VALUES.dmpOn };
  if (id in VALUES) return { value: VALUES[id] };
  return { disabled: false, textContent: "" };
};
const msg = () => {};
const tk = async () => {};
const halt = () => {};
const syncAB = () => {};
const gains = () => {};
const draw = () => {};
const wav = (b) => b;
const zip = (_name, b) => { captured = b; return b; };
const dl = { save: async () => {} };
const ac = {
  createBuffer(n, len, fs) {
    const ch = Array.from({ length: n }, () => new Float32Array(len));
    return { numberOfChannels: n, length: len, sampleRate: fs, getChannelData: (i) => ch[i] };
  },
};
const NN=k=>['A','A♯','B','C','C♯','D','D♯','E','F','F♯','G','G♯'][k%12]+Math.floor((k+9)/12),mQ=v=>.3*Math.pow(40,v),mD=v=>.1*Math.pow(80,v);
const base=()=>({bia:+$('#bia').value/100,q:+$('#q').value/100,dec:+$('#dec').value/100,dmp:$('#dmpOn').checked?1:0});
/* ---------- Render: a bank of complex one-pole resonators, one per partial of every active string ---------- */
async function render(){
 const fs=st.fs,len=st.len,H=+$('#har').value,CB=Math.round(fs*.002),nB=Math.ceil(len/CB),bs=base();
 const map=new Map(),f0=k=>440*Math.pow(2,(k-48)/12);
 for(let k=0;k<88;k++)if(st.on[k])for(let n=1;n<=H;n++){const f=n*f0(k);if(f>Math.min(12000,fs*.45))break;const key=Math.round(f/.05);let r=map.get(key);if(!r){r={f,nt:[]};map.set(key,r)}r.nt.push(k)}
 const R=[...map.values()],P2=R.length;if(!P2){msg('Turn on at least one string first.');return}
 ['#rb','#dlb','#pp'].forEach(s=>$(s).disabled=true);halt();
 const wb=ac.createBuffer(1,len,fs),wet=wb.getChannelData(0),mid=new Float32Array(len),c0=st.chs[0],c1=st.chs[1];
 for(let i=0;i<len;i++)mid[i]=c1?(c0[i]+c1[i])*.5:c0[i];
 const cs=new Float64Array(P2),sn=new Float64Array(P2),sp=new Float64Array(P2),yr=new Float64Array(P2),yi=new Float64Array(P2),nw=new Float64Array(88),kd=Math.pow(10,-4/Math.round(fs*.01)),ptr={dmp:0,bia:0,q:0,dec:0};
 R.forEach((r,p)=>{const th=2*Math.PI*r.f/fs;cs[p]=Math.cos(th);sn[p]=Math.sin(th);sp[p]=1+r.f/2500});
 const ev=(id,t)=>{const L=A[id];if(!L.length)return bs[id];let i=ptr[id];while(i<L.length-1&&L[i+1].t<=t)i++;ptr[id]=i;const a=L[i];if(t<a.t)return id==='dmp'?0:a.v;if(id==='dmp'||i===L.length-1)return a.v;const b=L[i+1];return a.v+(b.v-a.v)*(t-a.t)/(b.t-a.t||1)};
 let dB=0;
 for(let b=0;b<nB;b++){
  const tm=b*2,T60=mD(ev('dec',tm)),Q=mQ(ev('q',tm)),bk=ev('bia',tm)*87,dmp=ev('dmp',tm)>.5,sig=24/Q;
  dB=dmp?dB+1:0;for(let k=0;k<88;k++){const d=(k-bk)/sig;nw[k]=Math.max(.01,Math.exp(-.5*d*d))}
  const i0=b*CB,i1=Math.min(len,i0+CB),zero=dmp&&dB>5,lnA=-6.9078/(T60*fs);
  for(let p=0;p<P2;p++){
   if(zero){yr[p]=0;yi[p]=0;continue}
   let w=0;const nt=R[p].nt;for(let j=0;j<nt.length;j++)if(nw[nt[j]]>w)w=nw[nt[j]];
   const rn=Math.exp(lnA*sp[p]),r=dmp?kd:rn,ar=r*cs[p],ai=r*sn[p],g=(1-rn)*w;let a=yr[p],c=yi[p];
   if(dmp){for(let i=i0;i<i1;i++){const na=ar*a-ai*c;c=ar*c+ai*a;a=na;wet[i]+=g*a}}
   else{for(let i=i0;i<i1;i++){const na=ar*a-ai*c+mid[i];c=ar*c+ai*a;a=na;wet[i]+=g*a}}
   yr[p]=a;yi[p]=c}
  if(b%400===0){msg('Resonating… '+Math.round(100*b/nB)+'%  ('+P2+' resonators)');await tk()}}
 st.wet=wb;st.rev++;pc.k=null;mode=1;syncAB();gains();draw();['#rb','#dlb','#pp'].forEach(s=>$(s).disabled=false);msg('Done: '+P2+' resonators. Wet/dry and gain now update live while you play.')}
async function download(){if(!st.wet)return;msg('Mixing and packing…');await tk();
 const m=+$('#mx').value/100,g=Math.pow(10,+$('#gn').value/20),nc=st.chs.length,ob=ac.createBuffer(nc,st.len,st.fs),wd=st.wet.getChannelData(0);let pk=0;
 for(let c=0;c<nc;c++){const d=ob.getChannelData(c),x=st.chs[c];for(let i=0;i<st.len;i++){const v=(1-m)*x[i]+m*g*wd[i];d[i]=v;if(Math.abs(v)>pk)pk=Math.abs(v)}}
 if(pk>.99){const s=.99/pk;for(let c=0;c<nc;c++){const d=ob.getChannelData(c);for(let i=0;i<st.len;i++)d[i]*=s}}
 const blob=zip(st.name+'_bloom.wav',wav(ob)),fn=st.name+'_bloom.zip';
 try{if(dl)await dl.save({filename:fn,data:blob});else{const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=fn;a.click()}msg('Export ready. The zip holds the blended WAV'+(pk>.99?' (scaled down to avoid clipping).':'.'))}
 catch(e){msg(e&&e.code==='declined'?'Download cancelled.':'The download could not start. Open this page in its own tab and try again.')}}

/** Run the artifact on `chs` (Float32Arrays) at `fs` with its controls set to `values` (har, bia,
 *  q, dec, mx, gn as on its sliders; dmpOn), the strings `on` (88 of 0 or 1) and the lanes
 *  (`dmp`, `bia`, `q`, `dec`: points { t in ms, v }). Returns its resonance and its export's blend
 *  (before the export scales a blend that peaks over 0.99, which it reports). */
export async function artifactBloom(chs, fs, values, on, lanes) {
  VALUES = values;
  Object.assign(st, { fs, len: chs[0].length, chs, ms: (chs[0].length / fs) * 1000, on: Uint8Array.from(on), name: "take", wet: null, rev: 0 });
  for (const k of ["dmp", "bia", "q", "dec"]) A[k] = (lanes[k] ?? []).map((p) => ({ ...p }));
  captured = null;
  await render();
  if (!st.wet) return null;
  const wet = st.wet.getChannelData(0);
  await download();
  const mixed = Array.from({ length: captured.numberOfChannels }, (_, c) => captured.getChannelData(c));
  return { wet, mixed };
}

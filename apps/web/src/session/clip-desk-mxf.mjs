// The Clip Desk artifact's magic crossfade, as the owner sent it ("SMART AND MXF", 2026-12-10):
// the lines below are copied unchanged from its section 1 (constants, the FFT and the pitch
// peaks) and section 6 (analyze, prepare, paths, render). Only this header and the export line
// at the end are new. It is the reference for mxf-parity.test.ts and is never part of the app.
/* eslint-disable */
const FS=44100;
const clamp=(x,a,b)=>x<a?a:x>b?b:x;
const NN=['C','C♯','D','D♯','E','F','F♯','G','G♯','A','A♯','B'];
const noteName=f=>{const m=Math.round(69+12*Math.log2(f/440));return NN[((m%12)+12)%12]+(Math.floor(m/12)-1)};
function median(a){if(!a.length)return 0;const b=a.slice().sort((p,q)=>p-q);return b[b.length>>1]}
function fft(re,im){const n=re.length;for(let i=1,j=0;i<n;i++){let b=n>>1;for(;j&b;b>>=1)j^=b;j^=b;if(i<j){let t=re[i];re[i]=re[j];re[j]=t;t=im[i];im[i]=im[j];im[j]=t}}
 for(let len=2;len<=n;len<<=1){const a=-2*Math.PI/len,wr=Math.cos(a),wi=Math.sin(a),h=len>>1;for(let i=0;i<n;i+=len){let cr=1,ci=0;for(let k=0;k<h;k++){const u=i+k,v=u+h,xr=re[v]*cr-im[v]*ci,xi=re[v]*ci+im[v]*cr;re[v]=re[u]-xr;im[v]=im[u]-xi;re[u]+=xr;im[u]+=xi;const t=cr*wr-ci*wi;ci=cr*wi+ci*wr;cr=t}}}}
function windowed(x,c,N){const re=new Float64Array(N),im=new Float64Array(N),a=c-(N>>1);for(let i=0;i<N;i++){const j=a+i,v=j<0||j>=x.length?0:x[j];re[i]=v*(.5-.5*Math.cos(2*Math.PI*i/N))}return[re,im]}
function proj(x,c,f,N){const a=c-(N>>1),w=2*Math.PI*f/FS;let re=0,im=0;for(let i=0;i<N;i++){const j=a+i;if(j<0||j>=x.length)continue;const v=x[j]*(.5-.5*Math.cos(2*Math.PI*i/N)),ph=w*j;re+=v*Math.cos(ph);im-=v*Math.sin(ph)}return[re,im]}
function refineFreq(x,c,f0){const N=8192,h=2048,a=proj(x,c,f0,N),b=proj(x,c+h,f0,N),d=Math.atan2(b[1]*a[0]-b[0]*a[1],b[0]*a[0]+b[1]*a[1]);return f0+d*FS/(2*Math.PI*h)}
// the strongest steady partials around sample c: [{f,mag}]
function chordPeaks(x,c,max){const N=16384,[re,im]=windowed(x,c,N);fft(re,im);const k0=Math.floor(40*N/FS),k1=Math.floor(2200*N/FS),mag=new Float64Array(k1+2);let m0=0;
 for(let k=k0;k<=k1+1;k++){mag[k]=Math.hypot(re[k],im[k]);m0=Math.max(m0,mag[k])}
 const pk=[];for(let k=k0+1;k<=k1;k++)if(mag[k]>mag[k-1]&&mag[k]>=mag[k+1]&&mag[k]>m0*.04){const a=Math.log(mag[k-1]+1e-12),b=Math.log(mag[k]+1e-12),cc=Math.log(mag[k+1]+1e-12),d=a-2*b+cc,off=d<0?.5*(a-cc)/d:0;pk.push({f:(k+off)*FS/N,mag:mag[k]})}
 pk.sort((p,q)=>q.mag-p.mag);return pk.slice(0,max||6).map(p=>({f:refineFreq(x,c,p.f),mag:p.mag/m0}))}
// do two chords share notes? returns {ok, cents, pairs}
function matchChords(pa,pb){const pairs=[];for(const a of pa)for(const b of pb){const c=1200*Math.log2(b.f/a.f);if(Math.abs(c)<100)pairs.push({a,b,c,w:a.mag*b.mag})}
 const used=new Set(),sel=[];pairs.sort((p,q)=>q.w-p.w);for(const p of pairs){if(used.has(p.a)||used.has(p.b))continue;used.add(p.a);used.add(p.b);sel.push(p)}
 const strong=sel.filter(p=>p.a.mag>.2&&p.b.mag>.2),cents=sel.length?sel.reduce((s,p)=>s+p.c*p.w,0)/sel.reduce((s,p)=>s+p.w,0):0;
 return{ok:strong.length>=2||(sel.length>=1&&sel[0].w>.3),cents,pairs:sel,top:p=>p}}

const SRC={};let _id=1;const uid=()=>_id++;
function addSrc(id,name,x,props){SRC[id]=Object.assign({id,name,x,pk:null,ons:null,syncOff:0,synced:true,group:null},props||{});return SRC[id]}
const endOf=c=>c.t+c.len;
function sortedClips(tr){return tr.clips.slice().sort((a,b)=>a.t-b.t)}
function medianCents(pairs){const top=pairs.slice().sort((p,q)=>q.w-p.w).slice(0,3);return median(top.map(p=>p.c))}
function magicAnalyze(tr,S,E){const cl=sortedClips(tr).filter(c=>endOf(c)>S+.01&&c.t<E-.01);
 if(cl.length<2)return{ok:false,why:'There is only one clip in this area. Select an area that covers the end of one clip and the start of the next.'};
 if(cl.length>2)cl.length=2;const[A,B]=cl;let J=Math.abs(endOf(A)-B.t)<.002?B.t:Math.max(B.t,Math.min(endOf(A),E));if(!(J>S+.05&&J<E-.05))return{ok:false,why:'The join is too close to the edge of the area. Select a little more on both sides of it.'};
 const xa=SRC[A.src].x,xb=SRC[B.src].x,cA=Math.round((A.s0+(J-.2-A.t))*FS),cB=Math.round((B.s0+(J+.2-B.t))*FS);
 const pa=chordPeaks(xa,cA,6),pb=chordPeaks(xb,cB,6),m=matchChords(pa,pb);
 const nm=p=>[...new Set(p.slice(0,4).map(q=>noteName(q.f)))].slice(0,3).join(' + ');
 const info={A,B,J,S,E,pa,pb,m,notesA:nm(pa),notesB:nm(pb)};
 if(!m.ok)return Object.assign(info,{ok:false,why:'No shared note. The first clip ends on '+nm(pa)+' and the second starts on '+nm(pb)+'.'});
 if(E-S<.2)return Object.assign(info,{ok:false,why:'The area is too short to blend. Select at least a fifth of a second around the join.'});
 const capS=.006,drift=(E-S)*.04,haveA=xa.length/FS-(A.s0+(J-A.t)),haveB=B.s0+(J-B.t),needA=(E-J)+.1+drift,needB=(J-S)+capS+.1+drift;
 if(haveA<needA||haveB<needB)return Object.assign(info,{ok:false,handles:false,why:'There is no spare audio beyond the edge of '+(haveA<needA?'the first':'the second')+' clip to overlap. Pull the clip\'s edge out over the other one to make some, or use an ordinary crossfade.'});
 const refs=m.pairs.slice().sort((p,q)=>q.w-p.w).filter(p=>p.a.f<1300).slice(0,3).map(p=>({f:p.a.f,w:p.w}));
 if(!refs.length)return Object.assign(info,{ok:false,why:'No steady low note to follow in both clips.'});
 const best=m.pairs.slice().sort((p,q)=>q.w-p.w)[0];
 return Object.assign(info,{ok:true,refs,cents:medianCents(m.pairs),fd:best.a.f,note:noteName(best.a.f)})}
// the S-curve (logistic, normalised to run exactly 0 to 1): how far along the pitch glide is at u in 0..1
const sigN=(()=>{const g=u=>1/(1+Math.exp(-8*(u-.5))),a=g(0),b=g(1);return u=>(g(clamp(u,0,1))-a)/(b-a)})();
let _rsK=null;
function rsKernel(){if(_rsK)return _rsK;const F=2048,T=16,k=new Float32Array(F*T);
 for(let p=0;p<F;p++){const f=p/F;let s=0;for(let t=0;t<T;t++){const x=t-7-f,sinc=Math.abs(x)<1e-9?1:Math.sin(Math.PI*x)/(Math.PI*x),v=Math.abs(x)<8.5?sinc*(.5+.5*Math.cos(Math.PI*x/8.5)):0;k[p*T+t]=v;s+=v}for(let t=0;t<T;t++)k[p*T+t]/=s}
 return _rsK={F,T,k}}
// one sample of x read at the fractional position p (windowed sinc, 16 taps)
function rsRead(x,p){const K=rsKernel();let i=Math.floor(p),ph=Math.round((p-i)*K.F);if(ph===K.F){i++;ph=0}
 const o=ph*K.T,k=K.k;let s=0;for(let t=0;t<16;t++){const v=x[i-7+t];if(v)s+=v*k[o+t]}return s}
function rsLin(x,p){const i=Math.floor(p),f=p-i;return(x[i]||0)*(1-f)+(x[i+1]||0)*f}
// where each output sample reads its take: the first is untouched at the start, the second untouched at the end
function magicPaths(n,D,aS,offA,aE,offB){const pa=new Float64Array(n),pb=new Float64Array(n);let p=aS+offA;
 for(let i=0;i<n;i++){pa[i]=p;p+=Math.pow(2,D*sigN((i+.5)/n)/1200)}
 p=aE+offB;for(let i=n-1;i>=0;i--){p-=Math.pow(2,-D*(1-sigN((i+.5)/n))/1200);pb[i]=p}
 return{pa,pb}}
// THE RECIPE: plain data (it goes into snapshots and the History window). Times are rounded to whole samples.
function magicPrepare(info,opt){const{A,B,J,refs}=info,q=t=>Math.round(t*FS)/FS,S=q(info.S),E=q(info.E),cap=opt&&opt.cap||.005,fref=Math.min(...refs.map(r=>r.f));
 return{A:{src:A.src,s0:A.s0,len:A.len,t:A.t,id:A.id,gain:A.gain},B:{src:B.src,s0:B.s0,len:B.len,t:B.t,id:B.id,gain:B.gain},S,E,J:q(J),delta:clamp(info.cents,-60,60),fd:info.fd,cap,fref,
  cycles:Math.round(fref*(E-S)),steps:{pitch:true,phase:true,fade:true},note:info.note,notesA:info.notesA,notesB:info.notesB}}
// THE AUDIO: a cache of the recipe. Returns {x, delta (phase slide, s), capped, postS0 (where the last clip must now start in its source), cents, xfMs, coherence …}
function magicRender(M){const xa=SRC[M.A.src].x,xb=SRC[M.B.src].x,aS=Math.round(M.S*FS),aE=Math.round(M.E*FS),n=aE-aS,st=M.steps,
  offA=Math.round((M.A.s0-M.A.t)*FS),offB=Math.round((M.B.s0-M.B.t)*FS),capS=Math.round(M.cap*FS),iJ=clamp(Math.round(M.J*FS)-aS,1,n-1);
 const D=st.pitch?M.delta:0,{pa,pb}=magicPaths(n,D,aS,offA,aE,offB);
 // phase: slide the second take (in its own time) by up to a few samples, whichever makes the two waves most alike
 const lo=Math.round(n*.1),hi=Math.round(n*.9),step=3,win=i=>Math.sin(Math.PI*(i-lo)/Math.max(1,hi-lo));
 const A0=new Float32Array(n);for(let i=lo;i<hi;i+=step)A0[i]=rsLin(xa,pa[i])*win(i);
 const corr=d=>{let c=0,ea=0,eb=0;for(let i=lo;i<hi;i+=step){const a=A0[i],b=rsLin(xb,pb[i]+d)*win(i);c+=a*b;ea+=a*a;eb+=b*b}return c/Math.sqrt(ea*eb+1e-20)};
 let d=0,capped=false,rc=0;
 if(st.phase){let best=-2;for(let dd=-capS;dd<=capS;dd++){const c=corr(dd);if(c>best){best=c;d=dd}}capped=Math.abs(d)===capS;rc=Math.max(0,best)}else rc=Math.max(0,corr(0));
 const ga=M.A.gain==null?1:M.A.gain,gb=M.B.gain==null?1:M.B.gain,y=new Float32Array(n);
 for(let i=0;i<n;i++){const u=(i+.5)/n,wb=st.fade?.5-.5*Math.cos(Math.PI*u):(i<iJ?0:1),a=rsRead(xa,pa[i]),b=rsRead(xb,pb[i]+d);y[i]=a*ga*(1-wb)+b*gb*wb}
 return{x:y,delta:d/FS,capped,postS0:(aE+offB+d)/FS,gainA:0,gainB:0,cents:D,cT0:0,cT1:D,cycles:M.cycles,xfMs:n/FS*1000,n,coherence:rc,law:1}}
// the cache key: the render is valid for exactly this recipe, so changing a step, the cap or the area re-renders it
function magicKey(M){return JSON.stringify(['v5',M.steps,M.cap,M.S,M.E,M.J,M.delta])}
export { FS, SRC, addSrc, magicAnalyze, magicPrepare, magicRender };

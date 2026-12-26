// @ts-nocheck
// 圣诞粒子树画布。返回清理函数
export function mountChristmasTree(cv: HTMLCanvasElement, name = "") {
const g=cv.getContext('2d')!;
const calm=matchMedia('(prefers-reduced-motion: reduce)').matches;
let W,H,S;
function resize(){const d=Math.min(devicePixelRatio||1,2);W=innerWidth;H=innerHeight;cv.width=W*d;cv.height=H*d;g.setTransform(d,0,0,d,0,0);S=Math.min(W/2.4,H/3)}
addEventListener('resize',resize);resize();
let raf=0;

// 预先画好发光点，比每帧用 shadowBlur 快很多
function glow(color){const c=document.createElement('canvas');c.width=c.height=32;const x=c.getContext('2d'),r=x.createRadialGradient(16,16,0,16,16,16);r.addColorStop(0,'#fff');r.addColorStop(.25,color);r.addColorStop(1,'transparent');x.fillStyle=r;x.fillRect(0,0,32,32);return c}
const green=glow('#cfcfcf'),teal=glow('#6e6e6e'),gold=glow('#fff'),red=glow('#999'),white=glow('#e8e8e8');

const R=Math.random,P=[];
function add(x,y,z,img,size){P.push({x,y,z,img,size,ch:R()<.06?'01<>{}/+*'[R()*9|0]:'',p:R()*6.28,bx:(R()-.5)*3.6,by:(R()-.5)*3.6,bz:(R()-.5)*3.6})}
// y 从 -1.1（树顶）到 0.9（树底），分层让树有枝叶轮廓
for(let i=0;i<2200;i++){const h=Math.sqrt(R()),layer=(h*6)%1,rad=h*(.55+.45*layer)*.82,a=R()*6.28,k=.55+.45*Math.sqrt(R());add(Math.cos(a)*rad*k,-1.1+h*2,Math.sin(a)*rad*k,R()<.7?green:teal,3+R()*5)}
// 螺旋灯带
for(let i=0;i<420;i++){const h=i/420,a=h*6.28*6,rad=h*.85+.02;add(Math.cos(a)*rad,-1.1+h*2,Math.sin(a)*rad,gold,6+R()*3)}
// 彩球
for(let i=0;i<90;i++){const h=.15+R()*.82,a=R()*6.28,rad=h*.76;add(Math.cos(a)*rad,-1.1+h*2,Math.sin(a)*rad,R()<.6?red:white,10+R()*5)}
// 树干与地面光环
for(let i=0;i<150;i++){const a=R()*6.28;add(Math.cos(a)*.09,.9+R()*.22,Math.sin(a)*.09,gold,4)}
for(let i=0;i<600;i++){const a=R()*6.28,rad=.4+R()*.9;add(Math.cos(a)*rad,1.12+R()*.04,Math.sin(a)*rad,R()<.3?gold:white,2+R()*4)}

// 树下的礼物：沿盒子棱线撒粒子，竖直丝带加蝴蝶结
for(const [gx,gz,w,h] of [[-.72,.1,.26,.24],[.66,-.22,.32,.2],[.3,.66,.2,.28],[-.3,-.7,.22,.18]]){
  const top=1.12-h,q=w/2;
  for(let i=0;i<150;i++){const t=R()*2-1,e=i%3,u=R()<.5?-1:1,v=R()<.5?-1:1;
    add(gx+(e===0?t:u)*q,top+h*(e===1?(t+1)/2:v>0?1:0),gz+(e===2?t:e===0?u:v)*q,white,3.5)}
  for(let i=0;i<36;i++){const t=i/35,a=t*6.283;add(gx,top+h*t,gz+q,gold,5);add(gx+Math.sin(a)*q*.6,top-Math.abs(Math.sin(a*2))*.07,gz,gold,4)}
}

const snow=Array.from({length:180},()=>({x:R(),y:R(),s:2+R()*6,v:.0004+R()*.0012,p:R()*6.28}));

let rot=0,spread=0,target=0,down=null,moved=0,timer;
cv.onpointerdown=e=>{down=e.clientX;moved=0;cv.setPointerCapture(e.pointerId)};
cv.onpointermove=e=>{if(down===null)return;const dx=e.clientX-down;rot+=dx*.008;moved+=Math.abs(dx);down=e.clientX};
cv.onpointerup=()=>{if(moved<8){target=1;clearTimeout(timer);timer=setTimeout(()=>target=0,1600)}down=null};
cv.onpointercancel=()=>down=null;

function star(x,y,r,t){g.save();g.translate(x,y);
  const k=calm?1:1+Math.sin(t/600)*.12;
  const fade=(rad,stops)=>{const q=g.createRadialGradient(0,0,0,0,0,rad);for(const [o,a] of stops)q.addColorStop(o,'rgba(255,255,255,'+a+')');return q};
  // 柔和光晕
  g.fillStyle=fade(r*5*k,[[0,.6],[.2,.18],[1,0]]);g.beginPath();g.arc(0,0,r*5*k,0,6.2832);g.fill();
  // 星芒：中间粗、末端尖，并向外淡出
  const ray=(len,w,a)=>{g.save();g.rotate(a);g.fillStyle=fade(len,[[0,1],[.4,.6],[1,0]]);g.beginPath();g.moveTo(-len,0);g.quadraticCurveTo(0,-w,len,0);g.quadraticCurveTo(0,w,-len,0);g.fill();g.restore()};
  ray(r*4.6*k,r*.22,1.5708);ray(r*3.2*k,r*.22,0);
  ray(r*1.6/k,r*.16,.7854);ray(r*1.6/k,r*.16,-.7854);
  // 亮核
  g.fillStyle=fade(r*.7,[[0,1],[.45,.95],[1,0]]);g.beginPath();g.arc(0,0,r*.7,0,6.2832);g.fill();
  g.restore()}

// 环绕文字：想换内容就改这里
function ring(text,radius,y,angle,c0){
  const n=text.length,size=S*.065;
  g.font=size+'px Georgia, "Times New Roman", serif';g.textAlign='center';g.textBaseline='middle';g.fillStyle='#fff';
  for(let i=0;i<n;i++){
    const a=angle+i*6.2832/n,x=Math.cos(a)*radius,z=Math.sin(a)*radius,f=4/(4+z),face=-Math.sin(a);
    g.save();g.globalAlpha=(face>0?.35+.65*face:.22)*(1-spread*.6);
    g.translate(W/2+x*S*f,c0+(y+z*.12)*S*f);g.scale((face<0?-1:1)*Math.max(.15,Math.abs(face))*f,f);
    g.fillText(text[i],0,0);g.restore();
  }
}

function frame(t){
  g.globalCompositeOperation='source-over';g.globalAlpha=1;
  g.fillStyle='#000';g.fillRect(0,0,W,H);
  g.globalCompositeOperation='lighter';
  if(down===null&&!calm)rot+=.005;
  spread+=(target-spread)*.06;
  const c=Math.cos(rot),s=Math.sin(rot),cy=H*.54;
  g.font=S*.055+'px monospace';g.textAlign='center';g.fillStyle='#fff';
  for(const p of P){
    const x=p.x+(p.bx-p.x)*spread,y=p.y+(p.by-p.y)*spread,z=p.z+(p.bz-p.z)*spread;
    const rx=x*c-z*s,rz=x*s+z*c,f=4/(4+rz);
    const size=p.size*f*S/300;
    g.globalAlpha=Math.max(.12,Math.min(1,.65-rz*.35+(calm?0:Math.sin(t/300+p.p)*.25)));
    if(p.ch)g.fillText(p.ch,W/2+rx*S*f,cy+y*S*f);
    else g.drawImage(p.img,W/2+rx*S*f-size,cy+y*S*f-size,size*2,size*2);
  }
  g.globalAlpha=1-spread*.7;
  star(W/2,cy-1.18*S,S*.1,t);
  const move=calm?0:t*.00035;
  if(name)ring('✦ TO '+name+' ✦ WITH LOVE ',.5,-.8,rot*.5+move,cy);
  ring('MERRY CHRISTMAS ✦ AND A HAPPY NEW YEAR ✦ ',1.1,.55,rot*.5+move,cy);
  ring('ALL I WANT IS YOU ✦ LET IT SNOW ✦ ',.78,-.35,-rot*.5-move,cy);
  g.globalAlpha=.7;
  for(const f of snow){if(!calm)f.y=(f.y+f.v)%1;g.drawImage(white,f.x*W+Math.sin(t/1500+f.p)*14,f.y*H,f.s,f.s)}
  raf=requestAnimationFrame(frame);
}
raf=requestAnimationFrame(frame);
return () => { cancelAnimationFrame(raf); clearTimeout(timer); removeEventListener('resize',resize); };
}

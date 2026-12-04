// Fictional 240 m civilian double-island container carrier. Coordinates are metres forward, port, up.
// Waterline is local Z=0. The stations constrain beam, rake, rise and the underwater run separately.
export const carrierDimensions={length:240,beam:36,draft:11.8,height:42};
export const carrierPaint={
  carrierHull:'#274654',carrierSide:'#305767',carrierLow:'#283d46',carrierKeel:'#705047',carrierBottom:'#88574a',
  carrierLip:'#a5b9b5',carrierDeck:'#707d79',carrierSill:'#a3ada3',carrierWhite:'#e8ede6',carrierRoof:'#dae3df',
  carrierWall:'#cbd8d6',carrierFrame:'#7e9492',carrierDoor:'#465d62',carrierPane:'#365561',carrierRadar:'#e2e9e2',
  boxBrick:'#a6634e',boxApricot:'#b27b5c',boxWine:'#8e584d',boxOcean:'#537485',boxTeal:'#608482',
  boxSage:'#88998c',boxMist:'#a7b2a7',boxIvory:'#bfb8a2',boxRoof:'#bdc5bb',boxFrame:'#576866',
  carrierStem:'#c1c9bf',carrierMark:'#e4e4d8',carrierFunnel:'#a68a65'
};
const TAU=Math.PI*2,clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const stations=[[-120,8.9],[-116,11.6],[-109,14.2],[-98,16.1],[-84,17.35],[-57,18],[59,18],[75,17.65],[90,15.8],[102,12.3],[111,8.0],[117,3.8],[120,.10]];
function widthAt(x){
  let i=0;while(i<stations.length-2&&x>stations[i+1][0])i++;
  const [a,wa]=stations[i],[b,wb]=stations[i+1],prev=stations[Math.max(0,i-1)],next=stations[Math.min(stations.length-1,i+2)];
  const d=b-a,t=clamp((x-a)/d,0,1),v=t*t,w=v*t;
  return clamp((2*w-3*v+1)*wa+(w-2*v+t)*d*(wb-prev[1])/(b-prev[0])+(-2*w+3*v)*wb+(w-v)*d*(next[1]-wa)/(next[0]-a),Math.min(wa,wb),Math.max(wa,wb));
}
const lengthSections=Array.from({length:71},(_,i)=>-120+240*i/70);
const hullBands=[
  [-11.8,.36,22,19,'carrierKeel'],[-11.55,.69,19,16,'carrierKeel'],[-10.48,.86,16,12,'carrierBottom'],
  [-7.10,.943,12,7,'carrierBottom'],[-2.0,.976,8,3,'carrierBottom'],[-.62,.984,6.2,1.7,'carrierBottom'],
  [.28,.985,5.6,1.5,'carrierLow'],[1.07,.989,5.1,1.33,'carrierLow'],[8.35,.998,1.34,.28,'carrierSide'],
  [8.53,.999,1.23,.25,'carrierLip'],[9.38,1,.9,.15,'carrierHull'],[10.15,1,.59,.10,'carrierHull'],[10.24,.998,.56,.1,'carrierLip']
];
function shear(x){return 4.65*Math.max(0,(x-81)/39)**2+.32*Math.max(0,(-x-103)/17)**2;}
function hullPoint(x,band,side){
  const [z,wide,rake,undercut]=hullBands[band],t=(x+120)/240;
  return [x-rake*t**6+undercut*(1-t)**7,side*widthAt(x)*wide,z+shear(x)*clamp((z+11.8)/22.04,0,1)];
}
function hull(m){
  for(const side of [-1,1]){
    const p=lengthSections.map(x=>hullBands.map((_,j)=>hullPoint(x,j,side)));
    for(let i=0;i<p.length-1;i++)for(let j=0;j<hullBands.length-1;j++){
      const a=p[i][j],b=p[i+1][j],c=p[i+1][j+1],d=p[i][j+1];
      m.add(side<0?[a,b,c,d]:[d,c,b,a],hullBands[j+1][4]);
    }
  }
  const last=hullBands.length-1;
  for(let i=0;i<lengthSections.length-1;i++){
    const x=lengthSections[i],y=lengthSections[i+1];
    m.add([hullPoint(x,last,-1),hullPoint(y,last,-1),hullPoint(y,last,1),hullPoint(x,last,1)],'carrierDeck');
    m.add([hullPoint(x,0,1),hullPoint(y,0,1),hullPoint(y,0,-1),hullPoint(x,0,-1)],'carrierKeel');
  }
  for(const x of [-120,120])for(let j=0;j<last;j++){
    const p=[hullPoint(x,j,1),hullPoint(x,j,-1),hullPoint(x,j+1,-1),hullPoint(x,j+1,1)];
    m.add(x<0?p.reverse():p,hullBands[j+1][4]);
  }
  // Fine entrance with a full immersed bulb. The bulb joins the main stem below the load line.
  const bulbs=[[100,1.2,1.45,-6.5],[108,2.6,2.93,-6.58],[114,3.02,3.34,-6.55],[118,2.12,2.42,-6.51],[120.5,.92,1.12,-6.46],[120.9,.07,.10,-6.46]];
  const rings=bulbs.map(([x,ry,rz,z])=>Array.from({length:22},(_,i)=>[x,ry*Math.cos(i*TAU/22),z+rz*Math.sin(i*TAU/22)]));
  for(let i=1;i<rings.length;i++)for(let j=0;j<22;j++){const k=(j+1)%22;m.add([rings[i-1][j],rings[i-1][k],rings[i][k],rings[i][j]],'carrierBottom');}
  m.add(rings.at(-1),'carrierBottom');
}
function slab(m,x,y,z,length,beam,height,cut,material){
  const l=length/2,w=beam/2,c=Math.min(cut,w*.72,l*.52);
  const xy=[[-l+c,-w],[l-c,-w],[l,-w+c],[l,w-c],[l-c,w],[-l+c,w],[-l,w-c],[-l,-w+c]];
  const lo=xy.map(([u,v])=>[x+u,y+v,z]),hi=lo.map(([u,v,k])=>[u,v,k+height]);
  for(let i=0;i<8;i++)m.add([lo[i],lo[(i+1)%8],hi[(i+1)%8],hi[i]],material);
  m.add(hi,material);
}
function loading(m){
  const bayX=[-105,-92.3,-68.1,-55.4,-42.7,-30.0,-17.3,-4.6,8.1,20.8,44.8,57.5,70.2,82.9,95.6];
  const levels=[4,5,5,6,6,7,7,7,6,6,5,5,4,4,3],rows=[9,11,13,13,13,13,13,13,13,13,13,13,13,11,9];
  const palette=['boxWine','boxBrick','boxOcean','boxTeal','boxSage','boxApricot','boxMist','boxIvory','boxBrick','boxOcean'];
  const w=2.42,h=2.57,l=12.04,zDeck=10.76;
  const heights=bayX.map((_,i)=>Array.from({length:13},(_,r)=>{
    const inset=(13-rows[i])/2,d=Math.min(r-inset,12-inset-r);
    return d<0?0:levels[i]-(d===0?2:d===1?1:0)-(i===1&&r>7?1:0)-(i===12&&r<4?1:0);
  }));
  for(let i=0;i<bayX.length;i++){
    const x=bayX[i],xf=x+l/2,xa=x-l/2;
    slab(m,x,0,10.26,12.5,rows[i]*2.44+.35,.5,.22,'carrierSill');
    for(let r=0;r<13;r++){
      const count=heights[i][r];if(!count)continue;
      const y=(r-6)*2.44,yp=y+w/2,ym=y-w/2;
      for(let k=1;k<=count;k++){
        const base=zDeck+(k-1)*h,top=base+h-.064;
        const mat=palette[(i*13+((r+1)>>1)*3+((k+1)>>1)*7+(r%3===2?2:0))%palette.length];
        if(k===count){
          m.add([[xa,ym,top],[xf,ym,top],[xf,yp,top],[xa,yp,top]],mat,null,1.07);
          // Recessed roof gutters read as individual ISO boxes in the overhead view.
          m.add([[xa+.12,yp-.20,top+.013],[xf-.12,yp-.20,top+.013],[xf-.12,yp-.11,top+.013],[xa+.12,yp-.11,top+.013]],mat,null,.74);
        }
        for(const side of [-1,1]){
          if((heights[i][r+side]||0)>=k)continue;
          const yy=side>0?yp:ym;
          const face=[[xa,yy,base],[xf,yy,base],[xf,yy,top],[xa,yy,top]];
          m.add(side>0?face.reverse():face,mat,Array(4).fill([0,side,0]));
          // Slim pressed ribs and inter-tier sill on the visible container walls only.
          for(let j=0;j<11;j++){
            const xx=xa+.43+j*1.04,lip=yy+side*.040;
            m.add([[xx,lip,base+.135],[xx+.125,lip,base+.135],[xx+.125,lip,top-.12],[xx,lip,top-.12]],mat,null,.79);
          }
          m.add([[xa,yy+side*.044,base+.05],[xf,yy+side*.044,base+.05],[xf,yy+side*.044,base+.12],[xa,yy+side*.044,base+.12]],mat,null,.67);
        }
        for(const side of [-1,1]){
          const neighbor=i+side;
          const exposed=!heights[neighbor]||Math.abs(bayX[neighbor]-x)>14||heights[neighbor][r]<k;
          if(!exposed)continue;
          const xx=side>0?xf:xa;
          const face=[[xx,ym,base],[xx,yp,base],[xx,yp,top],[xx,ym,top]];
          m.add(side<0?face.reverse():face,mat,Array(4).fill([side,0,0]),.93);
          if(side>0&&k>=count-1)for(const off of [-.51,.51]){
            m.add([[xx+.025,y+off-.038,base+.12],[xx+.025,y+off+.038,base+.12],[xx+.025,y+off+.038,top-.12],[xx+.025,y+off-.038,top-.12]],'carrierSill');
          }
        }
      }
    }
  }
}
function accommodation(m){
  const x=32.5;
  slab(m,x,0,10.26,10.5,28.8,2.6,.86,'carrierWall');
  slab(m,x,0,12.86,8.3,22.2,16.5,1.09,'carrierWhite');
  for(const z of [15.46,18.59,21.72,24.85,27.98]){
    slab(m,x,0,z,8.88,23.35,.24,1.0,'carrierWall');
    for(const side of [-1,1]){
      for(const yy of [-8.0,-5.37,-2.73,0,2.73,5.37,8.0])m.box([x+side*4.174,yy,z+1.15],[.09,1.06,.77],'carrierPane');
      for(const xx of [-2.15,.11,2.31])m.box([x+xx,side*11.11,z+1.22],[1.01,.08,.78],'carrierPane');
    }
  }
  // Integrated navigation bridge with overhanging wings and individual mullions.
  slab(m,x,0,29.36,9.02,31.84,.60,1.28,'carrierWall');
  slab(m,x,0,29.96,8.37,26.66,1.04,1.08,'carrierWhite');
  slab(m,x+.24,0,31.0,8.86,26.78,1.54,1.22,'carrierPane');
  slab(m,x+.20,0,32.54,9.66,28.18,.40,1.41,'carrierRoof');
  for(const side of [-1,1]){
    for(let u=-10.95;u<12;u+=2.20)m.box([x+.24+side*4.427,u,31.77],[.116,.129,1.54],'carrierWhite');
    for(const u of [-2.23,0,2.23])m.box([x+.24+u,side*13.37,31.77],[.13,.106,1.54],'carrierWhite');
    m.box([x+.27,side*14.55,30.24],[7.25,2.12,.46],'carrierWhite');
    for(const xx of [-3.1,0,3.1])m.cylinder([x+xx,side*15.5,30.45],[x+xx,side*15.5,31.37],.065,.065,'metal',7);
    m.cylinder([x-3.1,side*15.5,31.36],[x+3.1,side*15.5,31.36],.074,.074,'metal',7);
    const radY=side*8.42;m.cylinder([x-.02,radY,32.94],[x-.02,radY,33.40],.35,.41,'metal',12);
    for(let j=0;j<6;j++){const a=j*Math.PI/12,b=(j+1)*Math.PI/12;m.cylinder([x-.02,radY,33.4+1.04*Math.sin(a)],[x-.02,radY,33.4+1.04*Math.sin(b)],1.05*Math.cos(a),Math.max(.026,1.05*Math.cos(b)),'carrierRadar',16);}
  }
  for(const y of [-1.25,1.25])m.cylinder([x-1.5,y,32.9],[x-1.5,.32*Math.sign(y),38.8],.17,.118,'metal',10);
  m.cylinder([x-1.48,0,33.34],[x-1.48,0,41.65],.222,.081,'carrierRoof',12);
  m.box([x-1.48,0,38.25],[.59,4.42,.31],'carrierRoof');
  m.cylinder([x-1.48,0,41.49],[x-1.48,0,42],.14,.095,'carrierRadar',10);
  // Separate machinery casing, two uptakes, vents and an enclosed rescue boat.
  slab(m,-80.31,0,10.3,9.3,26.4,10.9,.9,'carrierWhite');
  slab(m,-80.51,-1.3,21.2,8.73,15.7,5.5,1.12,'carrierWall');
  slab(m,-80.51,-1.3,26.7,9.02,16.02,.34,1.16,'carrierRoof');
  for(const y of [-4.4,2.8]){
    slab(m,-81.1,y,26.95,4.63,4.47,5.47,.82,'carrierFunnel');
    slab(m,-81.2,y,32.42,4.72,4.58,1.11,.84,'carrierLow');
    for(const off of [-.80,.80])m.cylinder([-81.20,y+off,33.48],[-81.20,y+off,34.4],.61,.60,'carrierDoor',12);
  }
  for(const side of [-1,1]){
    for(let i=0;i<9;i++)m.box([-80.2,side*13.22,13.6+i*.45],[5.54,.105,.115],'carrierDoor');
    const y=side*11.69;
    slab(m,-79.72,y,21.36,5.52,1.73,.84,.71,'orange');
    slab(m,-79.91,y,22.20,3.57,1.38,.63,.56,'orange');
  }
}
function outfitting(m){
  // Raised forecastle, mooring gear and flared bow bulwarks.
  const p=f=>[f,Math.max(.16,widthAt(f)-.2),10.25+shear(f)];
  for(let x=98;x<119.9;x+=2.0){
    const a=p(x),b=p(Math.min(119.8,x+2));
    for(const side of [-1,1]){
      const at=(q,z)=>[q[0]-.57,side*q[1],q[2]+z];
      m.add([at(a,0),at(b,0),at(b,1.21),at(a,1.21)],'carrierHull');
      m.cylinder(at(a,1.24),at(b,1.24),.077,.077,'carrierLip',6);
    }
  }
  for(const side of [-1,1]){
    const y=side*4.9;
    m.box([105.3,y,12.68],[3.62,2.46,.58],'carrierWhite');
    m.cylinder([105.3,y-.72,13.51],[105.3,y+.72,13.51],.59,.59,'carrierFrame',14);
    for(const off of [-.83,.81])m.cylinder([105.3,y+off-.05,13.51],[105.3,y+off+.05,13.51],.73,.73,'metal',14);
    m.cylinder([106.0,y,13.22],[111.9,y*.64,13.49],.102,.10,'carrierLow',7);
    for(const x of [98.8,-112])for(const u of [-.54,.54]){
      const yy=side*(x<0?8.97:8.52),z=x<0?10.46:11.4;
      m.cylinder([x+u,yy,z],[x+u,yy,z+1.05],.21,.24,'carrierFrame',10);
      m.cylinder([x+u,yy,z+1.02],[x+u,yy,z+1.16],.32,.32,'carrierDoor',10);
    }
    // Aft access rails retain their true dimensions in close views.
    const railX=[-119.2,-116.3,-111.5,-107.0];
    for(let i=1;i<railX.length;i++){
      const a=railX[i-1],b=railX[i],z=10.90;
      for(const dz of [.20,.70])m.cylinder([a,side*(widthAt(a)-.31),z+dz],[b,side*(widthAt(b)-.31),z+dz],.068,.068,'carrierRoof',6);
      m.cylinder([a,side*(widthAt(a)-.31),10.45],[a,side*(widthAt(a)-.31),z+.72],.076,.076,'metal',6);
    }
  }
  m.cylinder([113.2,0,13.48],[113.12,0,20.11],.16,.071,'carrierRoof',9);
  m.cylinder([-113,0,-6.2],[-102,0,-6.8],.56,.44,'bronze',16);
  m.cylinder([-114,0,-6.27],[-112.6,0,-6.27],.80,.69,'bronze',16);
  for(let j=0;j<5;j++){
    const a=j*TAU/5,z=-6.27,r=3.55;
    const v=(q,w)=>[-113.50+q*.54,r*(q*Math.cos(a+.58*q)-w*Math.sin(a+.58*q)),z+r*(q*Math.sin(a+.58*q)+w*Math.cos(a+.58*q))];
    m.add([v(.1,-.09),v(.61,-.19),v(.98,-.10),v(.94,.13),v(.63,.23),v(.29,.16)],'bronze');
  }
  const fin=[[-116.10,-.37,-4.90],[-119.62,-.32,-4.98],[-119.36,-.26,-10.74],[-116.82,-.23,-10.39]];
  m.add(fin,'carrierBottom');m.add(fin.map(([x,y,z])=>[x,-y,z]).reverse(),'carrierBottom');
}
export function buildContainerCarrier(mesh){
  hull(mesh);loading(mesh);accommodation(mesh);outfitting(mesh);
}

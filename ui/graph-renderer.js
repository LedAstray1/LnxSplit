// Canvas avoids accumulating SVG/DOM nodes during 25 Hz timer updates.
export function paintGraph(ctx,width,height,state,c){
 if(width<=0||height<=0)return;
 const middle=Math.max(0,Math.min(height,(Number.isFinite(state.middle)?state.middle:.5)*height));
 const points=(state.points??[]).filter(p=>Number.isFinite(p.x)&&Number.isFinite(p.y)).map(p=>({x:Math.max(0,Math.min(width,p.x*width)),y:Math.max(0,Math.min(height,p.y*height)),gold:!!p.is_best_segment}));
 const top=c.flipGraph?c.aheadBackgroundColor:c.behindBackgroundColor;
 const bottom=c.flipGraph?c.behindBackgroundColor:c.aheadBackgroundColor;
 ctx.clearRect(0,0,width,height);
 const rect=(color,y,h)=>{ctx.fillStyle=color;ctx.fillRect(0,y,width,h);};
 rect(top,0,middle);rect(bottom,middle,height-middle);
 ctx.lineWidth=1;ctx.strokeStyle=c.gridLinesColor;ctx.beginPath();
 for(const y of state.horizontal_grid_lines??[])if(Number.isFinite(y)){ctx.moveTo(0,y*height);ctx.lineTo(width,y*height);}
 for(const x of state.vertical_grid_lines??[])if(Number.isFinite(x)){ctx.moveTo(x*width,0);ctx.lineTo(x*width,height);}
 ctx.stroke();
 const live=!!state.is_live_delta_active&&points.length>1;
 const fill=(segment,partial)=>{
  if(segment.length<2)return;
  // The same polygon is clipped separately above and below zero. A
  // segment crossing zero therefore gets the correct color on both sides.
  for(const [y,h,ahead] of [[0,middle,c.flipGraph],[middle,height-middle,!c.flipGraph]]){
   if(h<=0)continue;
   ctx.save();ctx.beginPath();ctx.rect(0,y,width,h);ctx.clip();
   ctx.fillStyle=partial?(ahead?c.partialAheadColor:c.partialBehindColor):(ahead?c.completeAheadColor:c.completeBehindColor);
   ctx.beginPath();ctx.moveTo(segment[0].x,middle);
   for(const p of segment)ctx.lineTo(p.x,p.y);
   ctx.lineTo(segment.at(-1).x,middle);ctx.closePath();ctx.fill();ctx.restore();
  }
 };
 const completed=live?points.slice(0,-1):points;
 fill(completed,false);if(live)fill(points.slice(-2),true);
 ctx.strokeStyle=c.separatorsColor;ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(0,middle);ctx.lineTo(width,middle);ctx.stroke();
 if(points.length<2)return;
 ctx.save();ctx.lineJoin="round";ctx.lineCap="round";ctx.lineWidth=1.6;
 const line=(a,b,color)=>{ctx.strokeStyle=color;ctx.beginPath();ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);ctx.stroke();};
 // Paint the shadow separately so it does not darken the colored line.
 ctx.save();ctx.translate(1,1.5);ctx.lineWidth=2.5;
 for(let i=1;i<points.length;i++)line(points[i-1],points[i],c.shadowsColor);
 ctx.restore();
 for(let i=1;i<points.length;i++){
  const p=points[i],gold=c.showBestSegments&&p.gold;
  line(points[i-1],p,gold?c.bestSegmentColor:c.graphLinesColor);
  if(gold){ctx.fillStyle=c.bestSegmentColor;ctx.beginPath();ctx.arc(p.x,p.y,2.5,0,Math.PI*2);ctx.fill();}
 }
 ctx.restore();
}
export function renderGraph(canvas,state,c){
 const rect=canvas.getBoundingClientRect(),w=rect.width,h=rect.height,dpr=Math.min(3,Math.max(1,globalThis.devicePixelRatio||1));
 if(!(w>0&&h>0))return;
 const key=JSON.stringify([w,h,dpr,state,c]);
 if(canvas.graphKey===key)return;
 canvas.graphKey=key;
 const width=Math.max(1,Math.round(w*dpr)),height=Math.max(1,Math.round(h*dpr));
 if(canvas.width!==width)canvas.width=width;if(canvas.height!==height)canvas.height=height;
 const ctx=canvas.getContext("2d");if(!ctx)return;
 ctx.setTransform(width/w,0,0,height/h,0,0);paintGraph(ctx,w,h,state,c);
}

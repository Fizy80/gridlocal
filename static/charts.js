const rankBands = [
 {label:'Top 3',test:r=>r!==null&&r<=3,color:'#39a47a'},
 {label:'4–7',test:r=>r!==null&&r>=4&&r<=7,color:'#9eb858'},
 {label:'8–10',test:r=>r!==null&&r>=8&&r<=10,color:'#e1bb55'},
 {label:'11–20',test:r=>r!==null&&r>=11&&r<=20,color:'#df9254'},
 {label:'21+ / absent',test:r=>r===null||r>20,color:'#cf6d65'}
];
function renderScanCharts(current){
 const done=current.points.filter(p=>!p.status||p.status==='complete');
 const ranked=done.length;
 const counts=rankBands.map(b=>done.filter(p=>b.test(p.rank)).length);
 const max=Math.max(1,...counts);
 $('rank-chart').setAttribute('aria-label',`Rank distribution across ${ranked} completed points: `+rankBands.map((b,i)=>`${b.label}: ${counts[i]}`).join(', '));
 $('rank-chart').innerHTML=rankBands.map((band,i)=>`<div class="chart-line" title="${band.label}: ${counts[i]} points"><span>${band.label}</span><div class="chart-track"><i style="--bar:${counts[i]/max*100}%;--accent:${band.color};--delay:${i*85}ms"></i></div><strong>${counts[i]}</strong></div>`).join('');
 const rows=Array.from({length:current.size},(_,i)=>done.filter(p=>p.row===i));
 $('row-chart').setAttribute('aria-label','Top three coverage by grid row: '+rows.map((items,i)=>`row ${i+1}: ${items.length?Math.round(items.filter(p=>p.rank!==null&&p.rank<=3).length/items.length*100):0}%`).join(', '));
 $('row-chart').innerHTML=`<div class="row-bars">${rows.map((items,i)=>{const pct=items.length?Math.round(items.filter(p=>p.rank!==null&&p.rank<=3).length/items.length*100):0;return `<div class="row-column" title="Row ${i+1}: ${pct}% top 3"><strong>${pct}%</strong><div class="row-column-track"><i style="--height:${Math.max(3,pct)}%;--delay:${i*65}ms"></i></div><span>${i+1}</span></div>`;}).join('')}</div><div class="row-caption"><span>North</span><span>Grid rows</span><span>South</span></div>`;
}
function renderCampaignChart(scans){
 const host=$('campaign-chart');
 const groups=new Map();
 scans.forEach(s=>{const key=s.business_id,record=groups.get(key)||{name:s.business_name,top:0,count:0};if(s.metrics.top3!==null){record.top+=s.metrics.top3;record.count++;}groups.set(key,record);});
 host.innerHTML=`<div class="chart-heading"><div><span class="eyebrow">CAMPAIGN COVERAGE</span><h3>Top 3 visibility by location</h3></div><span class="chart-deco">◉</span></div><div class="campaign-bars">${[...groups.values()].map((g,i)=>{const pct=g.count?Math.round(g.top/g.count):0;return `<div class="campaign-bar"><span>${esc(g.name)}</span><div class="chart-track"><i style="--bar:${pct}%;--accent:#50a477;--delay:${i*90}ms"></i></div><strong>${pct}%</strong></div>`;}).join('')}</div>`;
}

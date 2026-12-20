let campaignPending,campaignDriver=null,campaignShown=null;
const MAX_CAMPAIGN_COMBOS=50;
function campaignInputs(){
 const ids=[...document.querySelectorAll('#campaign-locations input:checked')].map(x=>x.value);
 const keywords=$('campaign-keywords').value.split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
 return {name:$('campaign-form').elements.name.value.trim(),business_ids:ids,keywords,size:Number($('campaign-size').value),radius:Number($('campaign-radius').value),mode:$('campaign-mode').value};
}
function campaignCost(){const d=campaignInputs(),need=d.business_ids.length*d.keywords.length*d.size*d.size*rateFor('google_maps');let note='';
 if(state&&state.account){if(state.account.admin)note=' · unlimited on your plan';else{const left=Math.max(0,state.plans[state.account.plan].credits-state.used);note=need>left?` · not enough credits (${left.toLocaleString()} left this month)`:` · ${left.toLocaleString()} credits left this month`;}}
 $('campaign-cost').textContent=`${d.business_ids.length} locations × ${d.keywords.length} keywords × ${d.size*d.size} points × ${rateFor('google_maps')} credits = ${need.toLocaleString()} credits (${d.mode==='live'?'paid lookups':'sample'})${note}`;}
async function driveCampaign(id){
 const token=campaignDriver={id};
 while(campaignDriver===token){
  const running=(state?.scans||[]).filter(s=>s.campaign_id===id&&s.status==='running');
  if(!running.length)break;
  try{await api('scans/'+running[0].id+'/advance',{});state=await api('state');if(campaignShown===id&&!$('campaigns-view').hidden)showCampaign(id);}catch(e){await new Promise(r=>setTimeout(r,5000));}
 }
 if(campaignDriver===token){campaignDriver=null;try{await refresh();if(campaignShown===id&&!$('campaigns-view').hidden)showCampaign(id);}catch(e){}}
}
function renderCampaigns(){
 $('campaign-locations').innerHTML=state.businesses.map(b=>`<label><input type="checkbox" value="${esc(b.id)}">${esc(b.name)}</label>`).join('')||'<p>Add a location first.</p>';
 $('campaign-list').innerHTML=(state.campaigns||[]).map(c=>`<div class="campaign-row"><span><strong>${esc(c.name)}</strong> · ${esc(formatDate(c.created))}</span><button class="secondary small" data-campaign="${esc(c.id)}">View report ↗</button></div>`).join('')||'<p class="muted" style="margin-top:20px">No campaigns yet.</p>';
 campaignCost();
}
function reportLines(scans,key,label){
 const groups=new Map();
 scans.forEach(s=>{const k=s[key],g=groups.get(k)||{label:s[label],count:0,top:0,found:0,points:0};g.count++;g.top+=s.metrics.top3??0;g.found+=s.metrics.found;g.points+=s.metrics.total;groups.set(k,g);});
 return [...groups.values()].map(g=>`<div class="report-item"><strong>${esc(g.label)}</strong><span>${g.count} scans · ${Math.round(g.top/g.count)}% top 3 · ${g.found}/${g.points} found</span></div>`).join('');
}
function showCampaign(id){
 const c=state.campaigns.find(x=>x.id===id),scans=state.scans.filter(x=>x.campaign_id===id);campaignShown=id;
 $('campaign-report').innerHTML=`<h2 style="margin-top:25px">${esc(c.name)}</h2><p class="muted" style="font-size:12px;margin-top:8px">${scans.length} scans · ${scans.reduce((n,s)=>n+s.credits,0)} credits · ${scans.filter(s=>s.status==='complete').length} complete</p><div id="campaign-chart" class="campaign-chart"></div><div class="report-grid"><div><h3>By keyword</h3>${reportLines(scans,'keyword','keyword')}</div><div><h3>By location</h3>${reportLines(scans,'business_id','business_name')}</div></div><div class="table-wrap"><table><thead><tr><th>Location</th><th>Keyword</th><th>Average rank</th><th>Top 3</th><th>Status</th><th></th></tr></thead><tbody>${scans.map(s=>`<tr><td>${esc(s.business_name)}</td><td>${esc(s.keyword)}</td><td>${s.metrics.average??'—'}</td><td>${s.metrics.top3??'—'}%</td><td>${esc(s.status)}</td><td><button class="text-button" data-scan="${esc(s.id)}">Open map ↗</button></td></tr>`).join('')}</tbody></table></div>`;
 if(typeof renderCampaignChart==='function')renderCampaignChart(scans);
 if(scans.some(s=>s.status==='running')&&(!campaignDriver||campaignDriver.id!==id))driveCampaign(id);
}
$('campaign-form').addEventListener('input',campaignCost);
$('campaign-form').onsubmit=async e=>{
 e.preventDefault(); const d=campaignInputs();
 if(!d.business_ids.length) return toast('Choose at least one location.');
 if(!d.keywords.length) return toast('Enter at least one keyword.');
 if(d.business_ids.length*d.keywords.length>MAX_CAMPAIGN_COMBOS)return toast(`Choose at most ${MAX_CAMPAIGN_COMBOS} location and keyword combinations.`);
 if(d.mode==='live'){
  if(!state.live_ready)return toast('Live campaigns are not connected yet.');
  if(d.business_ids.some(id=>!state.businesses.find(b=>b.id===id)?.place_id))return toast('Every selected location needs a Google listing ID.');
  campaignPending=d;$('campaign-live-summary').textContent=`${d.business_ids.length*d.keywords.length*d.size*d.size} paid lookups across ${d.business_ids.length} locations and ${d.keywords.length} keywords.`;$('campaign-dialog').showModal();return;
 }
 await runCampaign(d);
};
async function runCampaign(d){
 const button=$('campaign-form').querySelector('button.primary');button.disabled=true;
 try{const result=await api('campaigns',d);await refresh();view('campaigns');showCampaign(result.id);toast(`Campaign started: ${result.scan_ids.length} scans, ${result.credits} credits.`);}catch(e){toast(e.message);}finally{button.disabled=false;}
}
$('campaign-cancel').onclick=()=>$('campaign-dialog').close();
$('campaign-confirm').onclick=async()=>{$('campaign-dialog').close();await runCampaign(campaignPending);};
document.addEventListener('click',e=>{const id=e.target.closest('[data-campaign]')?.dataset.campaign;if(id)showCampaign(id);});

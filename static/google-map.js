// Google Maps renderer. Browser API keys must be restricted to the app's origins.
const GridMap = {
 map: null, markers: [], loading: null, revision: 0,
 message(text) {
  const host = document.getElementById('map');
  host.replaceChildren();
  const box = document.createElement('div'); box.className = 'map-setup';
  const heading = document.createElement('h3'); heading.textContent = 'Google Maps';
  const description = document.createElement('p'); description.textContent = text;
  const button = document.createElement('button'); button.className = 'primary'; button.textContent = 'Connect Google Maps';
  button.onclick = () => document.getElementById('maps-dialog').showModal();
  box.append(heading, description, button); host.append(box);
 },
 async load() {
  if (window.google?.maps?.marker?.AdvancedMarkerElement) return true;
  if (this.loading) return this.loading;
  const config = await fetch('/api/map-config').then(r => r.json());
  const key = sessionStorage.getItem('gridlocal_google_maps_key') || config.key;
  this.mapId = sessionStorage.getItem('gridlocal_google_map_id') || config.map_id || 'DEMO_MAP_ID';
  if (!key) { this.message('Connect a Google Maps API key to display your ranking grid on Google Maps.'); return false; }
  this.loading = new Promise((resolve, reject) => {
   let settled = false;
   const finish = (error) => { if(settled) return; settled=true; clearTimeout(timer); error ? reject(error) : resolve(true); };
   const timer = setTimeout(() => finish(Error('Google Maps timed out. Check your connection and API key.')), 20000);
   window.gridlocalMapsReady = () => finish();
   window.gm_authFailure = () => { this.map=null; this.message('Google Maps rejected the key. Check API restrictions, allowed websites, and billing or demo-key limits.'); finish(Error('Google Maps authentication failed.')); };
   const script = document.createElement('script');
   script.nonce = document.querySelector('script[nonce]')?.nonce || '';
   script.src = 'https://maps.googleapis.com/maps/api/js?' + new URLSearchParams({key,callback:'gridlocalMapsReady',loading:'async',libraries:'marker,places',v:'weekly'});
   script.async = true; script.onerror = () => finish(Error('Google Maps could not load. Check your connection.'));
   document.head.append(script);
  });
  return this.loading;
 },
 async render(scan, fit, onPoint, color, rankText) {
  const revision = ++this.revision;
  try {
   if (!await this.load() || revision !== this.revision) return;
   if (!this.map) {
    document.getElementById('map').replaceChildren();
    this.map = new google.maps.Map(document.getElementById('map'), {
     center:{lat:49.2066305,lng:-123.0977107}, zoom:12, mapId:this.mapId,
     mapTypeControl:true, streetViewControl:false, fullscreenControl:true,
     gestureHandling:'cooperative', maxZoom:18
    });
   }
   this.markers.forEach(marker => marker.map = null); this.markers=[];
   let selected;
   const bounds = new google.maps.LatLngBounds();
   scan.points.forEach((point,index) => {
    const pin = document.createElement('div'); pin.className='rank-pin '+color(point); pin.textContent=rankText(point);
    const marker = new google.maps.marker.AdvancedMarkerElement({map:this.map,position:{lat:point.lat,lng:point.lng},content:pin,title:`Point ${index+1}: ${rankText(point)}`});
    marker.addListener('click',() => { selected?.classList.remove('selected'); selected=pin; pin.classList.add('selected'); onPoint(point,index); });
    this.markers.push(marker); bounds.extend({lat:point.lat,lng:point.lng});
   });
   if (fit && scan.points.length) this.map.fitBounds(bounds,45);
  } catch (error) { if(revision===this.revision) this.message(error.message); }
 },
 resize() { if(this.map) google.maps.event.trigger(this.map,'resize'); }
};

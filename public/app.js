'use strict';
/* ====== constantes ====== */
/* Valeurs par défaut ; chaque localité peut les remplacer dans data/<localité>/config.json (rubrique « categories »).
   Ordre des valeurs : code 0, code 1, puis « non renseigné » (code 2). */
const CFG_DEFAUT={
  categories:{
    type:{titre:'Type de plan',valeurs:[{libelle:'Normal',couleur:'#2e9e6b',source:'NORMAL'},{libelle:'Régularisation',couleur:'#f0a030',source:'REGULARISATION'},{libelle:'Non renseigné',couleur:'#9aa5b1'}]},
    direction:{titre:'Direction source',note:"DU : Direction de l'Urbanisme · DTC : Direction de la Topographie et de la Cartographie",valeurs:[{libelle:'DU',couleur:'#1f6fd1',source:'DU'},{libelle:'DTC',couleur:'#8e44ad',source:'DTC'},{libelle:'Non renseigné',couleur:'#9aa5b1'}]},
    conformite:{titre:'Conformité du plan',note:'Selon le champ « classe » de la couche',valeurs:[{libelle:'Non conforme',couleur:'#d9342b',source:'non_conforme'},{libelle:'Conforme',couleur:'#2e9e6b',source:'conforme'},{libelle:'Non renseigné',couleur:'#9aa5b1'}]}
  },
  couches:[]
};
let CFG=CFG_DEFAUT,TYPE_LAB,TYPE_COL,SRC_LAB,SRC_COL,CONF_LAB,CONF_COL;
function appliquerConfig(c){
  const cat={...CFG_DEFAUT.categories};
  for(const k of Object.keys(cat)){
    const u=c&&c.categories&&c.categories[k];if(!u)continue;
    const d=cat[k],vals=d.valeurs.map((v,i)=>({...v,...((u.valeurs||[])[i]||{})}));
    cat[k]={...d,...u,valeurs:vals};
  }
  CFG={categories:cat,couches:Array.isArray(c&&c.couches)?c.couches:[]};
  const lab=k=>cat[k].valeurs.map(v=>v.libelle),col=k=>cat[k].valeurs.map(v=>v.couleur);
  TYPE_LAB=lab('type');TYPE_COL=col('type');SRC_LAB=lab('direction');SRC_COL=col('direction');CONF_LAB=lab('conformite');CONF_COL=col('conformite');
}
appliquerConfig(null);
const COL_A='#1f6fd1', COL_B='#f0a030', RED='#d9342b';
const ZCOL=['#1f6fd1','#f0a030','#8e44ad','#14919b'], ZLET=['A','B','C','D'];
const $=s=>document.querySelector(s);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const norm=s=>String(s||'').normalize('NFD').replace(/[̀-ͯ]/g,'').toLowerCase();

/* ====== état ====== */
const S={mode:'overview',q:'',types:new Set(),arr:'all',srcs:new Set([2]),paire:'MULCV SECTEUR ↔ MULCV SECTEUR',adir:'MULCV SECTEUR',cdir:null,confs:new Set([0,1,2]),sel:null,zone:null,counts:{}};
let plans=[],byId={},zones=[],map,loaded=false;
let LOC=null,PFX='',DOSSIER='';
/* Plateforme dédiée à une seule localité (ex. bassam/index.html) : window.ANKO_LOCALITE, et vue Actes si window.ANKO_ACTES */
const SEULE=window.ANKO_LOCALITE||null, AVEC_ACTES=!!window.ANKO_ACTES;
let ACTES=null;

/* ====== utilisateur (collaboration) ====== */
function user(){return localStorage.getItem('dmissa_user')||''}
function askUser(){
  const n=prompt('Votre nom (affiché dans vos commentaires) :',user());
  if(n&&n.trim()){localStorage.setItem('dmissa_user',n.trim());}
  return user();
}
function showUser(){}


/* ====== localités ====== */
async function chargerLocalites(forcee){
  const cfg=await fetch('data/localites.json?v='+Date.now()).then(r=>r.json());
  const liste=(cfg.localites||[]).filter(l=>!SEULE||l.id===SEULE);
  if(!liste.length)throw new Error('Aucune localité dans data/localites.json');
  const demandee=SEULE||forcee||new URLSearchParams(location.search).get('loc');
  const choisie=liste.find(l=>l.id===demandee)||liste.find(l=>l.id===cfg.defaut)||liste[0];
  return {liste,choisie};
}
function afficherLocalites(liste,choisie){
  document.title=(SEULE?choisie.nom+' · Plans de lotissement':'Plans de lotissement · '+choisie.nom);
  
  const sel=$('#loc');if(!sel)return;
  sel.innerHTML=liste.map(l=>`<option value="${esc(l.id)}"${l.id===choisie.id?' selected':''}>${esc(l.nom)}</option>`).join('');
  $('#locsel').hidden=liste.length<2;
  sel.onchange=()=>changerLocalite(sel.value);
}

/* ====== données ====== */
/* Change de localité sans recharger la page : on vide l'état, la carte, puis on relance le chargement. */
function changerLocalite(id){
  try{const u=new URL(location.href);u.searchParams.set('loc',id);history.replaceState(null,'',u.toString())}catch{}
  if(map){map.remove();map=null}
  loaded=false;plans=[];byId={};zones=[];cmtTarget=null;
  for(const k of Object.keys(COUCHES_VIS))delete COUCHES_VIS[k];
  Object.assign(S,{mode:'overview',q:'',types:new Set(),arr:'all',srcs:new Set([2]),adir:'MULCV SECTEUR',cdir:null,confs:new Set([0,1,2]),sel:null,zone:null,paire:'MULCV SECTEUR ↔ MULCV SECTEUR',nat:null});
  $('#side').innerHTML='';$('#legend').innerHTML='';$('#couches').hidden=true;$('#couches').innerHTML='';hint('');
  const ld=$('#loader');ld.textContent='Chargement de '+(id||'')+'…';ld.style.display='';
  boot(id);
}
async function boot(forcee){
  let liste;
  try{({liste,choisie:LOC}=await chargerLocalites(forcee));}
  catch(e){$('#loader').textContent='Impossible de charger la liste des localités.';console.error(e);return}
  PFX=LOC.commentaires_sans_prefixe?'':LOC.id+'/';
  afficherLocalites(liste,LOC);
  const D='data/'+encodeURIComponent(LOC.dossier||LOC.id)+'/', v='?v='+Date.now();
  let p,z,l,c;
  try{[p,z,l,c]=await Promise.all([fetch(D+'plans.json'+v).then(r=>r.json()),fetch(D+'zones.geojson'+v).then(r=>r.json()),fetch(D+'lots.geojson'+v).then(r=>r.json()),fetch(D+'config.json'+v).then(r=>r.ok?r.json():null).catch(()=>null)]);}
  catch(e){$('#loader').textContent='Données introuvables pour '+LOC.nom+'.';console.error(e);return}
  appliquerConfig(c);DOSSIER=D;ACTES=null;
  if(AVEC_ACTES){try{const [m,g,dr,rg]=await Promise.all([fetch(D+'actes.json'+v).then(r=>r.json()),fetch(D+'actes_lots.geojson'+v).then(r=>r.json()),
      fetch(D+'actes_directions.json'+v).then(r=>r.ok?r.json():null).catch(()=>null),fetch(D+'actes_registre.json'+v).then(r=>r.ok?r.json():[]).catch(()=>[])]);
    ACTES={...m,gj:g,dirs:dr,reg:rg};
    ACTES.lotissements.forEach((x,i)=>{x.idx=i;x.k=norm(x.nom)});
    if(dr)Object.values(dr).forEach(o=>{o.lotissements=o.lotissements.filter(x=>x.plans.length);o.lotissements.forEach((x,i)=>{x.idx=i;x.k=norm(x.nom)})});}catch(e){console.error('Actes indisponibles',e)}}
  const tA=document.querySelector('#tabs [data-mode="actes"]');if(tA)tA.hidden=!ACTES;
  const code=(k,v)=>{const n=norm(v).trim(),i=CFG.categories[k].valeurs.slice(0,2).findIndex(x=>x.source!=null&&norm(x.source).trim()===n);return i<0?2:i};
  plans=p.map(x=>({...x,t:code('type',x.type),s:code('direction',x.source),a:x.arrete?1:0,cf:code('conformite',x.conformite),k:norm(x.nom+' '+(x.barcode||''))}));
  plans.forEach(x=>byId[x.id]=x);
  zones=z.features.filter(f=>f.geometry).map(f=>({id:f.properties.id,plans:f.properties.plans||[],conflit:!!f.properties.conflit,nature:f.properties.type_chev||null,st:f.properties.st||null,bbox:bboxOf(f.geometry)}));
  initMap(l,z);
}
function bboxOf(g){let a=[1e9,1e9,-1e9,-1e9];const w=c=>{if(typeof c[0]==='number'){a=[Math.min(a[0],c[0]),Math.min(a[1],c[1]),Math.max(a[2],c[0]),Math.max(a[3],c[1])]}else c.forEach(w)};w(g.coordinates);return a}
function padCarte(){const c=$('#mapctl'),m=$('#map');if(!c||!m||c.classList.contains('ferme')||m.clientWidth<700)return 40;return {top:40,bottom:40,right:40,left:c.offsetWidth+40}}
function allBbox(list){return list.reduce((a,p)=>[Math.min(a[0],p.bbox[0]),Math.min(a[1],p.bbox[1]),Math.max(a[2],p.bbox[2]),Math.max(a[3],p.bbox[3])],[1e9,1e9,-1e9,-1e9])}

/* ====== carte ====== */
/* Sources d'imagerie (tuiles raster). Chaque fond de carte empile une ou plusieurs couches. */
const ESRI='https://server.arcgisonline.com/ArcGIS/rest/services/';
const TUILES={
  esri_gris:{tiles:[ESRI+'Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}'],maxzoom:16,attr:'Esri, HERE, Garmin, © OpenStreetMap'},
  esri_rues:{tiles:[ESRI+'World_Street_Map/MapServer/tile/{z}/{y}/{x}'],maxzoom:19,attr:'Esri, HERE, Garmin, © OpenStreetMap'},
  osm:{tiles:['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],maxzoom:19,attr:'© contributeurs OpenStreetMap'},
  esri_sat:{tiles:[ESRI+'World_Imagery/MapServer/tile/{z}/{y}/{x}'],maxzoom:19,attr:'Esri, Maxar, Earthstar Geographics'},
  esri_ref:{tiles:[ESRI+'Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}'],maxzoom:19,attr:'Esri'},
  pud:{tiles:[location.href.replace(/[?#].*$/,'').replace(/[^/]*$/,'')+'data/bassam/pud/{z}/{x}/{y}.webp'],maxzoom:16,attr:'PUD de Grand-Bassam'},
  esri_routes:{tiles:[ESRI+'Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}'],maxzoom:19,attr:'Esri'}
};
const FONDS=[
  {id:'plan',nom:'Plan clair',groupe:'Plans',couches:['esri_gris']},
  {id:'rues',nom:'Rues',groupe:'Plans',couches:['esri_rues']},
  {id:'pud',nom:'PUD de Bassam',groupe:'Plans',couches:['esri_gris','pud']},
  {id:'osm',nom:'OpenStreetMap',groupe:'Imagerie',couches:['osm']},
  {id:'sat',nom:'Esri Satellite',groupe:'Imagerie',couches:['esri_sat']},
  {id:'hyb',nom:'Esri Hybride',groupe:'Imagerie',couches:['esri_sat','esri_routes','esri_ref']}
];
let FOND='plan',OPAC=0.6;
const STATS={};
function calculerStats(lots){
  for(const k of Object.keys(STATS))delete STATS[k];
  for(const f of lots.features){const pr=f.properties||{},st=STATS[pr.p]||(STATS[pr.p]={ilots:new Set(),lots:0});
    if(pr.i!=null&&pr.i!=='')st.ilots.add(String(pr.i));if(pr.l!=null&&pr.l!=='')st.lots++}
  /* position du nom : le lot le plus proche du centre de gravité des lots du lotissement */
  const pt=f=>{let c=f.geometry&&f.geometry.coordinates;while(c&&typeof c[0]!=='number')c=c[0];return c};
  const G={};for(const f of lots.features){const c=pt(f),k=(f.properties||{}).p;if(!c)continue;const g=G[k]||(G[k]={x:0,y:0,n:0});g.x+=c[0];g.y+=c[1];g.n++}
  const B={};for(const f of lots.features){const c=pt(f),k=(f.properties||{}).p,g=G[k];if(!c||!g)continue;const d=(c[0]-g.x/g.n)**2+(c[1]-g.y/g.n)**2;if(!B[k]||d<B[k].d)B[k]={d,f}}
  for(const k of Object.keys(B)){const b=bboxOf(B[k].f.geometry);if(STATS[k])STATS[k].pos=[(b[0]+b[2])/2,(b[1]+b[3])/2]}
}
function initMap(lots,zonesGJ){
  calculerStats(lots);
  const b=allBbox(plans);
  map=new maplibregl.Map({container:'map',bounds:[[b[0],b[1]],[b[2],b[3]]],fitBoundsOptions:{padding:40},
    style:{version:8,glyphs:'https://demotiles.maplibre.org/font/{fontstack}/{range}.pbf',sources:{
      ...Object.fromEntries(Object.entries(TUILES).map(([k,t])=>[k,{type:'raster',tiles:t.tiles,tileSize:256,maxzoom:t.maxzoom,attribution:t.attr}]))},
      layers:Object.keys(TUILES).map(k=>({id:k,type:'raster',source:k,layout:{visibility:couchesFond().includes(k)?'visible':'none'}}))}});
  map.addControl(new maplibregl.NavigationControl({showCompass:false,visualizePitch:false}),'top-right');
  map.addControl(new maplibregl.ScaleControl({maxWidth:110,unit:'metric'}),'bottom-left');
  let bouge=false;const recadrer=()=>{const bb=allBbox(plans);map.fitBounds([[bb[0],bb[1]],[bb[2],bb[3]]],{padding:padCarte(),duration:0},{recadre:true})};
  map.on('movestart',e=>{if(e.originalEvent||!e.recadre)bouge=true});
  if(window.ResizeObserver){let rt;new ResizeObserver(()=>{clearTimeout(rt);rt=setTimeout(()=>{if(!map)return;map.resize();if(!bouge&&!S.sel&&!S.zone)recadrer()},80)}).observe($('#map'))}
  map.once('load',()=>setTimeout(()=>{map.resize();if(!bouge)recadrer()},150));
  map.addControl(new maplibregl.ScaleControl({unit:'metric'}),'bottom-right');
  map.once('style.load',()=>{
    map.addSource('lots',{type:'geojson',data:lots,tolerance:0.4,buffer:16});
    map.addSource('zones',{type:'geojson',data:zonesGJ});
    map.addSource('labels',{type:'geojson',data:{type:'FeatureCollection',features:[...plans].sort((a,b)=>(a.nb_lots||0)-(b.nb_lots||0)).map(p=>({type:'Feature',properties:{p:p.id,nom:p.nom,r:p.nb_lots||0},geometry:{type:'Point',coordinates:(STATS[p.id]&&STATS[p.id].pos)||[(p.bbox[0]+p.bbox[2])/2,(p.bbox[1]+p.bbox[3])/2]}}))}});
    map.addLayer({id:'lots-fill',type:'fill',source:'lots',paint:{'fill-color':'#999','fill-opacity':OPAC}});
    map.addLayer({id:'lots-line',type:'line',source:'lots',minzoom:14.5,paint:{'line-color':'#ffffff','line-width':0.6,'line-opacity':0.9}});
    map.addLayer({id:'chev-lots',type:'fill',source:'lots',minzoom:14,layout:{visibility:'none'},paint:{'fill-color':RED,'fill-opacity':0.75}});
    map.addLayer({id:'chev-lots-line',type:'line',source:'lots',minzoom:14,layout:{visibility:'none'},paint:{'line-color':'#fff','line-width':0.7}});
    map.addLayer({id:'zones-fill',type:'fill',source:'zones',layout:{visibility:'none'},paint:{'fill-color':RED,'fill-opacity':0.28}});
    map.addLayer({id:'zones-line',type:'line',source:'zones',layout:{visibility:'none'},paint:{'line-color':RED,'line-width':2,'line-dasharray':[2,1.5]}});
    /* limites réelles des lotissements (couche Limite de lotissement) : remplacent la zone générée quand on zoome ou ouvre une zone */
    map.addSource('limz',{type:'geojson',data:DOSSIER+'limites_lotissements.geojson?v='+Date.now()});
    map.addLayer({id:'chev-lim',type:'line',source:'limz',layout:{visibility:'none'},filter:['==',['get','z'],'0000'],paint:{'line-color':'#111','line-width':2.4}});
    map.addLayer({id:'zone-sel',type:'line',source:'zones',layout:{visibility:'none'},filter:['==',['get','id'],-1],paint:{'line-color':'#111','line-width':3}});
    map.addLayer({id:'labels',type:'symbol',source:'labels',minzoom:9,layout:{'symbol-sort-key':['get','r'],'text-field':['get','nom'],'text-font':['Open Sans Semibold'],'text-size':12,'text-max-width':9,'text-padding':4},paint:{'text-color':'#0f2a43','text-halo-color':'#fff','text-halo-width':1.6}});
    if(ACTES){
      map.addSource('actes',{type:'geojson',data:ACTES.gj,tolerance:0.3,buffer:16});
      map.addLayer({id:'actes-fill',type:'fill',source:'actes',layout:{visibility:'none'},paint:{'fill-color':['match',['get','k'],0,ACOL[0],1,ACOL[1],2,ACOL[2],ACOL[3]],'fill-opacity':0.85}},'labels');
      map.addLayer({id:'actes-line',type:'line',source:'actes',minzoom:15,layout:{visibility:'none'},paint:{'line-color':'#ffffff','line-width':0.6}},'labels');
      map.addLayer({id:'actes-sel',type:'line',source:'actes',layout:{visibility:'none'},filter:['==',['get','n'],'\u0000'],paint:{'line-color':'#111','line-width':1.2}},'labels');
      map.on('click','actes-fill',onActeClick);
      map.on('mouseenter','actes-fill',()=>map.getCanvas().style.cursor='pointer');map.on('mouseleave','actes-fill',()=>map.getCanvas().style.cursor='');
    }
    ajouterCouches();
    map.on('click','lots-fill',onLotClick);map.on('click','chev-lots',onLotClick);
    map.on('click','zones-fill',e=>{const f=e.features[0];if(S.mode==='chev')selectZone(f.properties.id)});
    ['lots-fill','chev-lots','zones-fill'].forEach(l=>{map.on('mouseenter',l,()=>map.getCanvas().style.cursor='pointer');map.on('mouseleave',l,()=>map.getCanvas().style.cursor='')});
    map.on('zoomend',zoomHint);
    loaded=true;$('#loader').style.display='none';setMode('overview');pollCounts();
  });
}
function onLotClick(e){
  if(S.mode==='actes'){if(S.adir)onLotActeDir(e);return}
  const f=e.features[0],p=byId[f.properties.p];if(!p)return;
  /* clic sur la carte : zoom sur le lotissement (sauf si on y est déjà) */
  /* Vue d'ensemble, Direction, Conformité : le clic isole le lotissement et zoome dessus */
  if(S.mode!=='chev'&&S.sel!==p.id)selectPlan(p.id);
  const lot=[f.properties.i?'Îlot '+esc(f.properties.i):'',f.properties.l?'Lot '+esc(f.properties.l):'',f.properties.u?esc(f.properties.u):''].filter(Boolean).join(' · ');
  const btn='';
  infobulle(e.lngLat,esc(p.nom),`<div>${lot||'<span class="k">Entité sans numéro</span>'}</div><div style="margin-top:6px">${planTags(p)}</div>${btn}`);
}
function couchesFond(){return (FONDS.find(f=>f.id===FOND)||FONDS[0]).couches||[]}
function construireFonds(){
  const grp=[...new Set(FONDS.map(f=>f.groupe))];
  $('#basemap').innerHTML=grp.map(g=>`<div class="fg">${esc(g)}</div>`+FONDS.filter(f=>f.groupe===g).map(f=>`<button type="button" role="radio" data-b="${f.id}" aria-checked="${f.id===FOND}" class="${f.id===FOND?'on':''}"><span class="sw sw-${f.id}"></span>${esc(f.nom)}</button>`).join('')).join('');
}
construireFonds();
function appliquerFond(annonce){
  document.querySelectorAll('#basemap button').forEach(x=>{const on=x.dataset.b===FOND;x.classList.toggle('on',on);x.setAttribute('aria-checked',on)});
  const f=FONDS.find(x=>x.id===FOND)||FONDS[0];
  if(annonce)toast('Fond de carte : '+f.nom);
  if(!map)return;const on=couchesFond();
  Object.keys(TUILES).forEach(k=>map.setLayoutProperty(k,'visibility',on.includes(k)?'visible':'none'));
}
let _toastT;
function toast(t){let el=$('#toast');if(!el){el=document.createElement('div');el.id='toast';el.setAttribute('role','status');$('#mapwrap').appendChild(el)}
  el.textContent=t;el.classList.add('vu');clearTimeout(_toastT);_toastT=setTimeout(()=>el.classList.remove('vu'),2200)}
$('#basemap').onclick=e=>{const b=e.target.closest('button');if(!b||b.disabled)return;FOND=b.dataset.b;appliquerFond(true)};
$('#basemap').onkeydown=e=>{if(!/Arrow(Left|Right|Up|Down)/.test(e.key))return;const bs=[...document.querySelectorAll('#basemap button')],i=bs.findIndex(x=>x.dataset.b===FOND);
  const ok=bs.filter(x=>!x.disabled),j=ok.findIndex(x=>x.dataset.b===FOND),n=ok[(j+(/Right|Down/.test(e.key)?1:ok.length-1))%ok.length];FOND=n.dataset.b;appliquerFond(true);n.focus();e.preventDefault()};
$('#op').oninput=e=>{OPAC=e.target.value/100;$('#opv').textContent=e.target.value+' %';if(map&&map.getLayer('lots-fill'))map.setPaintProperty('lots-fill','fill-opacity',OPAC)};
/* panneaux repliables (Carte, Légende) */
const REPLIE={mapctl:innerWidth<800,legend:innerWidth<800};
function bindReplier(el){const b=el.querySelector('.ph');if(!b)return;el.classList.toggle('ferme',REPLIE[el.id]);b.setAttribute('aria-expanded',!REPLIE[el.id]);
  b.onclick=()=>{REPLIE[el.id]=!REPLIE[el.id];el.classList.toggle('ferme',REPLIE[el.id]);b.setAttribute('aria-expanded',!REPLIE[el.id])}}
bindReplier($('#mapctl'));
/* info-bulle de la carte */
function infobulle(lngLat,titre,corps){
  return new maplibregl.Popup({closeButton:true,maxWidth:'300px',offset:6}).setLngLat(lngLat).setHTML(`<div class="pp"><div class="pt">${titre}</div><div class="pc">${corps}</div></div>`).addTo(map);
}

/* ====== couches supplémentaires (rubrique « couches » de config.json) ====== */
const COUCHES_VIS={};
function couchesDef(){return CFG.couches.filter(c=>c&&c.id&&c.fichier)}
function ajouterCouches(){
  const defs=couchesDef();
  defs.forEach(c=>{
    const id='x-'+c.id,col=c.couleur||'#14919b',vis=c.visible!==false;COUCHES_VIS[c.id]=vis;
    const lay=vis?'visible':'none';
    map.addSource(id,{type:'geojson',data:DOSSIER+encodeURIComponent(c.fichier)+'?v='+Date.now()});
    const t=c.type||'polygone',ids=[];
    if(t==='point'){map.addLayer({id:id+'-pt',type:'circle',source:id,layout:{visibility:lay},paint:{'circle-color':col,'circle-radius':c.taille||5,'circle-stroke-color':'#fff','circle-stroke-width':1}},'labels');ids.push(id+'-pt')}
    else if(t==='ligne'){map.addLayer({id:id+'-ln',type:'line',source:id,layout:{visibility:lay},paint:{'line-color':col,'line-width':c.epaisseur||2}},'labels');ids.push(id+'-ln')}
    else{map.addLayer({id:id+'-fl',type:'fill',source:id,layout:{visibility:lay},paint:{'fill-color':col,'fill-opacity':c.opacite??0.25}},'labels');
         map.addLayer({id:id+'-ln',type:'line',source:id,layout:{visibility:lay},paint:{'line-color':col,'line-width':c.epaisseur||1.5}},'labels');ids.push(id+'-fl',id+'-ln')}
    if(c.champ_etiquette){map.addLayer({id:id+'-lb',type:'symbol',source:id,minzoom:c.zoom_etiquette||13,layout:{visibility:lay,'text-field':['to-string',['get',c.champ_etiquette]],'text-font':['Open Sans Semibold'],'text-size':11},paint:{'text-color':col,'text-halo-color':'#fff','text-halo-width':1.4}});ids.push(id+'-lb')}
    c._ids=ids;
    const clic=ids.find(x=>!x.endsWith('-lb'));
    map.on('click',clic,e=>{const f=e.features[0],pr=f.properties||{};
      const champs=(c.champs_info&&c.champs_info.length?c.champs_info:Object.keys(pr).slice(0,8));
      const lignes=champs.filter(k=>pr[k]!=null&&pr[k]!=='').map(k=>`<div><span class="k">${esc(k)}</span> : ${esc(pr[k])}</div>`).join('');
      infobulle(e.lngLat,esc(c.nom||c.id),lignes||'<span class="k">Aucune information</span>')});
    map.on('mouseenter',clic,()=>map.getCanvas().style.cursor='pointer');map.on('mouseleave',clic,()=>map.getCanvas().style.cursor='');
  });
  construireCouches();
}
/* Couches de base (toujours présentes) : chaque case masque la couche correspondante, quel que soit l'onglet. */
const BASE=[
  {id:'lots',nom:'Lots',couleur:'#1f6fd1',calques:['lots-fill','chev-lots']},
  {id:'contours',nom:'Contours des lots',couleur:'#ffffff',bord:true,calques:['lots-line','chev-lots-line']},
  {id:'noms',nom:'Noms des lotissements',couleur:'#0f2a43',texte:true,calques:['labels']},
  {id:'zones',nom:'Zones de chevauchement',couleur:RED,calques:['zones-fill','zones-line','zone-sel']},
  ...(AVEC_ACTES?[{id:'actes',nom:'Lots avec ACD (vue Actes)',couleur:'#2e9e6b',calques:['actes-fill','actes-line','actes-sel']}]:[])
];
const BASE_VIS={lots:true,contours:false,noms:true,zones:true,actes:true};
const GROUPES_OUVERTS={};
function groupesCouches(){
  const g=[{nom:'Lotissements',base:true,couches:BASE}],idx={};
  couchesDef().slice().sort((a,b)=>(a.ordre??99)-(b.ordre??99)).forEach(c=>{const n=(c.groupe||'Autres couches').trim();
    if(!(n in idx)){idx[n]=g.length;g.push({nom:n,couches:[]})}g[idx[n]].couches.push(c)});
  return g;
}
function construireCouches(){
  const box=$('#couches');if(!box)return;box.hidden=false;
  const pastille=c=>c.texte?`<i class="tx" style="color:${esc(c.couleur)}">Aa</i>`:c.bord?'<i class="bd"></i>':`<i style="background:${esc(c.couleur||'#14919b')}"></i>`;
  const coche=(c,base)=>`<label><input type="checkbox" data-${base?'b':'c'}="${esc(c.id)}"${(base?BASE_VIS[c.id]:COUCHES_VIS[c.id])?' checked':''}>${pastille(c)}<span>${esc(c.nom||c.id)}</span></label>`;
  const gs=groupesCouches();
  box.innerHTML='<div class="lbl">Couches</div>'+gs.map((g,i)=>{const ouvert=GROUPES_OUVERTS[g.nom]??(i===0);
    const n=g.couches.filter(c=>g.base?BASE_VIS[c.id]:COUCHES_VIS[c.id]).length;
    return `<details class="grp" data-g="${esc(g.nom)}"${ouvert?' open':''}><summary><svg viewBox="0 0 24 24"><path d="m9 6 6 6-6 6"/></svg>${esc(g.nom)}<span class="nb">${n}/${g.couches.length}</span></summary>${g.couches.map(c=>coche(c,g.base)).join('')}</details>`}).join('')
    +(gs.length===1?'<div class="vide">Aucune couche thématique pour cette localité (limites, voirie, ACD…). Elles s\'ajoutent dans <code>config.json</code>, rubrique « couches ».</div>':'');
  box.querySelectorAll('details.grp').forEach(d=>d.ontoggle=()=>{GROUPES_OUVERTS[d.dataset.g]=d.open});
  box.onchange=e=>{const t=e.target;
    if(t.dataset.b){BASE_VIS[t.dataset.b]=t.checked;applyMap()}
    else if(t.dataset.c){const c=couchesDef().find(x=>x.id===t.dataset.c);if(!c)return;COUCHES_VIS[c.id]=t.checked;
      c._ids.forEach(l=>map.setLayoutProperty(l,'visibility',t.checked?'visible':'none'));legend()}
    const d=t.closest('details.grp');if(d){const g=gs.find(x=>x.nom===d.dataset.g);d.querySelector('.nb').textContent=g.couches.filter(c=>g.base?BASE_VIS[c.id]:COUCHES_VIS[c.id]).length+'/'+g.couches.length}};
}
function legendeCouches(){
  const on=couchesDef().filter(c=>COUCHES_VIS[c.id]);if(!on.length)return '';
  return groupesCouches().slice(1).map(g=>{const v=g.couches.filter(c=>COUCHES_VIS[c.id]);return v.length?'<b>'+esc(g.nom)+'</b>'+v.map(c=>`<div><i style="background:${esc(c.couleur||'#14919b')}"></i>${esc(c.nom||c.id)}</div>`).join(''):''}).join('');
}

/* ====== filtrage ====== */
function matches(p,ignoreQ){
  if(!ignoreQ&&S.q&&!p.k.includes(norm(S.q)))return false;
  if(S.mode==='direction')return !S.srcs.size||S.srcs.has(p.s);
  if(S.mode==='conf')return S.confs.has(p.cf)&&(S.cdir==null||p.s===S.cdir);
  if(S.types.size&&!S.types.has(p.t))return false;
  if(S.arr==='avec'&&!p.a)return false;
  if(S.arr==='sans'&&p.a)return false;
  return true;
}
function visibleIds(){
  if(S.sel)return [S.sel];
  return plans.filter(p=>matches(p,true)&&(!S.q||matches(p))).map(p=>p.id);
}
/* Vue d'ensemble : couleur unique (bleu) ; le type de plan apparaît quand on clique un type ou un lotissement */
const BLEU='#1f6fd1';
function typeVisible(){return S.types.size>0||!!S.sel}
function applyMap(){
  if(!loaded)return;
  const ids=visibleIds();
  const flt=ids.length?['in',['get','p'],['literal',ids]]:['==',1,0];
  const dir=S.mode==='direction',cnf=S.mode==='conf';
  map.setFilter('lots-fill',flt);map.setFilter('labels',flt);
  map.setPaintProperty('lots-fill','fill-color',cnf?['match',['get','c'],1,CONF_COL[1],0,CONF_COL[0],CONF_COL[2]]:dir?['match',['get','s'],0,SRC_COL[0],1,SRC_COL[1],SRC_COL[2]]:typeVisible()?['match',['get','t'],0,TYPE_COL[0],1,TYPE_COL[1],TYPE_COL[2]]:BLEU);
  const chev=S.mode==='chev',act=S.mode==='actes';
  const vis=(l,v)=>map.setLayoutProperty(l,'visibility',v?'visible':'none');
  const B=BASE_VIS;
  if(map.getLayer('actes-fill')){
    vis('actes-fill',act&&B.actes);vis('actes-line',act&&B.actes&&B.contours);vis('actes-sel',act&&B.actes&&S.alot!=null);
    if(act&&S.adir){
      vis('actes-fill',false);vis('actes-line',false);vis('actes-sel',false);
      const L=ACTES.dirs[S.adir].lotissements,pl=S.alot!=null?L[S.alot].plans:plans.filter(p=>p.source===S.adir).map(p=>p.id);
      map.setFilter('lots-fill',['all',['in',['get','p'],['literal',pl.length?pl:[-1]]],['any',['!',['has','ak']],['in',['get','ak'],['literal',[...S.aks]]]]]);
      map.setFilter('labels',['in',['get','p'],['literal',pl.length?pl:[-1]]]);
      map.setPaintProperty('lots-fill','fill-color',['match',['coalesce',['get','ak'],-1],0,ACOL[0],1,ACOL[1],2,ACOL[2],3,ACOL[3],'#b8c2cc']);
    }else if(act){
      const f=['all',['in',['get','k'],['literal',[...S.aks]]]];
      if(S.alot!=null)f.push(['==',['get','n'],ACTES.lotissements[S.alot].nom]);
      map.setFilter('actes-fill',f);map.setFilter('actes-line',f);
      map.setFilter('actes-sel',['==',['get','n'],S.alot!=null?ACTES.lotissements[S.alot].nom:'\u0000']);
      map.setFilter('lots-fill',null);map.setFilter('labels',null);
      map.setPaintProperty('lots-fill','fill-color','#b8c2cc');
    }
  }
  vis('lots-fill',!chev&&B.lots);vis('lots-line',!chev&&!act&&B.contours);vis('chev-lots',chev&&B.lots);vis('chev-lots-line',chev&&B.contours);vis('zones-fill',chev&&B.zones);vis('zones-line',chev&&B.zones);vis('zone-sel',false);vis('chev-lim',chev&&B.zones);vis('labels',B.noms);
  if(chev){
    if(S.zone){
      const z=zones.find(x=>x.id===S.zone),tag='|'+S.zone+'|',inz=['in',tag,['coalesce',['get','z'],'']];
      const zp=z.plans.length?z.plans:[-1];
      /* cases de la légende : groupes de lots masqués ('c' = lots en conflit, sinon id du plan = ses autres lots) */
      const H=S.zhide||new Set(),fz=['all',['in',['get','p'],['literal',zp]]];
      if(H.has('c'))fz.push(['!',inz]);
      const hp=[...H].filter(k=>k!=='c').map(Number);if(hp.length)fz.push(['any',inz,['!',['in',['get','p'],['literal',hp]]]]);
      map.setFilter('chev-lots',fz);map.setFilter('chev-lots-line',fz);
      /* zone choisie : seuls ses lotissements ; lots en conflit en rouge, autres lots de chaque lotissement à sa couleur */
      map.setPaintProperty('chev-lots','fill-color',['case',inz,RED,['match',['get','p'],...z.plans.flatMap((id,i)=>[id,ZCOL[i%ZCOL.length]]),'#999']]);
      map.setPaintProperty('chev-lots','fill-opacity',['case',inz,0.85,0.55]);
      map.setLayerZoomRange('chev-lots',0,24);map.setLayerZoomRange('chev-lots-line',13,24);
      map.setFilter('chev-lim',['any',...zp.map(id=>['in','|'+id+'|',['coalesce',['get','z'],'']])]);map.setLayerZoomRange('chev-lim',0,24);
      map.setFilter('zones-fill',['==',['get','id'],-1]);map.setFilter('zones-line',['==',['get','id'],-1]);
      map.setFilter('labels',['in',['get','p'],['literal',zp]]);
    }else{
      const zv=zonesVisibles(),zid=zv.map(z=>z.id);
      const fl=(S.paire||S.nat)?(zid.length?['any',...zid.map(id=>['in','|'+id+'|',['coalesce',['get','z'],'']])]:['==',1,0]):['has','z'];
      map.setFilter('chev-lots',fl);map.setFilter('chev-lots-line',fl);
      map.setPaintProperty('chev-lots','fill-color',RED);map.setPaintProperty('chev-lots','fill-opacity',0.75);
      /* vue des zones : pas de lots ni de contours tant qu'on n'a pas zoomé */
      map.setLayerZoomRange('chev-lots',15,24);map.setLayerZoomRange('chev-lots-line',15,24);
      /* au zoom, la zone générée s'efface au profit des limites des lotissements concernés */
      map.setLayerZoomRange('zones-fill',0,15);map.setLayerZoomRange('zones-line',0,15);map.setLayerZoomRange('chev-lim',15,24);
      const zpl=[...new Set(zonesVisibles().flatMap(z=>z.plans))];
      map.setFilter('chev-lim',zpl.length?['any',...zpl.map(id=>['in','|'+id+'|',['coalesce',['get','z'],'']])]:['==',['get','z'],' ']);
      const zf=(S.paire||S.nat)?['in',['get','id'],['literal',zid.length?zid:[-1]]]:null;
      map.setFilter('zone-sel',['==',['get','id'],-1]);map.setFilter('zones-fill',zf);map.setFilter('zones-line',zf);
      map.setFilter('labels',['in',['get','p'],['literal',[...new Set(zv.flatMap(z=>z.plans)),-1]]]);
    }
  }
  legend();
}
function legend(){
  const row=(c,t)=>`<div><i style="background:${c}"></i>${t}</div>`;let h='';
  if(S.mode==='overview')h=typeVisible()?'<b>'+esc(CFG.categories.type.titre)+'</b>'+TYPE_LAB.map((t,i)=>row(TYPE_COL[i],t)).join(''):'<b>Lotissements</b>'+row(BLEU,'Lotissement')+'<div class="note">Cliquez un type de plan ou un lotissement pour voir son type</div>';
  else if(S.mode==='conf')h='<b>'+esc(CFG.categories.conformite.titre)+'</b>'+[1,0,2].filter(i=>i<2||plans.some(p=>p.cf===2)).map(i=>row(CONF_COL[i],CONF_LAB[i])).join('')+(CFG.categories.conformite.note?'<div class="note">'+esc(CFG.categories.conformite.note)+'</div>':'');
  else if(S.mode==='direction')h='<b>'+esc(CFG.categories.direction.titre)+'</b>'+SRC_LAB.map((t,i)=>row(SRC_COL[i],t)).join('');
  else if(S.mode==='actes')h='<b>Lots portant un ACD'+(S.adir&&ACTES.dirs?' · plans '+esc(ACTES.dirs[S.adir].libelle):'')+'</b>'+ACLAB.slice(0,3).map((t,i)=>row(ACOL[i],t)).join('')+row('#b8c2cc','Lot sans ACD rattaché (ou rattachement incertain)')+'<div class="note">Un lot par numéro cité dans un ACD signé</div>';
  else h='<b>Chevauchement</b>'+(S.zone?(()=>{const H=S.zhide||new Set(),cb=(k,c,t)=>`<label class="lgc"><input type="checkbox" data-zh="${k}"${H.has(String(k))?'':' checked'}><i style="background:${c}"></i>${t}</label>`;
      return cb('c',RED,'Lots qui se chevauchent')+zones.find(x=>x.id===S.zone).plans.slice(0,4).map((id,i)=>cb(id,ZCOL[i],esc(byId[id]?byId[id].nom:'Lotissement '+ZLET[i])+' (autres lots)')).join('')+'<div class="note">Cochez ou décochez pour comparer les lotissements</div>'})():row(RED,'Zone de chevauchement'))+(S.zone?'':'<div class="note">Zoomez pour voir les lots en conflit</div>');
    const lg=$('#legend');
  lg.innerHTML=`<button class="ph" aria-expanded="true"><svg viewBox="0 0 24 24"><path d="M4 6h16M4 12h16M4 18h10"/></svg>Légende<svg class="chev" viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg></button><div class="pb">${h}${legendeCouches()}</div>`;
  bindReplier(lg);
  lg.querySelectorAll('input[data-zh]').forEach(x=>x.onchange=()=>{const H=S.zhide||(S.zhide=new Set()),k=x.dataset.zh;x.checked?H.delete(k):H.add(k);applyMap()});
}
function hint(t){const h=$('#hint');if(!t){h.style.display='none';return}h.textContent=t;h.style.display='block'}

/* ====== navigation ====== */
function setMode(m){
  S.mode=m;S.sel=null;S.zone=null;S.alot=null;
  document.querySelectorAll('.maplibregl-popup').forEach(x=>x.remove());
  document.querySelectorAll('#tabs button').forEach(b=>b.classList.toggle('on',b.dataset.mode===m));
  hint('');renderSide();applyMap();
  if(map)map.fitBounds([[allBbox(plans)[0],allBbox(plans)[1]],[allBbox(plans)[2],allBbox(plans)[3]]],{padding:padCarte()});
}
$('#tabs').onclick=e=>{const b=e.target.closest('button');if(b)setMode(b.dataset.mode)};
function selectPlan(id){
  S.sel=id;const p=byId[id];renderSide();applyMap();
  map.fitBounds([[p.bbox[0],p.bbox[1]],[p.bbox[2],p.bbox[3]]],{padding:70,maxZoom:18.5,duration:900});
  hint('Lotissement isolé : '+p.nom);
}
function clearSel(){S.sel=null;S.q='';renderSide();applyMap();hint('');const b=allBbox(plans);map.fitBounds([[b[0],b[1]],[b[2],b[3]]],{padding:padCarte()})}
function selectZone(id){
  S.zone=id;S.zhide=new Set();const z=zones.find(x=>x.id===id);renderSide();applyMap();
  map.fitBounds([[z.bbox[0],z.bbox[1]],[z.bbox[2],z.bbox[3]]],{padding:90,maxZoom:17.5,duration:900});
  hint('');
}
function zoomHint(){}
function clearZone(){S.zone=null;renderSide();applyMap();hint('');const b=allBbox(plans);map.fitBounds([[b[0],b[1]],[b[2],b[3]]],{padding:padCarte()})}
window.selectPlan=selectPlan;

/* ====== panneau latéral ====== */
/* texte sombre sur les couleurs claires (contraste WCAG) */
function encre(c){const m=/^#?([0-9a-f]{6})$/i.exec(String(c||''));if(!m)return '#fff';const n=parseInt(m[1],16),f=v=>{v/=255;return v<=.03928?v/12.92:((v+.055)/1.055)**2.4};
  const L=.2126*f(n>>16&255)+.7152*f(n>>8&255)+.0722*f(n&255);return L>.3?'#0f2a43':'#fff'}
const tag=(t,c)=>`<span class="tag" style="background:${c};color:${encre(c)}">${esc(t)}</span>`;
const confTag=p=>tag(CONF_LAB[p.cf],CONF_COL[p.cf]);
const planTags=p=>(S.mode==='conf'?confTag(p):'')+tag(TYPE_LAB[p.t],TYPE_COL[p.t])+tag(SRC_LAB[p.s],SRC_COL[p.s])+(p.a?tag('Arrêté','#0f2a43'):'<span class="tag out">Sans arrêté</span>');
function renderSide(){
  const el=$('#side'),st=el.scrollTop,ae=document.activeElement;
  const ouverts=[...el.querySelectorAll('details.tb')].map(d=>d.open);
  let sel=null;if(ae&&el.contains(ae)&&ae.tagName==='BUTTON'&&ae.parentElement&&ae.parentElement.id){const d=Object.entries(ae.dataset)[0];if(d)sel=`#${ae.parentElement.id} [data-${d[0]}="${d[1]}"]`}
  queueMicrotask(()=>{if(S.mode==='conf')el.querySelectorAll('details.tb').forEach((d,i)=>{if(ouverts[i])d.open=true});el.scrollTop=st;if(sel){const n=el.querySelector(sel);if(n)n.focus()}});
  if(S.mode==='overview')el.innerHTML=overviewHTML();
  else if(S.mode==='direction')el.innerHTML=directionHTML();
  else if(S.mode==='conf')el.innerHTML=confHTML();
  else if(S.mode==='actes')el.innerHTML=actesHTML();
  else el.innerHTML=chevHTML();
  bindSide();refreshList();if(S.mode==='actes'&&S.alot!=null)loadComments(PFX+'actes:'+(S.adir?ACTES.dirs[S.adir].lotissements[S.alot]:ACTES.lotissements[S.alot]).nom);if(S.sel)loadComments(PFX+'plan:'+S.sel);if(S.zone)loadComments(PFX+'zone:'+S.zone);
}
function counts(f){const c=[0,0,0];plans.filter(f).forEach(p=>c[0]++);return c[0]}
function filtresActifs(){return S.mode==='direction'?S.srcs.size>0:S.mode==='conf'?(S.confs.size<3||S.cdir!=null):(S.types.size>0||S.arr!=='all')}
const resetBtn=()=>filtresActifs()?'<button class="lnk" id="reset">↺ Réinitialiser</button>':'';
function overviewHTML(){
  const nT=[0,1,2].map(i=>plans.filter(p=>p.t===i).length), nA=plans.filter(p=>p.a).length;
  return `
  <div class="sec"><div class="kpi kpi-loc"><b>${plans.length}</b><span>lotissement${plans.length>1?'s':''} à ${esc(LOC?LOC.nom:'')}</span></div></div>
  <div class="sec"><h3>Rechercher un lotissement</h3><input type="search" id="q" aria-label="Rechercher un lotissement par nom ou code-barre" placeholder="Nom du lotissement ou code-barre…" value="${esc(S.q)}" autocomplete="off"></div>
  <div class="sec"><details class="boite" id="dTypes" ${S.typesOuv?'open':''}><summary class="bh">${esc(CFG.categories.type.titre)}${S.types.size?' · '+[...S.types].map(i=>esc(TYPE_LAB[i])).join(', '):''}<svg viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg></summary><div class="tbx">${filtresActifs()?`<div class="sech" style="justify-content:flex-end">${resetBtn()}</div>`:''}<div class="chips" id="fTypes">${[0,1,2].map(i=>`<button class="chip ${S.types.has(i)?'on':''}" aria-pressed="${S.types.has(i)}" data-t="${i}"><i style="background:${TYPE_COL[i]}"></i>${TYPE_LAB[i]} <b>${nT[i]}</b></button>`).join('')}</div></div></details></div>
  ${S.sel?detailHTML():''}
  <div class="sec"><div class="boite ${S.liste||S.q?'ouverte':''}" id="boite"><button class="bh" id="bh" aria-expanded="${!!(S.liste||S.q)}" aria-controls="list"><span id="lh">Lotissements</span><svg viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg></button><div class="list" id="list"></div></div></div>`;
}
function directionHTML(){
  const n=[0,1,2].map(i=>plans.filter(p=>p.s===i).length);
  const tot=plans.length;
  return `
  <div class="sec"><h3>${esc(CFG.categories.direction.titre)}</h3>
    <div class="kpis">${[0,1,2].map(i=>`<div class="kpi"><b style="color:${SRC_COL[i]}">${n[i]}</b><span>${SRC_LAB[i]}</span></div>`).join('')}</div>
    <div class="bar">${[0,1,2].map(i=>`<div style="width:${n[i]/tot*100}%;background:${SRC_COL[i]}"></div>`).join('')}</div>
    ${CFG.categories.direction.note?`<div style="font-size:12px;color:var(--mut)">${esc(CFG.categories.direction.note)}</div>`:''}</div>
  <div class="sec"><details class="boite" id="dSrc" ${S.srcOuv?'open':''}><summary class="bh">Filtrer par direction${S.srcs.size?' · '+[...S.srcs].map(i=>esc(SRC_LAB[i])).join(', '):''}<svg viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg></summary><div class="tbx">${filtresActifs()?`<div class="sech" style="justify-content:flex-end">${resetBtn()}</div>`:''}<div class="chips" id="fSrc">${[0,1,2].map(i=>`<button class="chip ${S.srcs.has(i)?'on':''}" aria-pressed="${S.srcs.has(i)}" data-s="${i}"><i style="background:${SRC_COL[i]}"></i>${SRC_LAB[i]} <b>${n[i]}</b></button>`).join('')}</div></div></details></div>
  <div class="sec"><h3>Rechercher</h3><input type="search" id="q" aria-label="Rechercher un lotissement par nom" placeholder="Nom du lotissement…" value="${esc(S.q)}" autocomplete="off"></div>
  ${S.sel?detailHTML():''}
  <div class="sec"><div class="boite ${S.liste||S.q?'ouverte':''}" id="boite"><button class="bh" id="bh" aria-expanded="${!!(S.liste||S.q)}" aria-controls="list"><span id="lh">Lotissements</span><svg viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg></button><div class="list" id="list"></div></div></div>`;
}
function confHTML(){
  /* conformité selon la direction : la direction choisie restreint chiffres, tableaux et carte */
  const tous=plans,dirN=[0,1,2].map(i=>tous.filter(p=>p.s===i).length);
  const plans_=S.cdir==null?tous:tous.filter(p=>p.s===S.cdir);
  return confHTML_(plans_,dirN);
}
function confHTML_(plans,dirN){
  const n=[0,1,2].map(i=>plans.filter(p=>p.cf===i).length),tot=plans.length||1,pct=v=>Math.round(v/tot*100);
  const showNR=n[2]>0, idx=showNR?[1,0,2]:[1,0];
  const row=(lab,f)=>`<tr><td>${lab}</td>${idx.map(i=>`<td>${plans.filter(p=>f(p)&&p.cf===i).length}</td>`).join('')}<td><b>${plans.filter(f).length}</b></td></tr>`;
  const head=`<tr><th></th>${idx.map(i=>`<th>${esc(CONF_LAB[i])}</th>`).join('')}<th>Total</th></tr>`;
  return `
  <div class="sec"><h3>${esc(CFG.categories.conformite.titre)}</h3>
    <div class="kpis"><div class="kpi"><b>${plans.length}</b><span>lotissements</span></div><div class="kpi"><b style="color:${CONF_COL[1]}">${n[1]}</b><span>${esc(CONF_LAB[1])}</span></div><div class="kpi"><b style="color:${CONF_COL[0]}">${n[0]}</b><span>${esc(CONF_LAB[0])}</span></div></div>
    <div class="bar">${idx.map(i=>`<div style="width:${n[i]/tot*100}%;background:${CONF_COL[i]}"></div>`).join('')}</div>
    <div style="font-size:12px;color:var(--mut)">${esc(CONF_LAB[1])} : ${pct(n[1])} % · ${esc(CONF_LAB[0])} : ${pct(n[0])} %.${CFG.categories.conformite.note?' '+esc(CFG.categories.conformite.note)+'.':''}</div></div>
  <div class="sec"><details class="boite grpc" id="dConfAll" ${S.confAllOuv?'open':''}><summary class="bh">Filtres et tableaux de conformité<svg viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg></summary><div class="tbx grpx">
  <div class="sec sub"><details class="boite" id="dCdir" ${S.cdirOuv?'open':''}><summary class="bh">Conformité selon la direction${S.cdir!=null?' · '+esc(SRC_LAB[S.cdir]):''}<svg viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg></summary><div class="tbx">${filtresActifs()?`<div class="sech" style="justify-content:flex-end">${resetBtn()}</div>`:''}<div class="chips" id="fCdir">${[0,1,2].filter(i=>dirN[i]>0).map(i=>`<button class="chip ${S.cdir===i?'on':''}" aria-pressed="${S.cdir===i}" data-s="${i}"><i style="background:${SRC_COL[i]}"></i>${SRC_LAB[i]} <b>${dirN[i]}</b></button>`).join('')}</div></div></details></div>
  <div class="sec sub"><details class="boite" id="dConf" ${S.confOuv?'open':''}><summary class="bh">Filtrer par conformité${S.confs.size<3?' · '+[...S.confs].map(i=>esc(CONF_LAB[i])).join(', '):''}<svg viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg></summary><div class="tbx"><div class="chips" id="fConf">${idx.map(i=>`<button class="chip ${S.confs.has(i)?'on':''}" aria-pressed="${S.confs.has(i)}" data-c="${i}"><i style="background:${CONF_COL[i]}"></i>${CONF_LAB[i]} <b>${n[i]}</b></button>`).join('')}</div></div></details></div>
  </div></details></div>
  <div class="sec"><h3>Rechercher</h3><input type="search" id="q" aria-label="Rechercher un lotissement par nom" placeholder="Nom du lotissement…" value="${esc(S.q)}" autocomplete="off"></div>
  ${S.sel?detailHTML():''}
  <div class="sec"><div class="boite ${S.liste||S.q?'ouverte':''}" id="boite"><button class="bh" id="bh" aria-expanded="${!!(S.liste||S.q)}" aria-controls="list"><span id="lh">Lotissements</span><svg viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg></button><div class="list" id="list"></div></div></div>`;
}
function chevPairs(){
  const m={};zones.forEach(z=>{if(z.plans.length<2)return;const a=byId[z.plans[0]],b=byId[z.plans[1]];const k=[SRC_LAB[a.s],SRC_LAB[b.s]].sort().join(' ↔ ');m[k]=(m[k]||0)+1});return Object.entries(m).sort((x,y)=>y[1]-x[1]);
}
const zoneName=z=>z.plans.length?z.plans.slice(0,2).map(i=>byId[i].nom).join(' ↔ ')+(z.plans.length>2?' (+'+(z.plans.length-2)+')':''):'Zone n° '+z.id;
/* Sous-filtres du chevauchement : une puce par combinaison de sources présente dans les données
   (X ↔ X d'abord, puis les paires mixtes) ; les zones avec une source non renseignée ou plus de deux sources vont dans « Autres ». */
function paireZone(z){const ps=z.plans.map(i=>byId[i]).filter(Boolean),rg={};ps.forEach(p=>rg[String(p.source||'').trim().toUpperCase()]=p.s);
  const src=Object.keys(rg).sort((a,b)=>(rg[a]-rg[b])||a.localeCompare(b));
  if(!src.length||src.length>2||src.some(v=>!v||norm(v).startsWith('non renseign')))return 'AUTRE';
  return src.length===1?src[0]+' ↔ '+src[0]:src.join(' ↔ ')}
/* libellé d'une combinaison : la direction elle-même (chevauchement interne), ou « Entre X et Y » */
function libPaire(k){if(k==='AUTRE')return 'Autres combinaisons';const lab=v=>{const p=plans.find(x=>String(x.source||'').trim().toUpperCase()===v);return p?SRC_LAB[p.s]:v};
  const a=k.split(' ↔ ');return a[0]===a[1]?lab(a[0]):'Entre '+lab(a[0])+' et '+lab(a[1])}
function PAIRES(){const n={};zones.forEach(z=>{const k=paireZone(z);n[k]=(n[k]||0)+1});
  const meme=k=>{const a=k.split(' ↔ ');return a.length===2&&a[0]===a[1]};
  const ks=Object.keys(n).filter(k=>k!=='AUTRE').sort((a,b)=>(meme(b)-meme(a))||(n[b]-n[a])||a.localeCompare(b));
  if(n.AUTRE)ks.push('AUTRE');return ks.map(k=>({id:k,lib:libPaire(k),n:n[k]}))}
const NATURES=[{id:'superposition',lib:'Lots superposés'},{id:'plan en double',lib:'Plan en double'},{id:'débord en limite',lib:'Débord en limite'},{id:'limites seulement',lib:'Limites seulement'},{id:'plans différents',lib:'Plans différents'},{id:'même plan',lib:'Même plan (2 sources)'}];
function zonesVisibles(){return zones.filter(z=>(!S.paire||paireZone(z)===S.paire)&&(!S.nat||z.nature===S.nat))}
function chevHTML(){
  const ids=new Set(zones.flatMap(z=>z.plans));
  const cnt={};zones.forEach(z=>z.plans.forEach(i=>cnt[i]=(cnt[i]||0)+1));
  const top=Object.entries(cnt).sort((a,b)=>b[1]-a[1]).slice(0,6);
  if(S.zone){
    const z=zones.find(x=>x.id===S.zone);
    const box=(p,c,l)=>`<div class="card2"><div style="display:flex;align-items:center;gap:8px"><span class="pill" style="background:${c}">${l}</span><h2 style="margin:0">${esc(p.nom)}</h2></div>
      <div class="kv" style="margin-top:8px"><span>Code-barre</span><b>${esc(p.barcode||'—')}</b><span>Direction</span><b>${esc(SRC_LAB[p.s])}</b><span>Type</span><b>${esc(TYPE_LAB[p.t])}</b><span>N° d'arrêté</span><b>${p.arrete?esc(p.arrete):'—'}</b><span>Autres zones</span><b>${(cnt[p.id]||1)-1}</b></div>
      <div style="margin-top:8px"><button class="btn sec2" onclick="goPlan(${p.id})">Voir ce lotissement</button></div></div>`;
    return `<div class="sec"><button class="btn sec2" onclick="clearZone()">← Toutes les zones</button></div>
      ${z.st?`<div class="sec"><h3>${esc(z.st.a)} × ${esc(z.st.b)}</h3><div class="kv"><span>Nature</span><b>${esc((NATURES.find(x=>x.id===z.nature)||{lib:z.nature}).lib)}</b><span>Paires de lots</span><b>${fmt(z.st.paires)}</b><span>Superposés (80 % ou plus)</span><b>${fmt(z.st.sup)}</b><span>Partiels (10 à 80 %)</span><b>${fmt(z.st.par)}</b><span>Débord en limite</span><b>${fmt(z.st.deb)}</b><span>Même îlot et même lot</span><b>${fmt(z.st.meme)}</b><span>Paires avec un ACD</span><b>${fmt(z.st.acd)}</b></div></div>`:''}
      <div class="sec"><h3>Zone de chevauchement n° ${z.id}</h3>${z.plans.length?z.plans.map((id,i)=>box(byId[id],ZCOL[i],ZLET[i])).join(''):'<div class="empty">Aucun lotissement de l’assemblage dans cette zone.</div>'}
      <div style="font-size:12.5px;color:var(--mut)">${z.conflit?'Les lots en couleur sont ceux qui se superposent ; les autres lots des lotissements concernés apparaissent en transparence.':'Zone identifiée : aucun lot ne se superpose dans l’assemblage actuel ; les lots des lotissements concernés sont affichés en transparence.'}</div></div>
      <div class="sec"><h3>Discussion sur cette zone</h3><div id="cmt"></div></div>`;
  }
  return `<div class="sec"><div class="kpi kpi-loc"><b>${ids.size}</b><span>lotissement${ids.size>1?'s':''} concerné${ids.size>1?'s':''} par un chevauchement</span></div></div>
  <div class="sec"><div class="sech"><h3>Chevauchements par direction</h3>${S.paire||S.nat?'<button class="lnk" id="reset">↺ Tous</button>':''}</div>
    <div class="chips" id="fPaire">${PAIRES().map(x=>`<button class="chip ${S.paire===x.id?'on':''}" aria-pressed="${S.paire===x.id}" data-pa="${esc(x.id)}">${esc(x.lib)} <b>${x.n}</b></button>`).join('')}</div></div>
  <div style="font-size:12px;color:var(--mut);margin:-4px 0 10px">Chaque direction est montrée avec les chevauchements entre ses propres plans. Direction de Bassam : chevauchements repérés à partir de la couche Limite de lotissement, lot par lot.</div>
  <div class="sec"><div class="boite ${S.liste||S.paire||S.nat?'ouverte':''}" id="boite"><button class="bh" id="bh" aria-expanded="${!!(S.liste||S.paire||S.nat)}" aria-controls="list"><span id="lhz">Zones de chevauchement</span><svg viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg></button><div class="list" id="list"></div></div></div>`;
}
window.goPlan=id=>{S.mode='overview';S.confs=new Set([0,1,2]);document.querySelectorAll('#tabs button').forEach(b=>b.classList.toggle('on',b.dataset.mode==='overview'));S.zone=null;S.types=new Set();S.arr='all';selectPlan(id)};
const MOIS=['janvier','février','mars','avril','mai','juin','juillet','août','septembre','octobre','novembre','décembre'];
function dateFr(t){const m=/^(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{2,4})$/.exec(t.trim());if(!m)return t.trim();
  let a=+m[3];if(a<100)a+=a>50?1900:2000;const mo=+m[2];return mo>=1&&mo<=12?`${+m[1]} ${MOIS[mo-1]} ${a}`:t.trim()}
function arretesHTML(p){
  if(!p.arrete)return '<span class="k">Non renseigné</span>';
  return p.arrete.split(/\s*;\s*/).filter(Boolean).map(a=>{const m=/^(.*?)\s+du\s+(.+)$/i.exec(a);
    return m?`<div class="arr"><b>${esc(m[1])}</b><small>${esc(dateFr(m[2]))}</small></div>`:`<div class="arr"><b>${esc(a)}</b></div>`}).join('');
}
function etatHTML(p){
  const a=(p.appr||'').toLowerCase();
  if(a.startsWith('approuv'))return '<span class="badge2" style="background:#1f9d55">approuvé</span>';
  if(a.includes('non reçu'))return '<span class="badge2" style="background:#c77700">arrêté non reçu</span>';
  return '<span class="badge2" style="background:#8a96a3">non renseigné</span>';
}
function ficheHTML(p){
  const st=STATS[p.id]||{ilots:new Set(),lots:0};
  const carac=[CONF_LAB[p.cf].toLowerCase(),p.arrete?'avec arrêté':'sans arrêté'].join(' · ');
  return `<div class="fiche"><h2>${esc(p.nom)}</h2>
  <dl>
    <dt>Source</dt><dd><b>${esc(SRC_LAB[p.s])}</b></dd>
    <dt>Localité</dt><dd><b>${esc(LOC?LOC.nom:'')}</b></dd>
    <dt>Arrêté</dt><dd>${arretesHTML(p)}</dd>
    <dt>État</dt><dd>${etatHTML(p)}</dd>
    <dt>Statut</dt><dd><span class="badge2" style="background:${TYPE_COL[p.t]};color:${encre(TYPE_COL[p.t])}">${esc(TYPE_LAB[p.t])}</span></dd>
    <dt>Îlots</dt><dd><b>${st.ilots.size||'—'}</b></dd>
    <dt>Lots</dt><dd><b>${st.lots||p.nb_lots||'—'}</b></dd>
    <dt>Lots avec demandeur</dt><dd><b>—</b></dd>
    <dt>Demandeur</dt><dd>—</dd>
    <dt>Caractéristiques</dt><dd>${esc(carac)}</dd>
  </dl></div>`;
}
function detailHTML(){
  const p=byId[S.sel];
  return `<div class="sec">${ficheHTML(p)}
  <div style="margin-top:10px"><button class="btn sec2" onclick="clearSel()">✕ Afficher tous les lotissements</button></div></div>
  <div class="sec"><h3>Commentaires</h3><div id="cmt"></div></div>`;
}
function bindSide(){
  const fk=$('#fAk');if(fk)fk.onclick=e=>{const b=e.target.closest('button');if(!b)return;const t=+b.dataset.k;S.aks.has(t)?S.aks.delete(t):S.aks.add(t);renderSide();applyMap()};
  const da2=$('#dAk');if(da2)da2.ontoggle=()=>{S.akOuv=da2.open};
  const fd2=$('#fAdir');if(fd2)fd2.onchange=()=>{S.adir=fd2.value||null;S.alot=null;S.q='';document.querySelectorAll('.maplibregl-popup').forEach(x=>x.remove());renderSide();applyMap();hint('');
    const pl=S.adir?plans.filter(p=>p.source===S.adir):plans,bb=allBbox(pl);map.fitBounds([[bb[0],bb[1]],[bb[2],bb[3]]],{padding:padCarte()})};
  if(S.mode==='actes'){const q=$('#q');if(q){q.oninput=()=>{S.q=q.value;const bx=$('#boite');if(bx&&S.q){bx.classList.add('ouverte');$('#bh').setAttribute('aria-expanded',true)}refreshList()};
    q.onkeydown=e=>{if(e.key==='Enter'){const r=ACTES.lotissements.filter(x=>x.k.includes(norm(S.q)));if(r.length)selectActes(r[0].idx)}}}
    const bh=$('#bh');if(bh)bh.onclick=()=>{S.liste=!$('#boite').classList.contains('ouverte');$('#boite').classList.toggle('ouverte',S.liste);bh.setAttribute('aria-expanded',S.liste)};return}
  const q=$('#q');if(q){q.oninput=()=>{S.q=q.value;const bx=$('#boite');if(bx&&S.q){bx.classList.add('ouverte');$('#bh').setAttribute('aria-expanded',true)}if(S.sel){S.sel=null;renderSide();$('#q').focus();$('#q').setSelectionRange(S.q.length,S.q.length);}refreshList();applyMap()};
    q.onkeydown=e=>{if(e.key==='Enter'){const r=plans.filter(p=>matches(p));if(r.length>=1)selectPlan(r[0].id)}}}
  const rs=$('#reset');if(rs)rs.onclick=()=>{S.paire=null;S.nat=null;S.types=new Set();S.arr='all';S.srcs=new Set();S.cdir=null;S.confs=new Set([0,1,2]);renderSide();applyMap()};
  const bh=$('#bh');if(bh)bh.onclick=()=>{S.liste=!$('#boite').classList.contains('ouverte');$('#boite').classList.toggle('ouverte',S.liste);bh.setAttribute('aria-expanded',S.liste)};
  const fp=$('#fPaire');if(fp)fp.onclick=e=>{const b=e.target.closest('button');if(!b)return;S.paire=S.paire===b.dataset.pa?null:b.dataset.pa;renderSide();applyMap()};
  const fn=$('#fNat');if(fn)fn.onclick=e=>{const b=e.target.closest('button');if(!b)return;S.nat=S.nat===b.dataset.na?null:b.dataset.na;renderSide();applyMap()};
  const dt=$('#dTypes');if(dt)dt.ontoggle=()=>{S.typesOuv=dt.open};
  const ft=$('#fTypes');if(ft)ft.onclick=e=>{const b=e.target.closest('button');if(!b)return;const t=+b.dataset.t;S.types.has(t)?S.types.delete(t):S.types.add(t);renderSide();applyMap()};
  const fa=$('#fArr');if(fa)fa.onclick=e=>{const b=e.target.closest('button');if(!b)return;S.arr=b.dataset.a;renderSide();applyMap()};
  const dd=$('#dCdir');if(dd)dd.ontoggle=()=>{S.cdirOuv=dd.open};
  const dc=$('#dConf');if(dc)dc.ontoggle=()=>{S.confOuv=dc.open};
  const ds=$('#dSrc');if(ds)ds.ontoggle=()=>{S.srcOuv=ds.open};
  const da=$('#dConfAll');if(da)da.ontoggle=e=>{if(e.target===da)S.confAllOuv=da.open};
  const fd=$('#fCdir');if(fd)fd.onclick=e=>{const b=e.target.closest('button');if(!b)return;const t=+b.dataset.s;S.cdir=S.cdir===t?null:t;renderSide();applyMap()};
  const fc=$('#fConf');if(fc)fc.onclick=e=>{const b=e.target.closest('button');if(!b)return;const t=+b.dataset.c;S.confs.has(t)?S.confs.delete(t):S.confs.add(t);renderSide();applyMap()};
  const fs=$('#fSrc');if(fs)fs.onclick=e=>{const b=e.target.closest('button');if(!b)return;const t=+b.dataset.s;S.srcs=S.srcs.has(t)?new Set():new Set([t]);renderSide();applyMap()};
}
function refreshList(){
  const el=$('#list');if(!el)return;
  if(S.mode==='actes'&&S.adir){
    const r=ACTES.dirs[S.adir].lotissements.filter(x=>!S.q||x.k.includes(norm(S.q)));
    const lh=$('#lh');if(lh)lh.textContent=r.length+' lotissement'+(r.length>1?'s':'')+(S.q?' trouvé'+(r.length>1?'s':''):' avec actes et plan '+ACTES.dirs[S.adir].libelle);
    el.innerHTML=r.length?r.map(x=>{const tr=x.rattache+x.incertain;return `<div class="item ${S.alot===x.idx?'sel':''}" data-a="${x.idx}"><div class="n">${esc(x.nom)}<span class="badge" title="Lots cités dans les ACD">${fmt(x.lignes)}</span></div><div class="m">${tag(fmt(tr)+' trouvés sur le plan ('+Math.round(tr/x.lignes*100)+' %)',tr?ACOL[0]:'#9aa5b1')}${x.introuvable?'<span class="tag out">'+fmt(x.introuvable)+' absents du plan</span>':''}</div></div>`}).join(''):'<div class="empty">Aucun lotissement ne correspond.</div>';
    el.onclick=e=>{const i=e.target.closest('.item');if(i)selectActes(+i.dataset.a)};return;
  }
  if(S.mode==='actes'){
    const r=ACTES.lotissements.filter(x=>!S.q||x.k.includes(norm(S.q)));
    const lh=$('#lh');if(lh)lh.textContent=r.length+' lotissement'+(r.length>1?'s':'')+(S.q?' trouvé'+(r.length>1?'s':''):' cités dans les ACD');
    el.innerHTML=r.length?r.map(x=>`<div class="item ${S.alot===x.idx?'sel':''}" data-a="${x.idx}"><div class="n">${esc(x.nom)}<span class="badge" title="Lots cités dans les ACD">${fmt(x.lignes)}</span></div><div class="m">${x.bbox?tag(fmt(x.rattache)+' rattachés',ACOL[0])+(x.incertain?tag(fmt(x.incertain)+' incertains',ACOL[3]):''):'<span class="tag out">Pas sur la carte</span>'}${x.introuvable?'<span class="tag out">'+fmt(x.introuvable)+' introuvables</span>':''}</div></div>`).join(''):'<div class="empty">Aucun lotissement ne correspond.</div>';
    el.onclick=e=>{const i=e.target.closest('.item');if(i)selectActes(+i.dataset.a)};return;
  }
  if(S.mode==='chev'){
    const zv=zonesVisibles();const lz=$('#lhz');if(lz)lz.textContent=zv.length+' zone'+(zv.length>1?'s':'')+' de chevauchement';
    el.innerHTML=zv.length?zv.map(z=>{const n=S.counts[PFX+'zone:'+z.id];return `<div class="item" data-z="${z.id}"><div class="n">${esc(zoneName(z))}${n?`<span class="badge">💬${n}</span>`:''}</div></div>`}).join(''):'<div class="empty">Aucune zone pour ce type de chevauchement.</div>';
    el.onclick=e=>{const i=e.target.closest('.item');if(i)selectZone(+i.dataset.z)};return;
  }
  const r=plans.filter(p=>matches(p));
  const lh=$('#lh');if(lh)lh.textContent=r.length+' lotissement'+(r.length>1?'s':'')+(S.q?' trouvé'+(r.length>1?'s':''):'');
  el.innerHTML=r.length?r.map(p=>{const n=S.counts[PFX+'plan:'+p.id];return `<div class="item ${S.sel===p.id?'sel':''}" data-p="${p.id}"><div class="n">${esc(p.nom)}${n?`<span class="badge">💬${n}</span>`:''}</div><div class="m">${planTags(p)}</div></div>`}).join(''):'<div class="empty">Aucun lotissement ne correspond.</div>';
  el.onclick=e=>{const i=e.target.closest('.item');if(i)selectPlan(+i.dataset.p)};
}


/* ====== vue Actes (ACD signés rattachés aux lots) ====== */
const ACOL=['#2e9e6b','#1f6fd1','#d9342b','#b8c2cc'];
const ACLAB=['Un ACD, rattaché','Plusieurs ACD, même titulaire','Plusieurs ACD, titulaires différents','Rattachement incertain (îlot différent ou non lu)'];
S.aks=new Set([0,1,2,3]);S.alot=null;
const fmt=n=>Number(n||0).toLocaleString('fr-FR');
function selectActes(i){
  S.alot=i;
  if(S.adir){const x=ACTES.dirs[S.adir].lotissements[i],b=allBbox(x.plans.map(id=>byId[id]).filter(Boolean));renderSide();applyMap();
    map.fitBounds([[b[0],b[1]],[b[2],b[3]]],{padding:70,maxZoom:18,duration:900});hint(x.nom+' · plan '+ACTES.dirs[S.adir].libelle);return}
  const x=ACTES.lotissements[i];renderSide();applyMap();
  if(x.bbox)map.fitBounds([[x.bbox[0],x.bbox[1]],[x.bbox[2],x.bbox[3]]],{padding:70,maxZoom:18,duration:900});
  hint(x.bbox?'Lotissement : '+x.nom:x.nom+' : aucun lot sur la carte');
}
window.clearActes=()=>{S.alot=null;renderSide();applyMap();hint('');const b=allBbox(plans);map.fitBounds([[b[0],b[1]],[b[2],b[3]]],{padding:padCarte()})};
function onActeClick(e){
  const pr=e.features[0].properties||{};
  const l=[pr.i?'Îlot '+esc(pr.i):'',pr.l?'Lot '+esc(pr.l):''].filter(Boolean).join(' · ');
  const lignes=[`<div>${l||'<span class="k">Lot sans numéro</span>'}</div>`,
    pr.s?`<div><span class="k">Îlot écrit dans l'ACD</span> : ${esc(pr.s)}</div>`:'',
    `<div><span class="k">ACD sur ce lot</span> : <b>${esc(pr.a)}</b></div>`,
    pr.y?`<div><span class="k">Année de l'arrêté ACD</span> : ${esc(pr.y)}</div>`:'',
    pr.t?`<div><span class="k">Demandeur${String(pr.t).includes(' ; ')?'s':''}</span> : <b>${esc(pr.t)}</b></div>`:'',
    pr.c?`<div><span class="k">N° arrêté ACD</span> : ${esc(pr.c)}</div>`:'',
    pr.f?`<div><span class="k">N° titre foncier</span> : ${esc(pr.f)}</div>`:'',
    `<div style="margin-top:6px">${tag(ACLAB[pr.k],ACOL[pr.k])}</div>`];
  infobulle(e.lngLat,esc(pr.n||''),lignes.join(''));
}
const ADIRS=[['','Assemblage retenu'],['MULCV SECTEUR','Direction de Bassam'],['DMISSA','DMISSA'],['DTC','DTC']];
function dirChips(){if(!ACTES.dirs)return '';
  return `<div class="sec"><h3>Assemblage</h3><select id="fAdir" class="selx" aria-label="Assemblage">${ADIRS.map(([id,l])=>`<option value="${esc(id)}"${(S.adir||'')===id?' selected':''}>${esc(l)}</option>`).join('')}</select>
  <div style="font-size:12px;color:var(--mut);margin-top:6px">${S.adir?'Couverture des actes sur les plans de la direction : chaque lot cité dans un ACD est cherché par lotissement, n° de lot et îlot.':'Chaque lot est placé sur un seul plan, celui retenu dans l’assemblage.'}</div></div>`}
function onLotActeDir(e){
  const pr=e.features[0].properties||{},p=byId[pr.p];
  const l=[pr.i?'Îlot '+esc(pr.i):'',pr.l?'Lot '+esc(pr.l):''].filter(Boolean).join(' · ');
  let c=`<div>${l||'<span class="k">Lot sans numéro</span>'}</div>`;
  if(!pr.ak&&pr.ak!==0)c+='<div style="margin-top:6px"><span class="tag out">Aucun ACD rattaché sur ce plan</span></div>';
  else{c+=`<div><span class="k">ACD sur ce lot</span> : <b>${esc(pr.ac)}</b></div>`;
    if(!pr.ar){c+=(pr.ai?`<div><span class="k">Îlot écrit dans l’ACD</span> : ${esc(pr.ai)}</div>`:'')+(pr.an?`<div><span class="k">N° arrêté ACD</span> : ${esc(pr.an)}</div>`:'')+(pr.af?`<div><span class="k">N° TF</span> : ${esc(pr.af)}</div>`:'')+(pr.ay?`<div><span class="k">Année</span> : ${esc(pr.ay)}</div>`:'')}
    String(pr.ar||'').split('|').filter(Boolean).slice(0,6).forEach(n=>{const r=ACTES.reg[+n];if(!r)return;
      c+=`<div style="margin-top:5px;border-top:1px solid #e3e8ee;padding-top:4px">${r[3]?'<b>'+esc(r[3])+'</b><br>':''}${r[1]&&r[1]!==pr.i?'<span class="k">Îlot écrit dans l’ACD</span> : '+esc(r[1])+'<br>':''}${r[4]?'<span class="k">N° arrêté ACD</span> : '+esc(r[4])+'<br>':''}${r[5]?'<span class="k">N° TF</span> : '+esc(r[5])+'<br>':''}${r[6]?'<span class="k">Année</span> : '+esc(r[6]):''}</div>`});
    c+=`<div style="margin-top:6px">${tag(ACLAB[pr.ak],ACOL[pr.ak])}</div>`}
  infobulle(e.lngLat,esc(p?p.nom:'')+' <small>('+esc(ACTES.dirs[S.adir].libelle)+')</small>',c);
}
function actesDirHTML(){
  const o=ACTES.dirs[S.adir],L=o.lotissements,T={lignes:0,tr:0,intr:0};
  const tous=Object.values(ACTES.dirs)[0].lotissements;
  L.forEach(x=>{T.lignes+=x.lignes;T.tr+=x.rattache+x.incertain;T.intr+=x.introuvable+x.ambigu});
  const avec=L.filter(x=>x.rattache+x.incertain>0).length,tot=ACTES.totaux.total;
  let det='';
  if(S.alot!=null){const x=L[S.alot];
    det=`<div class="sec"><div class="fiche"><h2>${esc(x.nom)}</h2><dl>
      <dt>Plan${x.plans.length>1?'s':''} ${esc(o.libelle)}</dt><dd>${x.plans.map(id=>esc(byId[id]?byId[id].nom:id)).join('<br>')}</dd>
      <dt>Lots cités dans les ACD</dt><dd><b>${fmt(x.lignes)}</b></dd>
      <dt>Trouvés sur ce plan</dt><dd><b>${fmt(x.rattache)}</b> même îlot${x.incertain?', <b>'+fmt(x.incertain)+'</b> îlot différent':''}</dd>
      <dt>Absents de ce plan</dt><dd><b>${fmt(x.introuvable)}</b>${x.ambigu?' (+'+fmt(x.ambigu)+' ambigus)':''}</dd>
    </dl></div><div style="margin-top:10px"><button class="btn sec2" onclick="clearActes()">✕ Tous les lotissements</button></div></div>`}
  const nk=[0,1,2,3].map(i=>0);
  return `${dirChips()}
  <div class="sec"><div class="kpi kpi-loc"><b>${o.plans_avec_acd} / ${o.plans}</b><span>plans ${esc(o.libelle)} concernés par des actes</span></div>
    <div class="kpis" style="margin-top:8px"><div class="kpi"><b style="color:${ACOL[0]}">${avec}</b><span>lotissements avec actes trouvés sur le plan</span></div><div class="kpi"><b>${fmt(o.lots_avec_acd)}</b><span>lots du plan portant un ACD</span></div><div class="kpi"><b>${Math.round(T.tr/tot*100)} %</b><span>des ${fmt(tot)} lots cités trouvés</span></div></div>
    <div class="bar"><div style="width:${T.tr/tot*100}%;background:${ACOL[0]}"></div><div style="width:${T.intr/tot*100}%;background:#f0a030"></div><div style="width:${(tot-T.tr-T.intr)/tot*100}%;background:#9aa5b1"></div></div>
  <div class="sec"><h3>Rechercher</h3><input type="search" id="q" aria-label="Rechercher un lotissement" placeholder="Nom du lotissement…" value="${esc(S.q)}" autocomplete="off"></div>
  ${det}
  <div class="sec"><div class="boite ${S.liste||S.q?'ouverte':''}" id="boite"><button class="bh" id="bh" aria-expanded="${!!(S.liste||S.q)}" aria-controls="list"><span id="lh">Lotissements</span><svg viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg></button><div class="list" id="list"></div></div></div>`;
}
function actesHTML(){
  if(!ACTES)return '<div class="sec"><div class="empty">Données des actes indisponibles.</div></div>';
  if(S.adir&&ACTES.dirs)return actesDirHTML();
  const T=ACTES.totaux,tot=T.total||1,non=(T.introuvable||0)+(T.sans_geometrie||0)+(T.ambigu||0)+(T.non_renseigne||0);
  const nk=[0,1,2,3].map(i=>ACTES.gj.features.filter(f=>f.properties.k===i).length);
  const seg=[[T.rattache,ACOL[0]],[T.incertain,ACOL[3]],[non,'#9aa5b1']];
  let det='';
  if(S.alot!=null){const x=ACTES.lotissements[S.alot];
    det=`<div class="sec"><div class="fiche"><h2>${esc(x.nom)}</h2><dl>
      <dt>Lots cités dans les ACD</dt><dd><b>${fmt(x.lignes)}</b></dd>
      <dt>Rattachés</dt><dd><b>${fmt(x.rattache)}</b></dd>
      <dt>Rattachement incertain</dt><dd><b>${fmt(x.incertain)}</b></dd>
      <dt>Lot introuvable sur la carte</dt><dd><b>${fmt(x.introuvable)}</b></dd>
      ${x.ambigu?`<dt>Ambigus</dt><dd><b>${fmt(x.ambigu)}</b></dd>`:''}
      ${x.sans_geometrie?`<dt>Lotissement non cartographié</dt><dd><b>${fmt(x.sans_geometrie)}</b></dd>`:''}
      ${x.non_renseigne?`<dt>Information manquante dans l'ACD</dt><dd><b>${fmt(x.non_renseigne)}</b></dd>`:''}
      <dt>Lots colorés sur la carte</dt><dd><b>${fmt(x.lots_carte)}</b></dd>
      ${x.classes?`<dt>Dont plusieurs ACD</dt><dd><b>${fmt(x.classes[1]+x.classes[2])}</b>${x.classes[2]?' ('+fmt(x.classes[2])+' à titulaires différents)':''}</dd>`:''}
    </dl></div><div style="margin-top:10px"><button class="btn sec2" onclick="clearActes()">✕ Tous les lotissements</button></div></div>
    <div class="sec"><h3>Commentaires</h3><div id="cmt"></div></div>`;}
  return `${dirChips()}
  <div class="sec"><div class="kpi kpi-loc"><b>${fmt(T.total)}</b><span>lots cités dans les ACD signés</span></div>
    <div class="kpis" style="margin-top:8px"><div class="kpi"><b style="color:${ACOL[0]}">${fmt(T.rattache)}</b><span>rattachés à un lot de la carte</span></div><div class="kpi"><b style="color:#c77700">${fmt(T.incertain)}</b><span>rattachement incertain</span></div><div class="kpi"><b style="color:#5f6b78">${fmt(non)}</b><span>non rattachés</span></div></div>
    <div class="bar">${seg.map(([n,c])=>`<div style="width:${n/tot*100}%;background:${c}"></div>`).join('')}</div>
    <div style="font-size:12px;color:var(--mut)">Source : ${esc(ACTES.source)}, ${esc(ACTES.periode)}. Non rattachés : ${fmt(T.introuvable)} lots introuvables sur la carte, ${fmt(T.sans_geometrie)} dans un lotissement non cartographié, ${fmt((T.ambigu||0)+(T.non_renseigne||0))} sans lotissement, sans n° de lot ou ambigus. ${ACTES.noms?(ACTES.numeros?"Au clic sur un lot : demandeur, n° d'arrêté ACD et n° de titre foncier.":'Au clic sur un lot : nom du demandeur.'):'Aucun nom publié.'} Aucun contact n'est publié.</div></div>
  <div class="sec"><h3>Rechercher</h3><input type="search" id="q" aria-label="Rechercher un lotissement cité dans les ACD" placeholder="Nom du lotissement…" value="${esc(S.q)}" autocomplete="off"></div>
  ${det}
  <div class="sec"><div class="boite ${S.liste||S.q?'ouverte':''}" id="boite"><button class="bh" id="bh" aria-expanded="${!!(S.liste||S.q)}" aria-controls="list"><span id="lh">Lotissements</span><svg viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg></button><div class="list" id="list"></div></div></div>`;
}

/* ====== API commentaires : serveur si disponible, sinon stockage local (hébergement statique) ====== */
let SERVER=null;
async function detectServer(){
  if(SERVER!==null)return SERVER;
  try{const r=await fetch('api/comments/counts');SERVER=r.ok&&(r.headers.get('content-type')||'').includes('json');}catch{SERVER=false}
  return SERVER;
}
const LS_KEY='dmissa_comments';
const lsAll=()=>{try{return JSON.parse(localStorage.getItem(LS_KEY)||'[]')}catch{return[]}};
async function apiList(target){
  if(await detectServer())return fetch('api/comments?target='+encodeURIComponent(target)).then(r=>r.json()).catch(()=>[]);
  return lsAll().filter(c=>c.target===target).sort((a,b)=>b.id-a.id);
}
async function apiAdd(target,author,text){
  if(await detectServer())return fetch('api/comments',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({target,author,text})});
  const all=lsAll();all.push({id:Date.now(),target,author,text,created:new Date().toISOString()});localStorage.setItem(LS_KEY,JSON.stringify(all));
}
async function apiCounts(){
  if(await detectServer())return fetch('api/comments/counts').then(r=>r.json()).catch(()=>S.counts);
  const o={};lsAll().forEach(c=>o[c.target]=(o[c.target]||0)+1);return o;
}

/* ====== commentaires (collaboratif) ====== */
let cmtTarget=null;
async function loadComments(target){
  cmtTarget=target;const box=$('#cmt');if(!box)return;
  const list=await apiList(target);
  if(cmtTarget!==target||!$('#cmt'))return;
  const keep=box.querySelector('textarea')?.value||'';
  box.innerHTML=`<textarea id="ct" rows="2" placeholder="Ajouter un commentaire, une correction, une question…">${esc(keep)}</textarea><div style="margin:6px 0 10px"><button class="btn" id="cs">Publier</button></div>`+
   (list.length?list.map(c=>`<div class="cmt"><b>${esc(c.author)}</b><small>${new Date(c.created).toLocaleString('fr-FR',{dateStyle:'short',timeStyle:'short'})}</small><div>${esc(c.text)}</div></div>`).join(''):'<div class="empty">Aucun commentaire pour le moment.</div>');
  $('#cs').onclick=async()=>{const t=$('#ct').value.trim();if(!t)return;const a=user()||askUser();if(!a)return;
    await apiAdd(target,a,t);$('#ct').value='';loadComments(target);pollCounts()};
}
async function pollCounts(){
  S.counts=await apiCounts();
  if(!document.activeElement||document.activeElement.id!=='q')refreshList();
}
setInterval(()=>{if(LOC)pollCounts();if(cmtTarget&&document.activeElement?.id!=='ct')loadComments(cmtTarget)},15000);

boot();

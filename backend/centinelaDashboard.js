export const centinelaDashboard = String.raw`<!doctype html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#101820"><title>Centinela33 | ARCHIVO 33</title>
<style>
:root{color-scheme:dark;font-family:system-ui,-apple-system,Segoe UI,sans-serif;background:#101820;color:#edf2f4}body{margin:0;padding:16px;max-width:1000px;margin-inline:auto}header{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap}h1{font-size:1.35rem;margin:8px 0}h2{font-size:1rem;margin:0 0 12px;color:#b8c7ce}small,.muted{color:#9eafb8}.panel{background:#192832;border:1px solid #30424c;border-radius:12px;padding:14px;margin:12px 0}input,button{font:inherit;border-radius:8px;padding:10px;border:1px solid #49616d;background:#101820;color:#fff}button{background:#234a5c;cursor:pointer}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(145px,1fr));gap:10px}.metric{background:#101820;border-radius:9px;padding:12px}.metric strong{display:block;font-size:1.3rem}.good{color:#73d99a}.warn{color:#f3c969}.bad{color:#ff8585}.list{display:grid;gap:8px}.item{padding:10px;background:#101820;border-radius:8px;overflow-wrap:anywhere}.row{display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap}.status{font-weight:700;text-transform:uppercase}
</style></head><body>
<header><div><h1>CENTINELA33</h1><small>Supervisión operativa de ARCHIVO 33</small></div><button id="refresh">Actualizar</button></header>
<section class="panel"><h2>Acceso de operador</h2><div class="row"><input id="token" type="password" autocomplete="off" placeholder="CONTROL_TOKEN" style="flex:1;min-width:210px"><button id="connect">Conectar</button><button id="share">Compartir con ChatGPT</button><button id="alertTest">Probar alertas</button></div><small>El token solo permanece en la sesión de esta pestaña.</small><p id="message" class="muted">Introduce el token de control para cargar el diagnóstico.</p><p id="shareLink" class="muted"></p><p id="alertResult" class="muted"></p></section>
<section class="panel"><div class="row"><h2>Estado general</h2><span id="overall" class="status">SIN CONEXIÓN</span></div><div class="grid" id="metrics"></div></section>
<section class="panel"><h2>Flujo y cola de respuestas</h2><div id="queue" class="grid"></div><p id="queueError" class="muted"></p><div class="row"><button id="pauseD33" type="button">Pausar Directo33</button><button id="resumeD33" type="button">Reanudar Directo33</button></div><p id="controlResult" class="muted">Control operativo de la cola de Directo33.</p></section><section class="panel"><h2>Preguntas y respuestas de Directo33</h2><div id="interactions" class="list"></div><button id="loadMore" type="button">Cargar más</button><p id="interactionResult" class="muted"></p></section><section class="panel"><h2>Componentes y conectividad</h2><div id="checks" class="list"></div></section><section class="panel"><h2>Proveedores de búsqueda</h2><div id="providers" class="list"></div></section><section class="panel"><h2>Incidentes recientes</h2><div id="incidents" class="list"></div></section><section class="panel"><h2>Eventos persistidos</h2><div id="events" class="list"></div></section>
<script>
const $=id=>document.getElementById(id);let token=sessionStorage.getItem("centinela_token")||"";$("token").value=token;
function esc(v){return String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}
function cls(s){return s==="ok"||s==="healthy"?"good":s==="down"||s==="critical"?"bad":s==="degraded"||s==="partial"?"warn":"muted";}
async function request(path){const r=await fetch(path,{cache:"no-store",headers:{Authorization:"Bearer "+token}});if(!r.ok)throw new Error("HTTP "+r.status);return r.json();}
function card(label,value){return '<div class="metric"><small>'+esc(label)+'</small><strong>'+esc(value)+'</strong></div>';}
let interactionCursor=null;
async function loadInteractions(append=false){
 const path="/api/centinela/interactions?limit=30"+(append&&interactionCursor?"&before="+encodeURIComponent(interactionCursor):"");
 try{
  const result=await request(path),items=result.interactions||[];
  interactionCursor=result.nextBefore||null;
  const html=items.map(i=>'<div class="item"><div class="row"><b>'+esc(i.queryType)+" · "+esc(i.status)+" · "+esc(i.provider||"sin proveedor")+'</b><small>'+esc(i.startedAt)+'</small></div><p><b>Pregunta:</b> '+esc(i.query)+'</p><p><b>Respuesta:</b> '+esc(i.response||i.errorCode||"Sin respuesta registrada")+'</p><small>'+esc(i.durationMs??"—")+" ms · modelo "+esc(i.model||"—")+" · fuentes "+esc(i.sources?.length??0)+" · ID "+esc(i.interactionId)+'</small></div>').join("");
  $("interactions").innerHTML=append?$("interactions").innerHTML+html:(html||'<p class="muted">Aún no hay interacciones registradas.</p>');
  $("loadMore").disabled=items.length<30||!interactionCursor;
  $("interactionResult").textContent="Mostrando "+$("interactions").children.length+" interacciones registradas.";
 }catch(error){
  $("loadMore").disabled=true;
  $("interactionResult").textContent="Historial no disponible: "+error.message;
 }
}
async function controlD33(action){
 if(!token)return;
 $("controlResult").textContent="Ejecutando "+action+"…";
 try{
  const r=await fetch("/api/centinela/control",{method:"POST",cache:"no-store",headers:{"Content-Type":"application/json",Authorization:"Bearer "+token},body:JSON.stringify({action})});
  const result=await r.json();if(!r.ok)throw new Error(result.code||"HTTP "+r.status);
  $("controlResult").textContent=action==="pause_d33"?"Directo33 pausado.":"Directo33 reanudado.";
  await refresh();
 }catch(e){$("controlResult").textContent="Control rechazado: "+e.message;}
}
async function refresh(){if(!token){$("message").textContent="Falta token de control.";return;}$("message").textContent="Consultando backend y persistencia…";try{
const [data,events]=await Promise.all([request("/api/centinela/status"),request("/api/centinela/events?limit=60")]);const s=data.supervisor||data;const q=data.queue||{};
$("overall").textContent=s.state||"unknown";$("overall").className="status "+cls(s.state);
$("metrics").innerHTML=[card("Solicitudes",s.totals?.requests??0),card("Correctas",s.totals?.succeeded??0),card("Errores",s.totals?.failed??0),card("Con fuentes",s.totals?.withSources??0),card("Sin fuentes",s.totals?.withoutSources??0),card("Persistencia",s.persistence?.status??"unknown")].join("");
$("queue").innerHTML=[card("Pendientes",q.pending??0),card("Procesando",q.busy?"Sí":"No"),card("Audio conectado",q.audioClientConnected?"Sí":"No"),card("Completadas",q.completed??0),card("Fallidas",q.failed??0),card("Rechazadas",q.rejected??0),card("Desplazadas",q.dropped??0),card("Tiempo actual (ms)",q.processingDurationMs??0)].join("");
$("queueError").textContent="Último error: "+(q.lastErrorCode||"ninguno")+" · Último rechazo: "+(q.lastRejectedType||"ninguno")+" · Estado: "+(q.paused?"PAUSADO":"ACTIVO");$("pauseD33").disabled=Boolean(q.paused);$("resumeD33").disabled=!q.paused;await loadInteractions(false);
$("checks").innerHTML=Object.entries(s.checks||{}).map(([n,v])=>'<div class="item row"><b>'+esc(n)+'</b><span class="status '+cls(v.status)+'">'+esc(v.status)+'</span><small>'+esc(v.detail?.message||v.checkedAt||"")+'</small></div>').join("")||'<p class="muted">Sin comprobaciones.</p>';
$("providers").innerHTML=(s.providers||[]).map(p=>'<div class="item row"><b>'+esc(p.name)+'</b><span class="'+cls(p.lastStatus)+'">'+esc(p.lastStatus)+'</span><small>'+esc(p.results)+' resultados · '+esc(p.failures)+' fallos</small></div>').join("")||'<p class="muted">Sin mediciones.</p>';
$("incidents").innerHTML=(s.incidents||[]).map(i=>'<div class="item"><div class="row"><b class="'+cls(i.level)+'">'+esc(i.component)+" / "+esc(i.type)+'</b><small>'+esc(i.at)+'</small></div>'+esc(i.detail)+(i.resolvedAt?'<small class="good">Resuelto: '+esc(i.resolvedAt)+'</small>':'<small class="warn">Abierto</small>')+'</div>').join("")||'<p class="muted">Sin incidentes.</p>';
$("events").innerHTML=(events.events||[]).map(e=>'<div class="item"><div class="row"><b>'+esc(e.component)+" / "+esc(e.type)+'</b><small>'+esc(e.at)+'</small></div><small>'+esc(JSON.stringify(e.detail||{}))+'</small></div>').join("")||'<p class="muted">Sin eventos persistidos.</p>';
$("message").textContent="Actualizado: "+new Date().toLocaleTimeString();
}catch(e){$("message").textContent="No se pudo consultar: "+e.message;}}
$("connect").onclick=()=>{token=$("token").value.trim();sessionStorage.setItem("centinela_token",token);refresh();};$("refresh").onclick=refresh;$("pauseD33").onclick=()=>controlD33("pause_d33");$("resumeD33").onclick=()=>controlD33("resume_d33");$("loadMore").onclick=()=>loadInteractions(true).catch(e=>$("interactionResult").textContent="Error: "+e.message);
$("alertTest").onclick=async()=>{
 if(!token){$("alertResult").textContent="Conecta primero con el token de operador.";return;}
 $("alertResult").textContent="Enviando prueba…";
 try{
  const response=await fetch("/api/centinela/alerts/test",{method:"POST",cache:"no-store",headers:{Authorization:"Bearer "+token}});
  const result=await response.json();
  $("alertResult").textContent=result.delivered?"Alerta de prueba entregada.":"Alerta no entregada: "+(result.reason||result.code||"sin canal configurado");
 }catch(error){$("alertResult").textContent="Error al probar alertas: "+error.message;}
};
$("share").onclick=async()=>{
 if(!token){$("shareLink").textContent="Conecta primero con el token de operador.";return;}
 $("shareLink").textContent="Generando enlace temporal…";
 try{
  const response=await fetch("/api/centinela/assistant/share",{method:"POST",cache:"no-store",headers:{Authorization:"Bearer "+token}});
  const result=await response.json();
  if(!response.ok)throw new Error(result.code||"HTTP "+response.status);
  $("shareLink").innerHTML='<a href="'+esc(result.shareUrl)+'" target="_blank" rel="noopener">'+esc(result.shareUrl)+'</a><br><small>Expira: '+esc(result.expiresAt)+'. El enlace incluye hasta 25 preguntas y respuestas públicas recientes de Directo33. Pégalo en tu conversación con ChatGPT.</small>';
 }catch(error){$("shareLink").textContent="No se pudo crear el enlace: "+error.message;}
};
let refreshTimer=null;function scheduleRefresh(){if(refreshTimer)clearInterval(refreshTimer);if(document.visibilityState==='visible')refreshTimer=setInterval(()=>{if(token)refresh();},60000);}document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'&&token)refresh();scheduleRefresh();});if(token)refresh();scheduleRefresh();
</script></body></html>`;

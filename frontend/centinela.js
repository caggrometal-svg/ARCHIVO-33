(()=>{"use strict";
const API=(document.querySelector('meta[name="archivo33-backend-url"]')?.content||"https://archivo-33-staging.onrender.com").replace(/\/$/,"");
const $=id=>document.getElementById(id);
function metric(label,value){return '<div class="metric"><span>'+label+'</span><b>'+String(value??"—")+'</b></div>';}
function render(s,q){
 const severity=s.state||"unknown";
 $("overall").textContent=severity.toUpperCase();
 $("severity").textContent=severity.toUpperCase();
 $("severity").className="state "+(severity==="healthy"?"healthy":severity==="critical"?"critical":"");
 const c=s.totals||{},p=s.persistence||{};
 $("metrics").innerHTML=[
 metric("BACKEND","ONLINE"),metric("PERSISTENCIA",p.status||"unknown"),
 metric("SOLICITUDES",c.requests||0),metric("CORRECTAS",c.succeeded||0),
 metric("ERRORES",c.failed||0),metric("CON FUENTES",c.withSources||0),
 metric("COLA PENDIENTE",q.pending??0),metric("AUDIO",q.audioClientConnected?"CONECTADO":"DESCONECTADO")
 ].join("");
 const checks=Object.entries(s.checks||{});
 $("issues").innerHTML=checks.length?checks.map(([name,item])=>'<article class="issue '+(item.status==="down"?"critical":"info")+'"><b>'+name+' · '+String(item.status||"unknown").toUpperCase()+'</b><p>'+String(item.detail?.message||item.checkedAt||"Sin detalle")+'</p></article>').join(""):'<p>Sin comprobaciones registradas.</p>';
 $("technical").textContent=JSON.stringify({generatedAt:new Date().toISOString(),state:severity,providers:s.providers||[],persistence:p},null,2);
}
async function refresh(){
 $("refresh").disabled=true;
 try{
  const response=await fetch(API+"/api/centinela/status",{cache:"no-store"});
  const data=await response.json();
  if(!response.ok)throw new Error(data.code||"HTTP "+response.status);
  render(data,data.queue||{});
  $("overall").textContent="CENTINELA ONLINE";
 }catch(error){
  $("overall").textContent="SIN DIAGNÓSTICO";
  $("severity").textContent="ERROR";
  $("severity").className="state critical";
  $("issues").textContent=error.message;
  $("technical").textContent="No se pudo obtener el estado del backend.";
 }finally{$("refresh").disabled=false;}
}
$("refresh").addEventListener("click",refresh);
void refresh();
window.setInterval(refresh,15000);
})();
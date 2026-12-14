(()=>{
"use strict";
const API=(document.querySelector('meta[name="archivo33-backend-url"]')?.content||"https://archivo-33-staging.onrender.com").replace(/\/$/,"");

const $=id=>document.getElementById(id);
const TOKEN_KEY="archivo33-control-token";
let controlToken=sessionStorage.getItem(TOKEN_KEY)||"";
function authState(message){const el=$("operatorAuthState");if(el)el.textContent=message;}

async function request(path,method="GET",body){const headers={"Content-Type":"application/json"};if(controlToken)headers.Authorization="Bearer "+controlToken;const response=await fetch(API+path,{method,headers,body:body?JSON.stringify(body):undefined,cache:"no-store"});let data={};try{data=await response.json()}catch{}if(response.status===401||response.status===403){sessionStorage.removeItem(TOKEN_KEY);controlToken="";authState("ACCESO DENEGADO · Clave ausente o inválida. Autentica nuevamente.");}if(!response.ok)throw new Error(data.message||("HTTP "+response.status));return data;}
function metric(label,value){return '<div class="metric"><span>'+label+'</span><b>'+String(value??"—")+'</b></div>';}
function render(s){
$("overall").textContent=s.severity==="healthy"?"OPERACIÓN ESTABLE":s.severity==="critical"?"ATENCIÓN CRÍTICA":"REQUIERE ATENCIÓN";
$("severity").textContent=s.severity.toUpperCase();$("severity").className="state "+(s.severity==="healthy"?"healthy":s.severity==="critical"?"critical":"");
const r=s.runtime||{},f=s.frontend||{},c=s.counters||{};
$("metrics").innerHTML=[
metric("BACKEND","ONLINE · "+r.uptimeSeconds+" s"),
metric("TIKTOK LIVE",String(r.tiktokState||"unknown").toUpperCase()),
metric("CLIENTE DE AUDIO",r.audioClientConnected?"CONECTADO":"DESCONECTADO"),
metric("VOZ HABILITADA",r.audioReady?"SÍ":"NO"),
metric("PROVEEDOR IA",String(r.aiProvider||"unknown").toUpperCase()),
metric("SALIDA A LIVE",r.audioOutputVerified?"VERIFICADA":"NO VERIFICADA"),
metric("LATIDO INTERFAZ",f.heartbeatAgeMs===null?"ESPERANDO":Math.round(f.heartbeatAgeMs/1000)+" s"),
metric("COLA PENDIENTE",r.queuePending??0),
metric("MEMORIA RSS",String(r.memoryRssMb??"—")+" MB")
].join("");
$("counters").innerHTML=[
metric("CHAT REAL",c.realChatReceived||0),metric("SIMULACIONES",c.simulatedChatReceived||0),
metric("ACEPTADOS",c.chatAccepted||0),metric("DESCARTADOS",c.chatRejected||0),
metric("RESPUESTAS IA",c.responsesGenerated||0),metric("ACK AUDIO",c.audioAcknowledgements||0)
].join("");
const issues=s.issues||[];
$("issues").innerHTML=issues.length?issues.map(i=>'<article class="issue '+i.severity+'"><b>'+i.title+'</b><p>'+i.detail+'</p><small>Siguiente paso: '+i.action+'</small></article>').join(""):'<p style="color:#63e6a5">Sin alertas detectadas por las comprobaciones actuales.</p>';
$("technical").textContent=JSON.stringify({generatedAt:s.generatedAt,lastActivity:s.lastActivity,lastError:s.lastError,frontend:s.frontend},null,2);
$("reconnect").disabled=!r.publicLiveEnabled||["connected","connecting"].includes(r.tiktokState);
}
async function refresh(){ $("refresh").disabled=true;try{const s=await request("/api/sentinel/status");render(s);}catch(e){$("overall").textContent="SIN DIAGNÓSTICO";$("severity").textContent="ERROR";$("severity").className="state critical";$("issues").textContent=e.message;}finally{$("refresh").disabled=false;}}
$("refresh").addEventListener("click",refresh);
$("operatorToken").value=controlToken;
if(controlToken)authState("Clave de operador cargada en esta sesión.");
$("operatorLogin").addEventListener("click",()=>{const value=String($("operatorToken").value||"").trim();if(value.length<32){authState("Clave inválida · Se requiere una clave de operador válida.");return;}controlToken=value;sessionStorage.setItem(TOKEN_KEY,controlToken);authState("Validando credenciales...");void refresh();});
$("analyze").addEventListener("click",async()=>{$("analyze").disabled=true;$("analysis").textContent="Analizando señales medidas...";try{const r=await request("/api/sentinel/analyze","POST",{});$("analysis").textContent=r.analysis||"Sin análisis";}catch(e){$("analysis").textContent=e.message;}finally{$("analyze").disabled=false;}});
$("reconnect").addEventListener("click",async()=>{if(!window.confirm("TikTok no figura conectado. ¿Solicitar un nuevo intento? No se iniciará una transmisión si la puerta LIVE está cerrada."))return;$("reconnect").disabled=true;try{const r=await request("/api/sentinel/actions/reconnect-tiktok","POST",{});$("analysis").textContent=r.message||"Solicitud enviada";}catch(e){$("analysis").textContent=e.message;}finally{await refresh();}});
void refresh();window.setInterval(refresh,10000);
})();

import { randomUUID } from "node:crypto";

export class QueueManager {
  constructor(io, { maxSize = 15, audioTimeoutMs = 18000, centinela = null } = {}) {
    this.io=io; this.maxSize=maxSize; this.audioTimeoutMs=audioTimeoutMs; this.centinela=centinela;
    this.items=[]; this.busy=false; this.audioClientId=null; this.audioWaiter=null;
    this.currentStartedAt=null; this.lastCompletedAt=null; this.lastErrorAt=null; this.lastErrorCode=null;
    this.completedCount=0; this.failedCount=0; this.rejectedCount=0; this.droppedCount=0;
    this.lastRejectedAt=null; this.lastRejectedType=null; this.lastDroppedAt=null;
  }

  snapshot() {
    return { pending:this.items.length,busy:this.busy,audioClientConnected:Boolean(this.audioClientId),
      currentStartedAt:this.currentStartedAt?new Date(this.currentStartedAt).toISOString():null,
      processingDurationMs:this.currentStartedAt?Date.now()-this.currentStartedAt:0,lastCompletedAt:this.lastCompletedAt,
      lastErrorAt:this.lastErrorAt,lastErrorCode:this.lastErrorCode,completed:this.completedCount,failed:this.failedCount,
      rejected:this.rejectedCount,dropped:this.droppedCount,lastRejectedAt:this.lastRejectedAt,
      lastRejectedType:this.lastRejectedType,lastDroppedAt:this.lastDroppedAt };
  }

  priority(type) { return type==="gift"?3:type==="chat"?2:type==="follow"?1:0; }

  async safeTrack(item,status,patch={}) {
    if (!this.centinela || item.trackingUnavailable) return false;
    try {
      if (!item.trackingRegistered) {
        await this.centinela.registerDirecto33({interactionId:item.interactionId,username:item.username,
          eventType:item.type,question:item.text,socketId:this.audioClientId});
        item.trackingRegistered=true;
      }
      await this.centinela.validateDirecto33State(item.interactionId,status,patch);
      return true;
    } catch(error) {
      item.lastTrackingError=String(error?.code||error?.message||"TRACKING_UNAVAILABLE").slice(0,80);
      // A database outage must never interrupt a live response. Keep retryable state.
      console.warn("[directo33-tracking] Persistencia no disponible:",item.lastTrackingError);
      return false;
    }
  }

  setAudioClient(socketId) {
    if(this.audioClientId && this.audioClientId!==socketId && this.audioWaiter) this.audioWaiter.finish(false,"audio_client_replaced");
    this.audioClientId=socketId;
  }

  clearAudioClient(socketId) {
    if(this.audioClientId!==socketId)return;
    this.audioClientId=null;
    if(this.audioWaiter?.socketId===socketId)this.audioWaiter.finish(false,"audio_socket_disconnected");
  }

  acknowledgeAudio(socketId,interactionId) {
    const waiter=this.audioWaiter;
    if(!waiter || waiter.socketId!==socketId || !interactionId || waiter.interactionId!==interactionId)return false;
    waiter.finish(true,"onended");
    return true;
  }

  enqueue(item) {
    if(!item||typeof item.respond!=="function")return false;
    const entry={...item,interactionId:randomUUID(),priority:this.priority(item.type),createdAt:Date.now(),
      trackingRegistered:false,generatedTracked:false,sentTracked:false,terminal:false,incomingEmitted:false};
    if(this.items.length>=this.maxSize) {
      const lowestIndex=this.items.reduce((lowest,current,index,items)=>current.priority<items[lowest].priority?index:lowest,0);
      if(this.items[lowestIndex].priority>=entry.priority) {
        this.rejectedCount++;this.lastRejectedAt=new Date().toISOString();this.lastRejectedType=String(item.type||"unknown").slice(0,30);
        this.io.emit("queue_rejected",{type:item.type,reason:"queue_full"});return false;
      }
      const [dropped]=this.items.splice(lowestIndex,1);this.droppedCount++;this.lastDroppedAt=new Date().toISOString();
      this.io.emit("queue_dropped",{type:dropped.type,reason:"higher_priority_event"});
    }
    this.items.push(entry);this.sortQueue();this.emitQueueSize();void this.process();return true;
  }

  sortQueue(){this.items.sort((a,b)=>b.priority-a.priority||a.createdAt-b.createdAt);}
  emitQueueSize(){this.io.emit("queue_update",{length:this.items.length,processing:this.busy});}

  waitForAudio(socketId,interactionId) {
    if(this.audioWaiter)this.audioWaiter.finish(false,"superseded");
    return new Promise(resolve=>{
      let settled=false;let timeout=null;
      const finish=(acknowledged=false,reason="not_played")=>{
        if(settled)return;settled=true;if(timeout)clearTimeout(timeout);
        if(this.audioWaiter?.finish===finish)this.audioWaiter=null;
        resolve({acknowledged,reason});
      };
      this.audioWaiter={socketId,interactionId,finish};
      timeout=setTimeout(()=>finish(false,"audio_timeout"),this.audioTimeoutMs);
      timeout.unref?.();
    });
  }

  async process() {
    if(this.busy||!this.items.length)return;
    this.busy=true;const item=this.items.shift();this.currentStartedAt=Date.now();this.emitQueueSize();
    try {
      // Retry registration/state writes on a later processing pass if PostgreSQL briefly failed.
      if(!item.trackingRegistered) await this.safeTrack(item,"received");
      const result=item.preparedResponse??await item.respond();
      const response=typeof result==="string"?result:String(result?.text||"Expediente abierto.");
      const sources=Array.isArray(result?.sources)?result.sources:[];
      const research=result?.research||{attempted:false,sourceCount:sources.length,providers:[...new Set(sources.map(s=>s.provider||s.source).filter(Boolean))]};
      if(this.items.some(p=>p.priority>item.priority)) {
        item.preparedResponse=result;this.items.push(item);this.sortQueue();return;
      }

      if(!item.generatedTracked) item.generatedTracked=await this.safeTrack(item,"generated",{answer:response,sources});
      if(!item.incomingEmitted) {
        this.io.emit("incoming_event",{type:item.type,text:item.text,username:item.username||"Anónimo",sources,research});
        item.incomingEmitted=true;
      }

      const clientId=this.audioClientId;
      if(!clientId) {
        if(item.generatedTracked) await this.safeTrack(item,"not_played",{reason:"audio_client_unavailable"});
        this.failedCount++;this.lastErrorAt=new Date().toISOString();this.lastErrorCode="AUDIO_CLIENT_UNAVAILABLE";
        this.io.emit("system_message","Respuesta generada, pero no hay navegador de audio conectado.");return;
      }

      if(item.generatedTracked && !item.sentTracked) {
        item.sentTracked=await this.safeTrack(item,"sent",{socketId:clientId});
      }
      const confirmation=this.waitForAudio(clientId,item.interactionId);
      this.io.to(clientId).emit("play_response",{interactionId:item.interactionId,text:response,type:item.type,
        username:item.username||"Anónimo",sources,research});
      const outcome=await confirmation;
      if(outcome.acknowledged) {
        if(item.sentTracked) await this.safeTrack(item,"played",{socketId:clientId});
        this.completedCount++;this.lastCompletedAt=new Date().toISOString();
      } else {
        if(item.sentTracked) await this.safeTrack(item,"not_played",{reason:outcome.reason});
        this.failedCount++;this.lastErrorAt=new Date().toISOString();this.lastErrorCode=String(outcome.reason||"AUDIO_NOT_PLAYED").toUpperCase();
        this.io.emit("system_message","La respuesta se generó, pero no se confirmó la finalización del audio.");
      }
    } catch(error) {
      this.failedCount++;this.lastErrorAt=new Date().toISOString();
      this.lastErrorCode=String(error?.code||error?.name||"QUEUE_PROCESSING_ERROR").slice(0,60);
      if(item.trackingRegistered) await this.safeTrack(item,"failed",{errorCode:this.lastErrorCode});
      console.error("[queue] Error procesando evento:",error?.message||error);
      this.io.emit("system_message","Evento registrado. La respuesta automática no estuvo disponible.");
    } finally {
      this.busy=false;this.currentStartedAt=null;this.emitQueueSize();
      if(this.items.length)queueMicrotask(()=>void this.process());
    }
  }
}

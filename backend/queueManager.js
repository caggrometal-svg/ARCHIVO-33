import { randomUUID } from "node:crypto";

export class QueueManager {
  constructor(io, { maxSize = 15, audioTimeoutMs = 18000, centinela = null } = {}) {
    this.io=io; this.maxSize=maxSize; this.audioTimeoutMs=audioTimeoutMs; this.centinela=centinela;
    this.items=[]; this.busy=false; this.audioClientId=null; this.audioWaiter=null;
    this.pendingTracking=new Map(); this.pendingTrackingDropped=0;
    this.currentStartedAt=null; this.lastCompletedAt=null; this.lastErrorAt=null; this.lastErrorCode=null;
    this.completedCount=0; this.failedCount=0; this.rejectedCount=0; this.droppedCount=0;
    this.lastRejectedAt=null; this.lastRejectedType=null; this.lastDroppedAt=null;
  }

  snapshot() {
    return { pending:this.items.length,busy:this.busy,audioClientConnected:Boolean(this.audioClientId), trackingPending:this.pendingTracking.size,trackingDropped:this.pendingTrackingDropped,
      currentStartedAt:this.currentStartedAt?new Date(this.currentStartedAt).toISOString():null,
      processingDurationMs:this.currentStartedAt?Date.now()-this.currentStartedAt:0,lastCompletedAt:this.lastCompletedAt,
      lastErrorAt:this.lastErrorAt,lastErrorCode:this.lastErrorCode,completed:this.completedCount,failed:this.failedCount,
      rejected:this.rejectedCount,dropped:this.droppedCount,lastRejectedAt:this.lastRejectedAt,
      lastRejectedType:this.lastRejectedType,lastDroppedAt:this.lastDroppedAt };
  }

  priority(type) { return type==="gift"?3:type==="chat"?2:type==="follow"?1:0; }

  async safeTrack(item,targetStatus,patch={}) {
    if (!this.centinela) return false;
    const transitions = {
      received: ["generated", "failed"],
      generated: ["sent", "not_played", "failed"],
      sent: ["played", "not_played", "failed"]
    };
    const rank = { received:0, generated:1, sent:2, played:3, not_played:3, failed:3 };
    try {
      if (!item.trackingRegistered) {
        if (!item.registrationPromise) {
          item.registrationPromise = (async () => {
            await this.centinela.registerDirecto33({interactionId:item.interactionId,username:item.username,
              eventType:item.type,question:item.text,socketId:this.audioClientId});
            item.trackingRegistered=true;
            item.trackingStatus="received";
          })().finally(() => { item.registrationPromise=null; });
        }
        await item.registrationPromise;
      }
      if (item.trackingStatus===targetStatus) { this.pendingTracking.delete(item.interactionId); return true; }
      const path = targetStatus==="generated" ? ["generated"]
        : targetStatus==="sent" ? ["generated","sent"]
        : targetStatus==="played" ? ["generated","sent","played"]
        : targetStatus==="not_played" ? ["generated","not_played"]
        : targetStatus==="failed" ? ["failed"] : [];
      if (!path.length || rank[item.trackingStatus] >= 3) return item.trackingStatus===targetStatus;
      for (const next of path) {
        if (rank[next] <= rank[item.trackingStatus]) continue;
        const details = next==="generated" ? {answer:patch.answer||item.trackedAnswer||"",sources:patch.sources||item.trackedSources||[]}
          : next==="sent" ? {socketId:patch.socketId||item.trackedSocketId||this.audioClientId}
          : next==="played" ? {socketId:patch.socketId||item.trackedSocketId||this.audioClientId}
          : {reason:patch.reason||null,errorCode:patch.errorCode||null};
        await this.centinela.validateDirecto33State(item.interactionId,next,details);
        item.trackingStatus=next;
      }
      const complete = item.trackingStatus===targetStatus;
      if (complete) this.pendingTracking.delete(item.interactionId);
      return complete;
    } catch(error) {
      item.lastTrackingError=String(error?.code||error?.message||"TRACKING_UNAVAILABLE").slice(0,80);
      console.warn("[directo33-tracking] Persistencia no disponible:",item.lastTrackingError);
      item.pendingTrackingTarget=targetStatus; item.pendingTrackingPatch={...patch};
      this.pendingTracking.set(item.interactionId,item);
      while(this.pendingTracking.size>1000){this.pendingTracking.delete(this.pendingTracking.keys().next().value);this.pendingTrackingDropped+=1;}
      return false;
    }
  }

  async flushPendingTracking() {
    if (!this.centinela || !this.pendingTracking.size) return 0;
    let recovered = 0;
    for (const item of [...this.pendingTracking.values()]) {
      const target = item.pendingTrackingTarget;
      if (target && await this.safeTrack(item,target,item.pendingTrackingPatch||{})) recovered += 1;
    }
    return recovered;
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
    this.items.push(entry);this.sortQueue();this.emitQueueSize();void this.safeTrack(entry,"received");void this.process();return true;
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

      item.trackedAnswer=response; item.trackedSources=sources;
      if(!item.generatedTracked) item.generatedTracked=await this.safeTrack(item,"generated",{answer:response,sources});
      if(!item.incomingEmitted) {
        this.io.emit("incoming_event",{type:item.type,text:item.text,username:item.username||"Anónimo",sources,research});
        item.incomingEmitted=true;
      }

      const clientId=this.audioClientId;
      if(!clientId) {
        await this.safeTrack(item,"not_played",{reason:"audio_client_unavailable"});
        this.failedCount++;this.lastErrorAt=new Date().toISOString();this.lastErrorCode="AUDIO_CLIENT_UNAVAILABLE";
        this.io.emit("system_message","Respuesta generada, pero no hay navegador de audio conectado.");return;
      }

      item.trackedSocketId=clientId;
      if(!item.sentTracked) item.sentTracked=await this.safeTrack(item,"sent",{socketId:clientId});
      const confirmation=this.waitForAudio(clientId,item.interactionId);
      this.io.to(clientId).emit("play_response",{interactionId:item.interactionId,text:response,type:item.type,
        username:item.username||"Anónimo",sources,research});
      const outcome=await confirmation;
      if(outcome.acknowledged) {
        await this.safeTrack(item,"played",{socketId:clientId});
        this.completedCount++;this.lastCompletedAt=new Date().toISOString();
      } else {
        await this.safeTrack(item,"not_played",{reason:outcome.reason});
        this.failedCount++;this.lastErrorAt=new Date().toISOString();this.lastErrorCode=outcome.reason==="audio_timeout"?"AUDIO_ACK_TIMEOUT":String(outcome.reason||"AUDIO_NOT_PLAYED").toUpperCase();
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

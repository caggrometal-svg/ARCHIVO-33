export class SentinelSupervisor {
  constructor({ clock = () => Date.now(), repository = null, maxRecoveryAttempts = 3, recoveryWindowMs = 10 * 60_000, recoveryCooldownMs = 15_000, circuitOpenMs = 15 * 60_000 } = {}) {
    this.clock = clock;
    this.repository = repository;
    this.maxRecoveryAttempts = maxRecoveryAttempts;
    this.recoveryWindowMs = recoveryWindowMs;
    this.recoveryCooldownMs = recoveryCooldownMs;
    this.circuitOpenMs = circuitOpenMs;
    this.recoveryAttempts = [];
    this.recoveryCooldownUntil = 0;
    this.circuitOpenUntil = 0;
    this.recoveryInProgress = false;
    this.recoverySequence = 0;
    this.startedAt = this.clock();
    this.counters = {
      realChatReceived: 0,
      simulatedChatReceived: 0,
      chatAccepted: 0,
      chatRejected: 0,
      responsesGenerated: 0,
      audioAcknowledgements: 0
    };
    this.lastFrontendHeartbeatAt = 0;
    this.lastRealChatAt = 0;
    this.lastResponseAt = 0;
    this.lastAudioAcknowledgementAt = 0;
    this.lastError = null;
    this.lastErrorAt = 0;
    this.frontend = { visibility: "unknown", localMode: null };
  }

  recordChat(source) {
    if (source === "tiktok_live") {
      this.counters.realChatReceived += 1;
      this.lastRealChatAt = this.clock();
    } else {
      this.counters.simulatedChatReceived += 1;
    }
  }

  recordQueueResult(accepted) {
    this.counters[accepted ? "chatAccepted" : "chatRejected"] += 1;
  }

  recordResponse() {
    this.counters.responsesGenerated += 1;
    this.lastResponseAt = this.clock();
  }

  recordAudioAcknowledgement() {
    this.counters.audioAcknowledgements += 1;
    this.lastAudioAcknowledgementAt = this.clock();
  }

  heartbeat(data = {}) {
    this.lastFrontendHeartbeatAt = this.clock();
    this.frontend = {
      visibility: ["visible", "hidden"].includes(data.visibility) ? data.visibility : "unknown",
      localMode: typeof data.localMode === "boolean" ? data.localMode : null
    };
  }

  async recordIncident(incident = {}) {
    if (!this.repository?.persistent) return null;
    try { return await this.repository.recordIncident(incident); }
    catch (error) { this.lastError = { component: "incident_repository", code: String(error?.code || error?.name || "write_failed").slice(0, 60) }; this.lastErrorAt = this.clock(); return null; }
  }

  async beginRecovery({ component = "unknown", incidentType = "recovery_requested", cause = "unspecified", recoveryAction = "none" } = {}) {
    const now = this.clock();
    this.recoveryAttempts = this.recoveryAttempts.filter(at => now - at < this.recoveryWindowMs);
    let blockedReason = null;
    if (this.recoveryInProgress) blockedReason = "recovery_already_running";
    else if (now < this.circuitOpenUntil) blockedReason = "circuit_breaker_open";
    else if (now < this.recoveryCooldownUntil) blockedReason = "recovery_cooldown";
    else if (this.recoveryAttempts.length >= this.maxRecoveryAttempts) { this.circuitOpenUntil = now + this.circuitOpenMs; blockedReason = "retry_limit_exceeded"; }
    if (blockedReason) {
      await this.recordIncident({ severity: "warning", component, incident_type: incidentType, cause, recovery_action: recoveryAction, recovery_result: "blocked:" + blockedReason, metadata: { attemptsInWindow: this.recoveryAttempts.length, circuitOpenUntil: this.circuitOpenUntil || null } });
      return { allowed: false, reason: blockedReason };
    }
    this.recoveryAttempts.push(now);
    this.recoveryCooldownUntil = now + this.recoveryCooldownMs;
    this.recoveryInProgress = true;
    const attemptId = ++this.recoverySequence;
    await this.recordIncident({ severity: "warning", component, incident_type: incidentType, cause, recovery_action: recoveryAction, recovery_result: "started", metadata: { attemptId, attemptsInWindow: this.recoveryAttempts.length } });
    return { allowed: true, attemptId };
  }

  async finishRecovery({ attemptId, component = "unknown", incidentType = "recovery_result", cause = "unspecified", recoveryAction = "none", success = false, result = "" } = {}) {
    this.recoveryInProgress = false;
    if (success) { this.recoveryAttempts = []; this.circuitOpenUntil = 0; }
    else if (this.recoveryAttempts.length >= this.maxRecoveryAttempts) this.circuitOpenUntil = this.clock() + this.circuitOpenMs;
    return this.recordIncident({ severity: success ? "info" : "critical", component, incident_type: incidentType, cause, recovery_action: recoveryAction, recovery_result: String(result || (success ? "success" : "failed")).slice(0, 500), resolved_at: success ? new Date(this.clock()).toISOString() : null, metadata: { attemptId, attemptsInWindow: this.recoveryAttempts.length, circuitOpenUntil: this.circuitOpenUntil || null } });
  }
  recordError(component, code) {
    this.lastError = {
      component: String(component || "unknown").slice(0, 40),
      code: String(code || "unknown_error").replace(/[^a-zA-Z0-9_.-]/g, "").slice(0, 60)
    };
    this.lastErrorAt = this.clock();
    void this.recordIncident({
      severity: "warning",
      component: this.lastError.component,
      incident_type: "component_error",
      cause: this.lastError.code,
      recovery_result: "recorded"
    });
  }

  snapshot({
    tiktokState = "unknown",
    publicLiveEnabled = false,
    queue = {},
    groq = {},
    audioClientConnected = false,
    audioReady = false,
    audioOutputVerified = false,
    uptimeSeconds = 0,
    memoryUsage = {}
  } = {}) {
    const now = this.clock();
    const issues = [];
    const add = (severity, code, title, detail, action) => issues.push({ severity, code, title, detail, action });

    if (publicLiveEnabled && tiktokState !== "connected") {
      add("warning", "tiktok_not_connected", "TikTok no conectado",
        "La puerta LIVE está habilitada, pero el conector no informa una conexión activa.",
        "Revisar usuario, permisos y estado del conector antes de iniciar la emisión.");
    } else if (!publicLiveEnabled) {
      add("info", "public_live_gate_closed", "Emisión pública protegida",
        "PUBLIC_LIVE_ENABLED está desactivado. El supervisor no abrirá una transmisión por su cuenta.",
        "Mantener el bloqueo hasta autorizar una prueba controlada.");
    }

    if (!audioClientConnected) {
      add("warning", "audio_client_missing", "Panel de audio desconectado",
        "No hay un cliente de audio autenticado conectado al backend.",
        "Abrir Directo33, autenticar el panel y comprobar la conexión.");
    } else if (!audioReady) {
      add("warning", "audio_not_ready", "Audio sin habilitar",
        "El navegador está conectado, pero no confirmó que la voz esté desbloqueada.",
        "Pulsar Habilitar audio en Directo33 y realizar una prueba de voz.");
    }

    if (groq.configured && !groq.verified) {
      add("warning", "ai_provider_unverified", "Proveedor IA no verificado",
        "La credencial está configurada, pero no existe una verificación satisfactoria reciente.",
        "Ejecutar la comprobación del proveedor y revisar el modo de respaldo.");
    } else if (!groq.configured) {
      add("warning", "ai_provider_missing", "Proveedor IA no configurado",
        "No se detecta una configuración completa del proveedor principal.",
        "Configurar el proveedor en el entorno seguro de Render; nunca pegar secretos en el panel.");
    }

    if (!this.lastFrontendHeartbeatAt) {
      add("info", "frontend_heartbeat_waiting", "Esperando señal de Directo33",
        "Todavía no se ha recibido el primer latido de la interfaz.",
        "Mantener abierta la pantalla Directo33 para habilitar la supervisión del cliente.");
    } else {
      const heartbeatAgeMs = now - this.lastFrontendHeartbeatAt;
      if (heartbeatAgeMs > 45000) {
        add("warning", "frontend_heartbeat_stale", "Interfaz sin señal reciente",
          "No se recibe el latido de Directo33 desde hace más de 45 segundos.",
          "Comprobar red y pantalla del teléfono; reconectar la interfaz si es necesario.");
      }
    }

    const pending = Number(queue.pending || 0);
    if (pending > 8) {
      add("warning", "queue_backlog", "Cola de mensajes acumulada",
        "La cola supera ocho elementos pendientes.",
        "Reducir el ritmo de intervención y revisar latencia del proveedor IA y audio.");
    }

    if (this.lastErrorAt && now - this.lastErrorAt < 120000) {
      add("warning", "recent_component_error", "Error reciente de componente",
        "Se registró un error reciente en " + this.lastError.component + ".",
        "Consultar el detalle técnico y verificar si el componente se recuperó.");
    }

    if (!audioOutputVerified) {
      add("info", "stream_audio_unverified", "Audio hacia la transmisión no verificado",
        "El servidor no tiene confirmación independiente de que el audio del dispositivo llegó al LIVE.",
        "Validar la salida con una prueba privada o una segunda cuenta oyente.");
    }

    const rank = { healthy: 0, info: 1, warning: 2, critical: 3 };
    const severity = issues.reduce((highest, issue) =>
      rank[issue.severity] > rank[highest] ? issue.severity : highest, "healthy");
    const memory = Number(memoryUsage.rss || 0);

    return {
      supervisor: "CENTINELA 33",
      generatedAt: new Date(now).toISOString(),
      status: severity === "healthy" ? "healthy" : severity === "warning" || severity === "critical" ? "attention" : "healthy",
      severity,
      runtime: {
        uptimeSeconds: Math.max(0, Math.floor(uptimeSeconds)),
        memoryRssMb: Math.round(memory / 1048576),
        tiktokState,
        publicLiveEnabled: Boolean(publicLiveEnabled),
        audioClientConnected: Boolean(audioClientConnected),
        audioReady: Boolean(audioReady),
        audioOutputVerified: Boolean(audioOutputVerified),
        aiProvider: groq.status || (groq.verified ? "verified" : groq.configured ? "unverified" : "not_configured"),
        queuePending: pending,
        queueGenerating: Boolean(queue.generating)
      },
      frontend: {
        ...this.frontend,
        heartbeatAgeMs: this.lastFrontendHeartbeatAt ? Math.max(0, now - this.lastFrontendHeartbeatAt) : null
      },
      counters: { ...this.counters },
      lastActivity: {
        realChatAt: this.lastRealChatAt ? new Date(this.lastRealChatAt).toISOString() : null,
        responseAt: this.lastResponseAt ? new Date(this.lastResponseAt).toISOString() : null,
        audioAcknowledgementAt: this.lastAudioAcknowledgementAt ? new Date(this.lastAudioAcknowledgementAt).toISOString() : null
      },
      lastError: this.lastError,
      persistent: Boolean(this.repository?.persistent),
      persistence: { active: Boolean(this.repository?.persistent), lastError: this.repository?.lastError || null },
      recovery: { attemptsInWindow: this.recoveryAttempts.length, maxAttempts: this.maxRecoveryAttempts, cooldownUntil: this.recoveryCooldownUntil || null, circuitOpenUntil: this.circuitOpenUntil || null, inProgress: this.recoveryInProgress },
      issues
    };
  }
}

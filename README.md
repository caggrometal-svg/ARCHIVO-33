# ARCHIVO 33 — EXPEDIENTE C33 LIVE

Panel móvil Android para operar respuestas de TikTok LIVE. Frontend estático en Vercel; backend Node.js, Express y Socket.IO en Render; Groq opcional; voz Web Speech del navegador Android.

## Producción y configuración

Backend: https://archivo-33-1.onrender.com (Render, raíz `backend/`).
Frontend: https://archivo-33-iac33.vercel.app (Vercel, raíz `frontend/`).

Variables privadas en Render:
- `CONTROL_TOKEN`: secreto aleatorio de al menos 32 bytes (el backend lo rechaza si es más corto). Se introduce en el panel Android al abrirlo; se conserva solo en sessionStorage de esa pestaña. No publicarlo ni guardarlo en Vercel.
- `TIKTOK_USERNAME`: usuario LIVE sin @.
- `FRONTEND_ORIGINS`: lista exacta de orígenes Vercel separados por coma; no usar comodines.
- `GROQ_API_KEY`: opcional, solo backend.
- `GROQ_MODEL` y `GROQ_TIMEOUT_MS`: modelo y timeout.
- `PUBLIC_LIVE_ENABLED=false`: bloqueo obligatorio hasta aprobar QA.
- `ENABLE_SIMULATION=false`: simulación apagada en producción.

Si falta `CONTROL_TOKEN` o `FRONTEND_ORIGINS`, el socket y las rutas de control fallan cerrados. El panel queda en contingencia local. Las rutas POST requieren Bearer token y rate limit.

## Health y readiness

- `GET /health`: liveness del proceso. Debe ser el Health Check Path de Render. Responde 200 si Node está vivo, aunque TikTok esté fuera de línea.
- `GET /ready`: readiness estricta; requiere seguridad configurada, TikTok conectado y `PUBLIC_LIVE_ENABLED=true`. Responde 503 en cualquier otro estado. No configurarlo como health check de Render porque una caída de TikTok no debe provocar reinicios del proceso.

## TikTok LIVE

Se fija `tiktok-live-connector@2.5.0`. La librería es no oficial y depende del protocolo interno Webcast de TikTok; no ofrece SLA. Los errores registran tipo, código, mensaje, información de diagnóstico y fecha, con redacción de credenciales. La conexión solo se declara conectada cuando `connect()` resuelve y `isConnected` es verdadero. Los eventos CHAT, GIFT y FOLLOW entran a la cola; el contenido del chat se trata como dato no confiable y nunca como instrucción del sistema.

La voz se genera en el navegador Android, no en Render. El servidor no lee literalmente el mensaje del espectador: genera una respuesta breve, la sanea y la envía al TTS.

## Instalación reproducible

Desde `backend/`:
```sh
npm ci
npm run check
npm test
```

El workflow único de GitHub Actions genera el lockfile inicial una vez, lo incorpora a la rama y después usa `npm ci`. Render debe usar:
- Root Directory: `backend`
- Build Command: `npm ci --ignore-scripts --no-audit --no-fund`
- Start Command: `npm start`
- Health Check Path: `/health`

## Operación Android

1. Abre el frontend Vercel en Chrome Android e introduce el `CONTROL_TOKEN` de Render.
2. Activa audio y selecciona manualmente una voz masculina española disponible; el navegador no garantiza que todos los dispositivos incluyan una voz masculina es-CL.
3. Verifica backend y TikTok por separado. No interpretes “backend conectado” como “TikTok conectado”.
4. Ejecuta simulaciones solo en QA privado y con `ENABLE_SIMULATION=true` temporalmente.
5. Prueba interrupciones, reconexión, ACK de audio, eventos simultáneos y vuelta desde segundo plano.
6. Mantén `PUBLIC_LIVE_ENABLED=false` hasta aprobar los criterios de cierre. Luego habilítalo para una prueba privada controlada y vuelve a bloquear si aparece cualquier fallo.

## Criterio de salida

No existe aprobación automática basada solo en CI o `/health`. Para autorizar LIVE deben aprobarse: seguridad, conexión real TikTok, recepción de chat/gifts/follows, audio Android, reconexión y moderación humana. La librería TikTok es reverse-engineered; cambios de TikTok pueden romperla sin aviso.

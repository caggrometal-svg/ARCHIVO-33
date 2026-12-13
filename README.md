# ARCHIVO 33 — EXPEDIENTE C33 LIVE

Panel móvil vertical para operar respuestas de TikTok LIVE desde Android. Frontend estático en Vercel, backend Node.js + Express + Socket.IO en Render, Groq opcional y voz Web Speech del navegador.

## Arquitectura y despliegue

**Backend Render:** `https://archivo-33-1.onrender.com`

- Repository: `caggrometal-svg/ARCHIVO-33`
- Branch: `main`
- Root Directory: `backend`
- Build: `npm install`
- Start: `npm start`
- Health Check: `/health`
- Readiness: `/ready` (HTTP 200 solo con TikTok conectado, Groq verificado y salida de audio al stream realmente verificada; en caso contrario HTTP 503).
- Diagnóstico Groq: `POST /api/diagnostics/groq` con header `x-diagnostics-token`; ejecuta una petición real al proveedor y requiere `DIAGNOSTICS_TOKEN`.

Variables en Render:
- `GROQ_API_KEY`: clave privada opcional; sin ella se usan expedientes locales.
- `GROQ_MODEL`: modelo Groq; por defecto `llama-3.3-70b-versatile`.
- `DIAGNOSTICS_TOKEN`: token aleatorio de al menos 24 caracteres para autorizar la prueba real de Groq; nunca se comparte en el navegador ni en el repositorio.
- `TIKTOK_USERNAME`: usuario sin @; vacío mantiene simulación.
- `ENABLE_SIMULATION_ENDPOINT`: `false` por defecto; solo `true` durante pruebas controladas. Las rutas de simulación públicas quedan deshabilitadas en producción por defecto.
- `LIVE_AUDIO_OUTPUT_VERIFIED`: `false` por defecto; cambiar a `true` solo después de comprobar el audio en una grabación o visor independiente de TikTok LIVE.
- `/api/responder` limita las consultas a 10 por minuto por IP.
- `FRONTEND_ORIGINS`: por ejemplo `https://archivo-33.vercel.app`.
- `PORT`: Render lo asigna automáticamente.

**Frontend Vercel:**
- Repository: `caggrometal-svg/ARCHIVO-33`
- Branch: `main`
- Root Directory: `frontend`
- Framework: Other
- Build Command: vacío
- Output Directory: `.`
- Backend por defecto: `https://archivo-33-1.onrender.com`, definido en `frontend/index.html`.

El panel Vercel y sus ajustes de proyecto son externos al repositorio; confirma allí Root Directory y dominio. No guardes `GROQ_API_KEY` en Vercel ni en el frontend.

## Seguridad del panel

- Configura `CONTROL_TOKEN` en Render con un valor aleatorio de al menos 32 bytes.
- El panel Android lo solicita al iniciar y lo conserva solo en `sessionStorage`; no lo publiques ni lo incluyas en Vercel.
- `PUBLIC_LIVE_ENABLED=false` debe mantenerse hasta completar una prueba privada real.
- Las rutas de respuesta y simulación, y el canal Socket.IO, exigen el token de control.
- `/ready` exige seguridad configurada, habilitación LIVE, TikTok conectado, Groq verificado, cliente de audio y confirmación externa de audio.
- `LIVE_AUDIO_OUTPUT_VERIFIED` es una atestación operativa manual: solo debe activarse después de escuchar el audio desde otra cuenta/dispositivo.

## Funciones

- Modo Control y Modo LIVE vertical 9:16. Toca el encabezado EXPEDIENTE C33 para alternar.
- LIVE muestra estado, reloj de Santiago, avatar SVG reactivo y subtítulos.
- Activar audio solicita Wake Lock de pantalla cuando el navegador lo soporta. Android puede liberar el bloqueo si el navegador pasa a segundo plano o el sistema lo restringe.
- Voz: prioriza español de Chile si está instalado; si no, usa otra voz española o la predeterminada del dispositivo.
- Eventos Socket.IO: `simulate_event`, `incoming_event`, `play_response`, `audio_finished`, `queue_update`, `connection_status`, `filtered_event`, `queue_rejected`, `system_message`.
- Cola pendiente: gift > chat > follow. Una locución ya iniciada no se interrumpe.
- Quince expedientes locales, memoria corta en RAM, filtros anti-repetición y contingencia local.
- El LIVE procesa preguntas directas y menciones; comentarios de reacción se muestran pero no generan locución.
- Cuando Groq está disponible, las últimas seis intervenciones se incluyen como contexto conversacional; la memoria se pierde al reiniciar el backend.
- El avatar diferencia visualmente escucha, análisis y locución.
- Consultas de actualidad activan una búsqueda pública ligera en Wikipedia ES/EN con timeout de 2,5 segundos. No es un buscador general ni garantiza cobertura noticiosa; si no hay resultados, Groq recibe esa limitación.
- Groq recibe fecha y hora formateadas con zona America/Santiago. Las respuestas se limitan y sanitizan para voz.

## Prueba automatizada

Desde `backend/`:

```sh
npm install
npm test
node --check server.js
node --check aiEngine.js
node --check webResearch.js
node --check queueManager.js
node --check ../frontend/app.js
```

## Salir al aire desde Android

1. Abre la URL pública de Vercel en Chrome Android, en vertical.
2. En Modo Control, toca ACTIVAR AUDIO y luego PROBAR AUDIO. Acepta el audio y verifica el volumen multimedia.
3. Selecciona una voz española instalada. Se prefiere es-CL si Android la ofrece; no se bloquea la reproducción si no existe.
4. Espera a que el estado indique backend conectado. Render Free puede tardar en despertar tras inactividad.
5. Configura `TIKTOK_USERNAME` en Render sin @ y comprueba los logs; la conexión real solo queda demostrada cuando el conector informa conexión.
6. Prueba regalos, chat y follow con simulación. Verifica la prioridad de eventos pendientes.
7. Toca el encabezado EXPEDIENTE C33 para entrar en Modo LIVE.
8. En TikTok, inicia el LIVE y comparte pantalla del teléfono. Mantén ARCHIVO C33 en primer plano; evita bloquear el teléfono.
9. Para volver a controles, toca el encabezado otra vez.

## Límites y validación en vivo

`GET /health` conserva HTTP 200 y `{"status":"ok"}`. Las pruebas automatizadas no demuestran conectividad externa de Render, disponibilidad de Groq, recepción real de eventos TikTok, compatibilidad TTS de cada Android ni publicación de Vercel. La voz sale del navegador del teléfono mediante Web Speech, no del servidor ni de la cámara. El evento `audio_ready` solo confirma que el navegador desbloqueó Web Speech; no prueba que el sonido llegue a TikTok LIVE. Por seguridad, `/ready` exige `LIVE_AUDIO_OUTPUT_VERIFIED=true`, además del navegador conectado y desbloqueado. Solo se debe activar tras confirmar que la voz se escucha en una grabación o visor independiente del LIVE; Web Speech por sí solo no demuestra salida al stream. La investigación Wikipedia aporta contexto de enciclopedia, no verificación periodística independiente.

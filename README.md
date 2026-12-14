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

## Funciones

- Modo Control y Modo LIVE vertical 9:16. Toca el encabezado EXPEDIENTE C33 para alternar.
- LIVE muestra estado, reloj de Santiago, avatar SVG reactivo y subtítulos.
- Activar audio solicita Wake Lock de pantalla cuando el navegador lo soporta. Android puede liberar el bloqueo si el navegador pasa a segundo plano o el sistema lo restringe.
- Voz: prioriza español de Chile si está instalado; si no, usa otra voz española o la predeterminada del dispositivo.
- Eventos Socket.IO: `simulate_event`, `incoming_event`, `play_response`, `audio_finished`, `queue_update`, `connection_status`, `filtered_event`, `queue_rejected`, `system_message`.
- Cola semántica: preguntas, solicitudes de evidencia y comentarios sustanciales del chat superan reacciones, follows y regalos. Los comentarios próximos se agrupan en lotes de hasta cuatro; los eventos vencidos se descartan. La generación LLM continúa mientras TTS reproduce la respuesta anterior, pero el audio se emite de forma secuencial.
- Expedientes locales, memoria corta en RAM, filtros anti-repetición y contingencia local. La cola limita eventos pendientes a 30, respuestas preparadas a 2 y antigüedad a 18 segundos.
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


## Staging integration: PR #9 + #10 + #11

La rama `staging/directo33-integration-141226` reúne los diagnósticos LIVE, la capa de seguridad del panel y la cola semántica. No se fusiona directamente a `main`.

### Variables privadas de Render

- `CONTROL_TOKEN`: secreto aleatorio de al menos 32 bytes. Solo Render y el operador del panel; nunca frontend, repositorio ni logs.
- `FRONTEND_ORIGINS`: lista exacta de orígenes HTTPS permitidos.
- `PUBLIC_LIVE_ENABLED=false`: mantener bloqueado el LIVE público durante QA.
- `ENABLE_SIMULATION=true` y `ENABLE_SIMULATION_ENDPOINT=true`: habilitar únicamente en staging privado para pruebas.
- `DIAGNOSTICS_TOKEN`: token separado para `POST /api/diagnostics/groq`.
- `DEAD_AIR_INTERVAL_MS=45000`: pausa antes de una intervención.
- `DEAD_AIR_COOLDOWN_MS=120000`: enfriamiento mínimo entre intervenciones automáticas.

### Fase 3

- El TTS Android usa `onend`, `onerror` y watchdog proporcional a la longitud del texto.
- La voz automática prioriza es-CL, es-MX y es-ES, y luego cualquier voz española disponible.
- `frontend/expedientes.local.json` se precarga en memoria y se almacena mediante Service Worker para búsquedas sin backend.
- Estados independientes: conexión, generación y voz.
- Wake Lock se solicita tras interacción del usuario y se reintenta al volver a primer plano.
- El dead-air breaker solo interviene con TikTok conectado, navegador de audio disponible, cola vacía y cooldown cumplido.

### Pruebas staging obligatorias

1. `GET /health` devuelve 200; `GET /ready` refleja el bloqueo de LIVE si falta una condición.
2. Token incorrecto rechaza Socket.IO y las rutas de control.
3. `SIMULAR CHAT` con una pregunta sustancial genera una sola respuesta.
4. Mensajes repetidos de una misma cuenta pierden prioridad; no desplazan preguntas nuevas.
5. Dejar el chat sin actividad durante el intervalo configurado produce como máximo una intervención y respeta el cooldown.
6. Cortar la red activa MODO LOCAL y permite buscar Tunguska, Voynich o Nazca sin backend.
7. El watchdog libera HABLANDO aunque Android no dispare `onend` ni `onerror`.
8. Verificar salida de audio en el LIVE mediante una grabación/visor independiente. El TTS del navegador no demuestra por sí solo que el audio esté llegando a TikTok.

# ARCHIVO 33 — EXPEDIENTE C33 LIVE

Panel móvil vertical para operar respuestas de TikTok LIVE desde Android. Frontend estático y backend Node.js + Express + Socket.IO alojados en Render, Groq opcional y voz Web Speech del navegador.

## Arquitectura y despliegue\n\nConsulta también [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) y [docs/RENDER_OPERATIONS.md](docs/RENDER_OPERATIONS.md) para el mapa operativo y las reglas de despliegue.

**Backend Render:** `https://archivo-33-1.onrender.com`

Para habilitar Tor en Render, cambia el servicio backend a runtime **Docker**, Root Directory `backend` y Dockerfile `./Dockerfile`. Esa imagen instala y ejecuta el cliente Tor junto al backend Node. Mantén el puerto asignado por Render. El despliegue debe verificarse con `/api/tor/status`; si la red de salida de Render bloquea el bootstrap de Tor, el endpoint informará que no está disponible.

- Repository: `caggrometal-svg/ARCHIVO-33`
- Branch: `main`
- Root Directory: `backend`
- Build: `npm install`
- Start: `npm start`
- Liveness: `/health`
- Readiness: `/ready` (requires Centinela PostgreSQL persistence)

Variables en Render:
- `GROQ_API_KEY`: clave privada opcional; sin ella se usan expedientes locales.
- `TIKTOK_USERNAME`: usuario sin @. `ENABLE_TIKTOK_LIVE=false` mantiene LIVE desactivado.
- `FRONTEND_ORIGINS`: dominios públicos permitidos del frontend.
- `TOR_SOCKS_URL`: proxy SOCKS de Tor; en la imagen Docker se configura como `socks5h://127.0.0.1:9050`.
- `PORT`: Render lo asigna automáticamente.

**Frontend Render Static Site:**
- Production URL: `https://archivo-33-frontend.onrender.com`
- C33 preview URL: `https://archivo-33-preview.onrender.com` (staging; may remain suspended outside validation)
- Repository: `caggrometal-svg/ARCHIVO-33`
- Production branch: `main`
- Root Directory: `frontend`
- Build Command: `echo 'ARCHIVO 33 static frontend: no build required'`
- Publish Directory: `.`
- Backend selection: `frontend/app.js` uses the primary API in production and the isolated Tor staging API on the Render preview hostname.

Keep API keys and control tokens out of the frontend. 

## Funciones

- Modo Control y Modo LIVE vertical 9:16. Toca el encabezado EXPEDIENTE C33 para alternar.
- LIVE muestra estado, reloj de Santiago, avatar SVG reactivo y subtítulos.
- Activar audio solicita Wake Lock de pantalla cuando el navegador lo soporta. Android puede liberar el bloqueo si el navegador pasa a segundo plano o el sistema lo restringe.
- Voz: prioriza español de Chile si está instalado; si no, usa otra voz española o la predeterminada del dispositivo.
- Eventos Socket.IO: `simulate_event`, `incoming_event`, `play_response`, `audio_finished`, `queue_update`, `connection_status`, `filtered_event`, `queue_rejected`, `system_message`.
- Cola pendiente: gift > chat > follow. Una locución ya iniciada no se interrumpe.
- Quince expedientes locales, ranking por relevancia para evitar coincidencias débiles, memoria corta en RAM, filtros anti-repetición y contingencia local.
- Las preguntas sustantivas consultan DuckDuckGo HTML, Mojeek, Bing RSS, Google News RSS, Wikipedia ES/EN, Wikidata y GDELT (para actualidad) en paralelo; Brave y Tavily son opcionales y requieren sus propias claves. El timeout global es de 9 segundos y se devuelven hasta 12 resultados deduplicados. Las respuestas incluyen hasta seis referencias con título, extracto, proveedor, identificador de proveedor y URL; el panel las muestra como enlaces y el endpoint `/api/responder` devuelve `sources` y `research`. Groq recibe esos resultados como contexto, pero un fragmento de buscador no equivale por sí solo a verificación independiente.
- Navegación Tor aislada para direcciones onion v3; permanece desactivada en producción hasta que un servicio Tor dedicado esté configurado y validado: `GET /api/tor/status` y `POST /api/tor/fetch` con `{ "url": "http://<56-caracteres>.onion/" }`. Se bloquean hosts públicos, puertos no estándar, redirecciones fuera de `.onion`, tipos binarios y respuestas mayores de 512 KB.
- Groq recibe fecha y hora formateadas con zona America/Santiago. Las respuestas se limitan y sanitizan para voz.

## Centinela33 — supervisión y recuperación operativa

Centinela supervisa el backend ARCHIVO 33, los backends primario/secundario configurados en `CENTINELA_TARGETS`, la persistencia PostgreSQL, búsqueda multiproveedor, Tor, Groq, TikTok LIVE, Socket.IO y la cola de respuestas. Ejecuta un ciclo local cada 60 segundos; Tor y Groq se comprueban cada cinco minutos, la búsqueda pública cada quince minutos y los backends externos cada 5 minutos mientras el panel/operador está activo, o cada 60 minutos en modo inactivo. El panel se actualiza cada 60 segundos solo cuando la pestaña está visible. Los servicios externos se reintentan y escalan a incidente después de tres fallos; no se reinician remotamente.

### Persistencia
- Producción usa la base PostgreSQL `archivo33_prod`; staging conserva la base `archivo33`. Ambas pertenecen al proyecto Neon gratuito y mantienen sus eventos separados. Configura `CENTINELA_DATABASE_URL` con la conexión privada correspondiente.
- La tabla `centinela_events` se crea automáticamente con índices por fecha y componente.
- Los eventos no contienen texto de consultas, nombres de usuario, URLs ni credenciales.
- Se conservan 30 días y se depuran diariamente.
- La base de datos de observabilidad debe estar dedicada exclusivamente a ARCHIVO 33.

### Recuperación automática segura
- PostgreSQL: reconexión controlada cuando falla el ping.
- Búsqueda: cooldown de 60 segundos después de tres fallos consecutivos; los proveedores restantes siguen trabajando.
- Groq: prueba de autenticación no facturable con `GET /models`; ante fallo, Directo33 mantiene su fallback local.
- Tor: validación periódica y reintento en la siguiente ventana si no responde.
- TikTok: conserva la reconexión exponencial existente cuando LIVE está autorizado.
- Cola: registra duración, acumulación y errores; no descarta ni reinicia eventos arbitrariamente.

Centinela no modifica código, secretos, ramas Git ni producción por su cuenta. Las correcciones automáticas se limitan a reconectar, reintentar y aislar temporalmente proveedores fallidos. Las acciones de mayor impacto requieren intervención del operador.

### Panel y API
- Panel móvil: `/centinela` (autorefresco cada 30 segundos).
- Estado: `GET /api/centinela/status`.
- Disponibilidad de proveedores (solo indicadores booleanos): `GET /api/health/providers`.
- Historial: `GET /api/centinela/events?limit=60`.
- Prueba de entrega de alertas: `POST /api/centinela/alerts/test`.
- Preparar diagnóstico para ChatGPT: `GET /api/centinela/assistant/brief`.
- Generar enlace temporal de solo lectura (15 min) desde el panel para compartir el diagnóstico en la conversación ChatGPT actual: `POST /api/centinela/assistant/share`.
- Registrar análisis devuelto por ChatGPT: `POST /api/centinela/assistant/advice`.
- Todos los endpoints de operación requieren `Authorization: Bearer <CONTROL_TOKEN>`.

### Alertas y asistencia ChatGPT
Configura opcionalmente `CENTINELA_ALERT_WEBHOOK_URL` (HTTPS) y `CENTINELA_ALERT_SECRET` (mínimo 32 caracteres) para enviar avisos firmados HMAC y deduplicados a un receptor externo. El dashboard también muestra los incidentes persistidos.

El panel de operador está en `https://archivo-33-1.onrender.com/centinela` y requiere `CONTROL_TOKEN`. Las preguntas manuales del panel se envían al endpoint `POST /api/responder`, no a una simulación. El contrato para una GPT Action está en `docs/centinela-chatgpt-action.yaml`; instrucciones en `docs/centinela-chatgpt-bridge.md`. La GPT Action permite consultar el estado y devolver recomendaciones autenticadas. Para esta conversación ChatGPT, el panel genera un enlace temporal de 15 minutos que el operador pega aquí cuando necesita asistencia. No existe escucha o envío espontáneo a la conversación actual.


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
node scripts/live-search-smoke.js
```

## Salir al aire desde Android

1. Abre https://archivo-33-frontend.onrender.com en Chrome Android, en vertical.
2. En Modo Control, toca ACTIVAR AUDIO y luego PROBAR AUDIO. Acepta el audio y verifica el volumen multimedia.
3. Selecciona una voz española instalada. Se prefiere es-CL si Android la ofrece; no se bloquea la reproducción si no existe.
4. Espera a que el estado indique backend conectado. Render Free puede tardar en despertar tras inactividad.
5. Mantén `ENABLE_TIKTOK_LIVE=false` por defecto. Solo una prueba autorizada puede establecerlo en `true` junto con `TIKTOK_USERNAME`; después verifica conexión en logs.
6. Prueba regalos, chat y follow con simulación. Verifica la prioridad de eventos pendientes.
7. Toca el encabezado EXPEDIENTE C33 para entrar en Modo LIVE.
8. En TikTok, inicia el LIVE y comparte pantalla del teléfono. Mantén ARCHIVO C33 en primer plano; evita bloquear el teléfono.
9. Para volver a controles, toca el encabezado otra vez.

## Límites y validación en vivo

`GET /health` conserva HTTP 200 y `{"status":"ok"}`. El smoke test `backend/scripts/live-search-smoke.js` consulta proveedores públicos reales desde GitHub Actions; eso no demuestra conectividad desde Render. Las pruebas automatizadas tampoco demuestran bootstrap de Tor en Render, disponibilidad de Groq, recepción real de eventos TikTok, compatibilidad TTS de cada Android ni publicación del frontend. La voz sale del navegador del teléfono, no del servidor ni de la cámara. La investigación Wikipedia aporta contexto de enciclopedia, no verificación periodística independiente.

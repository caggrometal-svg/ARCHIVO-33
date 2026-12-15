# ARCHIVO 33 — EXPEDIENTE C33 LIVE

Panel móvil vertical para operar respuestas de TikTok LIVE desde Android. Frontend estático en Vercel, backend Node.js + Express + Socket.IO en Render, Groq opcional y voz Web Speech del navegador.

## Arquitectura y despliegue

**Backend Render:** `https://archivo-33-1.onrender.com`

Para habilitar Tor en Render, cambia el servicio backend a runtime **Docker**, Root Directory `backend` y Dockerfile `./Dockerfile`. Esa imagen instala y ejecuta el cliente Tor junto al backend Node. Mantén el puerto asignado por Render. El despliegue debe verificarse con `/api/tor/status`; si la red de salida de Render bloquea el bootstrap de Tor, el endpoint informará que no está disponible.

- Repository: `caggrometal-svg/ARCHIVO-33`
- Branch: `main`
- Root Directory: `backend`
- Build: `npm install`
- Start: `npm start`
- Health Check: `/health`

Variables en Render:
- `GROQ_API_KEY`: clave privada opcional; sin ella se usan expedientes locales.
- `TIKTOK_USERNAME`: usuario sin @; vacío mantiene simulación.
- `FRONTEND_ORIGINS`: dominios públicos permitidos del frontend.
- `TOR_SOCKS_URL`: proxy SOCKS de Tor; en la imagen Docker se configura como `socks5h://127.0.0.1:9050`.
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
- Cola pendiente: gift > chat > follow. Una locución ya iniciada no se interrumpe.
- Quince expedientes locales, memoria corta en RAM, filtros anti-repetición y contingencia local.
- Las preguntas sustantivas consultan DuckDuckGo HTML, Bing RSS, Google News RSS y Wikipedia ES/EN en paralelo, con timeout global de 9 segundos y hasta 12 resultados deduplicados. Las respuestas incluyen hasta seis referencias con título, extracto, proveedor y URL; el panel las muestra como enlaces y el endpoint `/api/responder` las devuelve en `sources`. Groq recibe esos resultados como contexto, pero un fragmento de buscador no equivale por sí solo a verificación independiente.
- Navegación Tor aislada para direcciones onion v3: `GET /api/tor/status` y `POST /api/tor/fetch` con `{ "url": "http://<56-caracteres>.onion/" }`. Se bloquean hosts públicos, puertos no estándar, redirecciones fuera de `.onion`, tipos binarios y respuestas mayores de 512 KB.
- Groq recibe fecha y hora formateadas con zona America/Santiago. Las respuestas se limitan y sanitizan para voz.

## Centinela33 — supervisión interna

Directo33 envía cada resultado al módulo `backend/centinela.js`. Centinela registra contadores de solicitudes, duración, presencia/ausencia de fuentes, proveedores que efectivamente entregaron resultados, estado Tor e incidentes recientes acotados. No conserva el texto de las consultas, nombres de usuario, URLs ni credenciales.

El estado se consulta en `GET /api/centinela/status` con `Authorization: Bearer <CONTROL_TOKEN>`. Sin un token de control válido, el endpoint responde HTTP 403. Los proveedores que no aparecen en el registro no se declaran caídos: solo se cuentan resultados observados. La telemetría es en memoria y se reinicia al reiniciar el proceso; no es todavía un monitor persistente ni un panel de alertas externo.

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

`GET /health` conserva HTTP 200 y `{"status":"ok"}`. El smoke test `backend/scripts/live-search-smoke.js` consulta proveedores públicos reales desde GitHub Actions; eso no demuestra conectividad desde Render. Las pruebas automatizadas tampoco demuestran bootstrap de Tor en Render, disponibilidad de Groq, recepción real de eventos TikTok, compatibilidad TTS de cada Android ni publicación de Vercel. La voz sale del navegador del teléfono, no del servidor ni de la cámara. La investigación Wikipedia aporta contexto de enciclopedia, no verificación periodística independiente.

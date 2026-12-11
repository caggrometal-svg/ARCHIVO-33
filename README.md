# ARCHIVO 33

Panel web móvil para TikTok LIVE. Recibe chat, regalos y seguidores; filtra ruido, ordena eventos y reproduce respuestas en español desde el navegador Android. Incluye 15 expedientes locales y contingencia sin conexión.

## Arquitectura

- **Backend:** Node.js 20 o superior, Express y Socket.IO.
- **Despliegue backend:** Render, servicio ARCHIVO-33-1.
- **Frontend:** archivos estáticos de frontend/, desplegables en Vercel.
- **IA:** Groq solo para mensajes de chat válidos. Gifts, follows y contingencia usan respuestas locales.
- **Audio:** SpeechSynthesis del navegador conectado al panel. No se reproduce desde una cámara Yoosee.

## Render: backend

Servicio esperado: https://archivo-33-1.onrender.com

Configuración del Web Service:

| Campo | Valor |
|---|---|
| Repository | caggrometal-svg/ARCHIVO-33 |
| Branch | main |
| Root Directory | backend |
| Runtime | Node |
| Build Command | npm install |
| Start Command | npm start |
| Health Check Path | /health |

Variables de entorno:

| Variable | Requerida | Uso |
|---|---|---|
| PORT | No | Render la asigna automáticamente. |
| GROQ_API_KEY | No | Clave privada de Groq. Vacía: respuestas locales. |
| TIKTOK_USERNAME | No | Usuario sin @. Vacío: modo simulación. |
| FRONTEND_ORIGINS | No | Dominios frontend separados por coma. Vacío permite cualquier origen. |

No guardes la clave Groq en Vercel ni en archivos del frontend. Tras desplegar, comprueba manualmente:

- GET /health debe devolver HTTP 200 y {"status":"ok"}.
- GET / informa el estado general y el modo TikTok.
- Render Free puede suspender el servicio por inactividad; la primera conexión puede tardar en despertar.

## Vercel: frontend

Proyecto conectado: **archivo-33**. Repositorio: `caggrometal-svg/ARCHIVO-33`, rama `main`.

- URL pública asignada: https://archivo-33-iac33.vercel.app
- Root Directory: `frontend`.
- Framework Preset: Other (sitio estático).
- Build Command: vacío; Output Directory: `.`.
- No requiere variables de entorno en Vercel: el backend predeterminado está definido en `frontend/index.html` como `https://archivo-33-1.onrender.com`.
- Si necesitas cambiarlo, define `window.ARCHIVO33_BACKEND_URL` antes de cargar `app.js` o modifica la meta `archivo33-backend-url` en `index.html`.
- Si `FRONTEND_ORIGINS` está restringida en Render, agrega `https://archivo-33-iac33.vercel.app` a esa variable y redepliega el backend.

El cliente Socket.IO se carga desde el CDN oficial. Si ese script no está disponible, el panel conserva el modo local y los expedientes descargados en el frontend.

## Cola, audio y resiliencia

- Prioridad de eventos pendientes: **gift → chat → follow**. Una locución que ya comenzó no se interrumpe; los regalos adelantan los eventos aún pendientes.
- El backend envía la respuesta solo al navegador operador conectado. audio_finished se acepta únicamente desde ese mismo socket.
- El navegador confirma al terminar o fallar la locución. Si no llega confirmación, el backend libera la cola tras 18 segundos.
- Si el navegador se desconecta, la espera de audio se libera y el backend continúa.
- TikTok realiza una conexión inicial y, ante caída/error, reintenta con espera progresiva de 15 segundos hasta un máximo de 5 minutos. Sin TIKTOK_USERNAME, queda en simulación sin reintentos.
- Groq usa un timeout de 12 segundos y no reintenta internamente. Al detectar cuota agotada, pausa nuevas llamadas durante 60 segundos y usa respaldo local.
- La memoria conserva hasta 12 interacciones en RAM; el contexto enviado a Groq utiliza las últimas cinco. Se borra al reiniciar el proceso.
- El filtro anti-spam elimina mensajes vacíos, repeticiones, promociones, duplicados por usuario durante 90 segundos y ráfagas superiores a cinco mensajes en 12 segundos. No bloquea saludos o respuestas breves como hola, sí, no u ok.

## Pruebas automatizadas

Desde el directorio backend/:

~~~bash
npm install
npm test
node --check server.js
node --check aiEngine.js
node --check queueManager.js
~~~

Las pruebas cubren prioridad pendiente, autorización de confirmación de audio, saneamiento de voz y expedientes locales. No sustituyen una prueba real de Render, Android o TikTok LIVE.

## Validación en Android

1. Abre https://archivo-33-iac33.vercel.app en Chrome Android en orientación vertical.
2. Toca **ACTIVAR AUDIO** y concede sonido al navegador; esta acción táctil desbloquea SpeechSynthesis.
3. En **VOZ CHILENA**, el panel exige una voz `es-CL`. Si no aparece, instala/descarga Español (Chile) en los ajustes de texto a voz de Android; no se sustituye silenciosamente por una voz española neutra. Pulsa **PROBAR AUDIO**.
4. Comprueba el indicador del backend. En Render Free, espera a que el servicio despierte si estaba suspendido.
5. Pulsa **SIMULAR GIFT**, **SIMULAR CHAT** y **SIMULAR FOLLOW**. Si llegan juntos, el orden de los pendientes debe ser gift, chat y follow; una frase ya iniciada no se interrumpe.
6. Prueba **ENVIAR PREGUNTA** y **LEER EXPEDIENTE LOCAL**. Las respuestas pasan por saneamiento de texto antes de llegar al TTS.
5. Repite un mensaje y envía spam de prueba. Los rechazados deben figurar como filtrados y no llamar a Groq.
6. Activa **MODO LOCAL**, apaga la conexión del teléfono y prueba los tres botones y **LEER EXPEDIENTE LOCAL**.
7. Recupera Internet, espera la reconexión del socket y vuelve a modo online.

## Validación en TikTok LIVE

1. Configura TIKTOK_USERNAME en Render sin @ y confirma que el usuario puede iniciar un LIVE.
2. Reinicia o despliega el backend. Comprueba que el estado pasa a conectado; si no hay LIVE, debe permanecer operativo en simulación y reintentar con espera progresiva.
3. Durante un LIVE de prueba, envía chat, realiza un follow y un gift real.
4. Comprueba que los tres tipos llegan, que gifts adelantan eventos pendientes y que una locución activa termina antes de la siguiente.
5. Revisa logs de Render: errores del conector no deben tumbar Express ni producir un ciclo de reintentos rápido.

## Límites conocidos

- La voz se reproduce en el navegador Android conectado, no en el dispositivo TikTok ni en una cámara.
- La memoria, los filtros y la cola no son persistentes.
- La prioridad no corta una frase que ya está sonando.
- La simulación valida la tubería interna, no acredita que TikTok esté entregando eventos reales.

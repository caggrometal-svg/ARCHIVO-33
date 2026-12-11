# ARCHIVO 33

Panel de respuestas habladas para TikTok LIVE. Incluye cola priorizada, motor de respuestas Groq opcional, modo simulación y voz del navegador.

## Estructura

- `backend/`: API Express, Socket.IO, conexión opcional a TikTok y motor IA.
- `frontend/`: interfaz vertical adaptable a Android y escritorio.

## Requisitos

- Node.js 20 o superior.
- Una clave Groq para respuestas generadas por IA (opcional).
- Un usuario de TikTok con LIVE público para intentar conectar el conector (opcional).

## Ejecución local

1. Entra a `backend`.
2. Ejecuta `npm install`.
3. Copia `.env.example` como `.env` y completa las variables necesarias.
4. Ejecuta `npm start`.
5. Sirve la carpeta `frontend` con un servidor estático. Para desarrollo, puedes usar cualquier servidor estático local.
6. Si el frontend está en otro origen, añade ese origen a `FRONTEND_ORIGINS`.

La API responde en `GET /health`. Si no se configura `TIKTOK_USERNAME`, el backend permanece en modo simulación.

## Render (backend)

- Root Directory: `backend`
- Build Command: `npm install`
- Start Command: `node server.js`
- Variables: `GROQ_API_KEY`, `TIKTOK_USERNAME`, `FRONTEND_ORIGINS` y `PORT` (Render asigna PORT automáticamente).

Configura `FRONTEND_ORIGINS` con el dominio exacto del frontend, si deseas restringir CORS. No publiques claves en el repositorio.

## Vercel (frontend)

- Importa este repositorio.
- Root Directory: `frontend`
- Framework Preset: Other
- Build Command: dejar vacío
- Output Directory: `.`

En `frontend/index.html`, establece el valor de la meta `backend-url` con la URL pública del backend, o define `window.ARCHIVO33_BACKEND_URL` antes de cargar `app.js`. Si no se configura, se usa el mismo origen.

## Android

Abre la URL del frontend en Chrome Android. Toca **ACTIVAR AUDIO** para desbloquear la voz del navegador. Elige Simular Gift, Chat o Follow para probar. La tecla H (en teclado físico) alterna el panel de inicio de audio.

La voz se reproduce en el dispositivo que abre la web; esta versión no envía audio a la cámara Yoosee.

## Seguridad y límites

- No subas el archivo `.env` ni claves privadas.
- El conector de TikTok puede cambiar o ser limitado por TikTok; si falla, la aplicación mantiene el modo simulación.
- La etiqueta de estado refleja el último estado recibido del backend, no garantiza que TikTok permita recibir eventos.
- La síntesis de voz usa SpeechSynthesis del navegador y depende de las voces instaladas en Android.

# ARCHIVO 33

Panel web para TikTok LIVE: recibe eventos, los ordena por prioridad y genera respuestas breves para leer en voz alta. Incluye simulación táctil para probar desde Android.

## Backend desplegado

- URL: https://archivo-33-1.onrender.com
- Health: https://archivo-33-1.onrender.com/health
- Respuesta esperada: HTTP 200 y `{"status":"ok"}`.
- Si TikTok LIVE no está activo o el conector falla, el backend mantiene HTTP, Socket.IO y el modo simulación.
- Si Groq falla o alcanza su cuota, se utiliza una respuesta local de respaldo.

## Vercel + Android en 5 pasos

1. **Importar el repositorio.** Entra en [Vercel](https://vercel.com/), importa `caggrometal-svg/ARCHIVO-33` y selecciona la rama `main`.
2. **Configurar el frontend.** Define Root Directory `frontend`, Framework Preset `Other`, Build Command vacío y Output Directory `.`. La URL por defecto ya es `https://archivo-33-1.onrender.com`. Se puede sobrescribir con la meta `archivo33-backend-url` o `window.ARCHIVO33_BACKEND_URL`; en localhost se utiliza `http://localhost:3000`.
3. **Desplegar y abrir en Android.** Pulsa Deploy y abre el dominio Vercel en Chrome Android. El indicador superior muestra `CONECTANDO`, `CONECTADO` o `DESCONECTADO`. Si Render tiene CORS restringido, agrega el origen Vercel exacto a `FRONTEND_ORIGINS`.
4. **Desbloquear y elegir voz.** Toca `ACTIVAR AUDIO` en la pantalla inicial o el botón permanente `ACTIVAR / DESBLOQUEAR AUDIO`. Elige una voz `es-*` disponible en `VOZ EN ESPAÑOL` y toca `PROBAR AUDIO`.
5. **Probar los eventos.** Toca `SIMULAR GIFT`, `SIMULAR CHAT` y `SIMULAR FOLLOW`. Cada botón envía el evento al backend; la respuesta aparece en la consola y se reproduce por voz si el audio está desbloqueado.

## Variables opcionales del backend

| Variable | Uso |
|---|---|
| `PORT` | Puerto HTTP asignado por Render. |
| `GROQ_API_KEY` | Clave privada de Groq; nunca debe ir en el frontend. |
| `TIKTOK_USERNAME` | Usuario del LIVE sin `@`. Vacío activa simulación. |
| `FRONTEND_ORIGINS` | Orígenes Vercel permitidos, separados por coma. Vacío permite cualquier origen. |

La voz se reproduce en el navegador Android, no en la cámara Yoosee. La conexión TikTok depende de un conector de terceros y de que exista una transmisión LIVE activa.

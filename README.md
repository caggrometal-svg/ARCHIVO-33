# ARCHIVO 33

Panel web para TikTok LIVE: recibe eventos, los ordena por prioridad y genera respuestas breves para leer en voz alta. Incluye simulación táctil y modo local para Android.

## Backend desplegado

- URL: https://archivo-33-1.onrender.com
- Health: https://archivo-33-1.onrender.com/health
- Respuesta esperada: HTTP 200 y `{"status":"ok"}`.
- Si TikTok LIVE no está activo o el conector falla, el backend conserva HTTP, Socket.IO y modo simulación.
- Si Groq falla o alcanza cuota, se utiliza una respuesta local.

## Mejoras de esta versión

- **Anti-spam:** se descartan chats vacíos, repetidos, promocionales, cadenas de caracteres y ráfagas de más de cinco mensajes por usuario en doce segundos. El filtro es temporal y solo vive en memoria.
- **Ahorro Groq:** gifts y follows reciben uno de los 15 expedientes locales; no llaman al LLM. Groq se reserva para mensajes reales de chat.
- **Prioridad:** gift → chat → follow. La cola espera `audio_finished` antes de emitir la siguiente respuesta; tiene un timeout de seguridad si el navegador no confirma.
- **Memoria corta:** el motor conserva hasta doce interacciones recientes en memoria para dar contexto y evitar repetir el mismo expediente o respaldo consecutivamente. Se pierde al reiniciar el backend.
- **Contingencia Android:** si el socket cae, el estado indica DESCONECTADO y los botones pueden responder con expedientes locales. El modo local no necesita Render ni consume cuota de Groq.
- **Diseño OLED vertical:** fondo negro `#000000`, verde `#00FF41`, rojo `#FF003C`, controles táctiles y márgenes seguros para pantalla móvil.

## Vercel + Android

1. **Importar el repositorio.** Entra en [Vercel](https://vercel.com/), importa `caggrometal-svg/ARCHIVO-33` y selecciona `main`.
2. **Configurar frontend.** Root Directory: `frontend`; Framework Preset: `Other`; Build Command vacío; Output Directory: `.`. El backend predeterminado es `https://archivo-33-1.onrender.com`. Puede sobrescribirse mediante la meta `archivo33-backend-url` o `window.ARCHIVO33_BACKEND_URL`.
3. **Abrir en Android.** En Chrome abre el dominio Vercel, toca ACTIVAR AUDIO y selecciona una voz `es-*`. El indicador superior muestra CONECTANDO, CONECTADO o DESCONECTADO.
4. **Probar cola y filtro.** Con el socket conectado, pulsa SIMULAR FOLLOW, SIMULAR CHAT y SIMULAR GIFT. Para probar prioridad, pulsa los tres rápidamente: la cola debe procesar gift, chat y follow, y esperar a que termine cada lectura. Envía dos veces el mismo mensaje o varios mensajes vacíos/repetitivos: deben aparecer como CHAT FILTRADO y no generar respuesta LLM.
5. **Probar contingencia.** Desactiva temporalmente la conexión del teléfono o espera a que aparezca DESCONECTADO. Pulsa ACTIVAR MODO LOCAL y luego LEER EXPEDIENTE LOCAL o SIMULAR CHAT/GIFT/FOLLOW. La voz y los expedientes deben seguir funcionando sin conexión; al recuperar Internet, vuelve a modo online.

## Variables opcionales del backend

| Variable | Uso |
|---|---|
| `PORT` | Puerto HTTP asignado por Render. |
| `GROQ_API_KEY` | Clave privada de Groq; nunca debe ir en el frontend. |
| `TIKTOK_USERNAME` | Usuario del LIVE sin `@`. Vacío activa simulación. |
| `FRONTEND_ORIGINS` | Orígenes Vercel permitidos, separados por coma. Vacío permite cualquier origen. |

La voz se reproduce en el navegador Android, no en la cámara Yoosee. La memoria del motor y los filtros son volátiles y se reinician al reiniciar el backend.

# ARCHIVO 33

Panel web para TikTok LIVE: recibe eventos, los ordena por prioridad y genera respuestas breves para leer en voz alta. Incluye modo de simulación para probar el flujo antes de conectar una transmisión real.

## Arquitectura

- `backend/`: Express, Socket.IO, cola de eventos, conexión opcional a TikTok y respuestas mediante Groq.
- `frontend/`: interfaz vertical adaptable a Android, consola de eventos y voz del navegador.
- `GET /health`: comprobación de disponibilidad para Render.
- `POST /simulate` y el evento Socket.IO `simulate_event`: pruebas de gift, chat y follow.

La voz se reproduce en el navegador/dispositivo que abre la web. Esta versión no transmite audio a una cámara Yoosee.

## 1. Obtener una API key gratuita de Groq

1. Abre [Groq Console](https://console.groq.com/).
2. Crea una cuenta o inicia sesión.
3. En la sección API Keys, crea una clave nueva.
4. Cópiala y guárdala en un gestor seguro. No la pegues en el código ni la subas a GitHub.
5. El uso gratuito está sujeto a límites y disponibilidad de Groq. Si falta la clave, se agota la cuota o Groq responde con un error, ARCHIVO 33 usa respuestas locales de respaldo.

## 2. Desplegar el backend en Render

1. Abre [Render](https://render.com/) e inicia sesión.
2. Crea un servicio **Web Service** y conecta el repositorio `caggrometal-svg/ARCHIVO-33`.
3. Selecciona la rama `main`.
4. Configura:
   - **Root Directory:** `backend`
   - **Runtime:** Node
   - **Build Command:** `npm install`
   - **Start Command:** `node server.js`
5. En Environment Variables agrega:
   - `GROQ_API_KEY`: la clave creada en Groq Console. Puede dejarse vacía para probar el fallback.
   - `TIKTOK_USERNAME`: usuario público que transmite LIVE, sin `@`. Déjalo vacío durante las primeras pruebas.
   - `FRONTEND_ORIGINS`: déjalo vacío durante la primera prueba. Después agrega el origen exacto de Vercel, por ejemplo `https://tu-proyecto.vercel.app`.
   - `PORT`: no hace falta definirlo; Render asigna el puerto automáticamente.
6. Despliega el servicio y copia la URL pública que Render te entregue. No inventes ni reutilices una URL de ejemplo.
7. Abre `https://TU-DOMINIO-RENDER/health`, reemplazando el dominio por el real. La respuesta esperada es HTTP 200 y `{"status":"ok"}`.

Si `TIKTOK_USERNAME` está vacío, el backend permanece en modo simulación. Si TikTok no permite conectar o el conector se desconecta, el proceso HTTP y Socket.IO siguen activos y la simulación continúa disponible.

## 3. Configurar y desplegar el frontend en Vercel

1. Abre [Vercel](https://vercel.com/) e importa el mismo repositorio.
2. Selecciona la rama `main`.
3. Configura:
   - **Root Directory:** `frontend`
   - **Framework Preset:** Other
   - **Build Command:** vacío / Override desactivado
   - **Output Directory:** `.`
4. Antes de desplegar, edita `frontend/index.html` en GitHub y coloca la URL real de Render en el único ajuste de conexión:

   `<meta name="archivo33-backend-url" content="https://TU-DOMINIO-RENDER">`

   Sustituye el ejemplo por el dominio exacto que Render te entregó. No agregues una barra final.
5. Haz commit del cambio y espera el despliegue de Vercel.
6. Vuelve a Render y actualiza `FRONTEND_ORIGINS` con el dominio exacto de Vercel, por ejemplo `https://tu-proyecto.vercel.app`. Guarda y vuelve a desplegar si Render lo solicita.

El frontend usa esa meta como única configuración. Si queda vacía, en producción intenta el mismo origen; en localhost usa `http://localhost:3000`. Si la URL configurada coincide con el origen actual, también utiliza el origen actual.

## 4. Probar desde Android

1. Abre la URL real de Vercel en Chrome Android.
2. Comprueba el indicador superior:
   - **CONECTANDO:** intentando abrir Socket.IO.
   - **CONECTADO:** el navegador alcanzó el backend.
   - **DESCONECTADO / SIMULACIÓN:** no hay conexión activa con el backend; revisa la URL y CORS.
   El renglón de estado también indica si TikTok LIVE está conectado o permanece en simulación.
3. Pulsa **ACTIVAR AUDIO** una vez. Esto desbloquea SpeechSynthesis mediante un gesto táctil.
4. El sistema prioriza voces `es-CL`, `es-MX` y `es-ES`; si no existen, usa la primera voz española disponible en Android. La disponibilidad depende de las voces instaladas en el dispositivo.
5. Prueba **SIMULAR GIFT**, escribe una pregunta y pulsa **ENVIAR PREGUNTA**, y luego prueba **SIMULAR FOLLOW**.
6. Pulsa **PROBAR AUDIO** para comprobar la voz sin enviar un evento.

También puedes comprobar la API con una petición POST a `/simulate` y un cuerpo JSON como:

```json
{ "type": "chat", "text": "¿Qué sabemos de los UAP?" }
```

Los tipos aceptados son `gift`, `chat` y `follow`. El endpoint responde `202` cuando el evento entra en la cola.

## 5. Validar con un TikTok LIVE real

1. Primero confirma que la simulación funciona de extremo a extremo.
2. En Render, define `TIKTOK_USERNAME` con el usuario exacto del canal que está transmitiendo LIVE, sin `@`.
3. Guarda la variable y reinicia/re despliega el servicio.
4. Abre los logs de Render y verifica si el conector informa conexión. TikTok puede limitar conexiones, cambiar protocolos o rechazar cuentas que no estén transmitiendo.
5. Con el LIVE activo, prueba un comentario, un regalo y un nuevo seguidor. La recepción de eventos depende del conector y de las restricciones vigentes de TikTok; no se garantiza por el mero despliegue.

## Variables de entorno del backend

| Variable | Uso | Obligatoria |
|---|---|---|
| `PORT` | Puerto HTTP; lo asigna Render | No |
| `GROQ_API_KEY` | API key para respuestas IA | No |
| `TIKTOK_USERNAME` | Usuario del LIVE sin @ | No |
| `FRONTEND_ORIGINS` | Orígenes CORS separados por coma | No |

## Seguridad y límites

- Nunca subas `.env`, API keys ni secretos a GitHub.
- No publiques la clave Groq en el frontend: solo debe existir como variable de entorno del backend en Render.
- La cuota gratuita de Groq puede cambiar y tiene límites. El fallback local mantiene el flujo de respuesta si Groq falla.
- La voz se reproduce localmente en Chrome/Android; el dispositivo debe permanecer con la página abierta y el audio habilitado.
- La conexión TikTok depende de un servicio de terceros no oficial. Si falla, el backend conserva los endpoints de salud y simulación.

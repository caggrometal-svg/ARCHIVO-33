# ARCHIVO 33 — Directo33

Directo33 es la interfaz móvil de ARCHIVO 33 para presentar preguntas y respuestas durante una transmisión. El frontend se sirve desde Render y se comunica con el backend principal mediante HTTP y Socket.IO. La reproducción de voz ocurre en el navegador Android mediante Web Speech.

## Despliegue vigente

- Repositorio: `caggrometal-svg/ARCHIVO-33`
- Rama de producción: `main`
- Frontend Render: https://archivo-33-frontend.onrender.com
- Backend principal Render: https://archivo-33-1.onrender.com
- Endpoint de preguntas: `POST /api/responder`
- Canal de eventos: Socket.IO conectado al backend principal.

Los cambios de esta documentación no modifican servicios, variables, comandos ni configuración de Render. Los mapas históricos de servicios, ramas y despliegues que aparecían en versiones anteriores de este documento quedan obsoletos y no deben usarse como instrucciones operativas.

## Flujo de una consulta

1. El operador o la audiencia introduce una pregunta en la interfaz.
2. El frontend envía `{ "query": "..." }` a `POST /api/responder`.
3. El backend procesa la consulta con el motor de respuestas, Groq cuando está configurado y los expedientes locales como contexto o contingencia.
4. El frontend presenta la respuesta y las fuentes disponibles.
5. Si el audio está habilitado, el navegador Android reproduce la respuesta mediante Web Speech.

El frontend también mantiene una conexión Socket.IO para recibir el estado del backend y los eventos de la transmisión. Los controles de simulación permiten emitir eventos de prueba; no sustituyen una prueba real con espectadores de TikTok.

## Capacidades del frontend

- Interfaz móvil vertical con imagen del androide, pregunta y respuesta en globos separados.
- Campo de consulta conectado al endpoint `/api/responder`.
- Estado de conexión y consola de eventos Socket.IO.
- Presentación de fuentes cuando el backend las devuelve.
- Voz en español mediante Web Speech del navegador.
- Modo de contingencia con expedientes locales.

La imagen del androide, su presentación a pantalla completa y los estilos visuales se mantienen como recursos del frontend.

## Backend y respuestas

El backend principal se ejecuta en Render. La configuración de Groq se administra en el entorno del backend; las claves no deben incluirse en el frontend ni en el repositorio. Si Groq no está disponible o no está configurado, el comportamiento de contingencia depende del motor y de los expedientes locales existentes.

El contrato público de consulta usado por Directo33 es:

```http
POST /api/responder
Content-Type: application/json
```

```json
{ "query": "Pregunta del usuario" }
```

La respuesta puede incluir el texto de respuesta, fuentes y metadatos de investigación. El frontend no debe asumir que una búsqueda externa o una conexión TikTok real está disponible solo porque el backend responda.

## Pruebas locales

Desde el directorio `backend/`:

```sh
npm install
npm test
node --check ../frontend/app.js
```

Estas pruebas verifican código y comportamiento automatizado. No prueban por sí solas la recepción real de eventos TikTok, la disponibilidad de Groq en Render, la reproducción de voz en un dispositivo Android ni el flujo completo con espectadores.

## Operación desde Android

1. Abre https://archivo-33-frontend.onrender.com en Chrome para Android.
2. Habilita el audio desde la interfaz y verifica la voz disponible.
3. Comprueba que el backend indique conexión.
4. Realiza una consulta de prueba y verifica la respuesta.
5. Para una prueba de LIVE, inicia la transmisión y comparte la pantalla del teléfono. Confirma la interacción con una cuenta espectadora independiente.

No se deben interpretar los controles de simulación como evidencia de interacción real con TikTok LIVE.

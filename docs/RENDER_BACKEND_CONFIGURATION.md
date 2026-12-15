# Operación de backends ARCHIVO 33 en Render

## Servicios y persistencia

Los dos servicios ejecutan el mismo código desde `backend/`. La separación de datos se realiza mediante el valor privado de `CENTINELA_DATABASE_URL` configurado individualmente en Render:

| Servicio Render | Base Neon asignada | Variable |
|---|---|---|
| `ARCHIVO-33-1` (principal) | `archivo33_prod` | `CENTINELA_DATABASE_URL` |
| `ARCHIVO-33` (secundario) | `archivo33` | `CENTINELA_DATABASE_URL` |

No se debe copiar una URL de conexión entre servicios. En cada servicio, abrir **Environment**, editar `CENTINELA_DATABASE_URL` y seleccionar la cadena de conexión de la base indicada. Mantener SSL habilitado. No registrar ni compartir el valor de la cadena.

## Variables del servicio secundario

En `ARCHIVO-33` configurar:

- `CONTROL_TOKEN`: secreto aleatorio de al menos 32 caracteres. No usar el mismo valor en frontend, GitHub ni chat.
- `CENTINELA_DATABASE_URL`: cadena privada de Neon para `archivo33`.
- `GROQ_API_KEY`: clave vigente de Groq, sin necesidad de prefijo `Bearer`; el backend normaliza espacios y un prefijo accidental.
- `CENTINELA_ALERT_WEBHOOK_URL`: endpoint HTTPS opcional.
- `CENTINELA_ALERT_SECRET`: secreto HMAC de al menos 32 caracteres, independiente del token de control.

El backend secundario utiliza exactamente el mismo nombre de variable `CONTROL_TOKEN` y la misma validación de cabecera `Authorization: Bearer <token>`. El valor se carga directamente en Render, nunca en el repositorio.

## Health checks de Render

En cada servicio web, abrir **Settings → Health Check Path**, establecer `/health` y guardar. `/health` solo confirma que el proceso HTTP está vivo (200); no depende de Neon. `/ready` es el diagnóstico de disponibilidad de persistencia y puede responder 503 mientras Neon no esté conectado.

No configurar Render para usar `/ready` como health check del proceso: una demora de Neon no debe provocar que Render retire un proceso que ya está escuchando.

## Instalación y arranque

Ambos servicios deben usar la misma configuración desde `backend/`:

- Build: `npm install --no-audit --no-fund`
- Start: `node server.js`

El servidor escucha en `process.env.PORT` y abre HTTP antes de iniciar la conexión a Neon. No se debe ejecutar un ping externo permanente para evitar la suspensión del plan Free.

## Estado de las pruebas

Los endpoints públicos se verificaron respondiendo 200 en `/health` y `/ready` de ambos servicios en la última comprobación. Esta observación es puntual y no sustituye una prueba de reconexión ante una caída real de Neon ni una prueba de LIVE desde Android.

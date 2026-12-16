# Operación de backends ARCHIVO 33 en Render

## Servicios y persistencia

Los dos servicios ejecutan el mismo código desde `backend/`. La asignación objetivo de Neon es:

| Servicio Render | Base Neon asignada | Variable |
|---|---|---|
| `ARCHIVO-33-1` (principal) | `archivo33_prod` | `CENTINELA_DATABASE_URL` |
| `ARCHIVO-33` (secundario) | `archivo33` | `CENTINELA_DATABASE_URL` |

Cada servicio mantiene su propia cadena privada en Render. No copiar cadenas entre servicios ni publicar valores. El nombre de variable es el mismo en ambos; el valor se configura independientemente en cada servicio.

## Variables del servicio secundario

En `ARCHIVO-33` configurar:

- `CONTROL_TOKEN`: secreto aleatorio de al menos 32 caracteres.
- `CENTINELA_DATABASE_URL`: cadena de conexión de Neon para `archivo33`.
- `GROQ_API_KEY`: clave vigente de Groq.
- `CENTINELA_ALERT_WEBHOOK_URL`: endpoint HTTPS opcional.
- `CENTINELA_ALERT_SECRET`: secreto HMAC de al menos 32 caracteres, independiente del token de control.

El backend usa `Authorization: Bearer <CONTROL_TOKEN>`. La variable debe existir también en el servicio secundario; el valor se carga directamente en Render, nunca en el repositorio ni en el frontend.

## Health checks de Render

En cada servicio web, abrir **Settings → Health Check Path**, establecer `/health` y guardar. No usar `/ready` como health check del proceso.

- `/health`: liveness HTTP; siempre responde 200 mientras el proceso atienda solicitudes.
- `/ready`: readiness de persistencia; responde 503 hasta que Neon esté listo.

El servidor abre el puerto antes de inicializar Neon. Si la conexión inicial falla, reintenta en segundo plano. Los timeouts de conexión y consulta de PostgreSQL están limitados en el pool.

## Instalación y arranque

Comandos objetivo para ambos servicios, con root directory `backend/`:

- Build: `npm install --no-audit --no-fund`
- Start: `node server.js`

**Bloqueo actual:** el repositorio todavía no contiene `package-lock.json`, `npm-shrinkwrap.json` ni `yarn.lock`. No se ha podido generar un lockfile reproducible en esta sesión porque el entorno de ejecución no tiene acceso funcional al registro npm. No cambiar los build commands de producción hasta generar el lockfile y validar el build en staging.

## Operación gratuita

No añadir pings externos ni trabajos permanentes para impedir la suspensión de Render Free. Una reactivación lenta tras inactividad no equivale a un error de código.

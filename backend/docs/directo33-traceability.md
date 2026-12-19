# Directo33 — trazabilidad y aceptación en Render

## Variables del backend staging

- `CENTINELA_DATABASE_URL`: reutilizar la URL PostgreSQL ya existente del servicio ARCHIVO 33. No crear otra base.
- `CENTINELA_SCHEMA`: usar `archivo33_staging` en staging para aislar las tablas de prueba dentro de la misma PostgreSQL; producción conserva `public`.
- `DIRECTO33_API_KEY`: secreto independiente de `CONTROL_TOKEN`, mínimo 32 caracteres (recomendado 64 aleatorios).
- `GROQ_API_KEY`: se conserva como está.

No copiar secretos al frontend, repositorio, logs ni comandos compartidos. No ejecutar el despliegue de staging hasta que las dos variables requeridas estén configuradas.

## API de historial

Configurar localmente la URL y leer la clave de forma oculta:

```bash
export API_URL="https://archivo-33-staging.onrender.com"
read -s DIRECTO33_API_KEY
export DIRECTO33_API_KEY
```

Clave incorrecta (esperado HTTP 401):

```bash
curl -i "$API_URL/api/directo33/history?limit=20&offset=0" \
  -H "x-api-key: clave-incorrecta"
```

Clave correcta, pero API key no configurada o PostgreSQL no listo (esperado HTTP 503 y código explícito):

```bash
curl -i "$API_URL/api/directo33/history?limit=20&offset=0" \
  -H "x-api-key: $DIRECTO33_API_KEY"
```

Clave correcta y PostgreSQL listo (esperado HTTP 200, JSON con `items` y `pagination`):

```bash
curl -i "$API_URL/api/directo33/history?limit=20&offset=0" \
  -H "x-api-key: $DIRECTO33_API_KEY"
```

Paginación: incrementar `offset` por el `limit` recibido hasta que `pagination.hasMore` sea `false`. El límite máximo por página es 100. Toda respuesta lleva `Cache-Control: no-store, private`.

## Pruebas de audio Socket.IO

La UI real debe generar una respuesta con un `interactionId` UUID. El servidor solo acepta la confirmación si coinciden el socket asignado y el mismo ID.

- **onended:** la UI emite `audio_finished` con `{ interactionId }`; el registro avanza de `sent` a `played`.
- **onerror:** no emitir `audio_finished`; tras el timeout el estado debe ser `not_played`.
- **audio sin desbloquear / modo local:** no emitir confirmación; el resultado no puede ser `played`.
- **desconexión:** desconectar el socket mientras espera el audio; el waiter resuelve falso y el estado termina en `not_played`.
- **socket equivocado:** emitir desde otro socket; el servidor debe ignorar la confirmación.
- **ID equivocado o ausente:** emitir sin el UUID exacto; el servidor debe ignorarlo.
- **timeout:** dejar que expire `audioTimeoutMs`; estado final `not_played`.
- **reconexión de Render:** tras reinicio, consultar el historial; los registros anteriores deben continuar en PostgreSQL.

No usar un `socket.emit("audio_finished")` manual como prueba de reproducción real: la prueba de aceptación de reproducción es el `onended` del navegador y la coincidencia de socket e ID.

## Transiciones inválidas

La suite valida la máquina de estados. Deben rechazarse, entre otras:

- `received -> played`
- `played -> sent`
- `played -> failed`
- `not_played -> played`
- `failed -> generated`

Los estados terminales son inmutables. Los timestamps se asignan una sola vez al alcanzar `generated`, `sent` y `played`.

## Retención

`CentinelaStore.prune(30)` elimina únicamente filas de `centinela_events`. Las tablas `directo33_interactions` y `directo33_interaction_events` no participan en esa limpieza y conservan el historial tras reinicios.

## Orden de despliegue

1. Validar GitHub Actions en la rama de trabajo.
2. Confirmar que staging tiene `CENTINELA_DATABASE_URL` apuntando a la PostgreSQL existente, `CENTINELA_SCHEMA=archivo33_staging` y `DIRECTO33_API_KEY` configurada.
3. Desplegar exclusivamente el servicio backend staging de Render.
4. Confirmar `/health`, `/ready`, 401, 503 controlado y 200 con historial.
5. Ejecutar casos de audio, concurrencia, reinicio y transiciones.
6. Solo después de evidencia de staging, promover el commit a producción mediante un PR separado. No desplegar producción desde esta rama.

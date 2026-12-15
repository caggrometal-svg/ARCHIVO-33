# Enlace ChatGPT ↔ Centinela33

## Qué permite
- ChatGPT consulta el estado de ARCHIVO 33, la cola, proveedores, conectividad e incidentes recientes.
- ChatGPT puede devolver un análisis y acciones recomendadas a Centinela33.
- La devolución queda registrada como evento; no ejecuta código ni cambia servicios.

## Configuración de una acción de ChatGPT
1. Usa el esquema OpenAPI de `centinela-chatgpt-action.yaml`.
2. En la autenticación de la acción selecciona **API Key / Bearer** y utiliza el valor de `CONTROL_TOKEN` del servicio Render Tor staging.
3. Conserva el servidor definido en el esquema mientras se pruebe staging.
4. Añade instrucciones: consulta `getCentinelaBrief` antes de diagnosticar; no solicites ni transmitas secretos; devuelve las acciones a `submitCentinelaAdvice`; nunca ordenes cambios destructivos o despliegues de producción.

## Límite real
Esta integración permite una conexión de ida y vuelta desde una GPT Action configurada. No crea un canal push hacia la conversación ChatGPT actual ni permite que esta conversación permanezca escuchando en segundo plano. Para recibir alertas push se debe configurar `CENTINELA_ALERT_WEBHOOK_URL` y un secreto HMAC en Render, apuntando a un receptor externo autorizado.

## Seguridad
- Todos los endpoints exigen `Authorization: Bearer CONTROL_TOKEN`.
- No se almacenan consultas, nombres de usuario, URLs ni claves en los eventos.
- Las recomendaciones de ChatGPT se registran como texto; no se ejecutan automáticamente.
- Mantén el token fuera del frontend público y rótalo si se expone.

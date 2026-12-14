# Fase 4 — Base de seguridad Tor (preparación aislada)

Estado: **preparación en rama aislada; no integrar ni activar en staging**.

Rama: `fix/phase4-tor-auth-socks5h-141226`
Base: `feat/archive33-internet-tor`

## Controles incorporados en esta rama

- `GET /api/tor/status` y `POST /api/tor/fetch` pasan por `requireControl`.
- La autenticación exige `Authorization: Bearer <CONTROL_TOKEN>`; el token debe tener al menos 32 bytes y se compara en tiempo constante.
- Sin token válido, ambos endpoints responden HTTP 401 antes de consultar Tor o entregar datos.
- `TOR_SOCKS_URL` solo acepta el esquema `socks5h://`, host y puerto válidos, sin credenciales, query ni fragmento. Se rechazan `socks5://` y esquemas HTTP para impedir resolución DNS local.
- La respuesta que incluye la IP de salida queda detrás de autenticación por el middleware de la ruta de estado.

## Condiciones para una futura activación

1. Configurar `CONTROL_TOKEN` como secreto de al menos 32 bytes en un entorno aislado.
2. Mantener `CONTROL_TOKEN_OPTIONAL=false` y `PUBLIC_LIVE_ENABLED=false`.
3. Configurar `TOR_SOCKS_URL=socks5h://127.0.0.1:9050` en el servicio Docker Tor.
4. Ejecutar `npm test`, pruebas HTTP anónimas/autenticadas y smoke Tor desde CI.
5. Confirmar que no se expone `exitIp` sin autenticación y que el fetch rechaza destinos no onion y redirecciones fuera de onion.
6. Solo después de revisión y aprobación explícita, preparar un despliegue de prueba separado.

Esta documentación no certifica ejecución de tests ni conectividad Tor. La rama no está conectada al auto-deploy del servicio Render Tor actual.

# ARCHIVO 33 — Arquitectura de Directo33

**Repositorio:** `caggrometal-svg/ARCHIVO-33`  
**Rama de producción:** `main`  
**Plataforma:** Render

## Alcance

Este documento describe únicamente Directo33, la interfaz de operación y respuesta de ARCHIVO 33. Los mapas de servicios, ramas, despliegues y componentes de documentos anteriores se consideran históricos y quedan sustituidos por esta descripción. No constituyen instrucciones para modificar servicios ni infraestructura.

## Componentes vigentes

| Componente | Ubicación | Responsabilidad |
|---|---|---|
| Interfaz Directo33 | `frontend/` | Pantalla móvil, imagen del androide, preguntas, respuestas, controles y voz del navegador |
| Servidor HTTP y Socket.IO | `backend/server.js` | API, conexión en tiempo real y recepción de eventos |
| Motor de respuestas | `backend/aiEngine.js` | Procesamiento de preguntas y uso de expedientes locales |
| Investigación web | `backend/webResearch.js` | Obtención de fuentes cuando la lógica del backend lo determina |
| Cola de eventos | `backend/queueManager.js` | Gestión de eventos y coordinación de reproducción |

## Despliegue Render

| Servicio | Función | URL |
|---|---|---|
| `archivo-33-frontend` | Frontend estático de producción | https://archivo-33-frontend.onrender.com |
| `ARCHIVO-33-1` | Backend principal | https://archivo-33-1.onrender.com |

La rama de producción del repositorio es `main`. El frontend se comunica con el backend principal configurado para producción. Esta documentación no requiere ni autoriza cambios en la configuración de los servicios, variables de entorno, comandos de build o despliegue.

## Flujo de pregunta y respuesta

```mermaid
flowchart TD
    A[Operador / audiencia en Android] --> B[Frontend Directo33 en Render]
    B -->|POST /api/responder| C[Backend principal en Render]
    B <-->|Socket.IO| C
    C --> D[Motor de respuestas]
    D --> E[Expedientes locales]
    D --> F[Groq si está configurado]
    D --> G[Fuentes web cuando corresponda]
    C -->|Respuesta y fuentes| B
    B --> H[Globos de pregunta y respuesta]
    B --> I[Web Speech del navegador]
```

1. El frontend recoge la pregunta y la envía como `{ "query": "..." }` a `POST /api/responder`.
2. El backend procesa la pregunta mediante el motor de respuestas, que puede utilizar Groq y los expedientes locales.
3. Cuando corresponde, el backend puede adjuntar fuentes y metadatos de investigación.
4. El frontend presenta la pregunta y la respuesta por separado.
5. La voz se sintetiza en el navegador; no se genera en el servidor.

Socket.IO mantiene el canal de eventos y estados en tiempo real. El envío manual de preguntas por HTTP es independiente de los eventos simulados de gift, chat y follow.

## Límites de verificación

- Una respuesta HTTP correcta no demuestra que TikTok esté entregando eventos reales.
- Los eventos simulados no equivalen a una prueba con espectadores.
- La presencia de una clave de Groq no demuestra disponibilidad continua del proveedor.
- Las pruebas automatizadas no garantizan compatibilidad de voz en todos los dispositivos Android.
- La disponibilidad de los proveedores de búsqueda puede variar; el frontend debe mostrar las fuentes realmente recibidas, no inferir resultados.

## Validación local

Desde `backend/`:

```sh
npm install
npm test
node --check ../frontend/app.js
```

La validación de cambios de frontend y documentación debe mantenerse separada de cualquier despliegue de producción. Los cambios de esta rama no deben incorporarse a `main` sin revisión humana.

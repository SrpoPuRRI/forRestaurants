# Notificaciones Web Push

**Estado:** Infraestructura genérica implementada; los eventos de negocio y sus mensajes todavía no están conectados.

## Alcance

Las notificaciones de esta función se entregan fuera de la interfaz de B&W y pueden llegar cuando la pestaña está en segundo plano o cerrada. El Service Worker suprime el aviso del sistema si encuentra B&W visible y enfocada. No se muestran avisos de eventos dentro de la app abierta. El cuadro de consentimiento inicial solo solicita permiso y no es un aviso de evento.

## Consentimiento y suscripción

- El encabezado del formulario de inicio de sesión tiene un botón circular con campana. Al pulsarlo solicita el permiso nativo desde una acción explícita; si todavía no hay una sesión, la suscripción se asocia a la cuenta cuando inicie sesión.
- Si el navegador tiene permiso en estado predeterminado, B&W también muestra una sola invitación por origen y navegador después de autenticar una cuenta activa. La elección se conserva en `localStorage`.
- **Permitir notificaciones** invoca el permiso nativo del navegador desde una acción explícita de la persona. Si lo concede, la app registra `service-worker.js`, crea o recupera la suscripción Push y la guarda mediante la Edge Function `push-notifications`.
- **Ahora no** cierra la invitación y no vuelve a preguntar. Si la persona cambia el permiso desde la configuración del navegador o del dispositivo, B&W detecta el permiso al recuperar el foco y registra la suscripción sin volver a mostrar la invitación.
- Al cerrar sesión se elimina la suscripción del servidor y del navegador para que ese dispositivo no siga mostrando avisos de la cuenta que salió. Al volver a iniciar sesión con permiso concedido, se registra de nuevo.
- Los permisos se conceden por navegador y origen; la compatibilidad depende también del sistema operativo. Las web apps de iOS/iPadOS requieren añadirse a la pantalla de inicio para recibir Web Push.

## Datos y seguridad

- `web_push_subscriptions` almacena endpoint, claves de cifrado del navegador, restaurante, usuario activo y agente de usuario. RLS está habilitado y no hay permisos para `anon` ni `authenticated`; solo la Edge Function con `service_role` consulta o modifica estos datos.
- `web_push_application_keys` conserva el par VAPID generado una sola vez por el servidor. La función devuelve a la web únicamente la clave pública; la privada nunca sale del servidor.
- Al desactivar o borrar una cuenta se borran sus suscripciones. El envío también valida que cada destinatario siga activo y pertenezca al restaurante indicado.
- La Edge Function limita los endpoints de suscripción a servicios Web Push HTTPS conocidos. Endpoints expirados se eliminan al recibir respuestas 404/410.
- La acción `dispatch` solo acepta llamadas de servidor con `service_role`; el navegador no puede enviar mensajes arbitrarios ni elegir destinatarios ajenos.

## Contrato para conectar eventos después

Las funciones de servidor pueden invocar `push-notifications` con `action: "dispatch"` y estos campos:

```json
{
  "action": "dispatch",
  "restaurant_id": "UUID del restaurante",
  "auth_user_ids": ["UUID de cada destinatario activo"],
  "event_key": "identificador.del.evento",
  "event_id": "identificador opcional para agrupar avisos repetidos",
  "title": "Título",
  "body": "Mensaje",
  "url": "/ruta-interna"
}
```

La función envía el mismo mensaje a los navegadores suscritos de esas cuentas activas. `url` solo acepta rutas del mismo origen. La lista de eventos, mensajes, destinatarios por rol y enlaces se definirá por separado; ninguna acción del POS envía eventos mediante Push hasta que esa lista se conecte.

## Archivos

- Migración: `202612220001_web_push_notifications.sql`.
- Edge Function: `supabase/functions/push-notifications/index.ts`.
- Service Worker: `/service-worker.js`; escucha Push y clics de notificaciones, sin interceptar ni cachear las solicitudes del POS.
- Manifest PWA: `/manifest.webmanifest`.

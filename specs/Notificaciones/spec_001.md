# Notificaciones Web Push

**Estado:** Infraestructura genérica implementada. `staff-admin` envía avisos al colaborador afectado después de cambios reales de sede/horario o de roles. Las transiciones de asistencia envían avisos de inicio y fin de jornada. El contrato genérico `eventoNoti` queda definido para los espacios de trabajo; falta conectar los eventos propios de cada espacio.

## Alcance

Cada espacio de trabajo define eventos `eventoNoti`. Cuando ocurre uno, si B&W está abierta y enfocada, la app reproduce el sonido de notificación. Si está en segundo plano o cerrada, el Service Worker muestra una notificación del sistema con el mensaje genérico **«Han habido movimientos y sucesos en {Espacio de trabajo}. Échale un vistazo.»** Los eventos que ya tienen un mensaje específico conservan ese texto cuando la app está en segundo plano o cerrada; con B&W enfocada reproducen el sonido.

El cuadro de consentimiento inicial solo solicita permiso y no es un aviso de evento.

### Contrato `eventoNoti` por espacio de trabajo

- Cada espacio de trabajo mantiene sus propios `eventoNoti`; el conjunto accesible depende de los roles asignados, y Administrador conserva acceso general.
- Un evento se emite después de que la operación que lo provoca se confirma correctamente. No se emite por intentos fallidos ni por refrescos que solo vuelven a leer datos.
- El evento incluye el espacio de trabajo y las cuentas destinatarias. La app abierta usa esos datos para reproducir el sonido; el Push fuera de la app usa el nombre del espacio en el mensaje genérico.
- Los destinatarios se filtran por la cuenta activa local del dispositivo. Las suscripciones siguen perteneciendo al navegador/dispositivo y no se vinculan a una cuenta en el servidor.
- Una operación puede emitir más de un evento si afecta a más de un espacio de trabajo. Cada evento se deduplica con su propio identificador.

### Eventos definidos por espacio

| Espacio de trabajo | `eventoNoti` definido | Estado |
| --- | --- | --- |
| Flujo de pedidos | Publicación de un pedido abierto. | Es el único evento de este espacio por ahora; falta conectarlo al envío y al sonido. |

## Consentimiento y suscripción

- El encabezado del formulario de inicio de sesión tiene un botón circular con campana. Al pulsarlo solicita el permiso nativo desde una acción explícita. El permiso y la suscripción son del navegador/dispositivo y nunca se asocian a una cuenta.
- La campana del formulario de inicio de sesión es el único control de B&W que solicita permiso. No se muestra una invitación automática al iniciar sesión. Si el permiso ya está concedido, la app registra o recupera la suscripción del dispositivo al iniciar sesión.
- **Permitir notificaciones** invoca el permiso nativo del navegador desde una acción explícita de la persona. Si lo concede, al iniciar sesión la app registra `service-worker.js`, crea o recupera la suscripción Push y guarda únicamente los datos de ese dispositivo mediante la Edge Function `push-notifications`.
- **Ahora no** cierra la invitación y no vuelve a preguntar. Si la persona cambia el permiso desde la configuración del navegador o del dispositivo, B&W detecta el permiso al recuperar el foco y registra la suscripción sin volver a mostrar la invitación.
- Al iniciar sesión, el ID de la cuenta activa se guarda localmente en IndexedDB del dispositivo. Al cerrar sesión se borra ese ID local, pero la suscripción del navegador se conserva. Al iniciar sesión con otra cuenta, el ID local se reemplaza; no se crea ni se persiste una relación cuenta-dispositivo en el servidor.
- Los permisos se conceden por navegador y origen; la compatibilidad depende también del sistema operativo. Las web apps de iOS/iPadOS requieren añadirse a la pantalla de inicio para recibir Web Push.

## Datos y seguridad

- `web_push_subscriptions` almacena solo endpoint, claves de cifrado del navegador, agente de usuario y fechas de registro. No contiene ID de cuenta ni de restaurante. RLS está habilitado y no hay permisos para `anon` ni `authenticated`; solo la Edge Function con `service_role` consulta o modifica estos datos.
- `web_push_application_keys` conserva el par VAPID generado una sola vez por el servidor. La función devuelve a la web únicamente la clave pública; la privada nunca sale del servidor.
- Cada evento contiene los ID de las cuentas destinatarias. El servidor valida que esos destinatarios sigan activos y pertenezcan al restaurante del evento, y envía el evento a las suscripciones de dispositivo. El Service Worker compara esos ID con el ID de la cuenta activa guardado localmente y solo muestra la notificación si coinciden. Si la sesión se cerró, no hay cuenta activa o no coincide el destinatario, descarta el aviso sin mostrarlo.
- La suscripción sobrevive a cerrar sesión, cambiar de cuenta, desactivar o borrar una cuenta. La función de envío no usa ni crea asociaciones cuenta-dispositivo.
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

La función valida las cuentas destinatarias y envía el sobre del evento a los dispositivos suscritos. Cada dispositivo lo muestra solo cuando la cuenta activa local coincide con uno de los ID destinatarios. `url` solo acepta rutas del mismo origen.

### Eventos conectados: cambios del colaborador

`staff-admin` compara los datos anteriores con los nuevos y despacha avisos después de que la actualización de base haya terminado correctamente. Si una operación cambia tanto sede/horario como roles, envía ambos avisos. Un fallo temporal del servicio Push no revierte el cambio ya guardado; queda registrado en los logs de la función.

| Evento | Cuándo se envía | Mensaje |
| --- | --- | --- |
| `account.work_location_schedule_changed` | Cambió la sede asignada, uno de los turnos o la ventana de trabajo de al menos un turno. | **Turnos actualizados** — El administrador ajustó tu sede u horario. |
| `account.roles_changed` | Cambió el conjunto de roles guardado para la cuenta. | **Accesos actualizados** — El administrador cambió tus espacios de trabajo. |
| `attendance.turn_started` | Se confirmó una marca de entrada, o una asignación hizo que un turno sin marca requerida pase a Trabajando. | **Turno iniciado** — Tu turno ha comenzado. |
| `attendance.turn_completed` | Se confirmó una marca de salida. | ¡Felicidades! Su jornada acaba de ser completada. |
| `attendance.turn_upcoming` | Aproximadamente quince minutos antes de una ocurrencia pendiente, solo si la cuenta no tiene otra ocurrencia en estado Trabajando y el turno avisado aún no ha comenzado. | Tu turno comienza en aproximadamente 15 minutos. |

Los eventos de asistencia reproducen el sonido si la app está enfocada; en segundo plano o cerrada muestran su mensaje específico. El recordatorio anticipado no marca entrada ni cambia el estado de asistencia. Una ocurrencia agregada cuando ya comenzó no recibe recordatorio anticipado. Si la persona ya está trabajando cuando llega la ventana de 15 minutos, o si el turno avisado ya comenzó antes del envío, se consume sin notificar para evitar confundirlo con un segundo inicio.

`attendance-reminders` se ejecuta desde `.github/workflows/attendance-reminders.yml` cada cinco minutos. Obtiene la clave service-role de la API de gestión de Supabase en tiempo de ejecución, la enmascara en logs y llama a la Edge Function; no se guarda la clave en el repositorio. Como el scheduler tiene intervalos de cinco minutos y puede iniciar con retraso, la función revisa ocurrencias entre 10 y 20 minutos antes. Reclama cada ocurrencia una sola vez con `reminder_15m_checked_at` después del envío exitoso (o después de omitirla porque la cuenta ya trabaja), para permitir reintentos si falla el envío.

Los cambios rápidos de sede/horario reutilizan una etiqueta de notificación estable por cuenta y evento, de forma que los avisos recientes se reemplazan en el dispositivo y no se apilan como alertas idénticas. El icono de notificación usa un PNG dedicado porque algunos dispositivos Android no muestran de forma fiable el SVG. Un cambio de planificación envía su aviso propio y no se confunde con el inicio o el fin del turno. Si el administrador quita una asignación que ya está en curso, esa ocurrencia se cancela de inmediato, se revocan los permisos operativos y no se emite `attendance.turn_completed`; tampoco se crea una marca de salida.

El destinatario es únicamente la cuenta editada. La suscripción sigue siendo del dispositivo: el servidor envía el evento a las suscripciones y el Service Worker lo presenta solo si el ID de cuenta activa en ese dispositivo coincide con el destinatario.

## Archivos

- Migraciones: `202612220001_web_push_notifications.sql` y `202612220002_device_scoped_web_push.sql`.
- Edge Functions: `supabase/functions/push-notifications/index.ts`, `supabase/functions/staff-admin/index.ts` y `supabase/functions/attendance-reminders/index.ts`.
- Service Worker: `/service-worker.js`; escucha Push y clics de notificaciones, sin interceptar ni cachear las solicitudes del POS.
- Manifest PWA: `/manifest.webmanifest`.

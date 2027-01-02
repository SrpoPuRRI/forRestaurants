# CRM 001

## Primera versión local

Un cliente persistente se compone de nombre, teléfono y `is_able_to_campaigns`, además de sus identificadores y sede propietaria. La ficha representa el consentimiento con la casilla **Aceptó participar de campañas publicitarias**: marcada guarda `true`; sin marcar guarda `false`. `null` en registros previos significa que todavía no se conoce la preferencia y la casilla se muestra sin marcar; no se debe enviar una campaña si el valor no es `true`. El formulario Nuevo cliente usa la sede seleccionada en el selector global y no solicita otra sede. Las direcciones son registros separados en `customer_addresses`, uno o varios por cliente.

Los clientes efímeros creados por Delivery y Salón aparecen por separado y CRM puede convertirlos a persistentes, pero no crear temporales. La conversión conserva sede, dirección y vínculos operativos. Los clientes persistentes, los efímeros, sus direcciones, segmentos y visitas solo son visibles dentro del restaurante y sede correspondiente; el administrador puede elegir una sede y los demás usuarios quedan limitados a la sede asignada.

El rol Social Manager tiene permiso de CRM, pero el acceso operativo requiere además una ocurrencia de turno activa y los datos continúan limitados a la sede asignada a su cuenta. La app valida en el servidor turno, permiso y necesidad CRM; muestra por separado una cuenta fuera de turno, una falta de permiso, una sede no disponible y una sede sin clientes. No presenta esos casos como el mismo resultado vacío.

La ficha muestra en modo de solo lectura las visitas y el gasto de los pedidos ya asociados. CRM no crea ni desvincula esas relaciones; los flujos de pedidos y tareas de entrega se gestionan desde Delivery. Los pedidos históricos no se modifican y los indicadores consideran únicamente los vínculos existentes.

## Segmentos

Los segmentos son registros persistentes asociados a un restaurante y sede; cada uno tiene nombre, descripción y miembros seleccionados de sus fichas CRM de la misma sede. Un cliente puede pertenecer a varios segmentos. La lista se administra desde CRM y no se generan segmentos de demostración automáticamente.

## Campañas

Se guardan borradores con nombre, segmento persistente y mensaje, asociados a una sede y a segmentos de esa misma sede. El campo de segmento de versiones previas se conserva por compatibilidad, pero los nuevos borradores se vinculan a `crm_segments`. El envío automático y las integraciones de mensajería, puntos y encuestas quedan para otra entrega. Antes de cualquier envío futuro, solo se podrá contactar a miembros con `is_able_to_campaigns = true`.

## Direcciones

Las direcciones se guardan por restaurante en `customer_addresses`, con nombre legible independiente del ID, dirección, referencias, coordenadas y el identificador de Geoapify. Pueden pertenecer a un cliente efímero o a una ficha persistente; al convertir el cliente efímero, sus direcciones se transfieren a la ficha CRM. Delivery crea cada dirección junto con su tarea y la tarea conserva un vínculo a ella, además de su instantánea histórica.

## Migración de datos previos

Los clientes existentes se asignan a una sede solo cuando sus pedidos vinculados, tareas o registros efímeros identifican una única sede; si el restaurante tiene una sola sede, se usa esa. Los segmentos usan la sede única de sus miembros y los borradores su segmento; para registros sin evidencia y restaurantes con varias sedes, la migración se detiene en vez de asignar datos arbitrariamente. Antes de reintentarla, se debe asignar manualmente la sede correcta a cada registro ambiguo.

## Ejecución local

La interfaz utiliza las migraciones `202612240028_crm_core.sql`, `202612260001_crm_access_controls.sql`, `202612270001_crm_segments_and_customer_addresses.sql` y `202612270003_location_scoped_persistent_customers.sql`. Las tablas y los pedidos solo son accesibles desde el restaurante y sede autorizados; las operaciones que actualizan miembros o convierten clientes validan el mismo alcance. Delivery puede elegir clientes persistentes y sus direcciones solo cuando el restaurante tiene CRM activo; sin CRM continúa creando clientes efímeros. Los snapshots de DNI/RUC para comprobantes pertenecen al pedido POS y no se copian ni se relacionan con un perfil o vínculo CRM.

## Canales sociales y bandeja

El espacio CRM se divide en dos vistas que se alternan con un control circular en el encabezado. **Administración de Clientes** agrupa clientes persistentes y temporales, segmentos, borradores de campañas e indicadores de visitas/fidelización. **Comunicación con el Cliente** muestra Chats y, para administradores, Canales; no muestra indicadores de estadísticas. Al cambiar de vista se conserva la pestaña seleccionada en cada una.

Cada restaurante con CRM activo tiene un perfil Zernio independiente. Las conexiones de cuentas sociales y su asignación a sedes se administran únicamente por un administrador desde **Configuración > CRM**. El encabezado CRM y la tarjeta **Conexiones de Redes sociales y canales de venta** permanecen visibles; **Administrar** abre una interfaz superpuesta con las sedes y, al elegir una, sus ajustes por red. El diálogo permite volver a la lista, cerrar y guardar. Los cambios de asignación quedan pendientes hasta **Guardar**; cerrar con cambios pendientes solicita confirmación para descartarlos. La autorización de una red se completa inmediatamente con Zernio y la plataforma social, y queda persistida al completarse; no requiere el botón de guardado de asignaciones. El espacio de trabajo de Comunicación no inicia conexiones ni modifica asignaciones. Las claves de Zernio se usan únicamente en la Edge Function y nunca se exponen al navegador. No se almacenan tokens sociales.

Chats está disponible para administradores y usuarios con rol `social_manager`, y reúne conversaciones de las cuentas sociales habilitadas para la sede seleccionada; cada conversación conserva su red de origen. La pestaña Canales del espacio de trabajo CRM solo muestra el estado de las conexiones; conectar, actualizar y asignar cuentas a sedes se hace en **Configuración > CRM**. La bandeja solo opera con cuentas asignadas y habilitadas para mensajería. La verificación consulta el estado de la cuenta y comprueba acceso de lectura a la API de conversaciones; en TikTok también se requiere actividad entrante comprobada. Las cuentas de TikTok deben usar Business y permitir mensajes directos. Esa comprobación no garantiza la entrega o aceptación de cada mensaje saliente, que depende de los permisos y reglas actuales de la plataforma. Una cuenta que no supera la verificación no se muestra como lista para operar.

La primera versión permite consultar conversaciones, cargar mensajes y responder manualmente. La bandeja se actualiza al abrirla o cuando el usuario solicita actualizar; webhooks y actualización en tiempo real, atribución de consumo o saldo prepago por restaurante, campañas y respuestas autónomas de IA requieren entregas posteriores.

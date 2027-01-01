# Black&White POS — Delivery 001

**Estado:** Primera ruta manual implementada. Las migraciones `202612270001_crm_segments_and_customer_addresses.sql` y `202612270002_optional_order_customer_documents.sql` están aplicadas en Supabase. Proveedores y etapas de reparto siguen pendientes.

**Tipo:** Espacio de trabajo opcional por restaurante.

## Propósito y límites

Delivery administra Tasks de entrega a domicilio. Cada Task conserva el trabajo de coordinación y entrega separado del pedido operativo de Flujo de pedidos. Las reservas para comer en el local pertenecen exclusivamente al espacio de trabajo Salón, aunque puedan originarse en una conversación por WhatsApp compartida con Delivery.

La creación contempla cuatro modalidades, que deben quedar identificadas en la Task. El corte local implementa empleado manual sin CRM.

- **Proveedor automático:** una integración con una plataforma de delivery crea la Task al recibir el pedido. La integración concreta queda pendiente.
- **Empleado manual sin CRM:** el empleado registra la Task desde la conversación y captura los datos necesarios, incluso si no existe una ficha CRM.
- **Empleado manual con CRM:** el empleado registra la Task desde la conversación y la puede asociar a un cliente persistente o efímero disponible en CRM.
- **IA manual con CRM:** una IA crea la Task a partir de una conversación disponible en CRM. Requiere CRM, proveedor de IA e integración autorizada.

Registrar manualmente una Task desde redes sociales no depende de que CRM esté activo. CRM agrega el registro y el contexto del cliente; no es requisito para la operación básica.

## Registros y relación con Flujo de pedidos

1. Crear una Task inicia un caso de entrega y guarda una **orden esperada**, dirección y cliente. El formulario permite buscar productos del catálogo y ajustar sus cantidades. No crea automáticamente un pedido de Flujo de pedidos.
2. El formulario crea un **cliente efímero** cuando CRM no está activo o se ingresa una persona nueva. Si CRM está activo, permite elegir un cliente persistente de la misma sede y reutilizar una de sus direcciones guardadas o agregar otra dirección a su ficha.
3. La orden esperada y el pedido real son registros separados. Un empleado crea el pedido real en Flujo de pedidos y después lo enlaza explícitamente a la Task.
4. El enlace valida restaurante, sede, productos y cantidades esperadas. Un pedido solo puede enlazarse a una Task de Delivery.
5. El enlace no copia ni reemplaza el pedido real. La orden esperada sirve para preparar y comparar el pedido que se registrará; el pedido de Flujo de pedidos es el que se cobra y se inmortaliza.

El selector y la RPC de enlace consultan la base en el momento de la acción. Solo se muestran pedidos abiertos de la sede con Caja abierta, y pedidos pagados cuya sesión de Caja asociada siga abierta en esa misma sede. Un pedido pagado de un turno cerrado no se puede enlazar. El servidor vuelve a validar estado, sesión, sede, productos, cantidades y vínculos antes de guardar.

## Clientes efímeros

`ephemeral_customers` es una lista temporal compartida por Delivery y Salón. Contiene personas que todavía no necesitan una ficha persistente: clientes de Tasks de Delivery y personas con reservas de Salón pendientes de reclamar.

- Una persona efímera se puede usar mientras conserve al menos una Task de Delivery viva o una reserva pendiente de reclamo.
- Al completarse la Task o reclamarse la reserva, se elimina de la lista efímera cuando ya no tenga otro vínculo activo que la necesite.
- CRM puede consultar esta lista y convertir manualmente a una persona en cliente persistente. La conversión conserva los vínculos de sus Tasks y reservas con el nuevo cliente.
- El cliente persistente se compone de nombre, teléfono e `is_able_to_campaigns` nullable. Las direcciones se indexan por separado y pueden ser varias por cliente.
- El teléfono es opcional; cuando se ingresa debe contener exactamente nueve dígitos ASCII y comenzar con `9`. No se ingresa prefijo de país.
- Los datos de contacto se limitan a lo requerido para operar la Task o reserva. Consentimiento y campañas se definen en la especificación de CRM.

## Identificación desde notas de pedidos

La detección de DNI se limita a la nota de Flujo de pedidos y a `delivery_tasks.order_note` (la nota de la tarea de Delivery). No se busca el marcador en otras notas, direcciones ni módulos. No requiere CRM ni crea o actualiza perfiles de clientes.

El formato es `...` seguido inmediatamente por ocho dígitos ASCII consecutivos. Más de una coincidencia válida se rechaza como ambigua. El DNI detectado no prueba identidad ni inscripción tributaria. El servidor calcula el RUC con el módulo 11 descrito en [Flujo de pedidos](../Flujo%20de%20pedidos/spec_001.md); no confirma el estado del RUC ante SUNAT.

`delivery_tasks.customer_dni` y `customer_ruc` son snapshots nullable de la Task, independientes de los datos del cliente efímero. El marcador se retira de `delivery_tasks.order_note`. Al cobrar el pedido POS enlazado, el servidor incorpora el DNI/RUC de la Task al snapshot del pedido si la nota POS no tiene un DNI; si ambos tienen el mismo DNI se conserva una sola vez; si son distintos, el pago se bloquea para que el cajero corrija el conflicto. No se sincronizan los textos de notas ni se crea un vínculo con CRM.

## Estados de la Task

La Task tiene estado propio, independiente del estado del pedido:

- **Esperando pedido:** todavía no enlazada a un pedido real.
- **Pedido enlazado:** contiene la referencia al pedido abierto o pagado.
- **Lista para entregar:** ya cumple las reglas de preparación y pago descritas abajo.
- **En entrega:** el equipo de Delivery registró que salió hacia el cliente.
- **Completada:** entrega confirmada; deja de requerir el cliente efímero si no tiene otro vínculo vivo.
- **Cancelada:** caso cancelado con actor, hora y motivo.

La primera ruta local permite crear, enlazar, dejar lista, confirmar la entrega o cancelar una Task con motivo. La etapa «En entrega», sus permisos específicos, prueba de entrega, fallos y devoluciones siguen pendientes. Los eventos conservan actor y hora cuando hay un actor. Si el pedido enlazado se cancela o cambia de modo que ya no coincide, la Task vuelve a esperar un pedido.

## Limpieza del workspace al cerrar Caja

**Decisión:** cuando se cierra la Caja de una sede, las Tasks visibles de Delivery de ese turno se quitan de la vista operativa. Se conservan íntegramente la Task, su estado actual y sus eventos. Limpiar el workspace nunca significa marcarla como completada o cancelada ni borrar su registro. Esto incluye Tasks que quedaron esperando pedido, enlazadas, listas, en entrega, completadas o canceladas: el estado que tengan al momento del cierre se conserva.

El siguiente turno comienza con la pipeline de Delivery vacía y su numeración visible de pedidos vuelve a N.° 1, aunque el historial anterior siga guardado. Esta limpieza es por cierre de Caja/sesión de turno y sede, no por una eliminación global del restaurante. Las reglas existentes del Flujo de pedidos para cancelar pedidos POS abiertos al cierre permanecen vigentes; la limpieza del workspace no añade transiciones de estado a Delivery.

**Estado de implementación:** esta decisión está documentada, pero la limpieza por turno todavía debe implementarse. Hoy las Tasks pueden seguir visibles después del cierre porque no tienen una marca de limpieza vinculada a la sesión de Caja.

## Cocina, pago y disponibilidad para entregar

La configuración de **Cocina** y el requisito de **Delivery** son independientes:

- `kitchen_entry_mode` conserva su función actual: Cocina recibe el pedido al abrirse (`open`) o después del pago (`paid`).
- Delivery tendrá una preferencia `delivery_ready_payment_requirement`: `open` permite marcar listo una vez que el pedido está abierto; `paid` requiere que el pedido esté pagado e inmortalizado.
- Sin Cocina ni Salón, Cajero puede marcar la Task **Lista para entregar** cuando se cumpla el requisito de pago configurado.
- Con solo Cocina, además del requisito de pago, el pedido debe quedar completado en la cola de Cocina. La Task pasa automáticamente a lista cuando se cumplen ambas condiciones, independientemente del orden en que ocurran.
- Si Salón está activo, el pedido Delivery también recorre la cola de Salón. Con Cocina y Salón, llega a Salón después de completarse en Cocina; con solo Salón, llega según `salon_entry_mode`. Cuando Salón marca el pedido como entregado al repartidor, la Task pasa automáticamente a **Lista para entregar**, siempre que ya cumpla el requisito de pago.
- Si el pago o el traspaso de Cocina/Salón ocurrió antes de enlazar el pedido, el vínculo consulta el estado existente y avanza la Task si ya se cumplen las condiciones.
- La contraentrega no se resuelve cambiando `kitchen_entry_mode`: el requisito de pago de la Task y la forma de cobrar son reglas separadas. La política específica de contraentrega queda pendiente.

El servidor debe verificar el estado real y actual del pedido y de los workspaces activos al cambiar la Task a lista. La interfaz no puede marcarla lista si solo conoce una copia desactualizada.

## Roles y acceso inicial

- El espacio de trabajo Delivery requiere que la necesidad Delivery esté activa.
- En la ruta local, Administración y Cajero crean Tasks, enlazan pedidos, confirman entregas o cancelan Tasks con motivo. Pueden marcar **Lista para entregar** manualmente solo cuando no están activos Cocina ni Salón. Repartidor puede consultar las Tasks.
- Las acciones de salida, entrega y registro de fallos del rol Repartidor siguen pendientes.
- Administración configura el requisito de pago para quedar listo. La configuración se muestra solo con Delivery activo.
- CRM es opcional: su ausencia no bloquea Tasks ni clientes efímeros.

## Fuera de la primera base

No se incluyen integración de proveedor, cálculo/cobertura de tarifa, distancia, ETA, capacidad de cocina, cobro al repartidor, propina, campañas, WhatsApp saliente, reservas de salón ni sincronización con mesas. Cada tema mantiene su módulo y contrato propio.

## Implementación local y pendientes

La migración `202612240027_delivery_tasks.sql` incorpora clientes efímeros, vínculos temporales, Tasks, orden esperada, enlace único a pedidos y eventos. La migración `202612270001_crm_segments_and_customer_addresses.sql` añade el registro de direcciones y el RPC que crea la dirección junto con su tarea. La migración `202612270002_optional_order_customer_documents.sql` agrega los snapshots DNI/RUC de Delivery y pedidos, extrae el marcador en servidor y actualiza los formatos de ticket existentes. La migración `202612270003_location_scoped_persistent_customers.sql` limita clientes y segmentos a sus sedes, reduce el perfil persistente a nombre, teléfono y permiso nullable de campañas, y habilita seleccionar clientes guardados y sus direcciones en Delivery cuando CRM está activo. El vínculo y el pago sincronizan con los estados operativos de Cocina y Salón según las necesidades activas; si Salón está activo, su entrega al repartidor habilita el siguiente estado de Delivery.

Siguen pendientes conectar las reservas de Salón y la conversión de clientes en CRM, integrar proveedores e IA y completar las etapas de reparto.

## Vistas de Servicio de Delivery

- Administración selecciona una sede en la cabecera. La lista y las nuevas Tareas de Envío corresponden a esa sede.
- Cajero trabaja con su sede asignada, crea y enlaza tareas. Registra pagos desde Flujo de pedidos.
- Repartidor ve los pedidos listos para entregar o en entrega. Puede registrar movimientos de Caja de su sede, registrar el pago del pedido vinculado y marcar la entrega como realizada.
- El registro de pago reutiliza los métodos y la validación de Caja del flujo de pedidos. La entrega y el pago mantienen estados independientes.

## Dirección de entrega

La tarjeta de dirección permite buscar con Geoapify, elegir un resultado y ajustar el punto en el mapa. También requiere un nombre legible para la dirección (por ejemplo, «Casa» o «Trabajo»). Delivery guarda la etiqueta, dirección, referencias, coordenadas y el identificador de Geoapify en `customer_addresses`, enlazada al cliente efímero y a la tarea creada. Al convertir el cliente efímero en ficha CRM, sus direcciones se transfieren a esa ficha. La tarea conserva sus propios valores históricos para que los registros anteriores sigan siendo legibles.

El despliegue necesita una clave de navegador de Geoapify en `geoapify-config.js` o en `BNW_GEOAPIFY_API_KEY` antes de cargar la aplicación. Sin servicio disponible se informa al usuario y se permite ingresar una dirección y referencias manualmente, sin coordenadas.

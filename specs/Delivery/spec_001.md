# Black&White POS — Delivery 001

**Estado:** Primera ruta manual implementada localmente. Migración pendiente de aplicar en el entorno destino. CRM, proveedores y reparto siguen pendientes.  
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
2. El formulario local crea un **cliente efímero**. La selección de un cliente persistente mediante CRM queda pendiente.
3. La orden esperada y el pedido real son registros separados. Un empleado crea el pedido real en Flujo de pedidos y después lo enlaza explícitamente a la Task.
4. El enlace valida restaurante, sede, productos y cantidades esperadas. Un pedido solo puede enlazarse a una Task de Delivery.
5. El enlace no copia ni reemplaza el pedido real. La orden esperada sirve para preparar y comparar el pedido que se registrará; el pedido de Flujo de pedidos es el que se cobra y se inmortaliza.

## Clientes efímeros

`ephemeral_customers` es una lista temporal compartida por Delivery y Salón. Contiene personas que todavía no necesitan una ficha persistente: clientes de Tasks de Delivery y personas con reservas de Salón pendientes de reclamar.

- Una persona efímera se puede usar mientras conserve al menos una Task de Delivery viva o una reserva pendiente de reclamo.
- Al completarse la Task o reclamarse la reserva, se elimina de la lista efímera cuando ya no tenga otro vínculo activo que la necesite.
- CRM puede consultar esta lista y convertir manualmente a una persona en cliente persistente. La conversión conserva los vínculos de sus Tasks y reservas con el nuevo cliente.
- Los datos de contacto se limitan a lo requerido para operar la Task o reserva. Consentimiento, retención detallada y canales de marketing se definen en la especificación de CRM.

## Estados de la Task

La Task tiene estado propio, independiente del estado del pedido:

- **Esperando pedido:** todavía no enlazada a un pedido real.
- **Pedido enlazado:** contiene la referencia al pedido abierto o pagado.
- **Lista para entregar:** ya cumple las reglas de preparación y pago descritas abajo.
- **En entrega:** el equipo de Delivery registró que salió hacia el cliente.
- **Completada:** entrega confirmada; deja de requerir el cliente efímero si no tiene otro vínculo vivo.
- **Cancelada:** caso cancelado con actor, hora y motivo.

La primera ruta local permite crear, enlazar, dejar lista, confirmar la entrega o cancelar una Task con motivo. La etapa «En entrega», sus permisos específicos, prueba de entrega, fallos y devoluciones siguen pendientes. Los eventos conservan actor y hora cuando hay un actor. Si el pedido enlazado se cancela o cambia de modo que ya no coincide, la Task vuelve a esperar un pedido.

## Cocina, pago y disponibilidad para entregar

La configuración de **Cocina** y el requisito de **Delivery** son independientes:

- `kitchen_entry_mode` conserva su función actual: Cocina recibe el pedido al abrirse (`open`) o después del pago (`paid`).
- Delivery tendrá una preferencia `delivery_ready_payment_requirement`: `open` permite marcar listo una vez que el pedido está abierto; `paid` requiere que el pedido esté pagado e inmortalizado.
- Sin Cocina, Cajero puede marcar la Task **Lista para entregar** cuando se cumpla el requisito de pago configurado.
- Con Cocina, además del requisito de pago, el pedido debe estar marcado como preparado en la cola de Cocina. La Task pasa automáticamente a lista cuando se cumplen ambas condiciones, independientemente del orden en que ocurran.
- La contraentrega no se resuelve cambiando `kitchen_entry_mode`: el requisito de pago de la Task y la forma de cobrar son reglas separadas. La política específica de contraentrega queda pendiente.

El servidor debe verificar el estado real y actual del pedido y de Cocina al cambiar la Task a lista. La interfaz no puede marcarla lista si solo conoce una copia desactualizada.

## Roles y acceso inicial

- El espacio de trabajo Delivery requiere que la necesidad Delivery esté activa.
- En la ruta local, Administración y Cajero crean Tasks, enlazan pedidos, confirman entregas o cancelan Tasks con motivo. Pueden marcar **Lista para entregar** cuando no hay Cocina. Repartidor puede consultar las Tasks.
- Las acciones de salida, entrega y registro de fallos del rol Repartidor siguen pendientes.
- Administración configura el requisito de pago para quedar listo. La configuración se muestra solo con Delivery activo.
- CRM es opcional: su ausencia no bloquea Tasks ni clientes efímeros.

## Fuera de la primera base

No se incluyen integración de proveedor, cálculo/cobertura de tarifa, distancia, ETA, capacidad de cocina, cobro al repartidor, propina, campañas, WhatsApp saliente, reservas de salón ni sincronización con mesas. Cada tema mantiene su módulo y contrato propio.

## Implementación local y pendientes

La migración `202612240019_delivery_tasks.sql` incorpora clientes efímeros, vínculos temporales, Tasks, orden esperada, enlace único a pedidos y eventos. La interfaz local permite crear, enlazar y cerrar Tasks y consultar su estado. Las reglas de pago y preparación consultan el pedido y la cola de Cocina. Una vez enlazado, el pedido de Delivery deja de aparecer en la cola de servicio de Salón.

Quedan pendientes aplicar la migración al entorno destino, conectar las reservas de Salón y la conversión de clientes en CRM, integrar proveedores e IA y completar las etapas de reparto.

## Vistas de Servicio de Delivery

- Administración selecciona una sede en la cabecera. La lista y las nuevas Tareas de Envío corresponden a esa sede.
- Cajero trabaja con su sede asignada, crea y enlaza tareas. Registra pagos desde Flujo de pedidos.
- Repartidor ve los pedidos listos para entregar o en entrega. Puede registrar movimientos de Caja de su sede, registrar el pago del pedido vinculado y marcar la entrega como realizada.
- El registro de pago reutiliza los métodos y la validación de Caja del flujo de pedidos. La entrega y el pago mantienen estados independientes.

## Dirección de entrega

La tarjeta de dirección permite buscar con Google Places, elegir un resultado y ajustar el punto en el mapa. Las referencias se guardan junto a la dirección y la ubicación seleccionada. Las tareas existentes con referencias de texto siguen siendo legibles.

El despliegue necesita una clave de navegador de Google Maps en `google-maps-config.js` o en `BNW_GOOGLE_MAPS_API_KEY` antes de cargar la aplicación. Sin servicio disponible se informa al usuario y se permite ingresar una dirección y referencias manualmente, sin coordenadas.

# CRM 001

## Primera versión local

CRM administra fichas persistentes, etiquetas, notas, cumpleaños, contacto y consentimiento comercial. Los clientes temporales de Delivery aparecen por separado y pueden convertirse en persistentes. La conversión conserva el vínculo con las tareas existentes.

Las visitas se vinculan manualmente desde la ficha a pedidos pagados correctos. Los pedidos históricos no se modifican. La ficha muestra visitas y gasto de los pedidos vinculados. Los indicadores consideran únicamente esos vínculos.

## Segmentos

Los segmentos son registros persistentes asociados a un restaurante; cada uno tiene nombre, descripción y miembros seleccionados de sus fichas CRM. Un cliente puede pertenecer a varios segmentos. La lista se administra desde CRM y no se generan segmentos de demostración automáticamente.

## Campañas

Se guardan borradores con nombre, segmento persistente y mensaje. El campo de segmento de versiones previas se conserva por compatibilidad, pero los nuevos borradores se vinculan a `crm_segments`. El envío automático, las integraciones de mensajería, puntos y encuestas quedan para otra entrega. El consentimiento comercial se registra con fecha al seleccionarlo.

## Direcciones

Las direcciones se guardan por restaurante en `customer_addresses`, con nombre legible independiente del ID, dirección, referencias, coordenadas y el identificador de Geoapify. Pueden pertenecer a un cliente efímero o a una ficha persistente; al convertir el cliente efímero, sus direcciones se transfieren a la ficha CRM. Delivery crea cada dirección junto con su tarea y la tarea conserva un vínculo a ella, además de su instantánea histórica.

## Ejecución local

La interfaz utiliza las migraciones `202612240028_crm_core.sql`, `202612260001_crm_access_controls.sql` y `202612270001_crm_segments_and_customer_addresses.sql`. Las tablas y los pedidos solo son accesibles desde el restaurante activo y con el permiso CRM; las operaciones que actualizan miembros o convierten clientes validan el mismo permiso. Los snapshots de DNI/RUC para comprobantes pertenecen al pedido POS y no se copian ni se relacionan con un perfil o vínculo CRM.

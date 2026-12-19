# Setter: sección Datos

## Alcance acordado

La ficha de cada restaurante tendrá estas secciones, en este orden:

1. Cuentas
2. Sedes
3. Necesidades
4. Datos
5. Impresoras

La sección **Datos** permite consultar actividad por mes para un restaurante. Debe mostrar únicamente los meses con actividad registrada. Al abrir un mes, el administrador podrá exportar los datos de ese mes a un archivo Excel con un formato estable o eliminar la información histórica de ese mes.

El mes actual solo se puede exportar. No se debe ofrecer ni aceptar su eliminación. Para los meses anteriores se permiten exportación y eliminación.

## Actividad que debe aparecer en el inventario mensual

- Pedidos pagados y sus líneas, complementos, métodos de pago y correcciones.
- Pedidos abiertos, su cierre/cancelación y datos relacionados con cocina, salón y delivery que tengan fecha de actividad.
- Asistencia: entradas, salidas y correcciones, usando la fecha efectiva del evento y conservando también cuándo se registró/corrigió.
- Alta de cuentas y sedes como eventos históricos.
- Apertura y cierre persistidos de Caja (`cash_sessions`).
- Otros registros operativos con fecha y relación al restaurante que se incorporen a la arquitectura.

Los meses y límites de mes se calculan con la zona horaria del negocio, inicialmente `America/Lima`; no con la zona horaria del navegador ni con UTC. El inventario debe considerar tanto la fecha del suceso como la fecha de registro cuando ambas sean relevantes para auditoría.

## Exportación

La exportación debe ser un `.xlsx` real, no un CSV renombrado. El libro tendrá hojas con nombres y columnas estables, al menos para pedidos, detalle de pedidos, transacciones de Caja, correcciones, asistencia y cambios de cuentas/sedes. Debe incluir identificadores, fechas locales y UTC cuando ayude a auditar, nombres de referencia guardados en los registros, importes y estados. Una hoja de resumen indicará restaurante, mes, zona horaria, fecha de exportación y conteos por tipo.

El formato/versionado del libro se documentará para que exportaciones de meses distintos conserven el mismo esquema. La descarga no debe depender de que existan filas de todas las categorías.

## Eliminación

La eliminación será una operación explícita, confirmada, acotada a un restaurante y mes, atómica y ejecutada en el servidor mediante una función/RPC autorizada. No se permitirá borrar el mes actual aunque se llame a la operación fuera de la interfaz. Debe respetar el orden de dependencias y las restricciones que protegen pedidos y otros registros; no se deben quitar esas restricciones para facilitar la limpieza.

Antes de implementar la operación falta fijar una regla de producto: cuentas y sedes son entidades actuales, no simples movimientos. Sus filas contienen `created_at`, pero borrarlas por mes también podría eliminar accesos, relaciones operativas o referencias. La solución segura es registrar eventos históricos de alta y borrarlos por mes, manteniendo las cuentas/sedes actuales. Si se quiere que limpiar el mes elimine también cuentas o sedes creadas entonces, se debe definir explícitamente qué hacer con las entidades activas y sus referencias.

La eliminación debe devolver un resumen de lo eliminado y no dejar pedidos parcialmente borrados. Se deben conservar las relaciones/cascadas correctas para `orders`, `cash_transactions`, `order_items`, `order_item_addons`, `order_correction_events`, `open_orders`, asistencia y colas/eventos operativos.

## Estado observado en el esquema actual

- Los pedidos pagados están en `orders` y `order_items`; `cash_transactions` contiene asignaciones de pago por pedido/método y sus filas se incluyen en la exportación y purga mensual.
- Los pedidos abiertos están en `open_orders`; también existen registros para colas de cocina, servicio de salón y sus eventos.
- La asistencia está en `attendance_records`, con `occurred_at` y `recorded_at`.
- Cuentas y sedes tienen `created_at`, pero no existe un registro de auditoría independiente para su alta/baja/cambios.
- `cash_sessions` conserva desde su despliegue las aperturas y cierres; `closed_cashier` sigue siendo un estado de pedido, no un historial de turno de caja.

El inventario mensual incluye sesiones de Caja por hora de apertura o cierre, además de las transacciones. No se debe inventar historia anterior al despliegue de `cash_sessions`.

## Implementación entregada localmente

Se implementó localmente la UI, la Edge Function `setter-admin` y la migración `202611280001_setter_monthly_data_console.sql`:

- Orden de pestañas: Cuentas, Sedes, Necesidades, Datos, Impresoras.
- Lista de meses con actividad y conteos en hora de Lima.
- Detalle por mes, descarga `.xlsx` con hojas versionadas por esquema en el código, y acción para purgar meses cerrados.
- El mes actual se bloquea tanto en Setter como en la RPC.
- Se instrumentaron eventos de alta/cambio/baja/reactivación de cuentas y sedes sin incluir identificadores de autenticación ni campos de contraseña en snapshots.
- La purga conserva las cuentas, sedes y pedidos abiertos actuales; elimina pedidos pagados del mes junto con dependencias, asistencia del mes, historial de cuenta/sede, pedidos cerrados seleccionados y ejecuciones de impresión terminales. Las tareas de impresión aún publicadas/tomadas se conservan.
- La asistencia por turnos se purga como una unidad: marcas, notas del turno y ocurrencia sellada. La selección considera el mes laboral del turno y también el mes de las marcas asociadas, para que un turno que cruza de mes no quede incompleto. Los turnos sellados también cuentan en el inventario mensual.
- Las protecciones de inmutabilidad de pedidos solo permiten borrar durante la RPC service-only, no desde clientes autenticados. La purga es transaccional y el servidor rechaza mes actual.

## Límites que deben comunicarse

- `cash_sessions` ya se exporta en una hoja propia y se incluye en el conteo mensual. La purga elimina sesiones históricas solo cuando ya no están referenciadas por pedidos o movimientos de otra fecha.
- Los eventos de cuenta/sede comienzan a registrarse después de aplicar esta migración. No se reconstruye historia antigua que la base no guardó.
- El XLSX `Black&White Setter Data v1` contiene hojas para pedidos pagados, transacciones de Caja, líneas, agregados, correcciones, asistencia, historial de cuentas/sedes, pedidos abiertos/cerrados, cocina, salón e impresión. Fechas se exportan como valores ISO originales, con zona del libro identificada como `America/Lima`.
- **No desplegado ni aplicado en producción desde este entorno.** Antes de activar el botón de borrado en producción, respaldar/exportar meses necesarios, aplicar la migración y desplegar la Edge Function `setter-admin` actualizada. La purga es irreversible.


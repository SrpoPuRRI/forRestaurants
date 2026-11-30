# Black&White POS — Estadísticas 001

**Estado:** `orders`, pagos y estadísticas están implementados con `202611120003_paid_orders_and_statistics.sql`; productos obligatorios y reglas de pago se completan con `202611130001_required_special_products_and_payment_rules.sql`. El propietario confirmó que los últimos cambios se publicaron y funcionan en producción el 13 de noviembre de 2026; verificar el historial remoto si una tarea posterior depende de una migración específica.
**Tipo:** Sección fija para todos los restaurantes.

## Propósito

Dar al restaurante una lectura clara de ventas, operación y desempeño dentro del alcance permitido por el rol.

## Decisión de disponibilidad

Estadísticas siempre está disponible. Qué datos aparecen y qué filtros o comportamientos se ofrecen puede configurarse desde Configuración y depender de las necesidades activas.

## Métricas principales

La vista principal sigue las cuatro métricas de Kffe’to:

1. **Saldo neto:** suma de los pedidos pagados correctos del periodo.
2. **Pedidos pagados:** cantidad de pedidos correctos.
3. **Promedio por pedido:** saldo neto dividido entre pedidos pagados correctos.
4. **Desglose por método de pago:** total agrupado según los métodos guardados en cada pedido pagado.
5. **Pedido de menor importe y pedido de mayor importe:** se calculan sobre pedidos de clientes Correctos que tengan al menos una línea de producto, dentro del día o periodo seleccionado. Ingreso/Egreso independientes y pedidos Erróneos quedan fuera. Si no hay pedidos de clientes, el valor se muestra como «—».

En B&W el desglose usa los métodos de pago habilitados para cobro manual y la instantánea histórica de importes/métodos de cada pedido pagado; un cambio posterior no reclasifica ventas pasadas. Solo se muestra la métrica de desglose cuando hay más de un método habilitado para cobro manual. Si solo está habilitado efectivo, la tarjeta no se renderiza ni aparecen métodos desactivados en ella.

Los indicadores de menor y mayor importe no son topes de cobro: no modifican ni rechazan un pedido. Configuración permite activar cada indicador y decidir si lo ve el administrador y/o los empleados; para empleados se pueden autorizar roles concretos. Cuando están activos, los valores son el menor y mayor total de un pedido de cliente en el periodo seleccionado (si se consulta un solo día, corresponden a ese día). Solo se consideran pedidos Correctos con productos.

## Gráfica y periodos

- En una fecha, mostrar la cantidad de pedidos pagados por hora.
- En un periodo, mostrar la cantidad por día.
- Administrador puede elegir una fecha o un rango, usar accesos rápidos de hoy, ayer, últimos 7 días y últimos 30 días, y filtrar por sede.
- Empleado ve el resumen y los pedidos pagados de su sede para el día operativo de la caja.
- La agrupación de la interfaz sigue la fecha en que se abrió la caja. Si la caja sigue abierta después de medianoche, las operaciones posteriores continúan dentro de ese día operativo. Cada pedido pagado conserva su hora real; no se reemplaza por la fecha de apertura.
- La zona horaria de presentación es **America/Lima**.

## Caja y agrupación por turnos

La caja inicia cerrada. Las aperturas se guardan en `cash_sessions`, con fecha local de Lima, número consecutivo del turno, persona que abrió, hora y fondo inicial. Solo puede existir una sesión abierta por restaurante. Abrir y cerrar exige volver a ingresar la contraseña en la interfaz.

El turno no se cierra solo por llegar a una hora de cierre; la regla acordada es cerrar la sesión cinco minutos antes del comienzo del siguiente turno. Ese cierre automático debe ejecutarse aunque no haya una cuenta conectada, debe cancelar cualquier operación pendiente de cobro y dejar un estado de caja cerrada. **Esta automatización todavía está pendiente** porque no existe una configuración independiente con los horarios de turnos de Caja. Los horarios individuales de asistencia no son fuente de turnos de Caja.

Cada transacción conserva su timestamp real y referencia a `cash_session_id`; cada sesión agrupa las ventas y los movimientos ocurridos durante ese periodo, incluso si cruza medianoche. Estadísticas podrá mostrar separadores visuales por turno, sin cambiar importes ni cálculos. El administrador podrá reabrir excepcionalmente un turno cerrado; esa acción también queda pendiente de su interfaz y regla de auditoría.

## Rankings

Inspirados en Kffe’to, los rankings cuentan **unidades**, no importe de venta, y muestran hasta diez resultados:

- Productos más vendidos.
- Variantes más vendidas, identificadas junto a su producto.
- Agregados más vendidos.
- Una clasificación elegida por configuración: categorías, grupos de categorías o etiquetas. Los grupos de categorías siguen la detección de Kffe’to a partir de las relaciones entre categorías y productos.

Los rankings se calculan únicamente con pedidos pagados correctos. Se mantienen las reglas de Configuración sobre qué rankings se muestran al administrador y cuáles puede ver cada rol. Cuando ningún ranking está habilitado o visible para el rol, no se renderiza sección ni mensaje vacío.

No se incluirán métricas de costos, márgenes, inventario ni mermas en este módulo: B&W no lleva inventario y esas métricas no forman parte del modelo actual de Kffe’to.

## Pedidos pagados

La sección visible se llama **Pedidos pagados** y muestra los pedidos del periodo, incluidos los que fueron corregidos o marcados erróneos. Conservan su timestamp real, quedan claramente marcados y los erróneos **no participan** en saldo neto, cantidad de pedidos, promedio, gráfica ni rankings. Al abrir el detalle se muestra el estado, el actor y el timestamp; la corrección de pagos no lleva motivo.

Los pedidos marcados erróneos se conservan en Pedidos pagados en vez de eliminarse. B&W muestra quién confirmó el cambio y cuándo; corregir un pago no exige motivo. El contexto del empleado va en sus notas.

## Rankings y acceso por rol

Desde Configuración, el administrador puede activar o desactivar Rankings. Si están activos, elige qué rankings se muestran:

- Productos más vendidos.
- Variantes más vendidas.
- Agregados más vendidos.
- Clasificación más vendida: categorías, grupos de categorías o etiquetas.

Para activar el ranking por categorías, también debe elegir y guardar una categoría válida. Sin esa selección, el ranking por categorías permanece desactivado.

La opción **Empleados ven rankings** controla el acceso del personal. Si está desactivada, los rankings solo son visibles para el administrador. Si está activada, el administrador puede asignar el mismo conjunto de rankings a todos los roles o configurar el conjunto permitido para cada rol por separado. La edición por rol se abre desde el control de edición de ese rol en Configuración. Para el ranking de clasificación, Configuración permite escoger categorías, grupos de categorías o etiquetas.

La visibilidad de rankings no amplía el acceso de los empleados a los datos diarios. La fecha de la vista se determina por la apertura de caja, incluso cuando la caja cruza medianoche. El servidor debe aplicar el mismo alcance de sede y caja que la interfaz.

## Pendientes

La sección Estadísticas está siempre disponible para todos los restaurantes. Sus indicadores y filtros pueden configurarse; las necesidades opcionales solo pueden cambiar su comportamiento, no desactivarla.

Los reportes leen el timestamp de cada pedido pagado y el método histórico asociado a cada importe. No hace falta duplicar una fecha operativa en cada fila de pedidos pagados: la interfaz agrupa por la fecha de apertura de caja.

La interfaz de Caja se abre desde un botón circular del encabezado de Flujo de pedidos; en Caja, el mismo control vuelve al flujo. Caja empieza cerrada, solicita contraseña y fondo inicial al abrir, y contraseña al cerrar. La apertura y el cierre se persisten en `cash_sessions`; cada ciclo abre un turno numerado por fecha local de Lima. Solo puede existir una caja abierta por restaurante. El servidor, no la interfaz, es quien confirma el estado.

La migración `202611290001_cash_transactions.sql` crea `cash_transactions`; `202611290002_cash_sessions_and_order_gates.sql` añade la persistencia de Caja y bloqueos operativos. Al registrar un pedido pagado, cada método con importe positivo genera un movimiento de entrada independiente, asociado al pedido y a la sesión de Caja vigente. El movimiento conserva un solo método de pago y no requiere concepto. El total vendido se calcula desde `orders`; el saldo de Caja se calcula desde el fondo inicial y los movimientos, por lo que ambos importes se muestran por separado. La función `list_cash_transactions` restringe la lectura al restaurante y sede permitidos. Caja lee hasta 100 registros recientes y ofrece actualización manual. El registro de pagos manuales desligados de un pedido desde Caja sigue deshabilitado.

`open_cash_session`, `close_cash_session` y `get_cashier_status` controlan el ciclo persistido. Los triggers de la base exigen Caja abierta para crear, modificar o pagar pedidos, incluso si la operación llega desde otro cliente. Si el restaurante necesita Salón, también exige al menos una mesa configurada. Al cerrar Caja, todos los pedidos que sigan abiertos se cancelan en la misma operación, dejan de aparecer en la lista activa y sus tareas pendientes de Cocina/Salón se cancelan; las mesas quedan libres si no tienen otro trabajo activo. Los pedidos cancelados se conservan como historial y no se reactivan al abrir el siguiente turno. La apertura/cierre exige revalidar la contraseña desde la interfaz.

El horario semanal de cada sede, configurado al crear o editar la sede, es la única fuente de horario operativo. La Caja de una sede solo se puede abrir dentro de sus intervalos configurados. La implementación de Caja debe validar ese horario en servidor y asociar cada sesión a una sede; el esquema actual limita la sesión abierta al restaurante y aún no aplica esta regla por sede.

**Pendiente para completar los turnos automáticos:** la aplicación aún no tiene una configuración de turnos de Caja independiente. `account_schedules` son horarios individuales de asistencia y no deben reinterpretarse como turnos del restaurante. Por eso esta entrega numera los ciclos de apertura manualmente por día, pero no programa el cierre automático cinco minutos antes de otro turno, no cancela operaciones pendientes en ese instante y no incluye la reapertura excepcional de un turno cerrado. Hace falta definir una fuente de horarios de turno de Caja antes de activar esa automatización. El arqueo y el registro de pagos manuales no asociados a pedidos también siguen pendientes.

Las devoluciones se registran como transacciones aparte y no se confunden con corregir el estado de un pedido pagado. El tipo y concepto de devolución lo determina el procedimiento del restaurante.

La configuración actual de base de datos solo guarda `rankings_categories`; falta migrar los ajustes para guardar qué tipo de clasificación se eligió (categorías, grupos o etiquetas) y los permisos por rol correspondientes.

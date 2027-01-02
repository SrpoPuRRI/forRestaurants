# Black&White POS — Estadísticas 001

**Estado:** `orders`, pagos y estadísticas están implementados con `202611120003_paid_orders_and_statistics.sql`; productos obligatorios y reglas de pago se completan con `202611130001_required_special_products_and_payment_rules.sql`. El propietario confirmó que los últimos cambios se publicaron y funcionan en producción el 13 de noviembre de 2026; verificar el historial remoto si una tarea posterior depende de una migración específica.
**Tipo:** Sección fija para todos los restaurantes.

## Propósito

Dar al restaurante una lectura clara de ventas, operación y desempeño dentro del alcance permitido por el rol.

## Decisión de disponibilidad

Estadísticas siempre está disponible. Qué datos aparecen y qué filtros o comportamientos se ofrecen puede configurarse desde Configuración y depender de las necesidades activas.

La lectura de Estadísticas está autorizada para cualquier cuenta activa, sin importar el rol y sin depender de que tenga un turno en curso. Toda cuenta no administradora, incluidos roles especializados como Social Manager, ve exclusivamente el día actual en su sede; la ausencia de pedidos de hoy no habilita mostrar el día anterior. Administración conserva selector de fechas y sedes. En empleados, las consultas operativas que incluyen sede se limitan a su sede asignada. Esta autorización es de lectura y no concede permisos para operar pedidos, pagos ni Caja. La migración 202612230001_statistics_read_access_all_roles.sql alinea las políticas y RPC de lectura con esta regla.

En el gráfico horario de un día, el desplazamiento horizontal inicial se coloca en la hora de apertura del primer turno de Caja registrado para ese día. Si no existe turno de Caja ese día, comienza a las 08:00. La consulta del inicio del turno se hace mediante `stats_first_cash_shift_start`; la sesión de Caja no se expone directamente al cliente.

## Métricas principales

La vista principal sigue las cuatro métricas de Kffe’to:

1. **Saldo neto:** suma de los pedidos pagados correctos del periodo.
2. **Pedidos pagados:** cantidad de pedidos correctos.
3. **Promedio por pedido:** saldo neto dividido entre pedidos pagados correctos.
4. **Desglose por método de pago:** total agrupado según los métodos guardados en cada pedido pagado.
5. **Pedido de menor importe y pedido de mayor importe:** se calculan sobre pedidos de clientes Correctos que tengan al menos una línea de producto, dentro del día o periodo seleccionado. Ingreso/Egreso independientes y pedidos Erróneos quedan fuera. Si no hay pedidos de clientes, el valor se muestra como «—».

En B&W el desglose parte de las instantáneas históricas de cada pedido pagado, pero solo presenta métodos habilitados globalmente y disponibles en las sedes incluidas en el filtro. Si se selecciona una sede, se usan sus métodos activos; si se eligen todas las sedes, se presenta la unión de los métodos activos en ellas. Los importes de cada método se suman solo en pedidos de sedes donde ese método está disponible. Si solo Efectivo está habilitado, no se muestra el desglose; si hay dos o más métodos pertinentes, se muestran únicamente esos métodos. Cambiar la configuración no reescribe los pedidos históricos.

Los indicadores de menor y mayor importe no son topes de cobro: no modifican ni rechazan un pedido. Configuración permite activar cada indicador y decidir si lo ve el administrador y/o los empleados; para empleados se pueden autorizar roles concretos. Cuando están activos, los valores son el menor y mayor total de un pedido de cliente en el periodo seleccionado (si se consulta un solo día, corresponden a ese día). Solo se consideran pedidos Correctos con productos.

## Gráfica y periodos

- En una fecha, mostrar la cantidad de pedidos pagados por hora.
- En un periodo, mostrar la cantidad por día.
- Administrador puede elegir una fecha o un rango, usar accesos rápidos de hoy, ayer, últimos 7 días y últimos 30 días, y filtrar por sede.
- Empleado ve el resumen y los pedidos pagados de su sede para el día operativo de la caja.
- La agrupación de la interfaz sigue la fecha en que se abrió la caja. Si la caja sigue abierta después de medianoche, las operaciones posteriores continúan dentro de ese día operativo. Cada pedido pagado conserva su hora real; no se reemplaza por la fecha de apertura.
- La zona horaria de presentación es **America/Lima**.

## Caja y agrupación por turnos

La Caja inicia cerrada por sede. Las aperturas se guardan en `cash_sessions`, con sede, fecha local de Lima, número consecutivo del turno, persona que abrió, hora y fondo inicial. Solo puede existir una sesión abierta por sede. Abrir y cerrar desde B&W exige volver a ingresar la contraseña en la interfaz. Excepción objetivo: si un producto de pago integrado informa mediante un evento verificable que la caja del ecosistema fue abierta o cerrada, B&W sincroniza el estado de la sede asociada sin pedir una segunda contraseña; la sesión registra el origen externo y el evento. Esta integración aún no está implementada ni confirmada para CulqiFull.

El turno se cierra automáticamente cinco minutos antes del siguiente periodo de atención configurado para la sede. El horario semanal de la sede (`location_hours`) es la fuente de esos periodos; los horarios individuales de asistencia no lo son. Supabase revisa el vencimiento cada minuto, aunque no haya una cuenta conectada. Al cerrar cambia la sesión a `auto_closed`, conserva todos los pagos ya registrados y cancela los pedidos abiertos y sus entradas operativas pendientes, liberando las mesas correspondientes. Si una ejecución programada se retrasa, la siguiente revisión detecta que el inicio del siguiente periodo ya pasó y cierra la sesión. La migración `202612070001_cash_statistics_and_shift_close.sql` instala la reconciliación.

Cada transacción conserva su timestamp real y referencia a `cash_session_id`; cada sesión agrupa las ventas y los movimientos ocurridos durante ese periodo, incluso si cruza medianoche. Estadísticas podrá mostrar separadores visuales por turno, sin cambiar importes ni cálculos. El administrador podrá reabrir excepcionalmente un turno cerrado; esa acción también queda pendiente de su interfaz y regla de auditoría.

### Indicadores de Caja y conciliación

Los displays operativos aparecen encima de la primera fila de métricas y solo para cuentas con acceso a Flujo de pedidos. Si ninguna sede tiene un periodo de `location_hours` en curso, no aparece ningún display. Si una sede sí tiene turno en curso y Caja sigue cerrada, Administrador ve un aviso por sede; Cajero ve «Tu turno ya comenzó, abre la caja»; otro empleado con acceso a pedidos ve que el turno comenzó y que debe comunicarse con el cajero encargado o las autoridades competentes. Cuando la Caja abre, ese aviso se sustituye por el resumen operativo de la sesión. Administrador puede ver una tarjeta por cada sede con turno actual; el empleado solo ve su sede. Al cerrar la Caja, desaparece su resumen. El estado se actualiza al entrar, al volver a la pestaña y cada 15 segundos mientras la sección permanece visible.

La Caja de la sede no abierta no genera un display en Estadísticas si tampoco tiene un turno en curso. El estado de turno se calcula con el horario semanal de la sede, incluidos los cruces de medianoche. Los roles sin acceso a Flujo de pedidos no consultan ni ven estos displays, aunque puedan leer sus demás estadísticas.

Con Caja abierta, la tarjeta incluye turno, hora y actor de apertura, fondo inicial, ventas pagadas entre todos los métodos, transacciones manuales, transacciones automáticas, saldo neto de transacciones y efectivo esperado. El efectivo esperado se calcula como fondo inicial más ingresos de efectivo menos egresos de efectivo.

Los ingresos manuales de Caja deben quedar relacionados con un registro de pago de un pedido pagado. Al consultar un periodo, si existe al menos un ingreso manual de un turno que no esté anexado a un pedido pagado, Estadísticas muestra claramente: **«No todos los pagos están relacionados a un pedido pagado»**, con sede, turno, cantidad e importe sin vincular. El aviso no esconde ni excluye esos ingresos del saldo. Los días con estos ingresos también aparecen como fechas seleccionables en Estadísticas aunque no tengan pedidos. Los ingresos automáticos sin vincular no disparan ese aviso. Durante la fase de observación, los movimientos Culqi permanecen sin sede ni turno y están excluidos de Caja y Estadísticas; solo aparecen en Configuración. Las consultas se hacen mediante RPC con permisos de Estadísticas y ámbito de sede validado por la base.

La fase actual no comparte los movimientos Culqi entre sedes ni los muestra en la Caja normal: se mantienen sin asignar hasta confirmar un identificador estable del terminal. Después de implementar el enrutamiento, cada movimiento deberá pertenecer a una sola sede y solo esa sede podrá verlo y anexarlo a un pedido. Se vinculará completo a un solo pedido; no se dividirá entre pedidos. Al consultar turnos, el total de ventas, los ingresos vinculados y los movimientos automáticos pendientes de la sede deben distinguirse.

El pedido pagado conserva también una instantánea del nombre visible de cada método/cuenta usado, y cada transacción conserva su etiqueta al momento de creación. Cambiar o retirar una cuenta bancaria no debe cambiar cómo se presentan registros existentes. Para los registros anteriores a esta instantánea, la migración rellena la mejor etiqueta disponible; si la cuenta ya había sido renombrada o retirada, el nombre original no se puede reconstruir desde la clave histórica por sí sola.

La purga mensual elimina pedidos por fecha de pago y transacciones por su fecha real. Una transacción ligada a un pedido de otro mes no se elimina en cascada al purgar el mes del pedido: se conserva su registro financiero y se limpia solamente el enlace al pedido eliminado. La transacción aparece entonces como ingreso sin pedido asociado; un ingreso manual conservado vuelve a activar el aviso de conciliación del turno.

## Rankings

**Estado:** esta sección conserva el diseño de destino, pero su implementación/configuración queda pospuesta a **Estadísticas 3.0**. No describe una capacidad que deba darse por terminada en la versión actual.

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

Las reglas siguientes son el alcance previsto para Estadísticas 3.0; no son requisito del motor de promociones ni de la siguiente prueba del flujo de pedidos.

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

La interfaz de Caja se abre desde un botón circular del encabezado de Flujo de pedidos; en Caja, el mismo control vuelve al flujo. Caja empieza cerrada, solicita contraseña y fondo inicial al abrir, y contraseña al cerrar. La apertura y el cierre se persisten en `cash_sessions`; cada ciclo abre un turno numerado por fecha local de Lima y sede. Solo puede existir una caja abierta por sede. El servidor, no la interfaz, es quien confirma el estado. El Administrador puede elegir entre las sedes y cada opción indica si la Caja está abierta, si hay turno con Caja cerrada o si no hay turno. Puede filtrar transacciones por una fecha con el calendario, limitado a fechas con actividad. El empleado queda fijado a su sede y al día actual. La vista operativa del encabezado se limita al total de ventas entre métodos y la hora de apertura; el detalle ampliado de la sesión se consulta en Estadísticas.

La migración `202611290001_cash_transactions.sql` crea `cash_transactions`; `202611290002_cash_sessions_and_order_gates.sql` añade la persistencia de Caja y bloqueos operativos. La migración `202612030001_manual_cash_payment_flow.sql` habilita el registro manual de ingresos/egresos y el anexo atómico de ingresos a pedidos pagados. Cada transacción conserva un solo método, importe, sentido, modalidad, sede, turno y operador; la nota es opcional y el pedido pagado no duplica su libro. El total vendido se calcula desde `orders`; el saldo de Caja se calcula desde el fondo inicial y las transacciones, por lo que ambos importes se muestran por separado. La RPC de historial filtra por restaurante, sede y fecha en hora de Lima; otra RPC devuelve las fechas con actividad para el selector. El registro manual desligado del pedido está habilitado mientras la Caja está abierta.

`open_cash_session`, `close_cash_session` y `get_cashier_status` controlan el ciclo persistido. Los triggers de la base exigen Caja abierta para crear, modificar o pagar pedidos, incluso si la operación llega desde otro cliente. Si el restaurante necesita Salón, también exige al menos una mesa configurada. Al cerrar Caja, todos los pedidos que sigan abiertos se cancelan en la misma operación, dejan de aparecer en la lista activa y sus tareas pendientes de Cocina/Salón se cancelan; las mesas quedan libres si no tienen otro trabajo activo. Los pedidos cancelados se conservan como historial y no se reactivan al abrir el siguiente turno. La apertura/cierre exige revalidar la contraseña desde la interfaz.

El horario semanal configurado al crear o editar cada sede es la única fuente de horario operativo. Una Caja pertenece a una sede y solo puede abrirse dentro de un intervalo válido de esa sede. El horario puede permanecer sin definir o solo tener días cerrados mientras se configura; en esos estados Caja no puede abrirse. Para abrirla se requiere al menos un periodo abierto completo y válido. Un día abierto debe tener uno o más periodos con entrada y salida; no se aceptan horas iguales, una salida anterior a la entrada sin activar el cruce nocturno, periodos superpuestos ni días abiertos incompletos. Cada periodo dura al menos 20 minutos y las horas avanzan en intervalos de 10 minutos. Si la salida es al día siguiente, se activa «Terminar turno el día siguiente». El siguiente día queda abierto por arrastre hasta esa salida y no requiere otra entrada si no tiene horario propio. Si el siguiente día sí tiene periodos, estos deben comenzar entre 20 y 60 minutos después de la salida nocturna. La base valida las nuevas reglas al guardar horarios; la migración no reescribe horarios existentes ni modifica el criterio con el que una Caja usa el horario ya guardado. La base también verifica la hora local de Lima al abrir Caja; la validación de interfaz no es la autoridad final. Cada sesión queda asociada a su sede y los pedidos/movimientos se consultan dentro de la Caja de esa sede. Cerrar Caja cancela los pedidos abiertos de esa sede.

La reapertura excepcional de un turno cerrado y el arqueo siguen pendientes. Los turnos automáticos usan los periodos semanales configurados para la sede; los horarios individuales de `account_schedules` no intervienen.

Las devoluciones se registran como transacciones aparte y no se confunden con corregir el estado de un pedido pagado. El tipo y concepto de devolución lo determina el procedimiento del restaurante.

Los cambios para persistir el tipo de ranking elegido (categorías, grupos o etiquetas) y sus permisos por rol quedan pospuestos a **Estadísticas 3.0**. No forman parte de la versión actual ni del trabajo inmediato del motor de promociones.

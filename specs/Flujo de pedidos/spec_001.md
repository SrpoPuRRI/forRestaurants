# Black&White POS — Flujo de pedidos 001

**Estado:** Borrador inicial  
**Tipo:** Sección fija para todos los restaurantes.

## Propósito

Registrar pedidos de todos los canales del restaurante y conducirlos desde su creación hasta su entrega y cobro.

## Decisión de disponibilidad

Flujo de pedidos siempre está disponible. Las necesidades opcionales pueden cambiar el flujo, los canales y las integraciones disponibles, pero no quitan la sección. Sus propios comportamientos configurables se administran desde Configuración.

## Alcance por especificar

- Pedido en salón, mostrador, para llevar, recojo y delivery.
- Varios pedidos abiertos, notas, productos, variantes, agregados, combos y descuentos.
- División y combinación de cuentas y pagos.
- Estados del pedido, tiempos, canal de origen y cancelaciones autorizadas.
- Integración con Salón, Cocina y Pagos cuando esos módulos estén activos.

## Decisiones compartidas

- El flujo debe respetar funciones activas, rol, restaurante y sede.
- Las capacidades de cocina y mesas pueden activarse independientemente.
- El flujo de impresión de Kffe’to POS no se adopta como diseño predeterminado.
- Las opciones llamadas antes «importe mínimo/máximo» no limitan el pago. Son indicadores de pedido de menor/mayor importe en Estadísticas y no pueden bloquear ni rechazar un cobro.

### Acciones del encabezado del pedido

- El encabezado muestra las acciones en este orden: **Imprimir**, **Promociones** y **Notas**, omitiendo las que no correspondan.
- **Imprimir** solo se muestra para un pedido publicado. La acción está reservada y deshabilitada mientras se termina de pulir el algoritmo de impresión iniciado desde un pedido en Black&White; este pendiente no corresponde a BPrint ni modifica su impresión automática.
- **Promociones** aparece en un pedido abierto cuando el motor encuentra al menos una opción elegible o cuando hay una promoción por cupón que puede verificarse al ingresar el código. El sistema vuelve a calcular después de cambios en productos, cantidades, variantes o agregados.
- La base vuelve a evaluar la promoción al guardar y cobrar. El descuento baja el monto que se cobra; no se registra como un egreso de Caja. Si el pedido recibe productos por BCGC, esos productos quedan ligados al reclamo y se suman al total promocional.
- **Notas** permanece disponible para pedidos nuevos y publicados.

### DNI/RUC opcional desde la nota

La detección se limita a las notas de **Flujo de pedidos** y **Delivery**; no se ejecuta sobre notas de empleados, clientes, promociones, direcciones, Cocina, Salón ni otros módulos. No requiere CRM, no crea una ficha de cliente y no enlaza el pedido con `crm_order_links`.

El cajero agrega `...` seguido inmediatamente por exactamente ocho dígitos ASCII (`0`–`9`). El servidor extrae el DNI y calcula un RUC de persona natural con `10 + DNI + dígito verificador`, aplicando módulo 11 a los diez primeros dígitos con pesos `5,4,3,2,7,6,5,4,3,2`; si el resultado de `11 - residuo` es 10, se usa 0, y si es 11, se usa 1. Por ejemplo, `...12345678` produce `10123456781`; el DNI no se usa como dígito verificador ni se confirma el estado del RUC ante SUNAT.

Si no hay marcador, DNI y RUC quedan nulos. Más de una coincidencia válida se rechaza como ambigua. El DNI/RUC pagado se conserva como snapshot separado de `orders` para que las consultas resumidas de CRM no lo expongan; antes del pago se conserva en `open_orders`, y no se agrega a una persona efímera o persistente.

El marcador se elimina de la nota guardada del pedido pagado y de la nota operativa de Delivery; el DNI no se imprime. Los tickets tienen una sección opcional **RUC del cliente**, activada por defecto, que solo muestra el valor calculado cuando existe. Las notas enviadas a Cocina, Salón e impresión no incluyen el marcador.

### Métodos y canales de pago por sede

La caja y el pago de pedidos ofrecen solo métodos habilitados globalmente y asignados a la sede del pedido o del turno. Efectivo es obligatorio y está disponible en todas las sedes activas. Si se deshabilita un método o se quita una sede de su lista, deja de ofrecerse para nuevos ingresos y pagos manuales allí; la base vuelve a validar la disponibilidad al crear una transacción. Los ingresos que ya existen en una caja pueden seguir anexándose a un pedido de su propia sede aunque el método haya sido deshabilitado después. Los registros históricos y sus snapshots nunca cambian por editar la configuración.

## Referencia investigada: Ingreso y Egreso en Kffe’to POS

Esta sección resume el comportamiento observado en el código y las migraciones locales de Kffe’to POS (solo lectura; no se modificó ese proyecto). Es una referencia para decidir el flujo de Black&White, no una aprobación para copiar su esquema de una sola cafetería.

- El catálogo distingue productos normales de los productos especiales `income` (**Ingreso**) y `expense` (**Egreso**). Kffe’to crea un producto de cada tipo y una variante `Monto variable` con precio cero. El importe se introduce al añadir la transacción; por eso no se trata como inventario ni como un precio fijo de catálogo.
- En el pedido, los especiales aparecen primero en el menú sin filtros. Al seleccionar uno, se abre un formulario propio. Cada transacción especial usa cantidad uno, no admite agregados y requiere un importe manual mayor que cero, con hasta dos decimales. El concepto es opcional y se conserva como snapshot.
- Ingreso se guarda con importe positivo. Egreso se guarda con importe negativo. Ambos se pueden incluir junto con productos normales o en un pedido que solo contenga transacciones de ingreso/egreso. Su línea conserva el nombre del producto, variante, concepto, importe firmado y medio de pago.
- En el pago, las líneas normales se pueden asignar a un solo medio global o dividir mediante porcentaje entre Yape y efectivo. Cada línea especial se asigna completa a Yape o a efectivo; no se reparte. Una opción de sincronización propaga el medio global a los especiales, y cada especial puede cambiarse individualmente.
- La base vuelve a calcular precios de productos y agregados desde el catálogo, valida la cantidad, el tipo de producto, el importe manual y el método de pago, y registra cabecera y líneas en una transacción. La suma de asignaciones Yape/efectivo de todas las líneas debe coincidir con la cabecera. Los detalles pagados son inmutables.
- Egreso tiene además un camino de corrección. Si se inicia en un pedido vacío y se deja el importe en cero/vacío, la interfaz muestra pagos Correctos de hoy y ayer para la sede permitida. Elegir uno no registra un nuevo egreso: la RPC marca Erróneo el pedido original e inserta un evento con autor, snapshot del nombre, motivo y hora. El importe original permanece en el historial y se excluye de métricas limpias. Si se introduce un importe mayor que cero, el formulario vuelve al egreso normal.
- La lista de candidatos y la corrección están protegidas por usuario, rol y sede en la RPC. La ventana de corrección de producción permite hoy y ayer; el flujo antiguo limitado a hoy fue reemplazado por la migración de ventana de corrección.

### Estado de la implementación en Black&White

Las decisiones propias de B&W para los productos especiales son:

- Cada restaurante nace con exactamente un producto **Ingreso** y uno **Egreso**, cada uno con su variante de monto variable. Son productos obligatorios: no se crean desde el editor normal del catálogo y no se pueden eliminar. La creación ocurre como parte de la creación del restaurante.
- Para pagar el pedido, el modal muestra como opciones los métodos habilitados para cobro manual en ese restaurante. **Efectivo siempre está habilitado**; Yape y los demás medios dependen de la configuración. Cada línea especial se asigna completa a un medio.
- Corregir un pago consiste en marcar el pedido pagado original como erróneo y conservarlo en el historial; no exige escribir un motivo. El contexto de desempeño o conducta se registra en las notas del empleado.
- Un Egreso no se interpreta automáticamente como una devolución ni activa por sí mismo una corrección. Si un restaurante acuerda representar devoluciones con un producto, ese producto/concepto se registra por separado según su procedimiento interno; su representación concreta en el catálogo queda pendiente de definir.

La interfaz y Estadísticas consultan `public.orders`; el flujo manual nuevo usa `record_paid_order_manual`/`pay_open_order_manual`, que envuelven la creación del pedido y sus transacciones en una sola operación. Las RPC antiguas son internas y no deben invocarse desde el cliente. `202611120003_paid_orders_and_statistics.sql` implementa pedidos pagados, líneas, agregados, snapshots históricos, eventos de corrección y pedidos abiertos. `202611130001_required_special_products_and_payment_rules.sql` agrega Ingreso/Egreso obligatorios, efectivo obligatorio y correcciones sin motivo. Verifica el historial remoto antes de asumir que una migración posterior está aplicada.

La interfaz carga los métodos manuales habilitados del restaurante al abrir el formulario de Ingreso/Egreso y el modal de pago. El efectivo aparece siempre y no se puede desactivar; la base también lo fuerza. Al corregir, la interfaz no solicita ni manda un motivo; el evento conserva actor y hora. El catálogo solo permite crear productos normales, y la base impide borrar, renombrar, cambiar de tipo o desactivar Ingreso/Egreso y su variante obligatoria. El saldo del pago nuevo se puede repartir entre varios métodos manuales activos; las divisiones históricas siguen siendo snapshots.

## Colas operativas opcionales

## Cierre automático de Caja y operaciones pendientes

Cinco minutos antes del siguiente periodo de atención de la sede, Supabase cierra automáticamente la sesión de Caja aunque no haya cuentas conectadas. La revisión corre cada minuto. El cierre conserva pagos ya confirmados y cancela los pedidos abiertos; solicitudes que intenten operar después reciben `cash_session_closed`. La migración `202612070001_cash_statistics_and_shift_close.sql` instala el proceso. No se usa `closedCashier` como resultado de un pago.

**Decisión de limpieza al cerrar Caja:** el cierre vacía la vista operativa del turno en Flujo de pedidos, Cocina, Salón y Delivery. Esto es una limpieza del workspace, no una eliminación de registros: se conservan las tareas, pedidos, estados y eventos exactamente como correspondan al momento del cierre. En particular, una tarea de Delivery no se marca como completada ni cancelada solo para despejar la vista. Al iniciar el siguiente turno, los workspaces comienzan vacíos y el número visible de pedido vuelve a **N.° 1** para esa nueva sesión de Caja. Los pagos e historial financiero continúan conservados.

La limpieza de workspace se distingue de los cambios de negocio que ya ocurren al cerrar Caja: los pedidos POS abiertos se cancelan según la regla existente. La futura implementación debe evitar que esa limpieza marque como completados o cambie artificialmente los estados de Cocina, Salón o Delivery; debe conservar las filas y permitir consultar su estado histórico.

**Estado de implementación:** el cierre de Caja y la cancelación de pedidos abiertos ya existen. El cierre también marca las entradas de Cocina, Salón y Delivery como fuera del workspace del turno, sin borrar filas ni cambiar sus estados; el siguiente turno consulta solo entradas no limpiadas. La purga por antigüedad de Cocina quedó desactivada.

El ciclo principal de pedidos conserva los pedidos abiertos y los pedidos pagados. Las colas de preparación y servicio son capas opcionales: solo se crean/consultan cuando el restaurante tiene activa la necesidad correspondiente. Si no están activas, el pedido sigue el flujo normal sin pasar por esas colas.

Flujo acordado como base:

- Con **Cocina** activa, los pedidos que entren a preparación aparecen en su cola. Cocina los prepara y marca como listos.
- Si también está activo **Salón**, un pedido listo pasa a la cola de Salón para que un mesero lo sirva.
- Si hay **Salón** pero no **Cocina**, los pedidos entran al flujo de Salón sin una etapa de preparación en Cocina.
- Sin Salón, no existe cola de servicio de Salón; sin Cocina, no existe cola de preparación.
- Las tablas de colas serán específicas por restaurante y no reemplazarán las entidades de pedidos abiertos/pagados; las referenciarán.
- Los pedidos deben identificar la mesa para Cocina y Salón: con un piso se muestra **Mesa N**; con varios, **Piso N · Mesa N**.
- La forma física de la cola sigue pendiente: una tabla compartida con etapa (Cocina/Salón) o tablas separadas. También falta decidir cómo cada entrada enlaza un pedido abierto frente a un pedido pagado.

Configuración debe determinar si cada flujo recibe los pedidos desde el pedido abierto (antes de pagar) o desde el pedido pagado. La selección puede ser distinta para Cocina y Salón. Delivery tiene configuración separada: debe poder definirse si se envía a preparar cuando el pedido de Delivery recibe pago virtual. Los controles serán independientes (checkboxes); el detalle de estados de pago y condiciones exactas queda pendiente.

## Diferencias por combinación de necesidades

Las reglas finales están pendientes de definición para estas combinaciones:

- **Solo Salón:** si se integra desde un pedido abierto, el mesero podría recibirlo antes de que esté listo. Hay que definir cómo evitarlo, por ejemplo mediante un estado de espera, un retraso u otra regla.
- **Solo Cocina:** definir qué ocurre después de que Cocina marca el pedido listo, al no existir Salón.
- **Cocina + Delivery sin Salón:** definir entrega/recogida y cómo el pago virtual habilita el envío a preparación.
- **Cocina + Salón + Delivery:** definir cómo conviven las colas de Cocina, servicio en Salón y pedidos de Delivery.

Los datos y estados de una cola deben respetar el restaurante, sede, canal y permisos. Desactivar una necesidad oculta su cola y bloquea nuevas transiciones por ese flujo, pero conserva pedidos y registros existentes. Al cerrar Caja se ocultan del workspace las entradas del turno, sin convertir su estado en «completado» ni borrar su historial.

## Registro vigente de pedidos pagados

### Nueva semántica del pago (decisión 2026-12-01)

Esta decisión reemplaza la interpretación anterior de los diez espacios como pares de importe/método dentro del pedido. El límite de diez representa **hasta diez ingresos de Caja anexados al pedido pagado**. La fila de movimiento/ingreso es la fuente de sus datos (importe, método o cuenta receptora, modalidad, origen, hora y, si aplica, proveedor); el pedido conserva referencias a esos ingresos y su total de venta. No se duplica en el pedido un desglose independiente que pueda contradecir el libro de Caja.

Al abrir **Registrar pago**, la interfaz permite seleccionar hasta diez ingresos de la Caja de la sede y turno actuales. Se pueden anexar ingresos manuales y automáticos disponibles desde que se abrió ese turno. Un ingreso ya anexado a otro pedido no puede reutilizarse. Si la suma de los ingresos elegidos no alcanza el importe pendiente del pedido, se elige cómo cubrir el saldo usando solo métodos manuales activos; cada importe asignado al saldo crea un nuevo ingreso/movimiento manual de Caja y se anexa también al pedido. No se permite cubrir de más. El registro debe validar en una sola operación el importe pagado, el saldo y las referencias anexadas, con precisión de céntimos.

El máximo de diez aplica al conjunto final de transacciones de ingreso/salida anexadas: ingresos seleccionados previamente en Caja, transacciones generadas por productos especiales durante el pago y movimientos nuevos para cubrir el saldo. La interfaz debe calcular el espacio restante y el servidor debe imponer el límite atómicamente. Si la combinación requiere más de diez, no se registra el pedido parcialmente: se informa el límite y se permite corregir la selección.

Los productos especiales **Ingreso** y **Egreso** siguen pudiendo incluirse o no en un pedido. Al confirmar el pago, cada línea especial genera una transacción de Caja con su método manual y su importe; una línea Ingreso incrementa el flujo y una línea Egreso lo reduce. Esas transacciones generadas se anexan al mismo pedido y consumen el límite de diez. El Egreso es siempre manual; no se crea como transacción automática. La representación monetaria existente en la base usa importe positivo más dirección `in`/`out`; el signo negativo es la semántica de negocio de un egreso, no debe romper las restricciones de importe positivo del libro.

**Regla contable acordada:** el subtotal de productos estándar se cubre con ingresos libres seleccionados y/o ingresos manuales creados al confirmar el pago. Las líneas especiales conservan su importe firmado: Ingreso genera una entrada y aumenta el total; Egreso genera una salida y reduce el total. El neto de las transacciones ligadas debe coincidir con el total del pedido. Egreso se descuenta una sola vez, sin cobrarlo nuevamente al cliente.

### Cuentas receptoras y modalidades

- Efectivo: siempre disponible para ingresos manuales y egresos manuales.
- Yape: puede recibir ingresos manuales. Solo puede habilitarse como automático cuando exista al menos un ecosistema integrado de Culqi, Izipay o Niubiz asociado a una cuenta bancaria receptora del restaurante. La confirmación de Yape se origina en ese ecosistema; no se escucha la app de Yape ni se infiere un abono directo. Si no existe dicha asociación, Yape es exclusivamente manual.
- Plin: exclusivamente manual. Nunca se ofrece el modo automático desde su configuración, aunque exista una cuenta Interbank integrada. Esa cuenta puede recibir eventos automáticos del ecosistema para sus propias operaciones; ello no convierte Plin en una integración automática.
- Cuentas bancarias: hasta tres por restaurante. Al configurar una cuenta se elige un banco de esta lista cerrada: BCP, BBVA, Interbank, Scotiabank o Mibanco. En este modelo, las cuentas bancarias se usan para ingresos automáticos y cada una necesita un ecosistema de cobro compatible asociado a esa cuenta. No son opciones manuales para cubrir el saldo del pedido.

**Eliminar o desactivar una cuenta bancaria:** cada cuenta admite un solo ecosistema, elegido al configurarla; cuando queda conectado, el selector para elegir otro ecosistema desaparece. Desactivar una cuenta bancaria existente equivale a solicitar su eliminación y exige confirmar la contraseña. La baja queda pendiente hasta guardar los cambios; si se reactiva antes de guardar, se cancela la baja. Si se vuelve a desactivar, se solicita nuevamente la contraseña. Al guardar una baja integrada, se eliminan en una operación atómica la credencial del proveedor, la autenticación del webhook, las sedes disponibles y la configuración actual del método. La base impide borrar la configuración mientras aún quede una credencial conectada.

La eliminación de un método jamás borra, cambia ni desvincula transacciones manuales, transacciones automáticas ni pedidos pagados. Esos registros conservan sus datos históricos y la clave de método que tenían al registrarse; borrar la configuración vigente solo elimina la opción para cobros futuros. Volver a configurar esa posición no debe usarse para alterar el historial.
- Una cuenta Interbank puede ser también la cuenta receptora asociada a Plin, o Plin puede apuntar a una cuenta distinta. La relación debe guardarse explícitamente; no se deduce del nombre del método.

Solo los métodos manuales activados aparecen al crear movimientos manuales en Caja y al elegir cómo cubrir un saldo restante. Los ingresos automáticos nacen de eventos verificados de los ecosistemas aprobados; no se pueden crear desde la interfaz.

### Compatibilidad del modelo de datos

Los pedidos históricos conservan sus arreglos de importes, métodos y modalidades para poder leerse. Para pagos nuevos, `cash_transactions` es la fuente del desglose operativo y sus filas se enlazan al pedido; los arreglos de `orders` se recalculan como snapshot compatible. La UI permite configurar hasta tres cuentas; `202612040002_third_bank_account_and_payment_breakdown.sql` habilita la tercera clave en base y RPCs. Cada ingreso se reserva de forma atómica y no puede reutilizarse en otro pedido. La integración con proveedores aún no está implementada.

### Flujo manual implementado (2026-12-03)

La migración `202612030001_manual_cash_payment_flow.sql` y el cliente web implementan el recorrido manual actual. Como el guard de `orders` protege los pedidos pagados, la rutina de pago solo puede completar su clave idempotente una vez y escribir el snapshot final si coincide exactamente con el libro `cash_transactions`. `202612040001_allow_manual_payment_finalization.sql` permite esas dos actualizaciones verificadas y conserva el rechazo de cualquier otra mutación.

- Caja permite registrar **Ingreso** o **Egreso** manual con Efectivo, Yape o Plin habilitados para operación manual. Importe debe ser positivo con dos decimales como máximo; nota es opcional. Los bancos son solo automáticos y Plin nunca ofrece automático.
- El servidor valida restaurante, sede, sesión abierta, permiso, método activo y una clave idempotente. Repetir una solicitud no vuelve a crear el registro.
- Registrar pago consulta ingresos no asociados del turno y sede actuales. El cajero puede anexar hasta diez referencias incluyendo las líneas especiales; cada ingreso solo puede asociarse a un pedido una vez. El saldo del subtotal de productos se distribuye entre uno o más métodos manuales, creando una transacción por asignación, y la suma debe cuadrar exactamente.
- Ingreso/Egreso especial conserva su propia transacción ligada a la línea del pedido. Una restricción única por pedido y línea evita duplicar esa transacción si se reintenta el proceso. Egreso se refleja como salida y se resta una vez del total neto del libro.
- El pedido pagado conserva sus campos de desglose como compatibilidad histórica, pero en pagos nuevos se recalculan desde las transacciones enlazadas. Estadísticas muestra el desglose de cabecera y ya no repite el snapshot antiguo en cada línea; los métodos visibles se limitan a los habilitados en la sede del pedido, y se agrupan claves históricas equivalentes (por ejemplo, `bank_transfer` con `bank_account_1`).
- Las RPC antiguas que pagaban sin anexar las transacciones fueron revocadas al cliente; las operaciones nuevas se hacen mediante `record_paid_order_manual` y `pay_open_order_manual`.
- Los eventos automáticos no se crean desde la interfaz. La recepción inicial de Culqi se implementa mediante la Edge Function `culqi-integration`; solo registra un ingreso tras autenticar el webhook y verificar el cargo en la API del proveedor. La migración `202612040003_culqi_automatic_payment_ingestion.sql` agrega la tabla de credenciales cifradas y protege la activación de cuentas bancarias automáticas.

Algunos ecosistemas permiten corregir o revertir operaciones desde sus propias plataformas. Queda por investigar qué eventos de corrección ofrecen, cómo se identifican y si el modelo de Caja puede reflejarlos sin borrar el ingreso original ni perder la referencia al pedido. Hasta resolverlo, una corrección externa no debe suponerse ni automatizarse.

El registro vigente persiste cada pedido pagado con su timestamp, total y desglose de pagos. El cobro permite asignar al pedido un método o dividir el importe entre varios:

- Hay hasta diez espacios de importe por pedido pagado, cada uno expresado en soles con céntimos. Los espacios no usados quedan vacíos; no es obligatorio completar los diez.
- Un arreglo ordenado junto al desglose identifica el método de pago correspondiente a cada espacio. La posición del elemento del arreglo corresponde a la posición del importe.
- El arreglo guarda los tipos de método efectivos en el momento del pago, obtenidos de la configuración del restaurante. Es una instantánea histórica: cambiar después los métodos disponibles no altera cómo se interpretan pedidos pagados anteriores.
- El total del pedido pagado es igual a la suma de los importes usados. Cada importe y el total se representan con precisión de dos decimales, sin cálculos monetarios de punto flotante.
- Un pedido pagado puede tener un solo importe ocupado o varios cuando se paga en partes. Los importes vacíos no cuentan para el total.

La descripción anterior de las diez posiciones como métodos/importe directos se conserva para interpretar datos históricos. Para cobros nuevos rige la semántica de ingresos de Caja anexados descrita arriba. La UI y base admiten hasta tres cuentas; `202612040002_third_bank_account_and_payment_breakdown.sql` ya habilita la tercera clave. La Edge Function procesa el evento esperado y verifica el cargo por API, pero todavía no se ha confirmado que CulqiFull POS entregue ese evento ni que la consulta API permita recuperar su cargo. Culqi confirmó que los comercios POS prueban desde el equipo físico y no cuentan con el entorno de prueba de los comercios online. Se espera respuesta a una consulta técnica antes de una prueba autorizada. Izipay, Niubiz y correcciones externas siguen pendientes.

En la fase actual de verificación de Culqi, cada movimiento automático permanece sin asignación de sede. El panel de configuración consulta el cargo mediante la API y muestra fecha, importe, moneda, estado y campos candidatos de terminal/producto. La lista de campos y sus valores es temporal en la interfaz y no se guarda en la base. Aún falta mostrar los campos originales del webhook en la misma vista, también sin persistirlos. CulqiPanel muestra un ID de terminal en su reporte POS, pero el esquema público del cargo no documenta explícitamente ese campo; por eso cada candidato se compara manualmente contra la misma venta en CulqiPanel. No hay controles para asignar el movimiento ni debe aparecer en Caja. La regla por sede se implementará después de confirmar que existe un identificador estable y coincide con los registros del proveedor.

**Política de pagos automáticos:** Black&White solo soportará confirmaciones automáticas provenientes de productos aprobados de los ecosistemas Culqi, Izipay o Niubiz. La confirmación debe llegar mediante un mecanismo autorizado del proveedor y quedar vinculada de forma verificable a la operación correspondiente. No se soporta inferir pagos ni escuchar notificaciones de una app, SMS, correo, captura de pantalla o movimientos bancarios externos. Los abonos directos a una cuenta receptora, incluidos Yape y Plin, son manuales salvo que la transacción se haya iniciado mediante un producto aprobado e integrado de esos ecosistemas. Ese producto solo confirma su propia operación; no habilita la escucha de otros abonos directos.

La capacidad histórica admite hasta diez espacios de importe. En adelante, el límite se interpreta como hasta diez transacciones anexas por pedido. El flujo manual está implementado localmente mediante la migración indicada arriba. Durante la prueba física, los movimientos Culqi quedan sin sede y solo aparecen en la configuración de esa integración; no se ofrecen en Caja ni se pueden anexar a pedidos. La migración `202612160002_culqi_unassigned_observation_not_in_cashier.sql` aplica esta exclusión en las consultas de Caja y en el selector de ingresos. Una vez confirmado un identificador estable del terminal, se definirá e implementará la asignación por sede. Correcciones de proveedor siguen pendientes.

## Caja y transacciones: dirección acordada

- **Transacción** es el nombre explícito de cada evento/pago que entra o sale de Caja. No se usará «movimiento» como nombre alternativo para ese registro.
- Cada ingreso de Caja debe identificar si es manual o automático y su método/cuenta receptora. Ingreso automático solo se crea desde una confirmación verificada de Culqi, Izipay o Niubiz; el registro manual directo en Caja usa exclusivamente los métodos manuales habilitados.
- Caja será el espacio de trabajo para consultar transacciones recibidas automáticamente de un proveedor y para capturar pagos manuales. El registro manual desde Caja está implementado mediante `create_manual_cash_transaction`.
- Al registrar el pago se seleccionan y anexan hasta diez ingresos existentes de la Caja del turno actual, sean manuales o automáticos y aún no asociados. El saldo del subtotal de productos que falte se cubre con métodos manuales; esas transacciones se crean solamente dentro de la operación que confirma el pedido. Si falla una validación, todo se revierte y no queda un ingreso parcial.
- **Pedido pagado** es el registro del pedido para Estadísticas, historial, detalle de productos y análisis de ventas. **Transacción** es el registro de la operación de pago; puede relacionarse con un pedido, pero ambos conceptos no son intercambiables.
- `orders` conserva snapshots para compatibilidad histórica; `cash_transactions` es el libro operativo para transacciones nuevas y guarda método, importe, dirección, modalidad, sede, turno y operador. La migración manual enlaza esas filas al pedido de forma atómica.
- La Caja empieza cerrada; solicita contraseña al abrir/cerrar y fondo inicial al abrir. Muestra la hora, el responsable y los importes por origen mientras permanece abierta. El estado de apertura, monto inicial y responsable siguen siendo temporales y no se guardan aún.
- La vista Caja consulta `list_cash_transactions`, que aplica permisos por restaurante y sede, muestra hasta 100 transacciones recientes y permite refrescar la lista. El registro manual directo está implementado. Estadísticas avisa por sede y turno cuando quedan ingresos manuales sin anexar a un pedido; la conciliación integral con cajas externas y reversas de proveedores sigue pendiente.
- **Sincronización de caja externa:** si el ecosistema configurado ofrece eventos verificables de apertura y cierre de su caja, B&W refleja esos eventos en la sesión de Caja vinculada a su sede sin pedir una segunda contraseña. La acción realizada desde B&W sigue su autenticación habitual. Guardar una integración o recibir un evento de pago no equivale a recibir un evento de apertura/cierre. Cada evento externo debe conservar origen, identificador del terminal/comercio, hora e identificador de evento, y procesarse una sola vez. Este comportamiento es un requisito de producto pendiente de integración, no una capacidad vigente.
- El acceso a Caja y el retorno a Flujo de pedidos usan un botón circular en el encabezado (`circularOnHeader`).
- Caja no muestra subtítulo ni aviso de prototipo. Flujo de pedidos tampoco muestra «Selecciona productos del menú para empezar» cuando no hay un pedido activo. El icono de Caja es una caja registradora; el de retorno es una hoja/lista de pedidos. Se consideran alternativas un billete/moneda para Caja y una cesta o lista para Flujo de pedidos.

## Ajustes de permisos desde Configuración

- Los controles llamados antes importe mínimo/máximo pertenecen a Estadísticas: activan la vista del pedido de cliente Correcto de menor/mayor importe del periodo y los permisos para verlo. No definen topes de compra ni valores que bloqueen un pago.
- El administrador puede habilitar correcciones de pagos para sí mismo y, de forma independiente, para empleados. Si se habilitan para empleados, selecciona explícitamente los roles autorizados. Las devoluciones registradas se representan como transacciones separadas, mediante el producto/concepto que acuerde cada restaurante.
- Los permisos deben validarse en el servidor; ocultar o mostrar botones según el rol no es suficiente.

## Pendientes

Completar y probar el ciclo real del pedido en estas rutas: Delivery con y sin Cocina; Cocina con y sin Salón; eventos imprimibles; pedidos para llevar; reservas y consulta de sus listas; anulaciones/cambios cuando el pedido ya avanzó; y pérdida de conexión. Verificar que los registros que se inmortalizan sigan apareciendo en la interfaz mientras su información todavía sea útil para consulta, relación o resolución de la operación. Probar también el apagado y reactivación de necesidades opcionales desde Configuración: debe cambiar el acceso, conservar datos y permitir volver al módulo al reactivarlo. Los módulos deben integrarse mediante contratos claros; no se requiere una capa especial de coordinación global.

En pagos siguen pendientes la recepción de pagos automáticos, arqueo/reapertura y decidir cómo reflejar correcciones o reversiones de proveedores. Las correcciones de pedidos no piden motivo. Si un restaurante registra una devolución, usa una transacción separada con el tipo/concepto correspondiente.

## Snapshots de agregados/promociones y protección de pedidos abiertos

Las migraciones `202612230005_catalog_retention_and_open_order_guards.sql` y `202612240001_complete_catalog_promotions.sql` conservan la selección comercial en el momento del pago. Cada agregado pagado guarda su nombre, cantidad, precio unitario e importe en `order_item_addons`. Cada reclamo de promoción pagado conserva nombre, regla, código, importe y autorización en `order_promotion_claims`; las líneas relacionadas conservan el ID y snapshot de la promoción. El historial no depende de que sigan existiendo las filas actuales de `addons` o promociones.

Los pedidos abiertos mantienen los IDs de agregado y variante promocional en su JSON de líneas. La base impide apagar Agregados o Promociones mientras algún pedido abierto use esa función. También impide eliminar un agregado o pausar/eliminar una promoción concreta que esté en un pedido abierto. Al pagar o cancelar el pedido, se puede repetir el cambio. Los pedidos abiertos se validan al crear y cada vez que se actualizan, de modo que no puedan incorporar una selección después de apagar la función o quitar su vínculo con el producto.

El borrado de un agregado es una operación atómica que retira vínculos activos y referencias de restauración de productos antes de borrar la fila del agregado. El historial pagado mantiene sus snapshots y su referencia opcional al agregado se separa. El borrado de una promoción elimina su variante promocional cuando no tiene pedidos abiertos que la usen; el historial pagado conserva nombre y precio, y su referencia opcional a la variante se separa. Una variante promocional usada como base por otra promoción no se puede borrar.

### Cambios acordados para la interfaz de Promociones

La vista deja de tener la pestaña y sección «Reglas de apilamiento». En la parte superior de la pestaña Promociones habrá un control de seis pasos: 1, 2, 3, 4, 5 o Ilimitado, que limita cuántas promociones puede reclamar un pedido. La definición detallada de condiciones y consecuencias se encuentra en `specs/Catálogo/spec_001.md`.

### Evaluación y reclamo de promociones en el pedido

Al cambiar líneas del pedido (agregar/quitar productos, editar cantidad/variante/agregados), las promociones aplicadas se retiran para que un descuento anterior no quede ligado a una composición distinta; el flujo informa al colaborador y vuelve a evaluar las promociones activas. Solo aparece el botón compacto con SVG de porcentaje, a la izquierda de Notas, si hay por lo menos una promoción reclamable para la composición actual. El botón abre una lista de promociones elegibles; cada entrada muestra el resumen generado de condiciones/consecuencias, la aclaración escrita por Admin y la acción Aplicar promoción.

Un pedido puede reclamar una misma promoción más de una vez cuando vuelve a satisfacer sus condiciones, siempre que quede capacidad en su máximo individual por pedido y en el límite global del restaurante. El límite global prevalece y bloquea reclamos adicionales al alcanzarse. Los reclamos aplicados quedan en el pedido abierto; sus snapshots inmutables se consolidan al pagar. La base valida de nuevo condiciones, importes, productos de una tupla, códigos, agregados y límites durante el guardado y el cobro.

El periodo de vigencia usa instantes con minuto: el inicio se activa al llegar al minuto configurado y la caducidad deja de estar vigente al llegar a su minuto. El inicio debe quedar al menos cinco minutos después del instante actual; la interfaz recalcula este mínimo continuamente y reajusta la selección si el paso del tiempo la hace inválida. La caducidad se programa al menos veinte minutos después del inicio. Los lapsos dentro de un día solo comparan la hora del momento y no usan ese margen de programación.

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

La interfaz y Estadísticas consultan `public.orders`; el flujo de pago usa `record_paid_order`/`pay_open_order`. `202611120003_paid_orders_and_statistics.sql` implementa pedidos pagados, líneas, agregados, snapshots de pagos, eventos de corrección y RPC de pedidos abiertos. `202611130001_required_special_products_and_payment_rules.sql` agrega Ingreso/Egreso obligatorios, efectivo obligatorio y correcciones sin motivo. El propietario confirmó el 13 de noviembre de 2026 que los últimos cambios están en producción y funcionan; si un cambio posterior depende del estado del esquema, confirma la migración en el historial remoto.

La interfaz carga los métodos manuales habilitados del restaurante al abrir el formulario de Ingreso/Egreso y el modal de pago. El efectivo aparece siempre y no se puede desactivar; la base también lo fuerza. Al corregir, la interfaz no solicita ni manda un motivo; el evento conserva actor y hora. El catálogo solo permite crear productos normales, y la base impide borrar, renombrar, cambiar de tipo o desactivar Ingreso/Egreso y su variante obligatoria. La UI de pago global admite métodos manuales configurados; la división de productos estándar sigue siendo Yape/Efectivo.

## Colas operativas opcionales

## Cierre automático de Caja y operaciones pendientes

Al acercarse el cambio al siguiente turno a menos de cinco minutos, el proceso automático de Caja puede cancelar operaciones pendientes que dependan de una Caja abierta. Esto es preventivo y no afirma que el flujo actual tenga una operación pendiente de ese tipo. Si en el futuro el cierre afecta una operación, su resultado devuelve `closedCashier` en lugar de éxito o una fecha; se trata como error y no se incluye en Estadísticas. Una cola u otro flujo que espere ese resultado debe manejarlo como error y cerrar su espera. El camino normal de pedidos no debería generar `closedCashier`. Se avisa al administrador que respetar los horarios evita estas cancelaciones y datos operativos erróneos.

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

Los datos y estados de una cola deben respetar el restaurante, sede, canal y permisos. Desactivar una necesidad oculta su cola y bloquea nuevas transiciones por ese flujo, pero conserva pedidos y registros existentes.

## Registro vigente de pedidos pagados

### Nueva semántica del pago (decisión 2026-12-01)

Esta decisión reemplaza la interpretación anterior de los diez espacios como pares de importe/método dentro del pedido. El límite de diez representa **hasta diez ingresos de Caja anexados al pedido pagado**. La fila de movimiento/ingreso es la fuente de sus datos (importe, método o cuenta receptora, modalidad, origen, hora y, si aplica, proveedor); el pedido conserva referencias a esos ingresos y su total de venta. No se duplica en el pedido un desglose independiente que pueda contradecir el libro de Caja.

Al abrir **Registrar pago**, la interfaz permite seleccionar hasta diez ingresos de la Caja de la sede y turno actuales. Se pueden anexar ingresos manuales y automáticos disponibles desde que se abrió ese turno. Un ingreso ya anexado a otro pedido no puede reutilizarse. Si la suma de los ingresos elegidos no alcanza el importe pendiente del pedido, se elige cómo cubrir el saldo usando solo métodos manuales activos; cada importe asignado al saldo crea un nuevo ingreso/movimiento manual de Caja y se anexa también al pedido. No se permite cubrir de más. El registro debe validar en una sola operación el importe pagado, el saldo y las referencias anexadas, con precisión de céntimos.

El máximo de diez aplica al conjunto final de transacciones de ingreso/salida anexadas: ingresos seleccionados previamente en Caja, transacciones generadas por productos especiales durante el pago y movimientos nuevos para cubrir el saldo. La interfaz debe calcular el espacio restante y el servidor debe imponer el límite atómicamente. Si la combinación requiere más de diez, no se registra el pedido parcialmente: se informa el límite y se permite corregir la selección.

Los productos especiales **Ingreso** y **Egreso** siguen pudiendo incluirse o no en un pedido. Al confirmar el pago, cada línea especial genera una transacción de Caja con su método manual y su importe; una línea Ingreso incrementa el flujo y una línea Egreso lo reduce. Esas transacciones generadas se anexan al mismo pedido y consumen el límite de diez. El Egreso es siempre manual; no se crea como transacción automática. La representación monetaria existente en la base usa importe positivo más dirección `in`/`out`; el signo negativo es la semántica de negocio de un egreso, no debe romper las restricciones de importe positivo del libro.

**Regla contable aún por cerrar:** las transacciones de productos especiales se anexan al pedido y cuentan dentro del máximo de diez, pero debe precisarse si participan en el cálculo del saldo que el cliente debe pagar o si su efecto contable se registra aparte de los ingresos que cubren la venta. En particular, no se debe restar dos veces un Egreso: una vez como línea que cambia el total del pedido y otra vez como salida de Caja. La nueva RPC debe implementar la regla que se confirme.

### Cuentas receptoras y modalidades

- Efectivo: siempre disponible para ingresos manuales y egresos manuales.
- Yape: puede recibir ingresos manuales. Solo puede habilitarse como automático cuando exista al menos un ecosistema integrado de Culqi, Izipay o Niubiz asociado a una cuenta bancaria receptora del restaurante. La confirmación de Yape se origina en ese ecosistema; no se escucha la app de Yape ni se infiere un abono directo. Si no existe dicha asociación, Yape es exclusivamente manual.
- Plin: exclusivamente manual. Nunca se ofrece el modo automático desde su configuración, aunque exista una cuenta Interbank integrada. Esa cuenta puede recibir eventos automáticos del ecosistema para sus propias operaciones; ello no convierte Plin en una integración automática.
- Cuentas bancarias: hasta tres por restaurante. Al configurar una cuenta se elige un banco de esta lista cerrada: BCP, BBVA, Interbank, Scotiabank o Mibanco. En este modelo, las cuentas bancarias se usan para ingresos automáticos y cada una necesita un ecosistema de cobro compatible asociado a esa cuenta. No son opciones manuales para cubrir el saldo del pedido.
- Una cuenta Interbank puede ser también la cuenta receptora asociada a Plin, o Plin puede apuntar a una cuenta distinta. La relación debe guardarse explícitamente; no se deduce del nombre del método.

Solo los métodos manuales activados aparecen al crear movimientos manuales en Caja y al elegir cómo cubrir un saldo restante. Los ingresos automáticos nacen de eventos verificados de los ecosistemas aprobados; no se pueden crear desde la interfaz.

### Cambio pendiente en la arquitectura de datos

La implementación actual no satisface todavía esta semántica: `orders` guarda arreglos de importes, claves de método y modalidades; existen solo dos espacios de cuentas bancarias; el flujo manual no anexa ingresos preexistentes y la interfaz de pago dividido está limitada a Yape/efectivo. Esta decisión requiere una migración que convierta el desglose en relaciones con transacciones de Caja (hasta diez por pedido), aumente la configuración a tres cuentas bancarias y modele bancos, ecosistema asociado, modalidad/origen e idempotencia de eventos. La transición debe conservar la lectura histórica de los pedidos ya pagados y no reutilizar un ingreso en dos pedidos.

Algunos ecosistemas permiten corregir o revertir operaciones desde sus propias plataformas. Queda por investigar qué eventos de corrección ofrecen, cómo se identifican y si el modelo de Caja puede reflejarlos sin borrar el ingreso original ni perder la referencia al pedido. Hasta resolverlo, una corrección externa no debe suponerse ni automatizarse.

El registro vigente persiste cada pedido pagado con su timestamp, total y desglose de pagos. El cobro permite asignar al pedido un método o dividir el importe entre varios:

- Hay hasta diez espacios de importe por pedido pagado, cada uno expresado en soles con céntimos. Los espacios no usados quedan vacíos; no es obligatorio completar los diez.
- Un arreglo ordenado junto al desglose identifica el método de pago correspondiente a cada espacio. La posición del elemento del arreglo corresponde a la posición del importe.
- El arreglo guarda los tipos de método efectivos en el momento del pago, obtenidos de la configuración del restaurante. Es una instantánea histórica: cambiar después los métodos disponibles no altera cómo se interpretan pedidos pagados anteriores.
- El total del pedido pagado es igual a la suma de los importes usados. Cada importe y el total se representan con precisión de dos decimales, sin cálculos monetarios de punto flotante.
- Un pedido pagado puede tener un solo importe ocupado o varios cuando se paga en partes. Los importes vacíos no cuentan para el total.

La descripción anterior de las diez posiciones como métodos/importe directos se conserva solo para interpretar datos históricos. Para cobros nuevos rige la semántica de ingresos de Caja anexados descrita arriba. La configuración objetivo ofrece Efectivo, Yape manual/condicionalmente automático, Plin manual y hasta tres cuentas bancarias automáticas vinculadas a un ecosistema aprobado. Esta configuración objetivo todavía no está implementada.

**Política de pagos automáticos:** Black&White solo soportará confirmaciones automáticas provenientes de productos aprobados de los ecosistemas Culqi, Izipay o Niubiz. La confirmación debe llegar mediante un mecanismo autorizado del proveedor y quedar vinculada de forma verificable a la operación correspondiente. No se soporta inferir pagos ni escuchar notificaciones de una app, SMS, correo, captura de pantalla o movimientos bancarios externos. Los abonos directos a una cuenta receptora, incluidos Yape y Plin, son manuales salvo que la transacción se haya iniciado mediante un producto aprobado e integrado de esos ecosistemas. Ese producto solo confirma su propia operación; no habilita la escucha de otros abonos directos.

La capacidad histórica admite hasta diez espacios de importe. En adelante, el límite se interpreta como hasta diez transacciones de ingreso anexas por pedido. La interfaz y la base actuales siguen con el modelo histórico hasta que se implemente la migración y el nuevo flujo. El pago automático, la selección/anexado de ingresos existentes, el saldo manual genérico y el tratamiento de correcciones de proveedor están pendientes.

## Caja y transacciones: dirección acordada

- **Transacción** es el nombre explícito de cada evento/pago que entra o sale de Caja. No se usará «movimiento» como nombre alternativo para ese registro.
- Cada ingreso de Caja debe identificar si es manual o automático y su método/cuenta receptora. Ingreso automático solo se crea desde una confirmación verificada de Culqi, Izipay o Niubiz; el registro manual directo en Caja usa exclusivamente los métodos manuales habilitados.
- Caja será el espacio de trabajo para consultar transacciones recibidas automáticamente de un proveedor y para capturar pagos manuales. El registro manual desde Caja aún no está habilitado.
- Al registrar el pago se seleccionan y anexan hasta diez ingresos existentes de la Caja del turno actual, sean manuales o automáticos y aún no asociados. El saldo que falte se cubre con uno o más métodos manuales; eso crea los ingresos de Caja correspondientes. El pedido pagado referencia esas transacciones y su suma debe igualar el total.
- **Pedido pagado** es el registro del pedido para Estadísticas, historial, detalle de productos y análisis de ventas. **Transacción** es el registro de la operación de pago; puede relacionarse con un pedido, pero ambos conceptos no son intercambiables.
- Actualmente la estructura persiste importes/métodos en `orders` y `cash_transactions` como libro separado; la migración `202611290001_cash_transactions.sql` registra asignaciones de pedidos. El objetivo nuevo es que los pagos nuevos apunten a filas del libro y que esas filas sean la fuente del desglose. Ingreso y Egreso son transacciones de entrada y salida, respectivamente. Se requiere reemplazar la duplicación actual mediante una migración compatible con el historial.
- La Caja empieza cerrada; solicita contraseña al abrir/cerrar y fondo inicial al abrir. Muestra la hora, el responsable y los importes por origen mientras permanece abierta. El estado de apertura, monto inicial y responsable siguen siendo temporales y no se guardan aún.
- La vista Caja consulta `list_cash_transactions`, que aplica permisos por restaurante y sede, muestra hasta 100 transacciones recientes y permite refrescar la lista. El registro manual directo desde Caja y la conciliación aún no están implementados.
- El acceso a Caja y el retorno a Flujo de pedidos usan un botón circular en el encabezado (`circularOnHeader`).
- Caja no muestra subtítulo ni aviso de prototipo. Flujo de pedidos tampoco muestra «Selecciona productos del menú para empezar» cuando no hay un pedido activo. El icono de Caja es una caja registradora; el de retorno es una hoja/lista de pedidos. Se consideran alternativas un billete/moneda para Caja y una cesta o lista para Flujo de pedidos.

## Ajustes de permisos desde Configuración

- Los controles llamados antes importe mínimo/máximo pertenecen a Estadísticas: activan la vista del pedido de cliente Correcto de menor/mayor importe del periodo y los permisos para verlo. No definen topes de compra ni valores que bloqueen un pago.
- El administrador puede habilitar correcciones de pagos para sí mismo y, de forma independiente, para empleados. Si se habilitan para empleados, selecciona explícitamente los roles autorizados. Las devoluciones registradas se representan como transacciones separadas, mediante el producto/concepto que acuerde cada restaurante.
- Los permisos deben validarse en el servidor; ocultar o mostrar botones según el rol no es suficiente.

## Pendientes

Definir el ciclo completo de borradores, estados de cocina/salón/delivery, anulaciones y comportamiento cuando falte conexión. En pagos siguen pendientes el registro manual desde Caja, la recepción de pagos automáticos, anexar hasta diez ingresos existentes al pedido, generar los ingresos manuales del saldo y los de productos especiales dentro de la misma operación atómica, migrar de arreglos a referencias de transacción, ampliar a tres cuentas bancarias, persistir apertura/cierre, arqueo y decidir cómo reflejar correcciones/reversiones de los proveedores. Las correcciones de pedidos no piden motivo. Si un restaurante registra una devolución, usa una transacción separada con el tipo/concepto correspondiente.

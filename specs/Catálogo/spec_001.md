# Black&White POS — Catálogo 001

**Estado:** Motor y editor de promociones implementados en interfaz y RPC. La migración `202612240008_cartwide_trigger_and_repeated_claims.sql` cambia Cart Wide a un monto gatillo recurrente, descarta el máximo del carrito y convierte promociones guardadas al nuevo formato. Falta recorrer un flujo real con pedidos y datos de un restaurante antes de darlo por probado en operación.
**Tipo:** Sección fija para todos los restaurantes.

## Propósito

Administrar la oferta que el restaurante vende en sus diferentes sedes y canales.

## Decisión de disponibilidad

Catálogo siempre está disponible. Las necesidades opcionales pueden cambiar disponibilidad, sedes o canales de venta; no convierten Catálogo en una sección opcional. Sus opciones se administran desde Configuración > Catálogo y el POS debe obedecer los valores guardados en `restaurants`.

## Alcance por especificar

- Productos, categorías, variantes, modificadores, agregados y combos.
- Precio, descripción, foto, impuestos, disponibilidad y orden de presentación.
- Menús por sede, horario o canal.
- Importación, cambios masivos y archivo de productos.
- Relación con ingredientes e inventario si esos módulos están activos.

## Permisos por rol

El acceso de **Cocinero** incluye Catálogo. Los permisos dentro de Catálogo se separan por tipo de objeto y operación:

- **Promociones:** Admin puede crearlas, verlas, editarlas y eliminarlas. El resto del personal con acceso a Catálogo puede ver el detalle; no puede crear, editar ni eliminar. Las promociones no tienen acción de pausa o desactivación. Una promoción Invalidada solo se puede consultar y eliminar.
- **Clasificación:** Cocinero y cualquier otra cuenta de personal que tenga acceso efectivo a Catálogo pueden crear, editar y eliminar categorías, etiquetas y sus relaciones de clasificación. Esto incluye clasificar los productos de comida. Admin conserva estas facultades.
- **Productos y precios:** el personal no puede crear ni eliminar productos, ni editar precios de productos, variantes, agregados o promociones. El personal tampoco obtiene permiso de gestión de productos por poder clasificar o cambiar stock. Los demás campos editables de producto no quedan autorizados por esta regla.
- **Disponibilidad de stock:** el personal con acceso a Catálogo puede marcar como fuera de stock y volver a marcar disponible cualquier elemento que el POS exponga como vendible (producto, variante o agregado). Admin conserva la administración completa.

La autorización debe comprobarse en el servidor/base de datos además de ocultar o deshabilitar acciones en la interfaz. La regla existente que limita todas las escrituras de Catálogo a Admin debe sustituirse por permisos específicos para clasificación y disponibilidad; no debe abrir escritura de precios o de datos de producto al personal.

## Opciones habilitables desde Configuración

El administrador puede habilitar o deshabilitar estas capacidades del Catálogo:

- **Agregados:** administrar agregados que se ofrecen junto con productos y que pueden seleccionarse en un pedido.
- **Grupos de categorías** (`catalog_category_groups_enabled`): cuando está habilitado, el POS puede inferir y ofrecer grupos en el selector de categorías. Cuando está apagado, el selector muestra categorías normales y no expone filtros ni etiquetas de grupo.
- **Promociones** (`catalog_promotions_enabled`): habilita su administración en Catálogo y su selección explícita en el POS. Si está apagada, se oculta la sección y no se ofrecen variantes promocionales.

Estas opciones no convierten Catálogo en una necesidad opcional. Si **Agregados** (`catalog_addons_enabled`) está apagado, el POS oculta su pestaña de administración, impide asignarlos/crearlos desde el editor de productos y no los ofrece al configurar nuevas líneas de pedido. Los registros de agregados se conservan. Las relaciones vivas con productos se quitan durante el apagado, y cada producto guarda los IDs que tenía en `last_addons_settings` para restaurarlas al volver a activar la función.

## Límite acordado

El Catálogo no administra impresoras ni formatos de tickets. Esos ajustes vivirán en Configuración.

## Modelo y disponibilidad

La migración `202611100001_restaurant_catalog.sql` crea un catálogo aislado por `restaurant_id`: `categories`, `tags`, `products`, `variants`, `addons`, `product_categories`, `product_tags`, `product_addons` y `variant_locations`. Las tablas aplican RLS por restaurante. La migración `202612230004_catalog_role_permissions.sql` añade el permiso de clasificación del rol Cocinero, limita su alcance a categorías/etiquetas y sus relaciones, y conserva productos, variantes, agregados y promociones bajo permisos administrativos, salvo los cambios específicos de disponibilidad. Las variantes pertenecen a un producto y pueden ofrecerse por sede. Un producto activo debe conservar al menos una variante.

En B&W, `is_active` expresa disponibilidad para vender, no visibilidad del catálogo. Un producto, variante o agregado marcado fuera de stock sigue apareciendo; al intentar elegirlo, la interfaz muestra un diálogo propio con **Aceptar** y no lo agrega al pedido. Volver a marcarlo disponible restaura su venta. Admin y el personal con acceso a Catálogo pueden cambiar la disponibilidad desde las acciones permitidas mediante una operación de servidor limitada a stock. **Eliminar** una categoría o etiqueta es distinto de cambiar disponibilidad; eliminar productos queda reservado a Admin y sujeto a sus referencias. No hay inventario ni conteo de existencias.

El formato de comprobante se guarda por restaurante en `printing_ticket_templates`. Su sección está en Configuración y solo se muestra si `restaurants.needs` incluye `printing_systems`; no es una pestaña ni una acción del Catálogo. La configuración no se duplica en catálogo.

## Pendientes

### Catálogo

Definir aparte los modificadores, combos, precios por canal/sede, impuestos y compatibilidad entre productos y sedes. Falta concretar cómo se manejan referencias existentes cuando se elimina una categoría o etiqueta.

## Promociones

### Composición y condiciones

Una promoción puede combinar varias condiciones. Las condiciones normales se unen con **AND**; la excepción es **Sede específica**, cuyas tarjetas forman una lista permitida (OR entre sedes) y se combina con AND frente a las demás condiciones. La condición **Arbitraria** es excluyente y no admite condiciones adicionales.

Las condiciones disponibles o previstas son:

- **Arbitraria:** excepción que el sistema no puede verificar. Al usarla desde un pedido abierto, se solicita la contraseña del administrador y se advierte que el pedido pagado guardará que ese administrador autorizó la promoción.
- **Por cupón:** requiere un código activo dentro de su periodo. Una promoción puede indexar un código; su disponibilidad forma parte de la validez de la promoción.
- **Periodo de vigencia:** inicio y caducidad con hora, minuto, día, mes y año.
- **Día de la semana:** restringe a uno o más días elegidos.
- **Lapso diario:** restringe a un intervalo horario que se aplica a todos los días. Se puede combinar con días de semana y con el periodo de vigencia mediante AND. Ejemplo: miércoles AND todos los días entre 17:00 y 23:00 AND dentro de las fechas configuradas.
- **Sede específica:** solo aparece si hay más de una sede activa. Cada tarjeta elige una sede y se puede repetir el tipo únicamente para agregar sedes distintas. Las sedes elegidas forman una lista permitida: se evalúan con OR entre sí y con AND frente a las demás condiciones. Sin tarjetas de sede, la promoción vale en todas; si se agregan todas las sedes activas, la condición equivale a no aplicar filtro y se guarda sin restricción de sede. Una sede inactiva o eliminada invalida una promoción que la referencie.
- **Tupla específica de productos (Fixed Bundle):** es un tipo primario, no una condición adicional. Exige una combinación exacta de productos, variantes y, opcionalmente, agregados concretos por producto. Su consecuencia es fijar un nuevo precio para esa combinación. Solo se puede configurar si Agregados está habilitado cuando se incluyen agregados. Si se elimina o desactiva un producto, variante o agregado requerido, o se apaga Agregados cuando la tupla depende de agregados, la promoción queda invalidada. Reactivar el objeto o la función restaura la validez si ya no falta ninguna dependencia.
- **Canal de venta:** queda contemplada como condición futura y se muestra como no disponible hasta que ese concepto exista en los módulos de canales.
- **Compra ciertos ítems, recibe ciertos ítems (BCGC):** la compra admite alternativas de cuatro fuentes: ítems con rango de cantidad y variantes/agregados permitidos, categorías, etiquetas y grupos de categorías. Todas las alternativas se combinan con **OR**: basta con que una alternativa cumpla para calificar la promoción; los rangos de cantidad se evalúan solo dentro de su ítem. Si se eligen dos productos distintos, no se exige comprar ambos. Si se elige una categoría y una etiqueta, cualquiera de las dos puede calificar. Los grupos de categorías solo se pueden elegir mientras la función de grupos esté habilitada. Al apagar esa función, una promoción que tenga grupos seleccionados queda invalidada; al reactivarla recupera validez si todas sus demás referencias siguen disponibles.

  La Tupla específica de productos conserva la regla conjunta **AND**: sus productos, variantes, cantidades y agregados definidos deben coincidir como una combinación exacta. BCGC no interpreta esa lista como una tupla.

  Cumplida cualquier alternativa OR de compra BCGC, la consecuencia puede: agregar automáticamente una tupla configurada a un precio final especial; descontar globalmente las líneas que calificaron; o configurar un producto que el colaborador agregará manualmente después de aplicar la promoción. La compra calificadora se consume una vez para las dos primeras consecuencias; no se puede reclamar de nuevo usando la misma compra solo porque siga en el carrito. En el tercer modo, la promoción crea un reclamo pendiente y el colaborador agrega manualmente el producto configurado con una variante y agregados permitidos. Cada reclamo pendiente permite una adición descontada y cuenta contra los máximos individual y global. El descuento se calcula con los precios vigentes y queda registrado junto al producto promocional. Si una selección depende de un agregado, este debe seguir habilitado, existir y estar activo; si no, la promoción queda invalidada. Al apagar Agregados, las promociones que guardan agregados requeridos quedan invalidadas de inmediato y recuperan validez al reactivar la función si sus demás referencias siguen disponibles. Cambiar el precio vigente de un producto, variante o agregado no invalida la promoción: los porcentajes usan el precio vigente y los importes fijos permanecen fijos.
- **Cart Wide:** condición primaria basada en un monto gatillo recurrente. Cada múltiplo alcanzado habilita un reclamo; solo permite descuento de monto fijo por uso.

Hay tres tipos primarios y son mutuamente excluyentes dentro de una promoción: **Compra cierta, recibe cierta (BCGC)**, **Cart Wide** y **Tupla específica de productos (Fixed Bundle)**. Elegir uno impide agregar los otros dos. Las condiciones temporales, cupón y otras condiciones compatibles se agregan aparte, excepto con Arbitraria. Las condiciones distintas de Sede específica se unen con AND; las tarjetas de Sede específica son una lista permitida que se une con OR entre sedes y con AND frente al resto. Fixed Bundle es la propia tupla específica y no se añade como segunda condición.

Una promoción también puede tener solo condiciones secundarias y/o cupón, sin primaria. En ese caso puede usar **Descuento fijo por monto gatillo** o **Beneficio en la compra de ciertos ítems**. El descuento fijo se aplica al pedido que cumple las condiciones. El beneficio BCGC puede agregar la tupla configurada, descontar globalmente los ítems del pedido o dejar pendiente un producto que el colaborador agregará manualmente. Sin primaria BCGC, cualquier producto normal del pedido sirve como contexto de compra; las condiciones secundarias/cupón siguen siendo las que habilitan la promoción. **Precio fijo para la tupla** solo está disponible si la primaria elegida es Fixed Bundle. Con primaria Cart Wide solo está disponible el descuento fijo; con primaria BCGC solo está disponible su beneficio BCGC; con primaria Fixed Bundle solo está disponible su precio fijo de tupla.

Cada promoción tiene un máximo de usos **por pedido**. El uso se consume al pagar el pedido, no por el mero hecho de previsualizar o aplicar la promoción en un pedido todavía abierto. Cart Wide puede volver a reclamarse por cada múltiplo del monto gatillo, sujeto a ambos límites. En BCGC, la compra calificadora solo se consume una vez para las consecuencias de tupla y descuento global; la consecuencia de producto agregado manualmente sí admite reclamos repetidos hasta el máximo individual, porque cada reclamo corresponde a una unidad que se agrega después. Además, en la parte superior de Promociones habrá un control de seis pasos para el máximo global de promociones reclamables en un pedido: **1, 2, 3, 4, 5 o Ilimitado**. El máximo global prevalece sobre los límites individuales; si se alcanza, bloquea más reclamos aunque una promoción aún tenga usos individuales. Si cambia la composición del pedido después de aplicar promociones, el sistema las retira y vuelve a calcular las elegibles; el colaborador debe revisar y volver a aplicar las que correspondan. Se elimina de la interfaz y del diseño la pestaña o concepto **Reglas de apilamiento**.

Todos los pedidos, borradores, tuplas y bundles admiten como máximo **35 unidades de producto en total**. Ninguna línea de producto puede superar **15 unidades**. Los descuentos y movimientos de ingreso/egreso no cuentan como unidades de producto. La interfaz y la base de datos aplican los mismos límites.

Para fechas de vigencia, el inicio debe estar al menos cinco minutos después de la hora actual. No se puede crear ni guardar un periodo cuyo inicio ya pasó, esté ocurriendo ahora o quede a menos de cinco minutos. La caducidad debe estar como mínimo veinte minutos después del inicio elegido. El selector de inicio recalcula continuamente el límite mínimo; si el tiempo pasa y el valor elegido deja de cumplir la regla, la interfaz lo reajusta al primer momento válido. La comparación de activación/caducidad se hace por igualdad del instante configurado, con precisión de minuto: el inicio activa al llegar ese minuto y la caducidad deja de activar al llegar su minuto. Los lapsos de hora dentro del día (por ejemplo 17:00–23:00) no tienen la restricción de cinco minutos; solo comparan la hora del momento con el intervalo elegido.

### Evaluación en pedido y presentación

Cuando se agregan productos o cambian las líneas (agregar, quitar, editar cantidad, variante o agregados), el flujo evalúa las promociones del restaurante contra el pedido actual. La condición de sede se comprueba contra la sede asignada al borrador/pedido: el Admin puede elegirla y un colaborador opera desde su sede. Si ninguna condición se cumple o no queda cupo individual/global, no aparece la acción de promociones. Si hay al menos una reclamable, aparece un botón compacto con SVG de porcentaje a la izquierda del botón de notas del pedido. Al abrirlo se muestra una lista de las promociones que el pedido puede reclamar. Cada tarjeta ofrece solo **Ver detalle** y **Aplicar**. Ver detalle abre una interfaz compartida con Catálogo y muestra el mismo contenido completo, incluida la composición de condiciones y consecuencias y la aclaración del Admin. Aplicar vuelve a comprobar las reglas y dependencias en el servidor.

Cada promoción tiene una nota aclaratoria editable por Admin. Su placeholder es: «Escribe aquí políticas que quieras aclarar para que los empleados tengan mejor panorama». En la lista de promociones, junto con el resumen generado por el sistema de condiciones y consecuencias, se muestra esta aclaración. En la vista de Cocinero o Mesero, si está vacía se muestra «No hay aclaraciones puntuales»; si tiene texto se muestra el texto del Admin. La nota orienta a los colaboradores y no cambia el cálculo ni las condiciones.

### Códigos de promoción

- Solo Admin puede generar códigos; el texto lo escribe manualmente, no lo genera un algoritmo.
- El código tiene entre 3 y 16 caracteres alfanuméricos, sin espacios, símbolos ni tildes. La comparación no distingue mayúsculas de minúsculas; se debe normalizar para que cada valor represente un único código.
- Al crearlo se define nombre, fecha de inicio de circulación y fecha de caducidad. Dentro de ese periodo se puede activar o desactivar. No se puede cambiar el nombre, el texto ni extender o editar la caducidad después de creado.
- Al vencer, el código se elimina permanentemente. Mientras está dentro del periodo, Admin puede eliminarlo manualmente.
- El restaurante conserva el conjunto de códigos activos y sus propiedades actuales en una columna JSON. Desactivar o eliminar un código actualiza esa lista; borrar retira definitivamente sus propiedades.
- Por ahora los códigos solo se consultan en Catálogo. Cuando CRM esté disponible, Social Manager verá allí los códigos activos de su sede; en Catálogo Admin tendrá el detalle completo.

La columna JSON del restaurante contiene la proyección de los códigos activos con sus propiedades vigentes. Desactivar un código lo retira de esa lista y reactivarlo dentro de su periodo lo vuelve a incluir. Al eliminarlo o al vencer, se elimina permanentemente del JSON. Una promoción que lo referencie queda Invalidada mientras el código esté inactivo o ausente; reactivarlo quita la invalidación, pero un código vencido/eliminado requiere crear otro código y rehacer la promoción.

### Referencias e invalidación

Regla propia de Promociones: cuando un objeto referenciado se desactiva o elimina, la promoción que lo indexa pasa a **Invalidada** y no se puede aplicar. Si el objeto solo fue desactivado, reactivarlo quita la invalidación de la promoción. Si se eliminó, la promoción permanece invalidada; se elimina y se crea otra para referenciar un objeto vigente. Las promociones no se desactivan manualmente: Invalidada es el único estado no aplicable y solo surge de dependencias rotas o de reglas guardadas que ya no se validan. Una promoción aplicada en un pedido abierto no se puede editar ni eliminar hasta que ese pedido se pague o cancele. El borrado de un producto, agregado o código exige confirmación y debe advertir que invalida las promociones que dependan del objeto. Esta regla se aplica en este ámbito de promociones y códigos, no se generaliza al resto del Catálogo.

Cada promoción conserva `detail_snapshot`, una instantánea de nombre, aclaración, regla, límite y nombres visibles de productos, variantes, agregados, cupones y sedes referenciadas. La interfaz usa esa instantánea para representar el detalle aunque una referencia ya no se pueda resolver; el motor comprueba las referencias vigentes por separado y bloquea Aplicar cuando hay una dependencia rota. El detalle no depende de que el objeto referenciado siga existiendo.

### Acciones y detalle

- En Catálogo, toda cuenta que pueda abrir Promociones puede abrir **Ver detalle**. Solo Admin ve **Editar** y **Eliminar**. No existe Pausar/Activar para promociones.
- Una promoción válida permite a Admin editar nombre, aclaración, máximo por pedido, condiciones y consecuencia. El guardado revalida la regla y las dependencias en base. Si la promoción está Invalidada, Admin solo puede ver detalle y eliminarla; debe eliminarla y crear otra para reemplazar referencias borradas.
- En un pedido abierto, las tarjetas reclamables ofrecen únicamente **Ver detalle** y **Aplicar**, incluso a Admin. No muestran edición ni eliminación. La interfaz de detalle es la misma que en Catálogo.
- El detalle presenta nombre, condiciones y su lógica de combinación, condición primaria y sus productos/cantidades/variantes/agregados, consecuencia completa, máximo individual y aclaración del Admin. Si la aclaración está vacía se lee **No hay aclaraciones puntuales**. Para una promoción Invalidada también se explica el motivo y se muestra que no se puede aplicar.
- El máximo individual se limita a 1–5 usos por pedido. El máximo global del restaurante es independiente.

La lista JSON de códigos activos es la lista operativa actual de códigos; no conserva códigos borrados ni sustituye los snapshots de pedidos pagados. Las promociones inválidas permanecen identificables para administración hasta que Admin las elimine o reemplace.

### Compatibilidad con promociones antiguas por variante

La migración `202612080001_catalog_promotions.sql` introdujo promociones como variantes con precio reducido. Ese modelo queda conservado para leer pedidos históricos y proteger pedidos abiertos anteriores, pero ya no se ofrecen esas variantes en pedidos nuevos. Las promociones nuevas se crean en `catalog_promotion_definitions`, se reclaman desde el pedido y guardan reglas y snapshots independientes. La tabla anterior no es el editor ni el motor de las promociones nuevas.

La migración `202612240001_complete_catalog_promotions.sql` implementa el modelo actual. Los precios de catálogo siguen siendo precios finales; el pedido pagado conserva el total neto de promociones y el detalle de promociones autorizadas. El IGV incluido en los precios se muestra al restaurante según la regla de detalle de pedido pagado; no se añade al cobro del cliente.

### Aplicación y validación

- La interfaz vuelve a calcular la elegibilidad al cambiar el pedido y la base vuelve a calcular reglas, precios, dependencias y límites al guardar el pedido abierto y al cobrarlo. Lo que calcula el navegador solo sirve para presentar candidatos.
- Cada reclamo añade su descuento al pedido. Una promoción BCGC que entrega productos agrega sus líneas y las vincula al reclamo. El pago cubre el total neto; el descuento no crea una transacción de egreso en Caja.
- Los descuentos se acumulan hasta el máximo global configurado, pero nunca pueden reducir el pedido por debajo de cero. Si una nueva promoción supera el saldo que queda, se limita a ese saldo; si ya no queda saldo, no se ofrece como reclamable.
- Se guarda una instantánea por reclamo pagado con nombre, regla, código, importe y administrador que autorizó una excepción arbitraria. El historial no depende de las filas vigentes de promociones, códigos, productos ni agregados.
- `catalog_promotions_per_order` guarda 1–5 o 6, donde 6 representa Ilimitado. El máximo individual se valida por promoción dentro del pedido. Los reclamos se conservan en el pedido abierto; el historial de claims inmutables se crea al pagar.
- Los cambios de promoción/código y de configuración se serializan con cambios de pedidos abiertos. No se puede pausar, borrar o invalidar una promoción ya aplicada a un pedido abierto, ni apagar Promociones o Agregados si un pedido abierto usa la función.
- Canal de venta aparece dentro de Secundarias como «Próximamente» y permanece desactivado hasta que el concepto exista en los módulos de canales.

## Conservación y borrado seguro de agregados y promociones

La migración `202612230005_catalog_retention_and_open_order_guards.sql` implementa estas reglas:

- `products.last_addons_settings` guarda los IDs de agregados asignados a cada producto. Se actualiza con cada alta o baja de relación. Al apagar Agregados se copia el estado actual y se eliminan las filas de `product_addons`, sin eliminar filas de `addons`. Al reactivar se reconstruyen los vínculos desde los IDs guardados.
- Si se elimina un agregado, la operación es atómica: comprueba que ningún pedido abierto lo use, quita sus vínculos y su ID de los respaldos de producto, y elimina el agregado. Los pedidos pagados conservan nombre, cantidad y precio en `order_item_addons`; al eliminar el agregado, solo se pone en nulo el vínculo opcional `addon_id`.
- Al pagar una promoción se conserva una instantánea explícita de su nombre, además del nombre de variante, cantidad y precio de la línea. Borrar una promoción puede borrar su variante promocional; la línea pagada conserva sus valores y el vínculo opcional a esa variante pasa a nulo.
- No se puede apagar Agregados o Promociones mientras un pedido abierto use la función. Tampoco se puede eliminar un agregado ni editar/eliminar una promoción específica mientras un pedido abierto la use. Primero se paga o cancela el pedido.
- Los switches Agregados y Promociones son acciones inmediatas e independientes del botón general Guardar cambios. Cada switch llama a su RPC y solo cambia visualmente después de que el servidor acepta el cambio; si hay dependencias en pedidos abiertos, conserva el estado anterior y muestra el motivo. Los botones de eliminar también piden confirmación y la RPC detiene la eliminación si hay un pedido abierto que use ese objeto.
- Las promociones no se activan ni pausan manualmente. El RPC histórico para cambiar `catalog_promotion_definitions.enabled` queda revocado; su disponibilidad depende de que la función Promociones esté encendida y todas sus dependencias sigan vigentes. Una dependencia apagada pero recuperable (por ejemplo, grupos de categorías o agregados) invalida temporalmente la promoción y se recupera al reactivar la función. Si se eliminó o caducó el cupón, producto, variante, categoría, etiqueta, grupo, agregado o sede requerido, la promoción es irrecuperable: solo se consulta o elimina; para volver a ofrecerla se crea otra.
- Apagar Promociones o Agregados se rechaza en la base mientras un pedido abierto use promociones, variantes promocionales o agregados. Apagar Grupos de categorías también se rechaza si un pedido abierto tiene aplicada una promoción que depende de esos grupos. El servidor serializa esos cambios frente al guardado del pedido y vuelve a validar al aplicar la promoción y al registrar el pago.
- Los cambios de pedido abierto y de configuración se serializan con las operaciones del catálogo. La base vuelve a validar disponibilidad y vínculos para evitar que el pedido se guarde durante el apagado o borrado.
- Una promoción que sirva de variante base a otra promoción no se puede eliminar hasta resolver esa dependencia.
- Un código programado no se puede activar ni pausar antes de su inicio. Dentro de su periodo se puede activar o pausar; al caducar se elimina automáticamente. No existe permiso manual para borrar códigos.

### Editor de promociones (estructura actual)

El editor presenta un selector único de condiciones agrupado visualmente por **Primarias**, **Secundarias** y **Cupón**. Las primarias son incompatibles entre sí y solo se permite una; cualquiera puede combinarse con cualquier secundaria y con cupón. Secundarias y cupón son compatibles entre sí y con cualquier primaria. Las tarjetas normales se combinan mediante AND; las tarjetas repetibles de **Sede específica** permiten una sede distinta cada una y forman una lista de sedes válidas mediante OR, combinada con AND frente al resto. La condición arbitraria es exclusiva y oculta el selector de condiciones. Cada condición se representa en una tarjeta con acciones para ver, editar o quitarla.

La consecuencia se configura en su propia pestaña y admite una sola tarjeta. El guardado requiere nombre, una condición primaria/secundaria o condición arbitraria, y una consecuencia configurada. La nota para el equipo es opcional. El límite individual se ajusta entre 1 y 5 usos por pedido; el límite global del restaurante conserva su escala independiente de 1–5 e Ilimitado.

La interfaz conserva el contrato del motor: `rule.conditions` almacena las condiciones secundarias, el cupón y la condición arbitraria; `rule.primary` almacena la primaria cuando existe, los datos que la califican y la configuración del resultado. `primary.condition_enabled=false` indica que el bloque solo define la consecuencia y que no hay primaria. En ese caso, Cart Wide usa un umbral neutral de evaluación que no se presenta como condición; BCGC construye selectores temporales con los productos normales presentes en el pedido, sin guardar dependencias de catálogo. En BCGC con primaria real, `primary.buy`, `buy_categories`, `buy_tags` y `buy_groups` son alternativas OR; los grupos usan IDs de categoría inferidos por la función de grupos de catálogo. La interfaz y el servidor vuelven a evaluar las referencias y la configuración de grupos/agregados cuando cambian, sin depender de una recarga de página. La UI separa condición y consecuencia, aunque el modelo persistido mantiene la configuración en `rule.primary` para que los RPC existentes puedan evaluarla. La migración `202612240002_promotion_editor_cards_and_limits.sql` limita en base de datos `max_claims_per_order` a 1–5.

Al elegir cualquier condición en el menú agrupado, se abre encima del editor una interfaz propia para ese tipo. **Cerrar** descarta lo que se editó allí; **Guardar** incorpora la condición a la lista solo cuando sus campos están completos y pasan sus validaciones. Ver o editar una tarjeta existente vuelve a abrir su interfaz y conserva los valores guardados. Las condiciones de periodo recalculan sus límites mientras su interfaz permanece abierta.

### Contenido de las interfaces de condición

- **Arbitraria:** switch exclusivo. Al activarlo oculta las demás condiciones y no permite combinarlas. La promoción sigue necesitando una consecuencia; al aplicarse en pedido solicita contraseña de Admin.
- **Por cupón:** lista de códigos activos y programados que todavía no vencieron. Se elige un código; no se escribe el código libremente dentro de la regla. La condición solo se guarda con un código elegido.
- **Periodo de vigencia:** usa el selector visual BNW de fecha y hora, no el calendario nativo del navegador. Desde y Caduca abren una interfaz propia con calendario, hora y minuto, estados claros para hover/selección/deshabilitado y acciones Cancelar/Usar fecha. Desde debe quedar al menos cinco minutos adelante y Caduca al menos veinte minutos después de Desde. Los mínimos se recalculan mientras se edita; si el tiempo actual vuelve inválida la selección, esta se mueve al primer momento válido.
- **Día de la semana:** casillas de domingo a sábado; se exige al menos un día. Si hay varias condiciones, este grupo también se une por AND.
- **Lapso diario:** selectores de hora Desde y Hasta; deben ser diferentes. El lapso se aplica todos los días y se puede combinar con Día de la semana y Periodo de vigencia.
- **Canal de venta:** aparece en Secundarias con el aviso Próximamente; no se puede seleccionar ni guardar hasta que exista el módulo de canales.
- **Monto gatillo del carrito (Cart Wide):** condición primaria con un solo monto gatillo en soles, entre S/ 0.10 y S/ 800.00. Cada múltiplo completo de ese monto en los productos del pedido habilita un reclamo: con S/ 100 de gatillo, S/ 100–199.99 habilitan uno, S/ 200–299.99 habilitan dos y así sucesivamente. El excedente sigue contando para el siguiente múltiplo. El máximo individual de usos de la promoción y el máximo global del restaurante limitan los reclamos permitidos. Su única consecuencia es un descuento de monto fijo en soles por cada reclamo; no admite porcentaje. Ya no existe monto máximo de carrito.

Al aplicar `202612240008_cartwide_trigger_and_repeated_claims.sql`, las promociones existentes de este motor se normalizan: se conserva su mínimo anterior como monto gatillo, se elimina el máximo del carrito y el porcentaje anterior, si lo había, se convierte a un monto fijo equivalente al porcentaje del antiguo mínimo, redondeado a S/ 0.10. Los snapshots de pedidos pagados se mantienen intactos como historial.
- **Tupla específica de productos:** condición primaria con uno o más productos, variante obligatoria y cantidad por producto; se pueden asociar agregados permitidos por producto. La consecuencia define un precio final para toda la tupla.
- **Compra ciertos ítems, recibe ciertos ítems:** condición primaria con una o más alternativas OR entre ítems (cada uno con rango mínimo/máximo, variantes opcionales y reglas de agregados), categorías, etiquetas y, si están habilitados, grupos de categorías. La consecuencia permite una tupla a precio especial que se agrega automáticamente, un descuento global a las líneas calificadas o un descuento por producto que requiere agregarlo manualmente tras aplicar la promoción. Este último define un solo producto, variantes permitidas o cualquier variante, agregados permitidos cuando Agregados está activo, y monto fijo por unidad o porcentaje. El reclamo pendiente cuenta para los límites; el pago no se puede registrar mientras quede pendiente.

La interfaz superpuesta de cada condición separa **Cerrar** de **Guardar**. Cerrar cancela la edición temporal. Guardar solo incorpora o reemplaza la tarjeta cuando sus datos pasan la validación. La consecuencia tiene su propia tarjeta e interfaz y se admite una por promoción. No se puede añadir consecuencia antes de tener al menos una condición. Con una primaria elegida solo aparece su consecuencia compatible; con secundarias/cupón y sin primaria aparecen Descuento fijo por monto gatillo y Beneficio en la compra de ciertos ítems. Precio fijo para la tupla solo aparece con Fixed Bundle. Para BCGC, primero se elige uno de sus tres modos: agregar tupla, descuento global o producto con descuento manual. La tupla presenta su total actual y su precio final especial; el producto con descuento deja un reclamo pendiente hasta que se agregue manualmente el producto configurado. Si se cierra el pedido con ese reclamo pendiente, debe retirarse o completarse antes del pago.

El selector **Añadir condición** bloquea una condición secundaria o cupón si ya está agregada; primero se elimina la tarjeta para volver a elegirla. Si ya hay una condición primaria, las tres opciones primarias quedan bloqueadas. Al eliminar la primaria, cualquiera de las tres vuelve a estar disponible. Lapso diario usa un selector propio de hora y minuto con todas las horas y minutos disponibles; no depende del control nativo del navegador.

# Black&White POS — Catálogo 001

**Estado:** Interfaz inicial de catálogo y consulta de promociones documentadas. La aplicación efectiva de promociones dentro del pedido es el siguiente foco de trabajo. El estado de migraciones de este módulo debe confirmarse en Supabase antes de afirmar que la versión desplegada está sincronizada.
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

- **Promociones:** solo Admin puede crearlas, añadirlas al catálogo y deshabilitarlas. Cocinero puede abrir la sección y consultar sus datos, pero no cambiar su estado ni administrarlas. La lectura de promociones no concede permiso para modificarlas.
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

### Siguiente foco: motor de promociones

Implementar la aplicación efectiva de una promoción en el pedido y definir cómo se calculan sus importes. Quedan por resolver las condiciones por cantidad/selección, si se combinan promociones, acumulación y límites por pedido, y cómo se reflejan los impuestos. La interfaz actual permite consultar promociones; esa consulta no implica que ya se apliquen al pedido.

### Catálogo

Definir aparte los modificadores, combos, precios por canal/sede, impuestos y compatibilidad entre productos y sedes. Falta concretar cómo se manejan referencias existentes cuando se elimina una categoría o etiqueta.

## Promociones

La primera versión implementa precios promocionales por variante estándar:

- El administrador crea una promoción con nombre, variante base, precio menor al normal y vigencia opcional.
- La variante promocional se ofrece en las mismas sedes que la variante base. En el POS aparece con el nombre de la promoción y su precio, y el empleado elige aplicarla al agregar el producto.
- No hay códigos promocionales, descuentos automáticos a todo el pedido, acumulación ni aplicación implícita.
- Una RPC de servidor crea la variante promocional y su relación en una única transacción. Al registrar el pago, un trigger vuelve a validar que la promoción siga habilitada y dentro de vigencia.
- Al pausar o vencer una promoción deja de aparecer en el menú. Un pedido abierto que ya la contiene debe actualizarse antes de pagar si venció. Los pedidos pagados mantienen los snapshots e importes históricos.
- `catalog_promotions_enabled` debe estar habilitado para administrarla y para que el POS ofrezca sus variantes.
- El botón de promociones del encabezado del pedido solo aparece si el módulo está habilitado y hay promociones vigentes para la sede seleccionada. En esta etapa permite consultar esas promociones; la aplicación directa desde el pedido sigue pendiente.
- Falta definir promociones que alteren el total, condiciones por cantidad, qué ocurre al combinar varios productos promocionables, acumulación y límites por pedido. No se debe asumir que un precio promocional unitario se mantiene igual para cantidades mayores.

La migración `202612080001_catalog_promotions.sql` crea el registro de promociones, las RPC administrativas y la validación de pago.

## Conservación y borrado seguro de agregados y promociones

La migración `202612230005_catalog_retention_and_open_order_guards.sql` implementa estas reglas:

- `products.last_addons_settings` guarda los IDs de agregados asignados a cada producto. Se actualiza con cada alta o baja de relación. Al apagar Agregados se copia el estado actual y se eliminan las filas de `product_addons`, sin eliminar filas de `addons`. Al reactivar se reconstruyen los vínculos desde los IDs guardados.
- Si se elimina un agregado, la operación es atómica: comprueba que ningún pedido abierto lo use, quita sus vínculos y su ID de los respaldos de producto, y elimina el agregado. Los pedidos pagados conservan nombre, cantidad y precio en `order_item_addons`; al eliminar el agregado, solo se pone en nulo el vínculo opcional `addon_id`.
- Al pagar una promoción se conserva una instantánea explícita de su nombre, además del nombre de variante, cantidad y precio de la línea. Borrar una promoción puede borrar su variante promocional; la línea pagada conserva sus valores y el vínculo opcional a esa variante pasa a nulo.
- No se puede apagar Agregados o Promociones mientras un pedido abierto use la función. Tampoco se puede eliminar un agregado ni pausar/eliminar una promoción específica mientras un pedido abierto la use. Primero se paga o cancela el pedido.
- Los switches Agregados y Promociones son acciones inmediatas e independientes del botón general Guardar cambios. Cada switch llama a su RPC y solo cambia visualmente después de que el servidor acepta el cambio; si hay dependencias en pedidos abiertos, conserva el estado anterior y muestra el motivo. Los botones de eliminar también piden confirmación y la RPC detiene la eliminación si hay un pedido abierto que use ese objeto.
- Los cambios de pedido abierto y de configuración se serializan con las operaciones del catálogo. La base vuelve a validar disponibilidad y vínculos para evitar que el pedido se guarde durante el apagado o borrado.
- Una promoción que sirva de variante base a otra promoción no se puede eliminar hasta resolver esa dependencia.

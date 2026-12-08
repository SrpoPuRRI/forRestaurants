# Black&White POS — Catálogo 001

**Estado:** Base de datos e interfaz inicial implementadas en desarrollo; falta aplicar migraciones al proyecto Supabase.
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

## Opciones habilitables desde Configuración

El administrador puede habilitar o deshabilitar estas capacidades del Catálogo:

- **Agregados:** administrar agregados que se ofrecen junto con productos y que pueden seleccionarse en un pedido.
- **Grupos de categorías** (`catalog_category_groups_enabled`): cuando está habilitado, el POS puede inferir y ofrecer grupos en el selector de categorías. Cuando está apagado, el selector muestra categorías normales y no expone filtros ni etiquetas de grupo.
- **Promociones** (`catalog_promotions_enabled`): habilita su administración en Catálogo y su selección explícita en el POS. Si está apagada, se oculta la sección y no se ofrecen variantes promocionales.

Estas opciones no convierten Catálogo en una necesidad opcional. Si **Agregados** (`catalog_addons_enabled`) está apagado, el POS oculta su pestaña de administración, impide asignarlos/crearlos desde el editor de productos y no los ofrece al configurar nuevas líneas de pedido. Los datos y relaciones existentes se conservan y los pedidos ya guardados mantienen sus instantáneas históricas de agregados.

## Límite acordado

El Catálogo no administra impresoras ni formatos de tickets. Esos ajustes vivirán en Configuración.

## Modelo y disponibilidad implementados

La migración `202611100001_restaurant_catalog.sql` crea un catálogo aislado por `restaurant_id`: `categories`, `tags`, `products`, `variants`, `addons`, `product_categories`, `product_tags`, `product_addons` y `variant_locations`. Las tablas aplican RLS por restaurante; las escrituras quedan limitadas al administrador. Las variantes pertenecen a un producto y pueden ofrecerse por sede. Un producto activo debe conservar al menos una variante.

En B&W, `is_active` expresa disponibilidad para vender, no visibilidad del catálogo. Un producto, variante o agregado marcado fuera de stock sigue apareciendo; al intentar elegirlo, la interfaz muestra un diálogo propio con **Aceptar** y no lo agrega al pedido. Volver a marcarlo disponible restaura su venta. Administrador puede administrar estos estados en Catálogo; Empleado puede marcar productos fuera de stock o disponibles desde el menú de pedidos mediante una operación de servidor limitada a disponibilidad. **Eliminar** sigue siendo una acción distinta que borra el registro cuando sus referencias lo permiten. No hay inventario ni conteo de existencias.

El formato de comprobante se guarda por restaurante en `printing_ticket_templates`. Su sección está en Configuración y solo se muestra si `restaurants.needs` incluye `printing_systems`; no es una pestaña ni una acción del Catálogo. La configuración no se duplica en catálogo.

## Pendientes

Definir esquema de modificadores, combos, precios por canal, impuestos y compatibilidad entre productos y sedes.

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

# Black&White POS — Salón 001

**Tipo:** Necesidad opcional por restaurante.
**Estado:** Mapa de mesas y cola operativos. Rediseño del editor implementado en el código local. La migración `202611300001_salon_visual_editor_tools.sql` fue aplicada en Supabase el 30/11/2026; el código web aún debe publicarse.

## Propósito

Organizar el servicio en el local mediante un plano por pisos, mesas, ocupación y una cola de pedidos listos para entregar.

## Diseño de la pantalla

- El encabezado global conserva **Salón** y la fecha, sin el rótulo «Espacio de trabajo», un segundo título ni subtítulo dentro del contenido.
- El encabezado tiene dos posiciones circulares estables. El primer `circularOnHeader` alterna entre visualizador (ojo) y editor (lápiz). El segundo se reserva para guardar (disquete) y aparece en edición. Al haber cambios sin guardar, Guardar es dorado y habilitado; sin cambios está deshabilitado. El control del visualizador conserva la posición del lápiz.
- El visualizador presenta el plano y, al costado, la cola «Listos para entregar».
- El editor es una vista dedicada al mapa. Oculta la lista de pedidos listos para que el espacio de edición se concentre en el plano. La barra lateral vertical contiene, en este orden, editar mesa, agregar mesa, puerta, cantidad de sillas, filas/columnas y lista de pisos.

## Herramientas del editor

### Mesas

- Al seleccionar una mesa se habilita el lápiz de la barra; al pulsarlo se abre el panel de propiedades de esa mesa. El panel permite cambiar número, tamaño (filas/columnas), fusionar con una vecina y deshacer fusión, eliminar o cancelar/guardar la edición.
- Una mesa se mueve de inmediato al hacer clic, mantener presionado y arrastrar. No existe espera ni menú activado por mantenerla presionada. El cursor no cambia al pasar sobre una mesa; se convierte en mano agarrando solo durante el arrastre.
- La mesa se suelta en una celda libre. El movimiento que cruza otra mesa o sale del mapa se rechaza y conserva la posición anterior. Las mesas ocupadas no se mueven, redimensionan, fusionan ni eliminan.
- El lápiz es la vía para ver las acciones; no se muestra un menú de contexto al mantener una mesa.
- Mesas nuevas se colocan al seleccionar una celda vacía, se numeran usando el primer número libre del 1 al 100 y se seleccionan automáticamente.

### Pisos

- No hay botón «Añadir piso» fijo en el mapa. El control de lista abre una interfaz compacta con todos los pisos; seleccionar uno abre ese piso. Desde la lista se pueden agregar y eliminar pisos.
- La creación solicita nombre y dimensiones iniciales. Se pueden eliminar pisos vacíos; primero se deben eliminar o mover sus mesas.
- Las operaciones se mantienen en el borrador hasta guardar. El último piso también se puede quitar si el borrador queda sin mesas.

### Sillas

- El control de silla abre un modal mínimo cuyo título es **Cantidad de sillas**, seguido de un único campo numérico entero moderno y los botones Cancelar/Guardar. El valor se aplica al piso actual.
- La cantidad describe la capacidad visual del piso; no se persisten coordenadas de sillas.

### Puertas

- Se pueden colocar puertas en cualquiera de los cuatro bordes del mapa. Activar la herramienta muestra posiciones seleccionables sobre cada segmento; seleccionar una agrega o quita la puerta en el borrador.
- Una puerta se representa como una interrupción ancha e intuitiva del borde. Las puertas se guardan por piso como una lista de borde (`top`, `bottom`, `left`, `right`) y posición de segmento.
- Si se elimina una fila o columna que contiene posiciones de puerta, esas puertas se quitan del borrador al mismo tiempo para evitar posiciones fuera del plano.

### Tamaño de grilla

- Al pasar el cursor sobre una división interna aparece un control circular sobre esa división. Arrastrarlo ajusta en vivo el alto de las dos filas contiguas o el ancho de las dos columnas contiguas; el tamaño total de la grilla se conserva.
- En el borde exterior aparece una zona rectangular a lo largo del lado correspondiente. Activarla agrega una columna a la derecha o una fila abajo.
- El engranaje abre **Filas y columnas**, con controles `+`/`−` como el diseño de referencia. Cada acción actualiza el mapa de fondo inmediatamente: las filas se agregan/quitan al final y las columnas a la derecha. No se puede eliminar una última fila/columna si deja una mesa fuera del plano.

## Borrador, cancelar y guardar

- Al entrar al editor se crea una copia local del mapa. Todos los cambios —pisos, mesas, sillas, proporciones de grilla y puertas— se muestran en vivo en esa copia y no se persisten automáticamente.
- El botón dorado de guardar solo se habilita si el borrador difiere del estado inicial. Durante el guardado se deshabilita.
- Al volver al visualizador con cambios pendientes se ofrecen **Continuar editando** y **Salir sin guardar**. La primera opción conserva el borrador; la segunda lo descarta íntegramente. Cancelar un modal conserva el borrador sin aplicar los cambios internos a ese modal.
- El guardado llama `salon_save_map_v2` en una sola transacción. La RPC valida actor/permisos, dimensiones, números, cruces, ocupación, actividad vinculada, eliminaciones explícitas y puertas. Un error conserva el borrador para corregir y volver a intentar.
- Una mesa o piso solo se elimina al guardar. La interfaz no supone que las filas omitidas deban borrarse: los identificadores a eliminar se envían explícitamente. Una mesa con pedido abierto o trabajo pendiente no se puede borrar.

## Datos

- `salon_floors` guarda nombre, orden, dimensiones de grilla, número de sillas, pesos de filas/columnas y `doors jsonb`.
- `salon_tables` guarda piso, número único por restaurante, posición, tamaño, grupo de fusión y estado de ocupación.
- `salon_open_order_links` enlaza una cuenta abierta con su mesa; impide asignar otra cuenta abierta a una mesa ocupada y permite recuperar el vínculo. Al pagar o cancelar se elimina el vínculo. La mesa sigue ocupada mientras haya trabajo activo de Cocina o Salón.
- La RPC `salon_save_map(jsonb,jsonb)` conserva la escritura base de pisos y mesas. La RPC pública del editor `salon_save_map_v2(jsonb,jsonb,uuid[],uuid[])` añade puertas y listas explícitas de eliminaciones, con validación/guardado atómico.

## Cola de servicio

Cada restaurante con Salón tiene una cola de pedidos por servir. Si Cocina está activa, los pedidos llegan cuando Cocina los marca listos; sin Cocina, Salón recibe directamente los pedidos que cumplan la configuración de integración.

**Listo en Cocina** y **Entregado en Salón** son estados distintos. Marcar entregado registra su actor y hora; opcionalmente activa el evento `salon_order_delivered` de impresión.

- Un piso: las referencias dicen **Mesa N**.
- Varios pisos: las referencias dicen **Piso N · Mesa N** tanto en Cocina como en Salón.
- Desactivar la necesidad Salón oculta el espacio de trabajo y conserva el historial existente.

## Permisos y relación con caja

El administrador puede editar el plano. Mesero y Portero solo pueden hacerlo si su permiso de edición de mapa está activo. Abrir pedidos en una mesa y la disponibilidad de caja se rigen por las reglas de Caja en su propia especificación.

## Pendiente

Reservas, lista de espera, anfitriones, asignación de meseros, transferencias/divisiones de cuenta, permisos por acción y reglas de pedidos abiertos al combinar Cocina, Salón y Delivery se definen por separado. La cola del editor requiere validación final en una cuenta de producción después de aplicar la migración.

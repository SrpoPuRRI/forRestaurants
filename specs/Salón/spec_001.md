# Black&White POS — Salón 001

**Tipo:** Necesidad opcional por restaurante.
**Estado:** Mapa de mesas y cola operativos. `202611300003_salon_location_maps_and_save.sql` añade mapas separados por sede y el guardado por sede; se debe aplicar antes de publicar el código que usa el selector de sedes.

## Propósito

Organizar el servicio en el local mediante un plano por pisos, mesas, ocupación y una cola de pedidos listos para entregar.

## Diseño de la pantalla

- El encabezado global muestra **Salón** y, debajo, el nombre de la sede cuyo mapa está abierto (no la fecha), sin el rótulo «Espacio de trabajo», un segundo título ni subtítulo dentro del contenido.
- El encabezado tiene dos posiciones circulares estables. Guardar (disquete) va a la izquierda; el control visualizador/editor (ojo/lápiz) va a la derecha y conserva su posición. En edición, Guardar aparece deshabilitado sin cambios y dorado cuando hay cambios pendientes.
- El visualizador presenta el plano y, al costado, la cola «Listos para entregar».
- La sede es el ámbito obligatorio del mapa: cada sede tiene sus propios pisos, mesas, puertas y estados. Un restaurante agrupa sedes, pero el mapa nunca se comparte a nivel restaurante.
- El administrador puede consultar y editar mapas de todas las sedes activas. Si hay varias, en modo visualizador aparece un `circularOnHeader` de sede a la izquierda del botón de editar; al pulsarlo se abre una lista de sedes. El selector desaparece dentro del editor y no se muestra si solo existe una sede.
- Los empleados solo consultan el mapa y la cola de servicio de su sede asignada. No ven el selector de sedes; el encabezado indica **Salón** y el nombre de su sede. Los permisos de configuración pueden habilitar la edición del mapa para meseros o porteros; en ese caso siguen limitados a su propia sede. La lectura y escritura quedan limitadas también por políticas y validaciones de base de datos, no solo por la interfaz.
- El editor es una vista dedicada al mapa. Oculta la lista de pedidos listos para que el espacio de edición se concentre en el plano. La barra lateral vertical contiene, en este orden, editar mesa, agregar mesa, puerta, cantidad de sillas, filas/columnas y lista de pisos.

## Herramientas del editor

### Mesas

- Al seleccionar una mesa se habilita el lápiz de la barra; al pulsarlo se abre el panel de propiedades de esa mesa. El panel permite cambiar número, tamaño (filas/columnas), fusionar con una vecina y deshacer fusión, eliminar o cancelar/guardar la edición.
- Una mesa se mueve de inmediato al hacer clic, mantener presionado y arrastrar. No existe espera ni menú activado por mantenerla presionada. El cursor no cambia al pasar sobre una mesa; se convierte en mano agarrando solo durante el arrastre.
- La mesa se suelta en una celda libre. El movimiento que cruza otra mesa o sale del mapa se rechaza y conserva la posición anterior. Las mesas ocupadas no se mueven, redimensionan, fusionan ni eliminan.
- El lápiz es la vía para ver las acciones; no se muestra un menú de contexto al mantener una mesa.
- Mesas nuevas se colocan al seleccionar una celda vacía y se numeran usando el primer número libre del 1 al 100. Después de colocar una mesa, se desactiva la herramienta y no queda ninguna mesa seleccionada; el cursor vuelve a la normalidad. Esto aplica también en móvil.
- Escape desactiva la herramienta activa y cierra los menús contextuales del mapa. Si hay un diálogo abierto, Escape conserva el comportamiento propio del diálogo.
- Con herramienta desactivada, el cursor del mapa y sus celdas vuelve al cursor normal. La cruz solo aparece al usar «Agregar mesa»; los SVG de la barra conservan contraste en tema claro y oscuro.
- El tamaño de una mesa se modifica con controles `+`/`−` para filas y columnas, con el mismo estilo del selector de tamaño del piso.
- Al seleccionar una mesa, el lápiz se activa visualmente. Su editor presenta primero el número y después las dimensiones de filas y columnas. Las acciones inferiores van en el orden Cancelar, Eliminar y Guardar. Si hay mesas contiguas libres, muestra un pequeño esquema para escoger la fusión; no presenta un selector de fusión cuando no hay opciones.

### Pisos

- No hay botón «Añadir piso» fijo en el mapa. El control de lista abre una interfaz compacta con todos los pisos; seleccionar uno abre ese piso. Desde la lista se pueden agregar y eliminar pisos.
- La creación solicita nombre y dimensiones iniciales. Se pueden eliminar pisos vacíos; primero se deben eliminar o mover sus mesas.
- El modal de creación presenta filas y columnas con controles `+ / valor / −`, entre 3 y 30, en vez de los controles numéricos nativos del navegador.
- Las operaciones se mantienen en el borrador hasta guardar. El último piso también se puede quitar si el borrador queda sin mesas.

### Sillas

- El control de silla abre un modal mínimo cuyo título es **Cantidad de sillas**, seguido de un único campo numérico entero moderno y los botones Cancelar/Guardar. El valor se aplica al piso actual.
- La cantidad describe la capacidad visual del piso; no se persisten coordenadas de sillas.

### Puertas y perímetro

- La herramienta de puertas permanece activa después de colocar cada puerta. Los segmentos se ofrecen en todo el perímetro visible, incluidos los lados que aparecen junto a celdas ocultas. Al fusionar puertas contiguas del mismo lado, se guardan como un tramo y se dibujan como una sola puerta continua; al abrir su menú, se calcula la fusión desde el segmento que se pulsa.
- Las puertas se guardan por piso como segmentos `{row,column,side,span}`. El segmento debe coincidir con el perímetro visible. Al cambiar el tamaño de la grilla se eliminan las puertas que quedarían fuera.
- Las celdas del borde pueden ocultarse con **Tragar borde**. La celda deja de formar parte del área del mapa y sus vecinas expuestas pasan a integrar el perímetro, donde pueden colocarse puertas. Una celda vacía ofrece **Restaurar**.
- Solo se puede ocultar una celda del perímetro que no contenga una mesa o una puerta. El editor impide dejar toda una fila o columna oculta. Las celdas interiores no se pueden ocultar. Un clic fuera del mapa o Escape cierra el menú contextual.
- El borde se dibuja por celda usando la geometría real de CSS Grid. Los controles de redimensionamiento siguen las divisiones de filas y columnas calculadas por `MutationObserver` y `ResizeObserver`, de modo que los nodos se recolocan durante el arrastre y al cambiar el tamaño del mapa.

### Tamaño de grilla

- Al pasar el cursor sobre una división interna aparece un control circular sobre esa división. Arrastrarlo ajusta en vivo el alto de las dos filas contiguas o el ancho de las dos columnas contiguas; el tamaño total de la grilla se conserva.
- En el borde exterior aparece una zona rectangular a lo largo del lado correspondiente. Activarla agrega una columna a la derecha o una fila abajo.
- El engranaje abre **Filas y columnas**, con controles `+`/`−` como el diseño de referencia. Cada acción actualiza el mapa de fondo inmediatamente: las filas se agregan/quitan al final y las columnas a la derecha. No se puede eliminar una última fila/columna si deja una mesa fuera del plano.

## Borrador, cancelar y guardar

- Al entrar al editor se crea una copia local del mapa. Todos los cambios —pisos, mesas, sillas, proporciones de grilla, puertas y celdas ocultas— se muestran en vivo en esa copia y no se persisten automáticamente.
- Cada mapa se guarda bajo `location_id`. Los cambios de sede se bloquean mientras haya un borrador modificado para evitar perder trabajo sin avisar.
- El botón dorado de guardar solo se habilita si el borrador difiere del estado inicial. Durante el guardado se deshabilita.
- Al volver al visualizador con cambios pendientes se ofrecen **Continuar editando** y **Salir sin guardar**. La primera opción conserva el borrador; la segunda lo descarta íntegramente. Cancelar un modal conserva el borrador sin aplicar los cambios internos a ese modal.
- El cliente guarda mediante `salon_save_map_for_location`, que establece y valida la sede antes de delegar al guardado atómico: mapa básico sin eliminaciones usa la RPC base; eliminaciones explícitas usan `salon_save_map_v2`; puertas/celdas ocultas usan `salon_save_map_v3`. Las validaciones y eliminaciones quedan limitadas al mapa de esa sede. La restricción de número de mesa es `DEFERRABLE INITIALLY DEFERRED`; las funciones con `search_path` vacío no deben ejecutar `SET CONSTRAINTS` usando un nombre sin calificar. Un error conserva el borrador para corregir y volver a intentar.
- Una mesa o piso solo se elimina al guardar. La interfaz no supone que las filas omitidas deban borrarse: los identificadores a eliminar se envían explícitamente. Una mesa con pedido abierto o trabajo pendiente no se puede borrar.

## Datos

- `salon_floors` guarda sede, nombre, orden, dimensiones de grilla, número de sillas, pesos de filas/columnas, `doors jsonb` e `inset_cells jsonb`.
- `salon_tables` guarda sede y piso, número único por sede, posición, tamaño, grupo de fusión y estado de ocupación.
- `salon_open_order_links` enlaza una cuenta abierta con su mesa; impide asignar otra cuenta abierta a una mesa ocupada y permite recuperar el vínculo. Al pagar o cancelar se elimina el vínculo. La mesa sigue ocupada mientras haya trabajo activo de Cocina o Salón.
- `salon_save_map_for_location(uuid,jsonb,jsonb,uuid[],uuid[])` es la RPC web para guardar el plano de una sede. Las RPC base/v2/v3 siguen haciendo la validación atómica correspondiente; su ámbito de validación respeta la sede seleccionada durante esa operación. Los mapas existentes se asignan a la primera sede activa del restaurante durante la migración.

## Cola de servicio

Cada restaurante con Salón tiene una cola de pedidos por servir. Si Cocina está activa, los pedidos llegan cuando Cocina los marca listos; sin Cocina, Salón recibe directamente los pedidos que cumplan la configuración de integración.

**Decisión de limpieza por turno:** al cerrar Caja, las entradas del turno dejan de aparecer en la cola activa de Salón. Se conservan sus filas y el estado real (incluido «Listo para entregar» o «Entregado»), sin marcarlas como entregadas ni borrar su historial. El siguiente turno inicia con la cola visible vacía y con la numeración de pedidos desde N.° 1.

**Estado de implementación:** el cierre de Caja marca las entradas de la sede como fuera del workspace del turno. El listado solo carga entradas listas que no estén marcadas como limpiadas; las filas y sus estados se conservan.

**Listo en Cocina** y **Entregado en Salón** son estados distintos. Marcar entregado registra su actor y hora; opcionalmente activa el evento `salon_order_delivered` de impresión.

- Un piso: las referencias dicen **Mesa N**.
- Varios pisos: las referencias dicen **Piso N · Mesa N** tanto en Cocina como en Salón.
- Desactivar la necesidad Salón oculta el espacio de trabajo y conserva el historial existente.

## Reservas y clientes efímeros

Las reservas para comer en el local pertenecen a Salón; no se crean ni se administran desde Delivery. Pueden originarse en una conversación por WhatsApp u otro canal que el restaurante habilite, pero el canal de conversación no cambia el módulo dueño de la reserva. La reserva puede asociarse a un cliente persistente de CRM o a un cliente efímero compartido con Delivery.

- Mesero y Portero pueden crear y gestionar reservas conforme a los permisos del restaurante. Portero se enfoca principalmente en revisar la lista de reservas y consultar qué mesas están disponibles, reservadas u ocupadas.
- La reserva guarda el horario, cantidad de personas, estado y, si corresponde, la mesa asignada. Al llegar el cliente, Portero o Mesero puede marcar que reclamó la reserva; al sentarlo, la ocupación de la mesa se refleja en el mapa y el pedido de salón sigue el flujo de Flujo de pedidos y sus reglas de integración.
- Una reserva pendiente puede usar un cliente efímero de `ephemeral_customers`, la lista compartida por Salón y Delivery. Al reclamar o cancelar la reserva, el cliente efímero se elimina solo si no queda vinculado a otra reserva o Task viva.
- CRM puede consultar los clientes efímeros y convertirlos manualmente en clientes persistentes. La conversión conserva los vínculos con sus reservas; CRM no pasa a ser dueño de las reservas.
- La falta de CRM no impide crear ni operar reservas. Campos obligatorios de contacto, confirmaciones, lista de espera, no-show y reglas de retención requieren definición antes de implementar.

Este apartado documenta el comportamiento acordado; no afirma que las reservas o la lista de espera ya estén implementadas.

## Permisos y relación con caja

El administrador puede editar el plano. Mesero y Portero solo pueden hacerlo si su permiso de edición de mapa está activo. Abrir pedidos en una mesa y la disponibilidad de caja se rigen por las reglas de Caja en su propia especificación.

## Pendiente

Implementar reservas y lista de espera con las reglas anteriores; definir anfitriones, asignación de meseros, transferencias/divisiones de cuenta, permisos por acción, confirmaciones, no-show y reglas de pedidos abiertos al combinar Cocina, Salón y Delivery. La cola del editor requiere validación final en una cuenta de producción después de aplicar la migración. También queda pendiente pulir el algoritmo de sillas y su comportamiento visual en los pisos.

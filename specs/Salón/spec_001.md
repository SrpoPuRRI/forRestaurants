# Black&White POS — Salón 001

La pantalla de Salón usa el título y la fecha del encabezado global; no repite el rótulo «Espacio de trabajo», el título «Salón» ni un subtítulo dentro del contenido. La acción «Editar mapa» vive en el encabezado global como un **circularOnHeader** con SVG de lápiz y etiqueta accesible. Al activar la edición, las acciones para crear piso/mesa y ajustar el piso aparecen junto al mapa.

El modo edición trabaja sobre un borrador local: crear pisos o mesas, mover, renombrar, redimensionar o fusionar mesas no persiste nada hasta guardar. En el encabezado aparece un segundo **circularOnHeader** para guardar; permanece deshabilitado mientras el borrador coincide con el mapa cargado y se activa al detectar cambios. El guardado persiste pisos y mesas en una sola operación transaccional. Si se pulsa el circularOnHeader que vuelve al visualizador con cambios pendientes, se muestra «Continuar editando» y «Salir sin guardar»; la segunda opción descarta el borrador. Las mesas ocupadas no se pueden mover ni editar.

**Estado:** Editor del mapa implementado; la migración `202611290005_salon_map_editor_atomic_save.sql` figura aplicada en el proyecto Supabase vinculado (verificación del 29/11/2026). La cola y sus combinaciones requieren validación con datos de producción.
**Tipo:** Pestaña opcional por restaurante.

## Propósito

Organizar el servicio en local cuando el restaurante atiende mesas.

## Alcance

- Plano, zonas, mesas, capacidad y estados de ocupación.
- Asignación de cuenta, anfitrión y personal de atención.
- Reservas, lista de espera y turnos.
- Abrir, transferir, dividir y cerrar cuentas de mesa.
- Tiempo de espera y sincronización con Flujo de pedidos.

## Datos y cola de servicio

Cada restaurante con Salón tendrá una cola de pedidos por servir. Si también existe Cocina, la cola recibe los pedidos cuando Cocina los marca como listos; si no hay Cocina, Salón recibe directamente los pedidos que cumplan la regla de integración configurada.

**Listo en Cocina** y **Entregado en Salón** son estados distintos. Que Cocina complete un pedido solo habilita su paso a la cola de servicio; la UI y RPC local permiten registrar por separado la entrega con su actor y marca de tiempo.

Los restaurantes pueden tener uno o varios pisos. Cada piso guarda la configuración de su propia grilla; se pueden ajustar tamaños relativos de filas y columnas y se persiste el resultado.

La implementación local usa tablas separadas por restaurante para pisos y mesas. Cada mesa guarda piso, posición, tamaño, número y estado. Las RPC comprueban que la posición esté dentro de la grilla y libre. `salon_open_order_links` relaciona una cuenta abierta con su mesa, evita asignar una segunda cuenta abierta a la misma mesa y permite recuperar la mesa al reabrir la cuenta. Al pagar o cancelar, se elimina ese vínculo y la ocupación se conserva mientras haya pedidos activos en Cocina o Salón.

### Crear y ordenar mesas

- Al crear mesas, asignarles número en orden cardinal. Si todavía no hay mesas, la primera se llama/numerará **Mesa 1**.
- Las mesas nuevas toman la primera celda libre del piso, recorriendo filas de arriba abajo y columnas de izquierda a derecha.
- Cada mesa se puede editar individualmente. El número debe ser único en todo el restaurante.

### Edición, borrador y guardado

- El encabezado global tiene un **circularOnHeader** de lápiz que conmuta entre visualizador y editor. El administrador puede editar siempre; los permisos configurables de Mesero y Portero se respetan.
- Al entrar se crea un borrador en memoria. Crear pisos/mesas, ajustar el piso, mover, renombrar, redimensionar y fusionar solo cambia el borrador; nada llega a la base hasta guardar. Los datos se conservan en el borrador mientras se cambia de piso.
- El editor muestra un segundo **circularOnHeader** con icono de guardar. Está deshabilitado si no hay diferencias con el borrador inicial y se habilita al cambiar algo. Mientras se guarda, se deshabilita y no se permite salir del editor.
- El guardado llama `salon_save_map`, que guarda todos los cambios en una transacción, valida permisos, límites, números únicos, cruces y mesas ocupadas. No interpreta filas omitidas como eliminaciones. Un error mantiene el borrador para corregirlo o volver a intentar.
- Al volver al visualizador con cambios pendientes se abre una confirmación con **Continuar editando** y **Salir sin guardar**. Continuar cierra el diálogo y mantiene el borrador; salir lo descarta.
- Mantener presionada una mesa **3 segundos** activa el realce de arrastre. Desde ahí puede moverse a una celda libre. Si se comienza a arrastrar, se cancela la espera del menú contextual.
- Si no se arrastra y se mantiene presionada **4 segundos más** (7 segundos en total), aparece el menú contextual de opciones de la mesa.
- **Renombrar:** abre un selector numérico desplazable del 1 al 100. Solo permite elegir números que ninguna otra mesa del restaurante use.
- **Redimensionar:** cambia el área que ocupa la mesa dentro de la grilla. Solo puede ocupar celdas disponibles y quedar dentro del piso.
- **Fusionar:** solo está disponible si al menos otra mesa toca uno de sus lados. Una mesa en diagonal no cuenta como vecina. Si no cumple la condición, la opción se muestra atenuada y no se puede elegir.

La fusión local agrupa mesas visualmente, conserva los números y permite deshacer el grupo. No crea una entidad física consolidada para el servicio.

### Vista de pisos e identificación en pedidos

- Si el restaurante tiene un solo piso, la interfaz muestra solo ese piso, sin selector de múltiples pisos. Si tiene varios, permite cambiar entre ellos.
- En los pedidos, cuando hay un solo piso se identifica la mesa como **Mesa N**. Cuando hay varios, se muestra **Piso N · Mesa N** tanto a Cocina como al personal de Salón.
- El mapa de modo de visión no permite acomodar mesas ni sillas. La colocación física de sillas se hace en el restaurante; no se persisten coordenadas de sillas.

Salón no tendrá cola cuando la necesidad Salón esté desactivada. Desactivar la necesidad oculta el espacio de trabajo y conserva las mesas, pedidos y registros previos.

## Regla de dependencia

Salón puede usar Cocina para enviar comandas, pero Cocina no exige Salón: también puede atender mostrador, recojo o delivery.

## Pendientes

Revisar el flujo del editor desde un restaurante real. Asociar una cuenta abierta persistente con su mesa y definir el comportamiento al reabrir una mesa ocupada. También faltan reservas, reasignaciones, políticas de cancelación, permisos individuales por rol y reglas de pedidos abiertos cuando Cocina y Salón están activos.

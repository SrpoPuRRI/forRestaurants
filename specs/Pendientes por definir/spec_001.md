# Black&White POS — Decisiones pendientes por flujo 001

**Estado:** Lista de preguntas abiertas para cerrar antes de implementar los flujos correspondientes.

Este documento reúne las decisiones funcionales que todavía requieren conversación. Una pregunta pendiente no cambia por sí sola las decisiones ya registradas en la especificación de su módulo.

## Cuentas, roles y necesidades

- ¿Qué permisos exactos corresponden a cada rol?
- Al quitar una necesidad, ¿qué hacemos con los roles que ya tienen asignados los empleados? Si se vuelve a activar, ¿se restauran?
- ¿Cómo se administran las asignaciones de horarios y cómo se conserva su historial cuando cambian?

## Asistencias: implementación local y verificación pendiente

Las reglas funcionales están cerradas en [Cuentas](../Cuentas/spec_001.md#asistencia-turnos-y-mapa-de-calor). La implementación local de ocurrencias diarias, relación de marcas, estados, mapa mensual, notas, tarifas y cierre de turnos está en `202612130001_attendance_shift_workflow.sql`, `attendance-action` y la interfaz de Cuentas. No se mantienen preguntas funcionales abiertas para esos puntos.

Antes de usarlo con cuentas reales, falta aplicar las migraciones `202612120001_account_location_shift_assignments.sql` y `202612130001_attendance_shift_workflow.sql`, desplegar `attendance-action` y verificar RLS, permisos, concurrencia, doble marcación, turnos nocturnos, múltiples ocurrencias por día, falta de entrada/salida, renovación y expiración del aviso de 60 segundos, inactividad de diez minutos, cierre cinco minutos antes del siguiente turno y cuentas desactivadas. También confirmar soporte de `pg_cron` para intervalos de 10 segundos en la instancia. Los detalles y límites están en la sección de verificación de Cuentas.

Las marcas anteriores a las ocurrencias no se pueden enlazar de forma fiable y se muestran como histórico sin turno. El periodo de liquidación y el reinicio automático de la nota mensual siguen sin definirse; el importe actual es una estimación operativa, no una liquidación.

## Catálogo

- ¿Fuera de stock aplica al producto entero, a una variante, a un agregado o a los tres por separado?
- ¿Marcar un producto fuera de stock debe afectar sus variantes y agregados?
- ¿Quién puede volver a marcar algo disponible y desde qué pantalla?
- ¿Se requieren precios o disponibilidad diferentes por sede o canal?
- ¿Qué pasa si se intenta eliminar algo usado por pedidos históricos?

## Flujo de pedidos

- ¿Qué canales y estados tendrá un pedido?
- ¿Qué información conserva un pedido abierto y cuándo se convierte en pagado?
- ¿Cómo funcionan pagos divididos, devoluciones y pedidos correctivos?
- ¿Cómo se evita que dos personas sobrescriban cambios simultáneos?

## Cocina

- ¿La cola recibe pedidos abiertos, pagados o ambos? ¿Qué condición exacta los incorpora?
- El flujo admite marcar el pedido, un artículo o unidades individuales. ¿Cómo se combinan esas opciones cuando un pedido tiene varios artículos y cantidades?
- ¿Qué pasa si una parte no se puede preparar? ¿Cómo se relaciona esa marca con declarar el producto fuera de stock para pedidos nuevos?
- Cuando Cocina marca listo y no existe Salón, ¿a dónde pasa el pedido?
- ¿Qué ocurre al cancelar o cambiar un pedido que ya está en preparación?
- ¿Cómo se limpian las entradas completadas tras dos días y qué historial se conserva fuera de la cola?

## Salón

- La interfaz y el comportamiento del editor están definidos en [Salón](../Sal%C3%B3n/spec_001.md): editor dedicado, borrador, herramientas laterales, drag inmediato, pisos, puertas, grilla y guardado explícito. Los gestos antiguos de mantener presionado y los botones fijos de añadir piso no aplican.
- Pendientes de arquitectura operativa: reservas/lista de espera, anfitriones y asignaciones de meseros, transferencias/divisiones de cuentas, permisos por acción y reglas de llegada de pedidos abiertos según Cocina/Salón/Delivery.

## Combinaciones de Cocina, Salón y Delivery

- Falta definir reglas para cada combinación: solo Salón, solo Cocina, Cocina con Delivery, y Cocina con Salón y Delivery.
- ¿Qué ajuste controla cada entrada a las colas y cómo interactúan los ajustes de pedido abierto, pago normal y pago virtual de Delivery?

## Estadísticas

- La apertura/cierre manual de Caja requiere confirmar contraseña en la interfaz; el servidor valida la autorización, sesión y sede.
- Definir si el reinicio mensual del JSON de aperturas conserva el historial anterior en otra fila/archivo o elimina esos datos, y cuánto tiempo se conserva.
- Definir la representación de devoluciones cuando se diseñe el flujo de pedidos.
- Migrar la configuración de rankings, que hoy solo tiene `rankings_categories`, para persistir la clasificación elegida (categorías, grupos o etiquetas) y sus permisos por rol.

Métricas, periodos, rankings, zona horaria y agrupación después de medianoche ya están definidos en la especificación de [Estadísticas](../Estad%C3%ADsticas/spec_001.md): se inspiran en Kffe’to; las métricas usan solo movimientos correctos; el historial conserva los corregidos/devueltos con aviso; la interfaz agrupa por la fecha de apertura de Caja y cada evento conserva su timestamp real.

## Estado de implementación de base de datos

El catálogo, los roles globales y múltiples, la asistencia, los pedidos abiertos/pagados, sesiones de Caja y horarios de sede tienen tablas y RPC en las migraciones locales. El flujo manual de transacciones y pagos está implementado localmente en `202612030001_manual_cash_payment_flow.sql`. La primera recepción automática de Culqi está implementada localmente en `202612040003_culqi_automatic_payment_ingestion.sql` y `supabase/functions/culqi-integration`. Antes de producción falta la respuesta de soporte Culqi sobre la revisión del comercio y el procedimiento para una prueba física de extremo a extremo. La prueba debe verificar webhook, consulta del cargo y alta idempotente en Caja sin producir cobros ficticios entre cuentas propias. No declarar lista la integración para producción hasta completar esa validación. El cierre automático cinco minutos antes del siguiente periodo de atención de la sede está en `202612070001_cash_statistics_and_shift_close.sql`. Arqueo y reapertura de Caja, proveedores automáticos adicionales, varias combinaciones de Cocina/Salón/Delivery, el tipo/permisos del ranking de taxonomía y algunos detalles de asistencia siguen pendientes. Consulta cada spec y verifica el historial remoto antes de una migración posterior.

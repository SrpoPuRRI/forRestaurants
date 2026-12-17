# Black&White POS — Decisiones pendientes por flujo 001

**Estado:** Lista de preguntas abiertas para cerrar antes de implementar los flujos correspondientes.

Este documento reúne las decisiones funcionales que todavía requieren conversación. Una pregunta pendiente no cambia por sí sola las decisiones ya registradas en la especificación de su módulo.

## Cuentas, roles y necesidades

- ¿Qué permisos exactos corresponden a cada rol?
- Al quitar una necesidad, ¿qué hacemos con los roles que ya tienen asignados los empleados? Si se vuelve a activar, ¿se restauran?
- ¿Cómo se administran las asignaciones de horarios y cómo se conserva su historial cuando cambian?

## Asistencias: implementación local y verificación pendiente

Las reglas funcionales están cerradas en [Cuentas](../Cuentas/spec_001.md#asistencia-turnos-y-mapa-de-calor). La implementación de ocurrencias diarias, relación de marcas, estados, mapa mensual, notas, tarifas y cierre de turnos está en `202612130002_attendance_shift_workflow.sql`, `attendance-action` y la interfaz de Cuentas. Estas migraciones y funciones ya están desplegadas en producción; queda la verificación funcional integrada.

Antes de usarlo con cuentas reales, falta verificar RLS, permisos, concurrencia, doble marcación, turnos nocturnos, múltiples ocurrencias por día, falta de entrada/salida, renovación y expiración del aviso de 60 segundos, inactividad de diez minutos, cierre cinco minutos antes del siguiente turno y cuentas desactivadas. La compatibilidad de `pg_cron` con intervalos de 10 segundos ya está confirmada en producción. Los detalles y límites están en la sección de verificación de Cuentas.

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

El catálogo, los roles globales y múltiples, la asistencia, los pedidos abiertos/pagados, sesiones de Caja y horarios de sede tienen tablas y RPC en las migraciones locales. El flujo manual está implementado. **Pendientes específicos de Culqi**: (1) recibir la respuesta al correo enviado para confirmar si CulqiFull emite `charge.creation.succeeded`, si un cargo POS se puede consultar con `GET /v2/charges/{id}` y qué campo identifica de forma estable el terminal; (2) ampliar la inspección de Configuración para mostrar temporalmente, sin guardar identificadores en la base, tanto candidatos del payload original del webhook como los de la respuesta API; (3) hacer visible el resultado/fecha de la última entrega del webhook y los fallos de verificación para poder diagnosticar una bandeja vacía; (4) confirmar la configuración del webhook con el comercio autorizado; (5) solo tras esas comprobaciones, realizar una única prueba física autorizada y comparar evento, respuesta API y CulqiPanel; (6) confirmar el identificador estable y, recién entonces, definir e implementar la asignación terminal→sede. Mientras no se confirme el dato, los movimientos quedan sin sede, visibles solo en Configuración, excluidos de Caja y no se anexan a pedidos. No declarar CulqiFull compatible ni lista para producción antes de completar estos pasos. El cierre automático cinco minutos antes del siguiente periodo de atención de la sede está en `202612070001_cash_statistics_and_shift_close.sql`. Arqueo y reapertura de Caja, proveedores automáticos adicionales, varias combinaciones de Cocina/Salón/Delivery, el tipo/permisos del ranking de taxonomía y algunos detalles de asistencia siguen pendientes. Consulta cada spec y verifica el historial remoto antes de una migración posterior.

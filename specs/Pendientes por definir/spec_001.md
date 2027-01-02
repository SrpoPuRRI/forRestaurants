# Black&White POS — Decisiones pendientes por flujo 001

**Estado:** Índice de decisiones abiertas, trabajo pendiente y verificaciones reales. Las reglas ya resueltas se mantienen en la especificación de cada módulo y no se repiten aquí como preguntas abiertas.

Este documento distingue lo que falta decidir, implementar o probar. Una pregunta pendiente no cambia por sí sola las decisiones ya registradas en la especificación de su módulo.

## Cuentas, roles y necesidades

- Los permisos por rol y la retirada de roles cuando se desactiva una necesidad están definidos en Cuentas y Configuración.
- Las ocurrencias guardan snapshots de sede, turno y horas. No existe un historial separado de cambios en las asignaciones recurrentes; si luego se necesita auditar quién cambió esas asignaciones, habrá que especificar e implementar ese historial.

## Asistencias: implementación local y verificación pendiente

Las reglas funcionales están cerradas en [Cuentas](../Cuentas/spec_001.md#asistencia-turnos-y-mapa-de-calor). La implementación de ocurrencias diarias, relación de marcas, estados, mapa mensual, notas, tarifas y cierre de turnos está desplegada. Para Cuentas, quedan por probar con un flujo real un turno que cruza medianoche y la edición/persistencia de la nota mensual del empleado; sus interfaces ya están implementadas.

`pg_cron` con intervalos de 10 segundos está confirmado en producción. Los detalles y las dos pruebas de flujo real pendientes están en la sección de verificación de Cuentas.

Las marcas anteriores a las ocurrencias no se pueden enlazar de forma fiable y se muestran como histórico sin turno. El reinicio automático de la nota mensual está definido y documentado. El periodo de liquidación laboral sigue sin definirse; el importe actual es una estimación operativa, no una liquidación.

## Catálogo

- ¿Se requieren precios o disponibilidad diferentes por sede o canal?
- Precisar el alcance al marcar fuera de stock (producto, variante, agregado) y cómo se comporta el pedido cuando una referencia histórica apunta a una categoría/etiqueta eliminada.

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

## Prueba integral de módulos y necesidades opcionales

No se plantea una capa especial de coordinación para todas las combinaciones: cada módulo debe conservar límites claros y trabajar con sus contratos. Cuentas y Estadísticas se consideran modulares por su alcance (gestión/configuración de cuentas y consulta de datos); no se exige una matriz de combinaciones entre ellas. La integración se comprueba recorriendo el flujo real del pedido con las necesidades opcionales activas e inactivas. Parte de esa prueba es apagar una necesidad desde Configuración, confirmar que se retira el acceso y que sus datos se conservan, y volver a encenderla para verificar que el módulo y sus datos siguen utilizables.

## Rankings

Los cambios de configuración y presentación de rankings quedan para **Estadísticas 3.0**. No forman parte del trabajo actual de promociones ni de la prueba de pedidos que sigue.

## Estadísticas

- La apertura/cierre manual de Caja requiere confirmar contraseña en la interfaz; el servidor valida la autorización, sesión y sede.
- Definir si el reinicio mensual del JSON de aperturas conserva el historial anterior en otra fila/archivo o elimina esos datos, y cuánto tiempo se conserva.
- Definir la representación de devoluciones cuando se diseñe el flujo de pedidos.
- Los rankings se posponen a Estadísticas 3.0; no se consideran una tarea pendiente de la versión actual.

Métricas, periodos, rankings, zona horaria y agrupación después de medianoche ya están definidos en la especificación de [Estadísticas](../Estad%C3%ADsticas/spec_001.md): se inspiran en Kffe’to; las métricas usan solo movimientos correctos; el historial conserva los corregidos/devueltos con aviso; la interfaz agrupa por la fecha de apertura de Caja y cada evento conserva su timestamp real.

## Estado de implementación de base de datos

El catálogo, los roles globales y múltiples, la asistencia, los pedidos abiertos/pagados, sesiones de Caja y horarios de sede tienen tablas y RPC en las migraciones locales. El flujo manual está implementado. **Pendientes específicos de Culqi**: (1) recibir la respuesta al correo enviado para confirmar si CulqiFull emite `charge.creation.succeeded`, si un cargo POS se puede consultar con `GET /v2/charges/{id}` y qué campo identifica de forma estable el terminal; (2) ampliar la inspección de Configuración para mostrar temporalmente, sin guardar identificadores en la base, tanto candidatos del payload original del webhook como los de la respuesta API; (3) hacer visible el resultado/fecha de la última entrega del webhook y los fallos de verificación para poder diagnosticar una bandeja vacía; (4) confirmar la configuración del webhook con el comercio autorizado; (5) solo tras esas comprobaciones, realizar una única prueba física autorizada y comparar evento, respuesta API y CulqiPanel; (6) confirmar el identificador estable y, recién entonces, definir e implementar la asignación terminal→sede. Mientras no se confirme el dato, los movimientos quedan sin sede, visibles solo en Configuración, excluidos de Caja y no se anexan a pedidos. No declarar CulqiFull compatible ni lista para producción antes de completar estos pasos. El cierre automático cinco minutos antes del siguiente periodo de atención de la sede está en `202612070001_cash_statistics_and_shift_close.sql`. Arqueo y reapertura de Caja y proveedores automáticos adicionales siguen pendientes. Consulta cada spec y verifica el historial remoto antes de una migración posterior.

## Inventario vigente de documentación y trabajo pendiente

### Cuentas

Las pantallas están implementadas. No queda un rediseño de interfaz especificado ahora. Solo falta que el usuario pruebe estos dos flujos reales:

1. Asignar y completar un turno que cruza medianoche, revisando que la fecha laboral, el estado y el cómputo de horas sean correctos.
2. Editar y guardar una nota mensual de empleado, recargar para confirmar persistencia y comprobar el aviso de reinicio si esa cuenta tiene uno.

Después de esas pruebas, Cuentas queda sin pendientes funcionales ya acordados, salvo que aparezcan errores. Como mejora no comprometida, no hay una bitácora separada de cambios a las asignaciones recurrentes de sede/horario. También queda por precisar qué ajustes habilitan el rol Repartidor; su referencia está en [Configuración](../Configuraci%C3%B3n/spec_001.md).

### Integraciones y pagos

- **Culqi POS:** la lectura de movimientos está desplegada, pero aún no se confirmó con un comercio que CulqiFull POS emita un evento consumible ni qué identificador estable distingue el terminal. Falta completar el checklist descrito en [Configuración](../Configuraci%C3%B3n/spec_001.md), incluida la prueba autorizada antes de asignar terminales a sedes. Reembolsos, correcciones, arqueo/reapertura y otros proveedores automáticos también siguen fuera del alcance completo.
- **SUNAT/PSE:** no está listo para emitir. Falta acreditar acceso a la API DEV de tefacturo, validar autenticación, probar la emisión y estados de extremo a extremo, verificar impresión y reintentos, y completar requisitos y prueba de producción. El estado de ramas, migraciones y despliegues descrito en [SUNAT](../SUNAT/spec_001.md) debe reconciliarse con el estado actual del repositorio antes de tomarlo como evidencia de publicación.

### Flujos operativos

- **Flujo de pedidos:** terminar y probar el ciclo completo: pedidos para llevar; impresión de eventos; anulaciones/cambios concurrentes; y comportamiento cuando se pierde conexión. Verificar además la inmortalización de pedidos/eventos y que la interfaz siga mostrando información útil mientras el evento todavía sirve para consultar, relacionar o resolver una operación. Definir pagos automáticos y reversiones con proveedores. La prueba debe comprobar cada módulo aislado y sus contratos de integración, no asumir una capa común que deshaga la modularidad.
- **Delivery/proveedor híbrido (decisión cerrada, implementación pendiente):** la plataforma externa crea automáticamente una Task de Delivery sin enlazar, marcada con proveedor y referencia externa. No crea pedido POS ni lo enlaza. El cajero revisa la Task en Servicio de Delivery, crea el pedido por el flujo habitual de Caja y lo enlaza manualmente. Si el proveedor indica que el pedido ya fue pagado, el enlace debe registrar en una sola transacción atómica un movimiento especial único por el total POS completo, marcar el pedido pagado y dejar actuar el flujo configurado de Cocina/Salón. No se configura método de pago, no se replica el pago que hizo el cliente en la app y no se concilia la billetera externa. Faltan acceso/API comercial de Rappi, credenciales seguras, catálogo y disponibilidad, recepción autenticada de eventos, creación de Tasks externas, marca/referencia en Delivery, pago+enlace idempotentes, auditoría, cancelaciones/errores/reintentos y pruebas de extremo a extremo. La selección actual de proveedores es demostrativa. Ver [Delivery](../Delivery/spec_001.md).
- **Cobro Delivery/Caja compartida:** implementación local añadida: botón circular navega a una vista de la misma Caja, con RPCs de lectura/escritura para Repartidor limitadas a su cuenta, su sede y una sesión abierta. Falta aplicar la migración `202701020001_courier_cash_view.sql` en Supabase y verificar en ejecución los permisos y movimientos compartidos. Ver [Delivery](../Delivery/spec_001.md).
- **Alias operativo de terminal POS (futuro):** tras confirmar una identidad estable de terminal, permitir a Administración asignar el movimiento entrante a sede y ponerle un alias interno (por ejemplo, POS de caja, salón o repartidor). Debe aparecer en Caja para distinguir el origen y no es dato fiscal. Hoy los eventos Culqi no tienen asignación confirmada a sede; mantienen la ruta de observación descrita en Configuración.
- **Motor de promociones — siguiente foco de trabajo:** implementar y validar la aplicación de promociones dentro del pedido. La consulta visual ya existe; faltan su aplicación efectiva, condiciones por cantidad/selección, combinación y acumulación, límites por pedido y el efecto exacto en importes/impuestos. Los modificadores, combos y precios por canal/sede se mantienen como temas separados de Catálogo. Ver [Catálogo](../Cat%C3%A1logo/spec_001.md).
- **Cocina:** cerrar datos y tiempos de la cola, relación de fuera de stock con disponibilidad general, reversiones, estaciones, temporizadores, reimpresión, contingencia sin red y destino de pedidos listos cuando no hay Salón. La especificación conserva un estado de migración local pendiente de confirmar; no se debe afirmar que Cocina está desplegada sin revisar Supabase. Ver [Cocina](../Cocina/spec_001.md).
- **Salón:** definir reservas/lista de espera, asignación de anfitrión/meseros, transferencia y división de cuentas, permisos por acción e interacción con otros módulos. Mesero y Portero pueden gestionar reservas; Portero se enfoca principalmente en consultar reservas y disponibilidad/ocupación de mesas. Las reservas usan clientes efímeros compartidos con Delivery. Ver [Salón](../Sal%C3%B3n/spec_001.md).
- **Estadísticas/Caja:** rankings se pospone a Estadísticas 3.0. Siguen pendientes la reapertura/arqueo de Caja y la retención o archivo de los datos de apertura al reiniciar el resumen mensual. Las devoluciones dependen del flujo de pedidos. Ver [Estadísticas](../Estad%C3%ADsticas/spec_001.md).
- **CRM:** implementar clientes persistentes y la consulta/conversión manual de clientes efímeros de Salón y Delivery; decidir consentimiento, datos mínimos, canales, permisos, integraciones y retención/eliminación. Ver [CRM](../CRM/spec_001.md).

### Plataforma, diseño y publicación

- **Setter:** concretar membresías de cuenta, identificador de inicio, entrega de credenciales, estados/planes, reglas de RLS, retención y desactivación de módulos; probar en producción la auditoría de altas/bajas/cambios de contraseña. Ver [Setter](../Setter/spec_001.md).
- **Diseño 3.0 — última actualización de la app:** cuando terminen los flujos funcionales, hacer una actualización dedicada a estética y presentación en los tres tipos de dispositivo: PC, celular y tablet. Revisar allí accesibilidad, contraste, iconografía, variantes responsive y recursos finales de marca. No mezclar este rediseño general con el trabajo funcional actual del motor de promociones. Ver [Diseño de la app](../Dise%C3%B1o%20de%20la%20app/spec_001.md).
- **Portafolio:** confirmar dominio/subdominio, contactos, capturas, URL publicada, condiciones comerciales y garantías; validar publicación y redirecciones. Ver [Portafolio](../Portafolio/spec_001.md).

### Reparación documental necesaria

Hay estados de implementación que pueden haber quedado viejos: Cocina y Catálogo indican migraciones locales pendientes; SUNAT conserva una descripción de rama/commit fechada; Estadísticas y algunos pasajes de README usan fechas o listados antiguos. Antes de una futura publicación, verificar cada afirmación contra la rama activa y Supabase y luego actualizar el estado del módulo. No convertir una lista de decisiones futuras en afirmación de que una función ya está implementada.

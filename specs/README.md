# Especificaciones de Black&White POS

Este directorio contiene las especificaciones del producto y decisiones que guían su implementación. Cada pestaña del espacio de trabajo tiene su propia carpeta y especificación. Setter tiene una especificación aparte para documentar la administración de restaurantes y la selección cerrada de necesidades opcionales.

## Documentos

- [Base de datos de Kffe’to en producción](Database/kffeto_production_reference_001.md): referencia de patrones probados para inspirar la base de Black&White, sin copiar el POS de cafetería.
- [Diseño de la app](Dise%C3%B1o%20de%20la%20app/spec_001.md): decisiones visuales y estructura común del espacio de trabajo.
- [Setter](Setter/spec_001.md): administración de necesidades y restaurantes.
- [Cuentas](Cuentas/spec_001.md)
- [CRM](CRM/spec_001.md)
- [Flujo de pedidos](Flujo%20de%20pedidos/spec_001.md)
- [Delivery](Delivery/spec_001.md)
- [Salón](Sal%C3%B3n/spec_001.md)
- [Cocina](Cocina/spec_001.md)
- [Estadísticas](Estad%C3%ADsticas/spec_001.md)
- [Catálogo](Cat%C3%A1logo/spec_001.md)
- [Configuración](Configuraci%C3%B3n/spec_001.md)
- [Integración SUNAT/PSE](SUNAT/spec_001.md): estado de la rama inicial, diagnóstico de acceso a tefacturo y pendientes antes de habilitar emisión o producción.
- [Notificaciones Web Push](Notificaciones/spec_001.md): consentimiento por navegador, suscripciones para segundo plano y contrato de envío desde servidor.
- [Datáfonos y terminales de cobro](Datafonos.md): categorías de dispositivos y los cuatro modelos AllInOne objetivo de compatibilidad para Black&White.
- [Decisiones pendientes por flujo](Pendientes%20por%20definir/spec_001.md): inventario de decisiones abiertas, trabajo por completar y pruebas reales pendientes.
- [Portafolio web](Portafolio/spec_001.md): alcance y publicación del sitio comercial de Black&White POS en GitHub Pages y su subdominio.

## Regla de producto acordada

Todos los restaurantes tienen siempre estas secciones: **Cuentas, Estadísticas, Flujo de pedidos, Catálogo y Configuración**. No son necesidades opcionales ni se desactivan al crear el restaurante. Sus comportamientos y opciones internas pueden depender de otras necesidades y de valores configurables administrados desde Configuración. No se selecciona una arquitectura prearmada al crear el restaurante. El orden de navegación, incluyendo dónde se insertan CRM, Delivery, Cocina y Salón cuando están activos, está definido en `Diseño de la app/spec_001.md`.

Las únicas necesidades opcionales son **CRM, Cocina, Salón, Delivery y Sistemas de Impresión**. La lista es fija: no se administra ni amplía desde Setter. Setter las recoge al crear el restaurante; luego el administrador puede añadirlas o quitarlas desde Black&White POS. La app usa las necesidades activas para decidir qué espacios de trabajo y roles presentar. Quitar una necesidad revoca acceso, pero conserva los datos existentes. La autenticación es infraestructura base, independiente de la pestaña Cuentas.

La dirección de roles acordada e implementada por `202611120001_accounts_roles_attendance.sql` es un catálogo global de roles, un array de IDs habilitados en cada restaurante y un array de IDs asignados por cuenta. No hay roles mixtos predefinidos: la cuenta acumula permisos al tener varios roles. La app calcula los permisos con los roles, necesidades y configuración persistida; `Empleado` es un rol especial exclusivo que reúne los permisos disponibles en su restaurante. El mapeo de necesidades y configuraciones a roles/espacios de trabajo está en Cuentas y Configuración.

Los pedidos históricos conservan hasta diez espacios de importes/métodos como snapshot de compatibilidad. Para pagos nuevos, hasta diez transacciones de `cash_transactions` se anexan al pedido; el saldo de productos se registra con métodos manuales solo dentro de la operación atómica que confirma el pedido. Caja persiste aperturas/cierres por sede con `cash_sessions`, exige horario y sesión abierta para operar, y limita acciones por permisos de cuenta. El flujo manual está implementado. La prueba de CulqiFull POS no está confirmada: Culqi indicó que POS se prueba en equipo físico y B&W espera respuesta sobre evento, consulta API e identificador de terminal. Hoy los movimientos recibidos quedan sin sede y solo se ven en Configuración; candidatos de la respuesta API se muestran en memoria, pero falta exponer también los campos originales del webhook y los errores de entrega. Luego corresponde una prueba autorizada y, si se confirma un ID estable, implementar su asignación a sede. Ver el checklist detallado en [Configuración](Configuraci%C3%B3n/spec_001.md). No declarar la integración lista para producción antes de completar esos pasos. El cierre automático cinco minutos antes del siguiente periodo de la sede está en `202612070001_cash_statistics_and_shift_close.sql`; arqueo, reapertura y proveedores adicionales siguen pendientes.

Los métodos y canales de pago tienen disponibilidad configurable por sede: `restaurant_payment_method_locations` mantiene la relación, efectivo permanece en todas las sedes y la base valida la selección al registrar ingresos manuales. `202612040002_third_bank_account_and_payment_breakdown.sql` añade la tercera cuenta, actualiza las etiquetas de Caja y limita el desglose estadístico a métodos habilitados en las sedes consultadas. Antes de una publicación posterior que dependa de estas migraciones, revisar el historial remoto de Supabase y confirmar cuáles están aplicadas; no inferir el estado remoto solo por los archivos locales.

Las especificaciones funcionales registran decisiones y pendientes; la existencia de una especificación no significa que el módulo esté implementado. El avance local de los espacios opcionales y las dependencias para probarlos se registra en `HANDOFF.md`.

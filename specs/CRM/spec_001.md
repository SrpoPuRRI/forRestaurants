# CRM 001

## Primera versión local

CRM administra fichas persistentes, etiquetas, notas, cumpleaños, contacto y consentimiento comercial. Los clientes temporales de Delivery aparecen por separado y pueden convertirse en persistentes. La conversión conserva el vínculo con las tareas existentes.

Las visitas se vinculan manualmente desde la ficha a pedidos pagados correctos. Los pedidos históricos no se modifican. La ficha muestra visitas y gasto de los pedidos vinculados. Los indicadores consideran únicamente esos vínculos.

## Segmentos

- Nuevos: hasta una visita vinculada.
- Frecuentes: al menos tres visitas vinculadas.
- En riesgo: última visita hace 30 días o más.
- Cumpleaños: mes actual en Lima.

## Campañas

Se guardan borradores con nombre, segmento y mensaje. El envío automático, las integraciones de mensajería, puntos y encuestas quedan para otra entrega. El consentimiento comercial se registra con fecha al seleccionarlo.

## Ejecución local

La interfaz utiliza la migración `202612240028_crm_core.sql` y los permisos tenant-scoped de `202612260001_crm_access_controls.sql`. Las tablas y los pedidos solo son accesibles desde el restaurante activo y con el permiso CRM; la conversión de clientes temporales valida el mismo permiso. Aún se debe aplicar y validar la migración de acceso en un entorno de prueba antes de usar datos reales.

# Black&White POS — CRM 001

**Estado:** Prototipo visual local; sin conexión a base de datos  
**Tipo:** Pestaña opcional por restaurante.

## Propósito

Ayudar al restaurante a reconocer a sus clientes y comunicarse con ellos con consentimiento y contexto de sus visitas y pedidos.

## Prototipo actual y alcance por especificar

- Fichas, historial, preferencias, frecuencia, etiquetas y segmentos de clientes.
- Fidelización, puntos, cupones, promociones, tarjetas de regalo y encuestas.
- Registro de canal de origen y campañas.
- Conectores de mensajería y redes, incluyendo WhatsApp, Instagram y TikTok, sujetos a capacidades y permisos del proveedor.
- Plantillas, automatizaciones y métricas de campañas.

La pantalla actual muestra datos de ejemplo, búsqueda y secciones visuales de CRM. No lee ni guarda información de clientes, pedidos o campañas.

## Relación inicial con Salón y Delivery

CRM podrá consultar clientes efímeros compartidos con Salón y Delivery. Estos registros representan personas asociadas a una Task de Delivery o a una reserva de Salón todavía pendiente de reclamo. La ausencia de CRM no impide crear Tasks ni reservas: sus formularios pueden crear o seleccionar un cliente efímero.

Un administrador o empleado con permiso competente podrá convertir manualmente un cliente efímero en persistente. La conversión preserva los enlaces de Tasks y reservas. Cuando una Task se completa o una reserva se reclama, el registro efímero se elimina solo si ya no tiene ningún otro vínculo activo.

Las Tasks de Delivery distinguen el canal/origen y el actor que las creó: proveedor automático, empleado o IA. La IA solo crea Tasks a partir de conversaciones disponibles mediante una integración de CRM autorizada. CRM no es el motor de reservas ni de Delivery: Salón es dueño de reservas y Delivery es dueño de sus Tasks.

El consentimiento, alcance de los datos personales, roles de CRM, proveedores de mensajería/IA y plazos de retención siguen pendientes; no se deben inferir de este contrato inicial.

## Pendientes

Definir consentimiento, datos mínimos, canales prioritarios, permisos, integraciones disponibles y reglas de retención y eliminación de datos.

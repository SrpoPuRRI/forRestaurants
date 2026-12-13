# Integración de comprobantes SUNAT mediante PSE

## Estado actual

La integración todavía no está lista para uso operativo ni producción.

- `main` conserva el prototipo previo: no incluye la conexión funcional con un PSE.
- El trabajo inicial de integración está en la rama local `codex/sunat-pse-initial-flow`, último commit `634b33b` al 12 de diciembre de 2026. Esa rama aún no está integrada en `main` ni se ha verificado aquí su publicación en Supabase.
- La primera integración objetivo es la API de tefacturo (Close2U). NubeFact y EFact permanecen como proveedores futuros, sin integración implementada.
- La cuenta que muestra el portal web de tefacturo en periodo de prueba no demuestra por sí sola que la cuenta tenga acceso habilitado a la API DEV.
- La validación de credenciales con tefacturo sigue sin confirmarse. Se debe obtener respuesta concreta de soporte sobre el estado de la cuenta API DEV y el método de autenticación.
- La prueba final con la cuenta de tefacturo, la revisión del comercio y cualquier requisito de producción siguen pendientes.

La documentación pública de tefacturo describe una cuenta de pruebas, autenticación y emisión dentro del entorno DEV: [guía de inicio](https://api.tefacturo.pe/doc/integracion/docs/get-started/), [autenticación](https://api.tefacturo.pe/doc/integracion/docs/authentication/) e [introducción a la API](https://api.tefacturo.pe/doc/integracion/). La documentación lista errores HTTP, pero no define un código de respuesta llamado «error de red».

## Qué contiene el trabajo de la rama SUNAT

La rama `codex/sunat-pse-initial-flow` contiene una primera implementación que debe revisarse e integrarse antes de usarla:

- Configuración de conexión de tefacturo separada de los datos requeridos para emitir.
- Validación server-to-server de credenciales desde la Edge Function `sunat-integration`.
- Cifrado de la credencial de proveedor en `restaurant_sunat_provider_credentials`; el cliente web recibe el estado, no el secreto.
- Tablas para configuración por restaurante y sede, documentos y eventos; correlativo de boleta reservado por sede.
- Flujo inicial para boletas: crear registro al pagar, validar datos, enviar, consultar estado, reintentar casos permitidos y descargar PDF confirmado.
- Barrera `issuance_ready`: guardar el switch de configuración o validar la conexión no activa la emisión. La emisión debe permanecer apagada hasta que el flujo completo esté verificado y habilitado desde backend.
- Evento `sunat_document_accepted` preparado para flujos de impresión cuando un comprobante se confirma.

La existencia de estos componentes en la rama no prueba que las migraciones estén aplicadas, que la Edge Function desplegada corresponda a ese código ni que las llamadas reales a tefacturo hayan funcionado. Confirmar cada punto explícitamente antes de continuar con pruebas de emisión.

## Diagnóstico de la conexión pendiente

La solicitud de autenticación del diseño actual se origina desde la Edge Function de Supabase hacia tefacturo, no directamente desde `bnw.cash` hacia `jarvis.tefacturo.pe`. Por ello, un bloqueo CORS del navegador entre `bnw.cash` y tefacturo no explicaría por sí solo un fallo de esa llamada server-to-server. Hay dos conexiones distintas que deben diagnosticarse por separado:

1. Navegador → Edge Function de Supabase: puede fallar por URL, CORS o autenticación de Supabase.
2. Edge Function → API tefacturo: puede fallar por cuenta/credenciales API, disponibilidad, endpoint, red del servidor o respuesta de tefacturo.

Un error genérico «de red» mostrado por Hoppscotch en navegador tampoco identifica la causa ni equivale a un estado HTTP de tefacturo. No marcar la integración como bloqueada por CORS sin registrar cuál de las dos solicitudes falla y su respuesta técnica.

### Información a obtener de soporte de Close2U/tefacturo

- Confirmación de que la cuenta concreta está habilitada para la API DEV, además del portal web.
- Qué credencial se debe enviar como `clave` al endpoint de autenticación y si difiere de la contraseña del portal.
- Confirmación del endpoint, cuerpo esperado y RUC/correo vinculados a la cuenta DEV.
- Si la autenticación y emisión deben ejecutarse desde servidor (arquitectura prevista) y qué restricciones de red aplican.
- Requisitos concretos para habilitar producción y probar emisión sin emitir comprobantes tributariamente válidos.

No enviar contraseñas, tokens ni capturas con credenciales en un correo de soporte sin que Close2U proporcione un canal seguro. Para seguimiento, enviar timestamp, endpoint, código HTTP y cuerpo de error saneado.

## Pendientes antes de considerar funcional el flujo

### 1. Acceso a la API DEV

- Recibir respuesta de soporte y confirmar que la cuenta corresponde al producto API de pruebas, no solo al facturador web de prueba.
- Validar la autenticación desde el backend con esa cuenta. Un `200` y un token válido confirman autenticación; no confirman que la emisión funcione.
- Ante errores, guardar el código HTTP y una respuesta saneada en los registros de servidor; nunca registrar contraseñas, token Bearer ni clave descifrada.

### 2. Publicación y base de datos

- Revisar el historial de migraciones SUNAT de la rama y aplicarlas al proyecto Supabase en orden.
- Confirmar en el proyecto remoto el estado de las tablas, restricciones, RLS, triggers y funciones RPC; no inferir que se aplicaron por existir los archivos localmente.
- Desplegar `sunat-integration` desde el mismo commit probado y revisar sus logs, secretos de cifrado y permisos.
- Verificar que el cliente web en producción y la función desplegada usan contratos compatibles.

### 3. Prueba DEV de emisión de punta a punta

- Completar datos fiscales y series/correlativos por sede válidos para el emisor de pruebas.
- Probar emisión de una boleta de prueba end-to-end con un pedido de prueba, verificando payload, respuesta, numeración, estado en tefacturo/portal DEV y consulta posterior.
- Probar rechazo, falta de datos, timeout después del envío, consulta de estado, reintento idempotente y descarga del PDF.
- Confirmar que los importes, IGV, afectaciones, medios de pago, descuentos, agregados, egresos y redondeos se representan correctamente; detener emisión cuando una combinación no esté definida.
- Verificar el límite vigente de identificación del receptor y todos los campos obligatorios de SUNAT/tefacturo con fuentes oficiales antes de liberar.

### 4. Flujo visible e impresión

- Confirmar que cada pedido pagado origina una sola solicitud lógica y que su estado queda asociado al pedido sin alterar el libro de transacciones.
- Confirmar estados pendiente, enviado, rechazado y aceptado con mensajes accionables y trazabilidad auditable.
- Confirmar que solo una aceptación real emite `sunat_document_accepted`, y que el flujo de impresión configurado recibe el documento correcto.
- Probar el tiempo de confirmación, la consulta de estados y qué ocurre si no hay usuarios con Estadísticas abierto. El sondeo al entrar a la pantalla no sustituye un proceso servidor continuo.
- El acabado físico de la impresión BPrint y sus reglas de reintento pertenecen a su propia especificación; mantener separadas la aceptación fiscal y la entrega física de papel.

### 5. Habilitación y producción

- Mantener `enabled=false` y `issuance_ready=false` mientras falte cualquier validación anterior. El switch de configuración solo muestra/guarda opciones y nunca debe comunicar que SUNAT está operativa.
- Obtener aprobación/revisión del comercio, credenciales de producción y condiciones comerciales directamente de Close2U.
- Ejecutar la prueba de producción acordada y confirmar el tratamiento tributario antes de activar emisión real.
- Documentar el procedimiento de soporte, contingencia, conciliación y corrección/anulación de documentos aceptados.

## Decisiones y límites ya acordados

- B&W consume la API de un PSE y no se presenta como PSE ni sustituye al proveedor.
- La primera versión contempla boletas; facturas, notas de crédito/débito y anulaciones requieren trabajo específico.
- Cada sede conserva su configuración de establecimiento, serie y secuencia. El documento es propio del restaurante/sede y referencia el pedido pagado que lo originó.
- Emitir un comprobante no cobra el pedido; pagar el pedido no significa que SUNAT haya aceptado el comprobante.
- No mostrar «confirmado» ni habilitar impresión de comprobante fiscal hasta recibir aceptación del PSE/SUNAT.
- La emisión no se activa solo porque se guarde el proveedor, se acepten credenciales o se configure el emisor.
- Las limitaciones tributarias de la primera implementación deben detener la emisión o dejar el caso para revisión; no aproximar importes ni inventar datos fiscales.

## Tablas previstas/introducidas en la rama

- `restaurant_sunat_settings`: switch de configuración, estado de emisión, proveedor y datos del emisor.
- `restaurant_sunat_location_settings`: establecimiento, serie y secuencia por sede.
- `restaurant_sunat_provider_credentials`: credencial del PSE cifrada, con propietario y estado validado.
- `sunat_documents`: registro/estado por pedido pagado.
- `sunat_document_events`: historial de solicitudes, respuestas y cambios de estado.

El estado real de estas tablas en Supabase debe confirmarse antes de tratarlas como desplegadas.

# Handoff de Black&White POS

**Actualizado:** 31 de diciembre de 2026
**Repositorio:** `F:\PROYECTOS\forRestaurants`
**Rama y último commit revisado:** `main`, commit `aa303a5` (`Merge pull request #13 from SrpoPuRRI/srpopurri-retomar-desarrollo`).
**Estado de publicación:** el último despliegue Supabase verificado es el workflow #172, exitoso sobre `e192d73` el 27 de diciembre: [Deploy shared Supabase backend](https://github.com/SrpoPuRRI/forRestaurants/actions/runs/52187401315). Ese commit incluye las migraciones CRM/Delivery hasta `202612280001_zernio_crm_channels.sql` y despliega la Edge Function `zernio-crm`. Los commits de `main` posteriores al workflow cambiaron la interfaz CRM y no modificaron `supabase/` ni el workflow; no hay una migración posterior pendiente en el estado revisado. Esta máquina no tiene Supabase CLI ni credenciales locales; la ruta de despliegue es el workflow de GitHub con sus secretos configurados.

## Estado actual de Delivery y CRM

- Delivery incluye la ruta manual con cliente efímero o cliente CRM persistente, dirección guardada, pedido esperado, enlace a pedido POS, preparación/pago y estados de tarea. Las integraciones de proveedores y las etapas completas de reparto siguen pendientes. Véase `specs/Delivery/spec_001.md`.
- CRM incluye fichas limitadas por sede, direcciones, segmentos persistentes, conversión de clientes temporales, borradores y bandeja social con respuesta manual mediante Zernio. El envío de campañas, webhooks/tiempo real, consumo atribuible por restaurante y respuestas de IA siguen pendientes. Véase `specs/CRM/spec_001.md`.
- La cadena de base desplegada abarca `202612240027_delivery_tasks.sql`, `202612240028_crm_core.sql`, `202612260001_crm_access_controls.sql`, las migraciones CRM/Delivery del 27 y `202612280001_zernio_crm_channels.sql`. El workflow #172 terminó correctamente después de esos cambios de backend.
- Para el estado remoto, consultar los runs de GitHub Actions y las migraciones; no afirmar que una migración está pendiente basándose en una fecha vieja de este documento.

## Instrucciones importantes para el siguiente agente

- El proyecto principal es este repositorio, **forRestaurants / Black&White POS**.
- `F:\PROYECTOS\Kffeto POS` es una aplicación de producción usada solo como inspiración e investigación. **No editar sus archivos.** El usuario dijo que no se toque ese código.
- `F:\PROYECTOS\dosMiniProyectos\setter` es el configurador separado. Se puede modificar, pero lee primero su documentación y comprueba su estado actual.
- No asumir que una regla escrita en una spec ya existe en código. Distinguir siempre entre decisión aprobada, implementación local y estado desplegado.
- El usuario suele probar personalmente la interfaz y prioriza flujos directos y prácticos para restaurantes pequeños. No volver a pedir decisiones ya registradas en las specs.
- No insertar contraseñas, service keys ni tokens en repositorios, logs o documentación.

## Resumen del producto

Black&White POS es un POS multi-restaurante. Setter da de alta restaurantes y sus necesidades; la aplicación POS autentica al personal, calcula los permisos según los roles asignados y las necesidades/configuraciones, y muestra los espacios de trabajo del restaurante. Kffe’to ayuda a entender comportamientos operativos reales, pero su esquema no es el diseño final de B&W.

Las secciones fijas son **Cuentas, Estadísticas, Flujo de pedidos, Catálogo y Configuración**. Las necesidades opcionales son **CRM, Cocina, Salón, Delivery y Sistemas de Impresión**. Orden en la navegación:

1. Cuentas.
2. CRM, si está activo.
3. Estadísticas.
4. Delivery, si está activo.
5. Flujo de pedidos.
6. Cocina, si está activa.
7. Barra, después de Cocina, si se configuró barra separada.
8. Salón, si está activo.
9. Catálogo.
10. Configuración, al final.

El POS autenticado muestra el nombre y logo del restaurante como marca principal. El login conserva la marca Black&White.

## Objetivos de arquitectura pendientes

1. **Validar Delivery y CRM de extremo a extremo** — el backend desplegó correctamente; revisar en una cuenta de prueba los permisos por sede, direcciones, conversión, pedidos enlazados y bandeja Zernio. Mantener los pendientes de producto delimitados en sus specs.
2. **Terminar la arquitectura de SUNAT** — conexión fiscal del administrador y ciclo de emisión/aceptación/rechazo asociado a los movimientos; debe seguir separado del módulo de impresión.
3. **Terminar la arquitectura de pagos automáticos** — definir proveedores, configuración, confirmación y registro conciliable de pagos antes de habilitar cobros automáticos.
4. **Completar integraciones opcionales** — proveedores de Delivery, eventos/actualización en tiempo real de la bandeja social, campañas y automatizaciones siguen fuera del corte actual.
5. **Eventos y reintentos de impresión** — revisar el catálogo de eventos y diseñar cómo reintentar una tarea `failed` sin repetir tareas exitosas. Consultar `specs/Impresión/spec_001.md`.

El trabajo más reciente terminó y publicó la recepción de ingresos Culqi compartidos entre sedes. Los cobros quedan sin sede/turno hasta que un pedido pagado los vincule. No se configura una llave de pago ni una llave maestra en Supabase Secrets. La primera conexión y el webhook de CulqiPanel siguen pendientes.

## Estado de producción más reciente

El usuario confirmó que subió el commit `61a6ae4` a producción y que los cambios de pagos y Estadísticas funcionan. Ese corte incorpora:

- Recargar la configuración de rankings desde la base al entrar a Estadísticas; exigir que los rankings estén habilitados y permitidos para el rol para mostrar sus secciones.
- Estadísticas debe mostrar solo métodos habilitados y disponibles en las sedes consultadas; ocultar el desglose con solo Efectivo y sumar cada método únicamente en sedes donde se ofrece.
- Actualizar los métodos manuales antes de abrir el modal de Ingreso/Egreso y antes de confirmar el pago, para que la lista refleje la configuración actual del restaurante.
- El modal de pago ofrece opciones configuradas, no una lista fija de Yape/Efectivo.
- Diseño vigente: Efectivo, Yape, Plin y hasta tres cuentas bancarias (`bank_account_1`–`bank_account_3`); no existen Transferencia bancaria ni Tarjetas como métodos separados. Cada método abre su editor al seleccionarlo; permite elegir sedes y sus colores/nombres se guardan en `restaurants.payment_configuration`.
- Decisión terminológica del 2026-12-01: la sección y todas las etiquetas visibles de la app que dicen «Métodos de pago» pasarán a «Métodos y Canales de pago». El nuevo nombre incluye los medios (Efectivo, Yape, Plin, cuentas bancarias) y sus canales (manual o automático por proveedor). Es documentación pendiente de implementar en interfaz; no renombra claves, tablas ni identificadores internos.
- Decisión de alcance del 2026-12-01: Black&White dará soporte exclusivamente a los ecosistemas de pago Izipay, Culqi y Niubiz, validando por producto/modelo y mecanismo de integración. Bold, VendeMás, Openpay y cualquier otro proveedor están categóricamente excluidos. También se excluyen las plataformas POS de gestión de terceros ejecutadas o integradas en esos ecosistemas, como SuperPOS, Wally y equivalentes. Detalle en `specs/Datafonos.md`.
- Política de confirmación automática (2026-12-01): solo se soportan confirmaciones automáticas provenientes de productos aprobados de Culqi, Izipay o Niubiz y recibidas por mecanismos autorizados del proveedor. No se garantiza ni soporta escuchar o inferir confirmaciones desde apps bancarias/billeteras, notificaciones del dispositivo, SMS, correo, capturas o movimientos bancarios externos. Los abonos directos a cuentas, Yape o Plin son manuales salvo cuando la operación se procese mediante un producto aprobado e integrado; esa confirmación solo cubre la transacción del proveedor, no otros abonos directos. Detalle en `specs/Datafonos.md`, `specs/Flujo de pedidos/spec_001.md` y `specs/Configuración/spec_001.md`.
- El selector de color propio se llama **B&WColorSelector** en las especificaciones. El cierre de Caja cancela los pedidos abiertos, sus entradas pendientes en Cocina/Salón y libera mesas sin otra actividad. La migración `202611290003_cancel_open_orders_on_cash_close.sql` y los cambios web correspondientes aún requieren publicar/aplicar.
- Diseño acordado para todos los editores de métodos de pago: panel simple con el nombre del método como título, capacidades/configuración específica debajo, tarjeta interior Color con descripción y switch, B&WColorSelector visible solo al activar el color, y pie alineado a la derecha con Cancelar y Aceptar. No repetir encabezado genérico «Configurar [método]» ni subtítulo genérico.
- Yape y Plin muestran primero el color y debajo un switch para activar el método; al activarlo aparecen switches Manual y Automático. No se acepta ni guarda el método activo si ambos modos están apagados. Manual habilita ese método en el pago manual del POS; Automático solo guarda la preferencia hasta implementar integración verificable.
- Salón no repite «Espacio de trabajo», su título ni subtítulo en el contenido. El visualizador conserva mapa + pedidos listos; el editor oculta la cola. En el encabezado, Guardar va a la izquierda y el ojo/lápiz del visualizador/editor a la derecha. Guardar está deshabilitado sin cambios y dorado con cambios. La barra lateral ofrece editar mesa, agregar mesa, puertas, sillas, filas/columnas y pisos. Agregar mesa y puerta permanecen seleccionadas tras cada uso. El editor de mesas pone número y luego dimensiones, con Cancelar/Eliminar/Guardar; la fusión posible se elige en un pequeño mapa de mesas vecinas.
- Las celdas activas dibujan la cuadrícula real, alineada a los pesos variables de filas/columnas; los nodos siguen el redimensionamiento mediante `MutationObserver` + `ResizeObserver`. Se puede ocultar una celda del perímetro con «Tragar borde» y restaurarla; solo para celdas vacías, sin puertas, sin dejar una fila/columna entera oculta. Esto mueve el perímetro visible y habilita puertas en los lados expuestos. Las puertas se pueden eliminar o fusionar con los segmentos contiguos que correspondan.
- `202611290005_salon_map_editor_atomic_save.sql`, `202611300001_salon_visual_editor_tools.sql` y `202611300002_salon_inset_cells.sql` son las migraciones anteriores de Salón. `202611300003_salon_location_maps_and_save.sql` agrega `location_id` a pisos/mesas, asigna mapas legados a la primera sede activa y crea `salon_save_map_for_location`. La corrección `202611300004_fix_salon_save_constraint_scope.sql` quita un `SET CONSTRAINTS` no resoluble con `search_path` vacío y verifica la restricción diferida. Los guardados básicos sin eliminaciones usan la RPC base, los borrados explícitos `salon_save_map_v2` y perímetros extendidos `salon_save_map_v3`; se agregó diagnóstico legible en consola para errores RPC. El selector entero de sede solo aparece cuando la cuenta puede elegir entre varias sedes; al cambiar carga el plano y estados de esa sede. El cache key nuevo es `20261130-salon-save-fix-v9` en `index.html` y en el import del módulo. La barra del editor conserva guardar a la izquierda y visualizador a la derecha; agregar mesa desactiva su herramienta y Escape desactiva las herramientas del mapa. Horario semanal de sede es la única fuente operativa para decidir cuándo puede abrirse Caja.
- Configurar una sede permite varios periodos por día y periodos nocturnos con salida al día siguiente. El siguiente día queda abierto por arrastre hasta esa salida, sin otra entrada si no tiene horario propio. Si tiene periodos, la salida nocturna debe coincidir con la primera entrada o quedar hasta una hora antes. El editor bloquea días abiertos incompletos, horas iguales, cruces y traslapes. Se puede guardar un horario sin definir, pero Caja no abre hasta que exista al menos un periodo válido y la hora actual de Lima quede dentro de ese horario. Caja y sus transacciones se asocian por sede; los triggers vuelven a exigir la sesión de la sede para crear/editar pedidos abiertos. La migración correspondiente es `202611290004_location_hours_gate_cash.sql`; está en el repositorio local y requiere aplicarse junto con el frontend.
- Los colores son opcionales por restaurante; todos empiezan en `null`. No asignar colores predeterminados por tipo de método.
- La migración `202611280003_payment_bank_accounts_and_colors.sql` convierte la configuración anterior y las claves históricas de pago, y agrega los ajustes JSON de bancos/colores. Debe aplicarse junto con el despliegue web que la consume.
- Culqi automático está implementado localmente para ingresos de cuenta bancaria: valida una API key privada, cifra la llave en servidor, recibe `charge.creation.succeeded`, vuelve a consultar el cargo con Culqi y registra un ingreso idempotente en Caja. No inicia cobros ni los vincula a pedidos. Falta aplicar la migración, desplegar la Edge Function y configurar el webhook real. No requiere una clave maestra de cifrado en Secrets.
- Decisión 2026-12-03: si un producto integrado del ecosistema tiene caja propia y expone eventos verificables de apertura/cierre, B&W debe sincronizar esos estados con Caja por sede. Abrir/cerrar desde el proveedor no debe pedir una segunda contraseña en B&W; las acciones iniciadas desde B&W conservan su autenticación actual. Esto es un requisito pendiente, no una capacidad confirmada para CulqiFull. No inferirlo del cierre diario de ventas ni de los eventos de pago. Ver `specs/Configuración/spec_001.md`, `specs/Flujo de pedidos/spec_001.md` y `specs/Estadísticas/spec_001.md`.
- Decisión 2026-12-04 sobre API keys privadas de pagos: se configuran al asociar un ecosistema a una cuenta bancaria. La interfaz normal solo indica si existe una llave configurada; solo el administrador que la guardó originalmente puede verla, reemplazarla o desconectarla, siempre reautenticándose con contraseña. Al cerrar o cancelar el editor se borran la credencial y la contraseña del estado de UI. Se guarda cifrada en tabla propia usando **AES-256-GCM**. La llave de cifrado se genera una vez y se guarda en `payment_credential_crypto_config`, tabla accesible solo a `service_role`; no se configura una llave de pago ni una llave maestra en Supabase Secrets. Setter y clientes ordinarios no pueden leer las tablas ni recibir la API key. La estructura inicial está en `202612040003_culqi_automatic_payment_ingestion.sql`; el cambio de cifrado/propietario está en `202612050001_culqi_credential_database_key.sql` y `supabase/functions/culqi-integration`.

**Producción:** según el propietario, los cambios recién publicados funcionan. El agente que retome no necesita volver a pedir que se repita esa prueba; si aparece un problema nuevo, leer primero el código exacto del commit publicado y comparar los datos de configuración.

## Base de datos y migraciones

El workflow `.github/workflows/deploy-supabase.yml` aplica migraciones y despliega Edge Functions al llegar cambios a `main`. Cloudflare Pages publica el frontend desde su repositorio configurado. Son despliegues separados: comprobar ambos cuando corresponda.

Migraciones presentes en este repositorio, en orden:

- `202611060001_platform_core.sql`: plataforma, restaurantes, cuentas, sedes, roles/identidad inicial, RLS y almacenamiento de logos.
- `202611070001_setter_architecture_catalog.sql` y `202611070002_fix_service_role_claim.sql`: cambios transitorios/compatibilidad de Setter; parte de ese modelo es legado.
- `202611080001_fixed_optional_needs.sql`: necesidades fijas y restricciones de Setter.
- `202611080002_restaurant_operational_settings.sql`: métodos de pago, preferencias y notas por restaurante.
- `202611100001_restaurant_catalog.sql`: catálogo multi-restaurante, variantes, agregados, disponibilidad por sede y formato de comprobante.
- `202611110001_restaurant_workspaces.sql`: estructuras y RPC de pisos, mesas, colas de cocina/salón y estados de progreso.
- `202611110002_restaurant_logo_storage.sql`: bucket privado y políticas de logo.
- `202611110003_setter_restaurant_service_access.sql`: concede `SELECT`/`UPDATE` de `restaurants` al `service_role` que usa Setter. `BYPASSRLS` por sí solo no concede privilegios SQL.
- `202611120001_accounts_roles_attendance.sql`: catálogo global de roles, arrays de roles, horarios reutilizables y tablas de asistencia.
- `202611120002_account_locations_and_active_usernames.sql`: sede principal y unicidad de nombres de usuario entre cuentas activas.
- `202611120003_paid_orders_and_statistics.sql`: `orders`, `order_items`, `order_item_addons`, `order_correction_events`, `open_orders` y RPC de pedidos/pago/corrección.
- `202611130001_required_special_products_and_payment_rules.sql`: productos Ingreso/Egreso obligatorios, efectivo forzado y correcciones sin motivo. La sintaxis del `CASE` del trigger se corrigió agrupando la expresión; no restaurar la versión que falló con `syntax error at end of input`.
- `202611130002_reconcile_account_roles_on_need_changes.sql`: sincroniza roles habilitados y reasigna a Empleado cuentas que quedan sin roles al retirar necesidades.
- `202611130003_restaurant_color_schemes.sql`: agrega `restaurants.appearance` JSONB para esquemas de color claro/oscuro opcionales.
- `202611130004_employee_cashier_base_permissions.sql`: alinea los permisos base del rol Empleado con su función conceptual de cajero cuando solo está activa la necesidad Sistemas de Impresión o no hay necesidades opcionales.
- `202611130007_printing_systems.sql`: renombra la necesidad guardada a `printing_systems`, migra el formato único heredado y agrega puntos, flujos, rutas, formatos y cola genérica. Las políticas no dependen de que la necesidad esté activa.
- `202611130008_repair_printing_needs.sql`: repara el CHECK de necesidades en instalaciones donde 007 quedó registrado o ejecutado parcialmente, sincroniza roles con la clave nueva y deja las políticas RLS de impresión independientes de la necesidad activa.
- `202611130009_remove_needs_check_constraints.sql`: elimina las restricciones CHECK que mencionan `restaurants.needs`; la lista admitida queda a cargo de la interfaz y la validación del alta. Conserva la sincronización de roles y la conversión de `receipts`.
- `202611130010_printing_output_modes.sql`: añade los modos manual/automático compatibles por punto de impresión.
- `202611130011_save_printing_flow_rpc.sql`: guarda atómicamente un flujo y sus rutas; valida eventos, permisos, puntos, modos de salida y formatos, y conserva rutas históricas al retirarlas.
- `202611250001_create_printing_point_from_restaurant_device.sql`: permite crear puntos solo con un dispositivo ya registrado para el restaurante actual y revoca el RPC anterior que permitía reclamar dispositivos sin restaurante.
- `202611250002_ticket_canvas_assets_and_template_delete.sql`: añade Storage privado de imágenes de ticket, RPC de borrado de formato que impide eliminar formatos enlazados, libera referencias históricas conservando snapshots y quita el requisito `is_active` al guardar rutas.
- `202611290001_cash_transactions.sql`, `202611290002_cash_sessions_and_order_gates.sql` y `202611290003_cancel_open_orders_on_cash_close.sql`: movimientos de Caja, sesiones y requisitos de Caja abierta; cerrar Caja cancela los pedidos abiertos de esa sede.
- `202611290004_location_hours_gate_cash.sql`: periodos múltiples/nocturnos de sede, sesiones de Caja y pedidos asociados por sede, y validación de horario al abrir Caja. Aplicar en orden junto con el frontend actual.
- `202612070001_cash_statistics_and_shift_close.sql`: resumen de turnos abiertos para Estadísticas y cierre automático cinco minutos antes del siguiente periodo de atención de la sede.
- `202611290005_salon_map_editor_atomic_save.sql`: guarda el borrador completo de pisos/mesas de Salón en una RPC atómica, valida colisiones y mantiene las mesas ocupadas protegidas.
- `202611300001_salon_visual_editor_tools.sql` (aplicada 30/11/2026): guarda puertas y eliminaciones explícitas en la misma transacción del mapa de Salón; las mesas con pedidos/actividad no se eliminan.
- `202611300002_salon_inset_cells.sql`: añade celdas de borde ocultas y puertas en el perímetro resultante.
- `202611300003_salon_location_maps_and_save.sql`: separa mapas por sede y agrega la RPC web `salon_save_map_for_location`.
- `202611300004_fix_salon_save_constraint_scope.sql`: elimina una referencia de `SET CONSTRAINTS` que no se resuelve desde la función segura con `search_path` vacío; conserva el diferimiento configurado en la restricción.
- `202612040003_culqi_automatic_payment_ingestion.sql`: tabla de credenciales de proveedor solo servidor, requisito de integración Culqi para habilitar cuentas bancarias automáticas y protección de API keys mediante cifrado autenticado.

El usuario indicó que desplegó los últimos cambios y que funcionan. Aun así, el Handoff no reemplaza la evidencia del historial remoto: si una nueva tarea depende de una columna/función específica, verifica `supabase_migrations.schema_migrations` o consulta el esquema remoto antes de proponer otra migración. Nunca edites migraciones ya aplicadas; agrega una con timestamp posterior.

El primer intento remoto del catálogo falló con `relation "categories" already exists`. Se compartieron introspecciones para reconciliar diferencias de esquema. No resuelvas discrepancias con `IF NOT EXISTS` a ciegas ni marcando una migración como aplicada sin verificar todas sus tablas, índices, políticas, funciones y triggers.

## Roles, necesidades y Cuentas

Los roles son permisos globales, no roles mixtos predefinidos:

- `roles` es el catálogo global, sin relación con restaurante ni cuenta.
- `restaurants.available_role_ids` contiene los roles habilitados para ese restaurante.
- `accounts.role_ids` permite asignar varios roles y acumular sus permisos.
- `Administrador` y `Empleado` siempre existen. `Empleado` es exclusivo y representa la unión de permisos de los roles disponibles para ese restaurante, sin permisos de admin.
- Los roles disponibles derivan de necesidades y configuraciones: Cocina → Cocinero; barra separada → Barista, Bartender y espacio Barra; Salón → Mesero y Portero; CRM → Social Manager; Delivery → Repartidor. Cajero se incluye cuando hay una necesidad activa distinta de Sistemas de Impresión. Al retirar necesidades se eliminan roles de la lista habilitada, pero se conservan datos.
- El administrador del POS puede añadir o quitar necesidades después del alta. Una sede principal es requisito del restaurante.

Cuentas permite crear, editar y desactivar cuentas; la interfaz no reactiva cuentas desactivadas. Los nombres de usuario son únicos entre cuentas activas, los nombres completos pueden repetirse. Los horarios múltiples se asignan a la cuenta, requieren entradas/salidas válidas y no superpuestas. La baja no borra el historial.

Asistencia usa `attendance_objects` y `attendance_records`; `202612130001_account_location_shift_assignments.sql` enlaza horarios a periodos de sede y `202612130002_attendance_shift_workflow.sql` añade ocurrencias diarias y `shift_occurrence_id`, notas por turno, tarifas por cuenta, permisos y consultas mensuales acotadas. `202612130003_fix_attendance_status_account_ambiguity.sql` corrige la referencia ambigua `auth_user_id` de la RPC de estados que generaba errores 400. La migración `202612140001_employee_shift_work_window_and_no_show.sql` añade ventanas de trabajo explícitas por empleado, impide que cambios de horario de sede las invaliden y sella como `no_show` los turnos vencidos cuya entrada obligatoria no se marcó. `staff-admin` versión 17 ya recibe esos campos. `attendance-action` revalida la contraseña antes de registrar marcas; `attendance_reconcile` aplica cierres desde servidor cada 10 segundos. La migración y función se aplicaron/desplegaron en Supabase producción el 14 de diciembre. Las marcas antiguas no se asignan retrospectivamente a turnos y se identifican como históricas sin vínculo. La app publica su versión con cache key `20261214-attendance-window-v1`. Véase `specs/Cuentas/spec_001.md`.

### Nota pendiente sobre contraseña en `accounts`

El propietario añadió manualmente una columna `accounts.passwords` en Supabase y pidió conservar la contraseña legible. En el `app.js` actual, el flujo de cambio de contraseña actualiza primero Supabase Auth e intenta después `accounts.update({ passwords: ... })`, pero no comprueba ni reporta el error de esa actualización. No hay una migración del repositorio que cree esa columna ni consta aquí que el alta inicial de cuentas la rellene. **No afirmar que la copia en `accounts.passwords` está funcionando** sin inspeccionar esquema y respuesta de la operación. El login y la contraseña efectiva siguen dependiendo de Supabase Auth.

## Catálogo

El catálogo multi-restaurante tiene productos estándar, categorías, etiquetas, variantes, agregados y disponibilidad por sede. `is_active` significa disponible para vender; lo inactivo sigue visible en la búsqueda, pero no se añade al pedido y la app presenta un diálogo propio. Desactivar no equivale a eliminar. No hay inventario por cantidad.

El catálogo de administración solo crea productos estándar. Ingreso/Egreso se gestionan como productos especiales protegidos, descritos abajo. La necesidad **Sistemas de Impresión** muestra Puntos, Flujos y Formatos. El frontend local contiene CRUD de configuración y `printTicket(event)` crea trabajos cuando hay rutas configuradas. BPrint ya implementa el agente WPF multiimpresora y la impresión de prueba está lista según el usuario; la arquitectura BPrint queda cerrada. El flujo web de impresión se considera pseudo completo. El reporte final debe llegar solo a la cuenta motor, pero el RPC local todavía entrega runs completados a todas las sesiones del restaurante; ese filtro está pendiente. No hay interfaz para reintentar una tarea de impresión fallida; el catálogo actual de eventos queda como propuesta inicial para la siguiente etapa. En `main` no está integrada SUNAT; hay trabajo inicial en otra rama, con validación de tefacturo y prueba de emisión pendientes.

## Flujo de pedidos, pagos y productos especiales

- 2026-12-03: flujo manual de Caja implementado localmente: `create_manual_cash_transaction`, consulta de ingresos libres del turno, anexado atómico al pedido y reparto manual del saldo, con máximo de diez transacciones. Migración pendiente de aplicar: `202612030001_manual_cash_payment_flow.sql`; frontend con cache key `20261203-manual-payments-v1`.

### Implementado en el modelo actual

- `open_orders` conserva borradores abiertos por sede y operador con revisión optimista.
- `orders` guarda movimientos pagados y snapshots de importes/métodos/modos, total, operador, sede y timestamps.
- `order_items` y `order_item_addons` conservan nombres/precios como snapshots.
- La persistencia admite hasta diez importes/métodos por movimiento; la base valida sumas y conserva snapshots históricos.
- `correct_paid_order` marca el pedido original Erróneo y crea un evento de corrección; no borra el movimiento original. Solo muestra candidatos de hoy/ayer según permisos y sede. Estadísticas excluye los movimientos erróneos de métricas limpias, pero conserva su aviso en el historial.

### Reglas actuales de Ingreso y Egreso

- Todo restaurante debe tener un producto **Ingreso** y uno **Egreso**, con variante **Monto variable** de precio cero. La migración `202611130001...` los siembra para restaurantes existentes y un trigger los crea al insertar futuros restaurantes.
- Son obligatorios: no se crean a mano desde Catálogo, no se pueden eliminar, renombrar, cambiar de tipo ni desactivar. La variante también está protegida.
- Al registrar una transacción manual desde Caja, se elige Ingreso/Egreso, un método manual habilitado (Efectivo, Yape o Plin), importe positivo con hasta dos decimales y una nota opcional. Ingreso suma; Egreso resta. Cada línea especial del pedido mantiene su propia transacción.
- El modal muestra métodos habilitados para cobro manual en la sede del pedido. **Efectivo es obligatorio para todos los restaurantes y sedes**; los demás métodos requieren habilitación global y asociación con la sede. La base valida ambas condiciones al crear movimientos.
- Corregir un pago no pide explicación. La base conserva actor y hora; el contexto del empleado pertenece a sus notas. La columna histórica `reason` de eventos de corrección puede quedar en `NULL` por compatibilidad.
- Egreso no significa automáticamente devolución ni activa por sí mismo una corrección. Si el restaurante necesita simbolizar una devolución como movimiento, acuerda un producto/concepto separado según su política interna.

### Límites que aún deben respetarse

- El flujo de pago permite seleccionar ingresos libres de la sede y turno actuales, y cubrir el saldo del subtotal de productos con una o más asignaciones manuales entre métodos permitidos. El servidor valida que la suma cuadre y el pedido no supere diez referencias.
- Culqi automático: recibe `charge.creation.succeeded`, verifica el cargo por API y lo registra idempotentemente en `cash_transactions`, sin crear pedidos ni iniciar cobros; solo PEN/capturados. Un movimiento de la cuenta bancaria se comparte entre sus sedes configuradas, inicialmente sin sede ni turno. Al anexarlo a un pedido pagado, se asigna atómicamente a la sede y caja del pedido; el resto de sedes sigue viendo que ya está vinculado y no puede anexarlo otra vez. El ID externo `provider_transaction_id` se muestra en Caja y en el selector de ingresos para cotejarlo. No se cubren Yape/Plin automáticos, reembolsos/correcciones ni cierres de Caja Culqi.
- Para activar Culqi, completar la cuenta bancaria, validar su API key privada y registrar en CulqiPanel el webhook de `charge.creation.succeeded` con autenticación básica. Las migraciones y la Edge Function están desplegadas, y el frontend actualizado está publicado. No hay que configurar API keys de Culqi ni una llave maestra de cifrado en Supabase Secrets. La contraseña del webhook se copia al crearla; después solo se puede renovar, no recuperar.
- Caja y cobros manuales: `202612030001_manual_cash_payment_flow.sql` agrega el registro directo de transacciones y el pago manual atómico con hasta diez ingresos anexos. El mismo `payment_request_id` hace idempotente el pago completo; una clave única por `order_item_id` evita duplicar cada Ingreso/Egreso especial si se vuelve a procesar una línea. Los movimientos de saldo se insertan solo en la transacción de base de datos que confirma el pedido; ante error se revierte todo. Pedidos pagados sigue siendo la fuente de ventas, separada del saldo de Caja.
- Disponibilidad por sede: el frontend y `202612030002_payment_methods_by_location.sql` agregan la selección de sedes por método, el backfill conserva la disponibilidad previa, las sedes nuevas reciben métodos globalmente habilitados y la base valida el sitio al registrar movimientos manuales o automáticos. Historiales no se reescriben; Estadísticas sigue leyendo snapshots históricos.
- Corrección de pago reportada el 2026-12-04: el guard de pedidos pagados rechazaba las dos actualizaciones de finalización de `record_paid_order_manual`. `202612040001_allow_manual_payment_finalization.sql` permite fijar una única clave idempotente y actualizar el resumen solo cuando coincide con las transacciones anexadas; el resto de cambios continúa rechazado. Aplicar después de `202612030001_manual_cash_payment_flow.sql`.
- Cambio local del 2026-12-04: `202612040002_third_bank_account_and_payment_breakdown.sql` permite la tercera cuenta bancaria en métodos, transacciones y snapshots, y actualiza el RPC de disponibilidad por sede y las etiquetas bancarias de Caja. La configuración local muestra tres cuentas y persiste la selección de sedes de cada una. Aplicar después de `202612030002_payment_methods_by_location.sql` y `202612040001_allow_manual_payment_finalization.sql`.
- Estadísticas ahora consulta los métodos habilitados en el ámbito elegido (sede seleccionada o conjunto de sedes), considerando modos manual y automático. El desglose presenta la unión de esos métodos y suma cada método solo en sedes donde está disponible; si solo hay efectivo, oculta el desglose. La vista de detalle combina importes repetidos de un mismo método. Cache key de módulos actualizado a `20261204-bank-account-3-v1`.
- Estadísticas muestra un resumen operativo solo por sedes con sesión de Caja abierta, mediante `list_open_cash_statistics`; se refresca al entrar, al volver a la pestaña y cada minuto mientras permanece visible. Caja cerrada no muestra el resumen operativo. La migración `202612070001_cash_statistics_and_shift_close.sql` añade la consulta y el cierre programado cinco minutos antes del siguiente periodo de `location_hours`; el cierre conserva transacciones, cancela pedidos abiertos y libera sus entradas operativas.
- Secuencia de base para el flujo manual, disponibilidad por sede y Culqi: `202612030001_manual_cash_payment_flow.sql`, `202612030002_payment_methods_by_location.sql`, `202612040001_allow_manual_payment_finalization.sql`, `202612040002_third_bank_account_and_payment_breakdown.sql` y `202612040003_culqi_automatic_payment_ingestion.sql`. El frontend usa `20261205-culqi-auto-v1`. Reapertura, arqueo y sincronización de caja Culqi siguen pendientes.
- Los switches de importe menor/mayor son visibilidad de Estadísticas, no límites de cobro. La migración `202611130006_statistics_order_extremes.sql` limpia valores numéricos heredados y elimina su validación de `record_paid_order`.

## Estadísticas y Caja

- Estadísticas usa la fecha/rango del timestamp del movimiento y zona `America/Lima`; para un solo día grafica pedidos por hora, para rango por día.
- Métricas limpias incluyen solo pedidos Correctos: saldo neto, cantidad, promedio y desglose cuando existen al menos dos métodos de pago habilitados y disponibles en las sedes incluidas, sean manuales o automáticos. Pedido de menor/mayor importe se calcula con pedidos Correctos que tengan al menos una línea de producto y se controla por los switches de configuración y roles.
- Rankings respetan el switch global, los switches por tipo y los permisos de rol. Si no hay ninguno habilitado/visible, no debe salir la sección ni un «no hay rankings». El último cambio recarga la configuración al entrar a Estadísticas para evitar valores antiguos en memoria.
- El desglose depende de los métodos habilitados y asociados a las sedes incluidas: usa solo los métodos de la sede seleccionada o la unión para todas las sedes, y acumula montos solo donde el método está disponible. Con efectivo como único método no muestra una tarjeta de desglose. Los snapshots históricos no se reescriben; en el detalle se agrupan claves repetidas.
- El historial sí conserva movimientos Erróneos con aviso. Ingreso/Egreso participa en saldo neto con signo; productos especiales no cuentan como unidades de productos vendidos.

**Caja:** las sesiones por sede y la validación contra sus horarios semanales están implementadas en `202611290004_location_hours_gate_cash.sql`. El cierre automático cinco minutos antes del siguiente periodo se añade en `202612070001_cash_statistics_and_shift_close.sql` y depende de `pg_cron`; el trabajo `cash-session-shift-close` se programa cada minuto. Estadísticas solo presenta el resumen de las sesiones abiertas.

La migración `202611130003_restaurant_color_schemes.sql` es necesaria para la última versión de Configuración; no se aplicó desde este entorno. El esquema activo es compartido por restaurante y el tema claro/oscuro es una preferencia personal por navegador (`localStorage`). El botón para cambiar tema solo aparece en la pestaña Cuenta.

## Cocina, Salón y demás necesidades

El modelo contempla colas separadas por necesidad, referencias a pedidos y estados de Cocina/Salón. Cocina puede marcar pedido, ítem o unidades listas y declarar disponibilidad fuera de stock; Salón tiene pisos, mapa de grilla, mesas y flujo de servicio. Las necesidades desactivadas no deben borrar datos operativos. Revisa `specs/Cocina/spec_001.md` y `specs/Salón/spec_001.md` antes de tocar esas áreas.

La UI/código local de Cocina y Salón ya contiene trabajo sustancial (colas, progreso, pisos, grillas, editor transaccional de mesas, permisos de edición y sillas por piso). `202611290005_salon_map_editor_atomic_save.sql` figura aplicada en el proyecto Supabase vinculado. El flujo completo y todas las combinaciones siguen pendientes de prueba con datos reales. No asumir reglas finales para Solo Salón, Solo Cocina, Cocina+Delivery sin Salón o Cocina+Salón+Delivery. La cola no sustituye `open_orders` ni `orders`.

- CRM: conectado a la base y a la Edge Function de Zernio; bandeja de conversaciones y respuesta manual implementadas. Las funciones pendientes se listan en `specs/CRM/spec_001.md`.
- Delivery: primera ruta manual disponible, con cliente persistente o temporal, direcciones y enlace a pedido POS. Proveedores y flujo completo de reparto siguen pendientes.
- Sistemas de Impresión: el alta web de punto pide nombre e ID; la base valida pertenencia y enlace único. El editor de ticket web ahora guarda formato JSON v2 con opciones avanzadas explícitas, canvas para imagen/QR/valor resumen gráfico, Storage `ticket-assets` y borrado de formato solo si no está enlazado. En `main`, SUNAT sigue “Próximamente”; los QR/valores resumen de prueba son gráficos ficticios. Aplicar la migración `202611250002_ticket_canvas_assets_and_template_delete.sql`. BPrint no guarda formatos locales; imprime desde el snapshot de cada tarea. Su renderer todavía necesita implementar la interpretación física completa de layout e imágenes del JSON v2. Falta también completar vista imprimible manual y otros pendientes en `specs/Impresión/spec_001.md`.
- SUNAT/PSE en `main`: configuración prototipo; no incluye la integración inicial. La rama local `codex/sunat-pse-initial-flow` contiene el primer flujo de conexión/emisión, pero no está incorporada ni su despliegue/migraciones remotos están verificados. La autenticación API DEV de tefacturo y la emisión de punta a punta siguen pendientes de respuesta de proveedor y prueba. Consultar `specs/SUNAT/spec_001.md` antes de continuar.

`printing_points.sunat_enabled` y `sunat_config` se conservan como columnas heredadas por compatibilidad; la interfaz de `main` no las consulta ni configura. La rama SUNAT añade el evento `sunat_document_accepted` para aceptación fiscal y una ruta de impresión inicial; revisar y probar esa integración desde `specs/SUNAT/spec_001.md` antes de habilitarla.
- Barra: espacio informativo si el restaurante separó barra; no hay reparto operativo de artículos entre Cocina y Barra.

## Setter, logo, autenticación y publicación

Setter es un proyecto separado en `F:\PROYECTOS\dosMiniProyectos\setter`. La cuenta está permitida por `platform_operators`. El login POS consulta la cuenta autenticada y restaurante directamente usando RLS; el error anterior `UNAUTHORIZED_NO_AUTH_HEADER` se abordó evitando la llamada extra `restaurant-access` durante el inicio/restauración de sesión. No reintroducirla sin revisar el flujo actual.

El logo se guarda en Storage privado `restaurant-assets`; `restaurants.logo_path` solo conserva la ruta. POS admin puede cambiarlo desde Configuración y Setter desde edición/creación. El error `permission denied for table restaurants` venía de privilegios SQL ausentes para `service_role`, no del bucket: revisa `202611110003_setter_restaurant_service_access.sql` si vuelve a aparecer.

El sitio público usa Cloudflare Pages. El usuario compró `bnw.cash` y configuró DNS/Pages; en los últimos mensajes seguía pendiente de propagación/verificación de Namecheap y DNS. El estado actual del dominio debe comprobarse si vuelve a ser relevante; no asumir que está resuelto solo porque Pages publique en `*.pages.dev`.

El portafolio/página comercial está especificado en `specs/Portafolio/spec_001.md`. La propuesta comercial vigente es S/ 2,000 por compra única, S/ 50 anuales para continuidad/infraestructura, tablets reacondicionadas opcionales por S/ 300 y enlaces a impresoras compatibles con precios objetivo de S/ 600–800; faltan condiciones de renovación, soporte, garantía y afiliación/reventa. La carpeta existente y destinada al sitio es `F:\PROYECTOS\dosMiniProyectos\portfolio` (`protfolio/` era un error de escritura); su `index.html` está vacío y el sitio aún no está implementado. El objetivo es GitHub Pages y un subdominio de `bnw.cash` que redirija al sitio; no mezclarlo con el runtime del POS. El handoff local está en `F:\PROYECTOS\dosMiniProyectos\portfolio\HANDOFF.md`.

BPrint está documentado en `F:\PROYECTOS\BPrint`. La arquitectura desktop WPF multiimpresora está implementada y el usuario confirmó que la impresión de prueba está lista. No anunciar compatibilidad certificada con modelos físicos sin probarlos. SUNAT/PSE queda separado: configura emisión y estado tributario del movimiento; un evento posterior de aceptación puede generar un trabajo imprimible, pero BPrint no participa en la emisión ni validación.

La arquitectura BPrint vigente no usa grupo persistente. Cada impresora mantiene un lease individual basado en `last_seen_at`; otra instancia autorizada puede reclamarla tras más de 20 segundos sin actividad, con toma atómica y fencing del propietario anterior. BPrint opera impresoras habilitadas en un batch; la migración `202611240001_printing_agent_leases.sql` define esa RPC y el usuario confirmó que la aplicó. BPrint usa 10 s en reposo y 2 s con trabajo; la web sondea cada 5 s con umbrales de 7/15 s. El diseño batch, provisión y recuperación/idempotencia ya están implementados en código/migraciones locales.

El prototipo de consola sigue en `F:\PROYECTOS\BPrint\prototype-desktop`; la app de trabajo actual es WPF en `F:\PROYECTOS\BPrint\prototype-desktop-wpf`. Consulta `F:\PROYECTOS\BPrint\HANDOFF.md` para el estado del instalador y su protocolo final de publicación.

## Documentación para continuar

Antes de implementar un módulo, lee su spec y sus dependencias:

- `specs/README.md`: decisiones generales y mapa de documentos.
- `specs/Setter/`: Setter.
- `specs/Cuentas/`: cuentas, roles, necesidades y asistencia.
- `specs/Flujo de pedidos/`: pedidos, pagos, especiales y colas.
- `specs/Estadísticas/`: métricas, Caja y rankings.
- `specs/Catálogo/`: productos y disponibilidad.
- `specs/Cocina/`, `specs/Salón/`: cocina y mapa/servicio.
- `specs/Configuración/`: preferencias disponibles.
- `specs/Pendientes por definir/`: preguntas aún abiertas.
- `specs/Database/kffeto_production_reference_001.md`: referencia investigada en Kffe’to, solo lectura.
- `HANDOFF.md`: estado de implementación y despliegue, actualizado aquí.

## Próximas verificaciones y trabajo posible

1. Mantener este handoff y las specs sincronizados cuando una decisión cambie.
2. Cuando se valide el flujo manual de pagos, revisar Caja abierta/cerrada, ingresos y egresos directos, anexar ingresos libres, completar saldo con uno o más métodos manuales, límite de diez, reintento idempotente y pedido que contiene Ingreso/Egreso.
3. Cuando se toque Estadísticas, comprobar que desactivar global/individualmente los rankings oculta por completo sus secciones, que empleados respeten su rol y que con solo Efectivo no aparezca desglose.
4. Continuar definiendo y probando el ciclo abierto→cocina→salón→cobro, especialmente las combinaciones pendientes en la spec. En Caja quedan otros proveedores, reversiones, arqueo, cierre automático, reapertura y sincronización de caja externa.
5. Resolver la divergencia de la columna manual `accounts.passwords`: confirmar existencia/permisos/altas y errores en `app.js`; no afirmar que el valor se actualiza si el resultado de Supabase no se valida.
6. Si hay que tocar producción, comprobar antes el estado remoto de migraciones y el deployment de Pages. El usuario reportó que el commit `61a6ae4` funciona en producción, pero no se consultó el run desde esta sesión.

## Preferencias de trabajo del propietario

- Leer código y documentación antes de diagnosticar problemas; el propietario se frustra con hipótesis sin revisar el repo.
- No tocar el código de Kffe’to POS; es inspiración de solo lectura.
- No implementar una devolución como motivo obligatorio de corrección. Una corrección financiera no pide explicación; las notas de empleados guardan contexto. Las devoluciones como movimientos se registran aparte conforme al acuerdo del restaurante.
- Efectivo siempre está disponible. Los demás métodos se configuran por restaurante.
- No borrar datos por desactivar necesidades, productos o mesas fuera de las reglas expresas de cada spec.

## Printing architecture status (2026-11-25)

`printing_devices` stores immutable hardware identity, restaurant link, token hash, heartbeat and operation mode. The server-only `printing-device-provision` Edge Function provisions devices; the restaurant admin pastes the printer UUID into a point. Each physical device can belong to one point.

The current BPrint agent calls `operate_printing_batch` once for its active printers. Presence, leases, claims and results are handled in the batch; the lease expires after 20 seconds without activity. Cadence is 10 seconds idle, 2 seconds busy, web every 5 seconds, with 7/15-second web inactivation thresholds.

The WPF agent and print-test flow are implemented. The user confirmed `202611240001_printing_agent_leases.sql` was applied; the remote state was not independently queried. Current web work: finish the manual browser-print view, verify events/report flow end to end, and confirm the web-to-agent provisioning contract. On `main`, SUNAT remains “Próximamente”; the initial tefacturo work is isolated in `codex/sunat-pse-initial-flow` and is not yet verified end to end. Legacy `sunat_enabled` fields are no longer used by the web UI. BPrint's final publication protocol is Authenticode signing through Velopack, building signed packages, verifying signatures/hashes, and confirming the Edge Function deployment.

Setter now has an **Impresoras** tab on each restaurant. It loads a point-in-time list through the platform-operator-protected `setter-admin` Edge Function; there is no continuous polling. The status uses the POS thresholds (7 seconds with any `taken` job, otherwise 15 seconds). Inactive devices can be removed only after a final atomic recheck through `setter_delete_inactive_printing_device`; active devices remain and Setter refreshes their displayed state. The migration `202611260002_setter_printing_device_management.sql` and a later migration to grant activity-read permissions must be applied; `setter-admin` must be deployed with its device-listing actions. Removal preserves print points and run history and fails any still-pending print tasks as `printing_device_removed`.

When an inactive device is removed from Setter, POS now keeps the old UUID on its `printing_points` row so it can display **Deprecated**. The deletion migration pauses any active flow whose live route uses that point. POS shows **Necesita actualizarse**, blocks reactivation, and lets an admin replace the device on the existing point; routes and templates stay attached. The migration `202611270003_deprecated_printing_points_and_flow_repair.sql` drops the point-to-device FK, replaces the Setter delete RPC to retain the point UUID, and adds the two authenticated repair/activation RPCs. POS queries devices separately and joins them by UUID because PostgREST can no longer infer that relationship.

### Setter: Datos mensuales

El detalle de restaurante en Setter tiene las pestañas Cuentas, Sedes, Necesidades, Datos e Impresoras. La sección Datos implementada localmente enumera meses con actividad (hora de Lima), permite descargar un XLSX y purgar meses anteriores; el mes actual está bloqueado también en la base. `specs/Setter/data-console.md` describe el esquema, contenido y límites. La migración `202611280001_setter_monthly_data_console.sql` crea eventos históricos de cuentas/sedes y RPCs protegidas; la Edge Function `setter-admin` contiene las acciones `data_months`, `data_month` y `purge_data_month`. Aplicar la migración y desplegar la Edge Function antes de publicar Setter actualizado. No existe actualmente tabla de apertura/cierre de caja, así que esa categoría no aparece en exportación. La purga conserva cuentas/sedes actuales, pedidos abiertos y tareas de impresión activas; borra movimientos e historial cerrado del mes, y es irreversible.

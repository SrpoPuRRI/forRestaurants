# Black&White POS — Configuración 001

**Estado:** Borrador inicial  
**Tipo:** Sección fija para todos los restaurantes; contiene las opciones configurables del restaurante.

## Propósito

Centralizar la identidad y los ajustes operativos de un restaurante en un área distinta del Catálogo.

## Decisión de disponibilidad

Configuración siempre está disponible. Además de ajustes generales, administra las opciones de comportamiento de las secciones fijas (Cuentas, Estadísticas, Flujo de pedidos y Catálogo). La app presenta opciones extra según las necesidades CRM, Cocina, Salón, Delivery y Sistemas de Impresión seleccionadas para el restaurante.

## Alcance por especificar

- Datos comerciales, logo, idioma, moneda, zona horaria y horarios de atención.
- Sedes, impuestos y reglas de servicio.
- Preferencias de operación y parámetros de módulos activos.
- Métodos de pago e integraciones.
- Dispositivos, estaciones, impresoras y formatos de tickets.
- Integración fiscal (SUNAT/PSE) y datos requeridos para emitir comprobantes electrónicos.
- Seguridad, notificaciones, exportación y auditoría.
- Preferencias operativas del restaurante y sus valores guardados en las columnas o tablas de dominio correspondientes.

## Métodos y canales de pago configurables

**Decisión de terminología (2026-12-01):** toda referencia visible en la app que actualmente diga «Métodos de pago» debe pasar a **«Métodos y Canales de pago»**, incluidas secciones, encabezados, ayudas y textos de navegación relacionados. El cambio describe tanto el medio (Efectivo, Yape, Plin o cuenta bancaria) como el canal de cobro (manual o automático con un proveedor integrado). Por ahora es una decisión documentada; la interfaz aún no se modifica. Las claves internas, tablas y nombres técnicos existentes no cambian por esta decisión.

El administrador configura los métodos desde tarjetas seleccionables; al abrir una tarjeta aparece su editor. Todos los editores comparten la misma estructura visual, tomando como base el diseño de Efectivo:

1. Un panel único y sencillo, sin un encabezado redundante del tipo «Configurar [método]» ni un subtítulo genérico. El nombre del método aparece como título principal dentro del panel.
2. Debajo del título se muestran las capacidades y el estado del método. Efectivo muestra «Siempre disponible · Manual» como texto informativo; otros métodos muestran los controles de activación y modos manual/automático que correspondan.
3. Una tarjeta interior **Color** contiene el texto «Personaliza cómo aparece este método.» y un switch alineado a la derecha. El selector aparece al encender el switch; apagado, el método queda sin color. Al habilitarlo se usa el componente propio **B&WColorSelector**, con plano de saturación/luminosidad, barra de tono y campo HEX, sin abrir el selector nativo del navegador.
4. En el pie, los botones **Cancelar** y **Aceptar** aparecen alineados a la derecha, en ese orden. Cancelar descarta los cambios locales; Aceptar los aplica al borrador de configuración del restaurante.

**Regla de confirmación automática:** solo se admiten confirmaciones emitidas por un producto aprobado e integrado de Culqi, Izipay o Niubiz. No se escucha ni infiere un pago desde apps de billetera/banca, notificaciones, SMS, correo, comprobantes o consultas externas. Un ecosistema integrado puede registrar automáticamente sus propias operaciones identificables; eso no vuelve automático a Yape o Plin como canales independientes.

Las diferencias propias de cada método se insertan dentro de esta estructura sin alterar su jerarquía: por ejemplo, el campo de nombre de cuenta para una cuenta bancaria, la descripción de una integración pendiente o los controles de activación pertinentes. Efectivo siempre está disponible y opera en modo manual; no tiene switch de activación ni muestra la etiqueta «Obligatorio». La cantidad y modalidades de cuentas que describen las decisiones nuevas se detallan en «Modelo actualizado de cuentas receptoras»; las referencias históricas a dos tarjetas y a activación automática genérica quedan sustituidas por esa decisión.

## Horarios de sede y apertura de Caja

El horario semanal se edita en Cuentas → Sedes, dentro del formulario de cada sede. Cada día puede quedar sin definir, cerrado o abierto con uno o más periodos. Un día marcado abierto necesita al menos un periodo para habilitar Guardar; toda la semana puede permanecer sin definir mientras se configura. Las entradas y salidas se eligen con `bnwHour`: selectores separados de hora y minutos, con intervalos de 10 minutos y opciones limitadas por los turnos vecinos. El cierre 23:59 es una opción especial permitida al final del día. Un turno dura como mínimo 20 minutos. Los periodos de un mismo día no se pueden cruzar.

El control de cruce se llama **«Terminar turno el día siguiente»**. Al activarlo, la salida se interpreta en el día siguiente y se muestra una marca visual `+1 día`; el selector avanza al primer valor posterior a las 00:00, que es 00:10 por los intervalos de 10 minutos. Mientras está activo, elegir una hora del día de inicio apaga automáticamente el cruce. Al apagarlo manualmente, la salida se acomoda a 23:59. El cruce cubre el día siguiente hasta esa salida, pero no crea un turno adicional. Ese día sigue editable: si ya tenía periodos, se conservan; sus turnos empiezan entre 20 y 60 minutos después de la salida nocturna. Si no tenía periodos, se pueden agregar después de esa salida. Los turnos propios del día de origen deben quedar antes del turno que cruza medianoche. El horario cruzado también cuenta para el máximo de seis turnos del día siguiente. Al borrar el cruce, se restaura el estado que tenía el día siguiente y se conservan sus horarios propios.

La interfaz y la base de datos validan las mismas reglas al guardar horarios: intervalo de 10 minutos salvo el cierre límite 23:59, salida nocturna posterior a las 00:00, duración mínima de 20 minutos, máximo de seis turnos por día contando los cruces y margen de 20–60 minutos antes del primer turno del día siguiente. La migración no reescribe horarios existentes ni cambia cómo una Caja abierta usa su horario guardado; al guardar un horario con el editor nuevo se aplican las reglas nuevas. Se puede dejar toda la semana sin definir, pero cada día marcado abierto debe tener al menos un periodo para habilitar Guardar. No se puede abrir Caja hasta que exista por lo menos un periodo abierto, completo y válido. Al intentar abrir, el servidor comprueba también que la hora de Lima esté dentro del horario vigente de la sede.

El editor observa los cambios estructurales mientras está abierto para mantener sincronizados los selectores, la vista semanal y el indicador de desplazamiento. Al cerrar el diálogo, desconecta esos observadores y cancela las actualizaciones de pantalla pendientes.

### Editor de Yape y Plin (diseño anterior)

Yape y Plin son canales receptores y no identifican por sí mismos el ecosistema que originó el pago. Plin es exclusivamente manual. Yape solo podrá considerarse automático si la transacción llega desde un ecosistema aprobado, conectado a la cuenta correspondiente y con datos que permitan identificar y verificar la operación como Yape. La conexión de Interbank a Plin no convierte Plin en automático.

| Método | Manual | Automático |
| --- | --- | --- |
| Efectivo | Sí | No |
| Yape | Sí | No disponible en esta entrega |
| Plin | Sí | No disponible |
| Cuenta bancaria (hasta 3) | No | Con ecosistema aprobado asociado |

### Modelo actualizado de cuentas receptoras (decisión 2026-12-01)

Esta decisión reemplaza la tabla anterior de dos cuentas bancarias y la disponibilidad automática genérica por método. La configuración objetivo se centra en las cuentas donde recibe dinero el restaurante y en el canal/proveedor que confirma cada operación:

- **Efectivo** siempre permite ingresos y egresos manuales.
- **Yape** puede recibir pagos manuales. Su automatización requiere un ecosistema aprobado ya conectado que envíe una confirmación verificable e identificable como Yape; no se habilita por asociarlo simplemente a una cuenta bancaria.
- **Plin** es únicamente manual. Su configuración no ofrece modo automático. Una cuenta Interbank integrada puede recibir pagos automáticos propios del ecosistema aunque Plin esté asociado a esa misma cuenta; esa integración no convierte Plin en un canal automático.
- El restaurante puede agregar hasta **tres cuentas bancarias**. Para cada una se elige exclusivamente BCP, BBVA, Interbank, Scotiabank o Mibanco y se configura un ecosistema de cobro aprobado asociado a ella. En este diseño, dichas cuentas se usan para cobros automáticos; no se ofrecen como opción de registro manual.
- Cada cuenta bancaria se crea con un único switch de activación. Al activarlo se muestran el nombre, las sedes disponibles y «Configurar ecosistema»; no aparecen controles Manual/Automático porque estas cuentas solo son automáticas. No se puede guardar/crear la cuenta hasta completar esos datos y agregar un ecosistema. Si se cancela antes de terminar, no se crea la cuenta bancaria.
- Una cuenta bancaria solo puede tener un ecosistema. La integración configurada sirve para todas las sedes seleccionadas en esa cuenta. Culqi está disponible en esta entrega; Izipay y Niubiz se muestran como próximamente. No se deben crear varias credenciales del mismo ecosistema por cada sede.
- Yape puede estar asociado a la misma cuenta Interbank u otra cuenta receptora. La relación cuenta↔canal se guarda expresamente y no se infiere del banco elegido.
- Un evento automático crea un ingreso de Caja con origen, cuenta receptora, ecosistema/producto, identificador externo, importe, hora y estado verificable. Una operación externa nunca se inventa desde la UI; una clave idempotente evita registrar dos veces la misma confirmación.
- Los ingresos manuales y egresos se crean solo con métodos manuales habilitados. Los ingresos automáticos no son editables ni creables desde Caja; llegan por la integración.

### Sincronización de la caja del ecosistema (decisión 2026-12-03)

Cuando se configure un producto aprobado del ecosistema que tenga una caja o sesión operativa propia y que permita informar aperturas y cierres, Black&White debe sincronizar esos cambios con la Caja de la sede correspondiente. Si una persona abre o cierra la caja desde el terminal/plataforma del proveedor, el estado equivalente debe reflejarse en B&W sin pedirle una segunda contraseña para repetir una acción que ya realizó en el ecosistema.

La integración debe identificar el comercio, el producto/terminal y la sede asociados; registrar cuándo llegó el evento y su origen; procesarlo de forma idempotente; y reflejar el cierre en Caja y en la app. La contraseña de B&W sigue aplicando a aperturas/cierres iniciados directamente desde B&W, salvo que una decisión posterior establezca otra cosa. No se debe declarar sincronización operativa hasta confirmar que el producto expone eventos verificables de apertura/cierre y probar la correspondencia de estados.

Esta regla no implica que todos los productos Culqi, Izipay o Niubiz tengan una caja sincronizable, ni que el cierre del terminal contenga efectivo o movimientos manuales del restaurante. Cada producto se aprueba individualmente. Si el proveedor no expone apertura/cierre, B&W no debe inferirlos desde el cierre diario de ventas, el abono, un recibo o el estado de una transacción; la limitación debe mostrarse y la Caja de B&W conservará su propio ciclo.

**Estado de prueba física de Culqi:** cuando llega `charge.creation.succeeded`, la función consulta el cargo y registra un movimiento idempotente sin sede ni turno. Por ahora ese movimiento queda fuera de Caja y del selector de pagos; se muestra únicamente en la configuración de la integración Culqi. La interfaz consulta el cargo y conserva temporalmente en memoria sus campos candidatos de terminal/producto, además de fecha, importe, moneda y estado. Esos candidatos no se guardan en la base de datos ni hay opción de asignarlos a una sede. **Límite actual:** la interfaz inspecciona la respuesta de `GET /v2/charges/{id}`, pero no muestra los campos originales del webhook; falta implementar su observación temporal en pantalla para poder comparar ambas fuentes. CulqiPanel muestra un ID de terminal en su reporte POS, mientras el esquema público del cargo no documenta ese campo. La asignación por sede depende de confirmar un identificador estable con Culqi y compararlo con la misma operación en CulqiPanel.

**Respuesta de Culqi y consulta pendiente:** Culqi confirmó que los comercios con POS prueban desde el equipo físico; solo los comercios online tienen ambiente de prueba. También indicó que no ofrece modificaciones internas para que apps externas reporten esas transacciones. Se envió una consulta técnica para confirmar si CulqiFull emite el evento esperado, si el cargo físico se puede consultar mediante la API y qué campo identifica de manera estable el terminal. B&W no inicia el cobro: su objetivo es leer una confirmación autorizada y asociar el movimiento al pedido dentro de su propio registro. Tras la respuesta se preparará una prueba autorizada con un comercio Culqi, comparando una sola operación en CulqiPanel y B&W; no se harán cobros entre cuentas propias. Hasta validar webhook, consulta API e identificador, la integración no se declara lista para producción.

La migración `202612050002_culqi_multi_location_setup.sql` conserva las sedes habilitadas para la cuenta bancaria. Durante la prueba, los movimientos Culqi sin sede quedan en una bandeja de inspección visible en la configuración, no se muestran en Caja ni se pueden anexar a un pedido. La migración `202612160002_culqi_unassigned_observation_not_in_cashier.sql` mantiene esa exclusión tanto en el historial de Caja como en la selección de ingresos para registrar pagos. Los identificadores candidatos de la consulta API solo existen en memoria de la interfaz; cerrar o recargar descarta esos datos y volver a abrir consulta de nuevo a Culqi. La futura observación del webhook también debe ser temporal y no persistir sus campos candidatos.

**Asignación futura por terminal/producto:** CulqiPanel sugiere que los productos de cobro poseen identificadores, pero no está confirmado que el ID mostrado sea el mismo que la API entrega con cada cargo ni que sea inmutable. Tras comparar una prueba física, se determinará si puede usarse como clave estable para dirigir cada movimiento a una sede. Hasta esa confirmación no se muestra el movimiento en ninguna sede ni se permite asignarlo.

Los proveedores pueden tener herramientas para cancelar, revertir o corregir cobros en sus propios sistemas. Antes de diseñar correcciones en B&W hay que investigar qué eventos notifican, si conservan el ID de la operación original y cómo reconciliar una reversión después de que un ingreso ya se haya anexado a un pedido.

No existe un método separado llamado «Transferencia bancaria» ni otro llamado «Tarjeta». La transferencia recibida se registra manualmente en la cuenta bancaria seleccionada. La modalidad automática de una cuenta bancaria solo se habilita después de conectar Culqi y validar su llave privada. Durante esta fase, las transacciones Culqi permanecen sin sede y solo son visibles en la configuración de integración; no habilitan automáticamente Yape ni Plin, no confirman abonos directos a cuentas y no sincronizan apertura/cierre de la caja Culqi.

**Estructura vigente:** `restaurants.payment_configuration` guarda los nombres de `bank_account_1`, `bank_account_2` y `bank_account_3`, además de sus colores opcionales. Todos los colores empiezan en `null`; no son fijos por método. La selección de sedes se guarda en `restaurant_payment_method_locations`. Cambiar el nombre o configuración de una cuenta no crea transacciones ni altera snapshots históricos. La tercera cuenta requiere aplicar la migración `202612040002_third_bank_account_and_payment_breakdown.sql`.

### Credenciales privadas de ecosistemas de pago (decisión 2026-12-04)

Al configurar una cuenta bancaria para un ecosistema compatible, el administrador podrá registrar la API key privada correspondiente a ese producto/comercio. La primera implementación cubre Culqi. Cada integración queda asociada explícitamente a una cuenta bancaria y a las sedes marcadas para esa cuenta.

- Después de guardar, la interfaz normal solo indica **«API key privada configurada»**. No carga ni muestra el valor de la credencial.
- Solo la cuenta administradora que guardó originalmente la credencial puede verla, reemplazarla, desconectarla o renovar la autenticación del webhook. Para cada una de esas acciones debe volver a introducir su contraseña; cerrar o cancelar el editor borra la llave y exige autenticarse de nuevo.
- La llave se valida contra la API de Culqi antes de guardarla. El cifrado en reposo usa AES-256-GCM; la llave de cifrado se inicializa una vez y se guarda en `payment_credential_crypto_config`, una tabla interna sin acceso para clientes. Solo la función del servidor la lee. El navegador y Setter nunca leen las tablas de credenciales ni de cifrado. La función valida sesión y rol administrador para cada acción.
- La notificación del proveedor usa autenticación básica generada por el servidor. La contraseña se presenta una sola vez al configurar o renovar el webhook; en la base solo se conserva su hash. En CulqiPanel se configura `charge.creation.succeeded` y autenticación. El receptor vuelve a consultar el cargo en Culqi antes de aceptarlo; un aviso de webhook por sí solo no crea dinero en Caja.
- La recepción valida que el cargo exista, corresponda al ambiente de la llave, esté capturado, tenga importe válido y use PEN. Una referencia única por restaurante/cuenta/transacción evita registrar duplicados.
- El ingreso automático se registra en `cash_transactions` con origen Culqi, método de la cuenta bancaria, ID externo y hora del proveedor. En la fase de observación permanece sin sede y solo se lista en la configuración de Culqi; no aparece como movimiento compartido de Caja y no puede anexarse a un pedido. El filtrado está aplicado por `202612160002_culqi_unassigned_observation_not_in_cashier.sql`. La asignación atómica por sede/turno y la vinculación a un pedido quedan pendientes de confirmar el identificador de terminal.
- Si el modo automático se desactiva o la cuenta deja de estar disponible en la sede asociada, los eventos nuevos se ignoran. Culqi recibe un error temporal cuando el sistema no puede verificar o registrar un evento, para permitir un reintento.
- No se configura una llave de pago en Supabase Secrets. La llave de cifrado se almacena en la tabla interna protegida y la genera la función al inicializar el sistema. La base debe conservar esta fila mientras existan credenciales cifradas; cambiarla exige descifrar y volver a cifrar todas las API keys en una operación controlada.
- Aún no se implementan reembolsos/contracargos/correcciones originadas en Culqi, sincronización de caja Culqi, pagos automáticos de Yape/Plin, Izipay ni Niubiz. Se debe validar el comportamiento real de cada producto Culqi utilizado, incluido CulqiFull, antes de depender de él en producción.
- La implementación escucha `charge.creation.succeeded`, pero la documentación pública consultada presenta los webhooks en la sección de Pagos Online y no confirma que CulqiFull POS emita ese evento ni que el cargo físico esté disponible en `GET /v2/charges/{id}`. La afirmación sobre POS solo se considerará confirmada por una respuesta de Culqi o una prueba autorizada. Fuentes revisadas: [Webhooks de Culqi](https://docs.culqi.com/es/documentacion/pagos-online/webhooks), [reportes y consulta de cargos](https://docs.culqi.com/es/documentacion/pagos-online/operaciones/reportes/) y [referencia API](https://apidocs.culqi.com/).
- La vista/edición es temporal: al cerrar o salir del editor, la credencial se limpia de los campos y del estado de la interfaz. Para volver a consultarla se vuelve a pedir la contraseña. La contraseña de Black&White tampoco se conserva ni se registra como parte de esta operación.
- La credencial se guarda siempre cifrada en una tabla propia de la base de datos. Se adopta **AES-256-GCM** (cifrado autenticado). La API key se procesa como bytes UTF-8; el formato actual esperado usa caracteres ASCII alfanuméricos y guion bajo (`_`), sin tildes. El algoritmo acepta esos caracteres sin tratamiento especial. En esta especificación se registra el nombre del algoritmo, no el procedimiento de descifrado ni material de clave.
- La llave de cifrado se guarda en `payment_credential_crypto_config`, separada de las API keys cifradas y sin permisos para `anon`, `authenticated`, Setter ni usuarios de la app. Solo la Edge Function con `service_role` puede consultarla. No se envía al navegador. El acceso a una API key pasa por una operación de servidor que verifica restaurante, cuenta bancaria, rol administrador y reautenticación vigente.
- La función de servidor puede descifrar la llave para la sincronización con el proveedor o, tras la reautenticación explícita del administrador, devolverla para que este la revise. La respuesta con el valor solo se permite en esa acción; no debe almacenarse en caché ni registrarse en logs. Setter y las lecturas ordinarias nunca reciben el secreto.
- Setter no muestra, administra ni puede solicitar estas credenciales. Ser operador de plataforma o tener acceso de administración del restaurante en Setter no concede acceso a las llaves. Otro administrador del mismo restaurante puede ver que existe una integración, pero no revelar, cambiar ni desconectar esa credencial.
- La configuración ordinaria, las respuestas de lectura de métodos de pago, los logs del navegador y las respuestas de las funciones públicas nunca incluyen la llave. La autenticación adicional se limita a la acción explícita de ver/editar.

El cifrado no depende de que el algoritmo sea secreto. El acceso desde la aplicación queda restringido a la Edge Function y a la cuenta administradora propietaria, con reautenticación. La tabla interna que guarda el material de cifrado no es consultable por cuentas autenticadas, Setter ni el navegador; el propietario del proyecto Supabase conserva el acceso administrativo a la base.

**Estado a 2026-12-16:** `202612160002_culqi_unassigned_observation_not_in_cashier.sql` está aplicada en producción; `culqi-integration` está desplegada y los cambios de interfaz están en `main` (commit `b5cb10e`). La fase de observación incluye el movimiento normal sin sede, una lista en la configuración Culqi y consulta temporal de candidatos desde la respuesta API. No incluye asignación de terminales a sedes ni lectura en pantalla del payload original del webhook. El correo a Culqi solicita confirmar disponibilidad del evento/API para CulqiFull y el campo estable del terminal. No declarar listo para producción ni gastar en la prueba física antes de cerrar esa brecha de observación; después de recibir la respuesta, preparar la pantalla para mostrar webhook y API, revisar entrega/configuración del webhook, y recién coordinar la operación autorizada.

### Disponibilidad por sede

La activación general de un método y su disponibilidad por sede son dos controles distintos. El administrador puede seleccionar en qué sedes se ofrece cada método; un método apagado globalmente no se ofrece en ninguna sede aunque conserve asociaciones. Efectivo es obligatorio y queda disponible en todas las sedes activas. Un método activado distinto de efectivo debe tener al menos una sede seleccionada. Al crear una sede nueva, recibe los métodos que estén habilitados globalmente en ese momento; el administrador puede ajustar su lista desde la configuración de cada método. La disponibilidad se almacena en `restaurant_payment_method_locations`, relacionada por restaurante, método y sede. La base valida esa relación al registrar una transacción manual, incluso si el cliente intenta enviar una sede no autorizada. Los pagos y movimientos ya registrados conservan sus snapshots y no se reescriben si luego se cambia la disponibilidad.

El flujo de pedidos ofrece únicamente métodos habilitados para registro manual. Cada cobro conserva la instantánea histórica de claves/métodos descrita en su spec. Los antiguos valores `bank_transfer` y `card` se migran a `bank_account_1` y `bank_account_2`, respectivamente; si tenían uso activo, se convierten en cuentas con nombres provisionales que el administrador puede editar.

## Opciones de secciones fijas

- **Cuentas:** modo de reinicio de la nota personal del empleado: manual o automático. En automático, intervalo de 7, 15 o 30 días. El contenido se guarda en la base; el momento exacto, la zona horaria, la retención y si se archiva o se borra al reiniciar quedan pendientes.
- **Estadísticas:** los controles de rankings y selección de categorías/grupos/etiquetas descritos aquí quedan pospuestos a **Estadísticas 3.0**; no se consideran disponibles para el trabajo actual. La opción independiente de mostrar separadores visuales por turno en reportes sigue siendo parte de la configuración vigente y no altera datos ni cálculos.
- **Estadísticas — importes extremos:** «Pedido de menor importe» y «Pedido de mayor importe» son métricas calculadas a partir de pedidos Correctos con productos del día o periodo seleccionado. No fijan importes mínimos/máximos ni bloquean cobros. El administrador decide si cada métrica aparece y si la ve el administrador, los empleados y qué roles de empleado pueden verla.
- **Visibilidad de rankings (Estadísticas 3.0):** diseño futuro para que el administrador limite rankings por cuenta/rol. No afirmar que estos controles están disponibles en la versión actual.
- **Flujo de pedidos:** sus ajustes de límites y permisos se administran aquí; todavía quedan por definir otros ajustes propios.
- **Flujo de pedidos — corregir pagos:** el administrador decide si puede corregirlos y si habilita la corrección para empleados. Para empleados, se eligen explícitamente los roles autorizados. Una devolución que deba registrarse se representa como una transacción separada, con el producto/concepto que acuerde cada restaurante.
- **Flujo de pedidos — entrada a colas:** para cada flujo activo (Cocina y Salón), configurar con un checkbox independiente si los pedidos se integran desde Pedido abierto (sin pagar) o desde Pedido pagado. Las colas solo se usan si la necesidad correspondiente está activa.
- **Delivery — entrada a Cocina:** tiene configuración separada del flujo normal para decidir si el pedido Delivery se envía a cocinar al recibir pago virtual. El estado exacto de pago que activa el envío queda pendiente de definir.
- **Catálogo:** habilitar o deshabilitar Agregados, Grupos de categorías y Promociones. Si Promociones está habilitado, solo Admin puede crearlas, añadirlas y deshabilitarlas en Catálogo; Cocinero puede consultarlas allí en modo de solo lectura. La selección/aplicación de una promoción al cobrar un pedido es una operación aparte, limitada por las condiciones de la promoción y los permisos del flujo de pedidos.
- **Sistemas de Impresión:** solo aparece si la necesidad está activa. Se divide en Puntos de Impresión, Flujos de impresión y Formatos de ticket; un flujo puede enviar un evento a varios puntos con formatos/rutas distintos.
- **Integración SUNAT/PSE:** configuración administrativa separada de Sistemas de Impresión. B&W consumirá la API de un PSE acreditado; no se convertirá en PSE. El objetivo inicial es tefacturo; NubeFact y EFact son proveedores candidatos posteriores. Los estados del pedido, el evento de aceptación y los límites de la integración se especifican en [SUNAT/PSE](../SUNAT/spec_001.md). La implementación inicial está en una rama aparte y todavía no está integrada en `main` ni verificada de punta a punta.
- **Configuración SUNAT/PSE:** distingue conexión con el proveedor de datos requeridos para emitir. Credenciales y certificados se mantienen en servidor. La configuración no debe declarar emisión activa hasta completar y verificar el flujo integral. Los puntos de impresión no guardan credenciales fiscales ni deciden si un comprobante está aceptado.
- **Salón — edición del mapa:** cuando Salón está activo, el administrador puede permitir por separado que los roles Mesero y Portero editen el mapa. El administrador siempre puede editarlo.
- **Salón — sillas por piso:** un checkbox activa mostrar el total de sillas en cada piso. Al activarlo se deben introducir los totales por piso y elegir Guardar o Cancelar; Cancelar no activa la opción. Una vez guardado, el modo de visión muestra esos totales y las mesas dejan de aparecer vacías mediante una representación visual de sillas. Esa representación no se edita ni se acomodan sillas en la interfaz; no se guardan posiciones de sillas.

## Capacidades de roles

Los roles pertenecen a un catálogo global de la app; no hay roles mixtos predefinidos. Cuentas acumula permisos asignando varios roles simples a una persona. La app deriva los roles disponibles del restaurante a partir de sus necesidades opcionales y las opciones guardadas en Configuración. El administrador puede actualizar las necesidades después de crear el restaurante, sin recrearlo. En Configuración, el logo y las necesidades están agrupados en **General**. El selector de logo admite una sola imagen por vez mediante arrastrar y soltar y recomienda 512 × 512 px. **Personalización** está integrada dentro de **General**, debajo del logo; allí se crean esquemas opcionales claro/oscuro. Cada esquema se guarda en `restaurants.appearance` como JSON; guardarlo no lo activa. El administrador selecciona un esquema y pulsa Guardar cambios para aplicarlo a todo el restaurante. Si no se selecciona ninguno, se usan los temas predeterminados de Black&White.

Reglas acordadas:

- **Cocina:** habilita Cocinero. La opción «Tengo una barra separada de la cocina» habilita Barista y Bartender, y añade el espacio de trabajo Barra junto con Cocina.
- **Salón:** habilita Mesero y Portero; ambos acceden al espacio de trabajo Salón.
- **CRM:** habilita Social Manager y la pestaña CRM.
- **Delivery:** habilita Repartidor cuando se activen las configuraciones requeridas; esas opciones quedan pendientes.
- **Sistemas de Impresión:** no habilita roles ni espacios de trabajo adicionales por sí sola.
- **Cajero:** si el restaurante tiene al menos una necesidad opcional distinta de Sistemas de Impresión, se incluye Cajero entre los roles disponibles junto con los roles implicados por las necesidades. Al quitar la última necesidad distinta de Sistemas de Impresión, se quita Cajero; con solo Administrador y Empleado, Empleado cubre conceptualmente la función de caja.
- **Quitar una necesidad:** se quita del conjunto de necesidades activas, se retiran del array de roles disponibles los roles que esa necesidad implicaba y se ocultan/revocan sus espacios y permisos. Se conservan los datos operativos y las configuraciones existentes; no se borra ni recrea el restaurante. Al desmarcar una necesidad activa se pide confirmación porque cambia la arquitectura y los permisos. Cancelar conserva la selección; Aceptar deja el cambio pendiente en el formulario. El cambio solo se aplica al pulsar Guardar cambios. Al guardar, se eliminan de cada cuenta los roles que dejaron de estar disponibles; si no queda ningún rol asignado, la cuenta pasa a Empleado. Los datos operativos y configuraciones se conservan.
- **Cocina y Salón:** cada módulo tiene su cola independiente. Con ambos activos, pedidos de Cocina marcados listos pasan a Salón. Con solo Salón, debe definirse cómo evitar que el mesero vea un pedido que todavía no está listo.

**Empleado** es el rol especial exclusivo que concede el conjunto de permisos disponibles en el restaurante; no se combina con otros roles. Cuando no hay necesidades opcionales distintas de Sistemas de Impresión, conserva los permisos base de Cajero (`orders` y `payments`) aunque el rol Cajero no figure en los roles disponibles.

El catálogo global `roles` no tendrá `restaurant_id` ni relación con cuentas. El array de IDs habilitados se guarda en `restaurants`, y el array de IDs asignados se guarda en `accounts`. El backend debe aplicar la misma autorización efectiva que calcula la app web.

Los controles por rol solo pueden referirse a roles disponibles y habilitados para ese restaurante. Al quitar un rol, sus ajustes de visibilidad deben quedar sin efecto y no conceder acceso a otro rol automáticamente.

## Modelo de configuración dentro del POS

- Las configuraciones las ve y administra el administrador del restaurante dentro de la app POS; no se editan desde Setter.
- La app determina qué controles presentar usando las necesidades seleccionadas y las secciones fijas. En Cuentas > Configuración del restaurante, Entrada y Salida se configuran por separado y cada una puede habilitar marca por cuenta propia, por compañeros o por ambas vías. Si ambas vías están apagadas para Entrada, no se registra entrada y el cálculo toma el inicio del horario asignado como inicio hipotético. Véase [Cuentas](../Cuentas/spec_001.md#asistencia-turnos-y-mapa-de-calor).
- No se usará una tabla genérica `configuration_catalog`/`architecture_configurations` como catálogo de ajustes. Los valores se guardan en columnas de `restaurants` o en tablas de dominio específicas, con nombres, tipos y relaciones explícitos.
- Ejemplos: interruptores de delivery propio o proveedor externo y sus datos asociados pueden ser campos de restaurante; los métodos de pago deben persistirse en una estructura propia de pagos, no como necesidad ni arquitectura.
- La app puede ocultar controles irrelevantes, pero el servidor también debe validar permisos y valores antes de guardar.
- La estructura exacta de cada conjunto de ajustes se definirá en su sección funcional antes de implementar SQL.

## Decisiones compartidas

- El logo binario se almacenará en Storage; la base de datos conservará la ruta y metadatos.
- La tarjeta General incluye un switch sin texto visible debajo de la vista del logo. `restaurants.logo_enabled` controla si el POS lo muestra. Apagarlo conserva `logo_path` y el archivo de Storage; el selector drag-and-drop queda inactivo y presenta «Has desactivado el logo». Volver a encenderlo permite usar el logo existente. Cambiarlo no elimina el archivo anterior hasta que una imagen nueva se haya guardado con éxito.
- En `main`, SUNAT conserva un prototipo visual: el switch muestra las opciones, pero el flujo no habilita emisión. La integración inicial con tefacturo y sus pendientes se describen en [SUNAT/PSE](../SUNAT/spec_001.md); no considerar funcional ni desplegada hasta integrar la rama y completar sus verificaciones.
- En Cocina y Salón no se muestra subtítulo redundante. La integración de pedidos y los permisos/indicadores del mapa se agrupan en bloques claros; «Tengo una barra separada de la cocina» queda al final del panel.
- Impresión y formatos de tickets no pertenecen al Catálogo.
- El flujo de impresión de Kffe’to POS no es el flujo predeterminado de B&W.

## Métodos de pago por restaurante

- Los métodos de pago son una configuración del restaurante, no una necesidad ni una arquitectura independiente. Su lista puede cambiarse y versionarse desde Configuración.
- La entrega actual ofrece Efectivo manual, Yape manual, Plin manual y hasta tres cuentas bancarias automáticas asociadas a un ecosistema. Yape automático queda pendiente de un evento verificable que identifique ese canal. No hay métodos independientes de transferencia bancaria ni de tarjeta.
- Los bancos elegibles son BCP, BBVA, Interbank, Scotiabank y Mibanco. Cada cuenta debe tener asociado un ecosistema aprobado. Plin puede recibir en la misma cuenta Interbank asociada o en otra cuenta, sin adquirir modalidad automática.
- Los diez espacios del pedido dejan de significar diez importes/métodos directos: significan hasta diez ingresos de Caja anexados. En el nuevo modelo el pedido referencia transacciones; véase Flujo de pedidos para el proceso y las reglas del límite.
- **Estado actual:** la integración Culqi registra cargos que llegan por el webhook y se verifican por API; durante la observación quedan sin sede y fuera de Caja y pedidos. Todavía no está confirmado que CulqiFull POS envíe ese evento ni que sus cargos se puedan consultar por API. Esto no significa que Plin sea automático ni que un abono directo a Interbank/Plin sea escuchado. Yape automático requiere que un ecosistema conectado identifique y confirme específicamente ese canal; no se admite inferirlo por la cuenta receptora. Izipay y Niubiz siguen pendientes de integración.

## Apariencia y tema personal

- La app incluye tema Claro y tema Oscuro predeterminados. Cada usuario cambia entre ellos con el botón circular del encabezado. En el vocabulario interno de diseño y documentación, estos controles se llaman **`circularesOnHeader`**. La preferencia es personal del navegador, se guarda en `localStorage` y se conserva al cambiar de cuenta en ese navegador.
- El esquema de colores activo es compartido por el restaurante; los usuarios solo eligen cuál de los dos modos usar.
- Los esquemas opcionales guardan valores separados para Claro y Oscuro: fondo, superficies, textos, bordes, botones, acento, tipografía permitida, tamaño de texto y tamaño de botones. Fuentes permitidas: DM Sans, Manrope, Lato, Nunito Sans, Montserrat y Poppins.
- La lista de Cuentas distingue visualmente cada rol con un color propio. La paleta actual es fija; queda decidido que el futuro configurador de schemas de colores permitirá elegir y guardar un color para cada rol, con valores compatibles para los temas Claro y Oscuro.
- Guardar un esquema lo añade al JSON de `restaurants.appearance`; seleccionarlo cambia el borrador de Configuración y Guardar cambios activa el esquema para el restaurante. Sin esquemas, el POS funciona con sus temas integrados.

## Catálogo

Los interruptores de Agregados, Grupos de categorías y Promociones se guardan por restaurante y gobiernan la disponibilidad real de cada función. Si Agregados está apagado, no se pueden administrar, asignar ni seleccionar agregados en nuevos pedidos; los IDs de sus relaciones se conservan en `products.last_addons_settings` y los pedidos pagados mantienen sus snapshots. Si Grupos de categorías está apagado, las categorías se muestran sin grupos ni filtros de grupo. Si Promociones está apagado, la administración se oculta y las variantes promocionales no se ofrecen ni pueden usarse al cobrar.

Al apagar Agregados, la base copia a `products.last_addons_settings` los IDs vinculados a cada producto y elimina las relaciones activas de `product_addons`; no elimina los registros de agregados. Al volver a encenderlo, restaura los vínculos desde esa lista. Si un agregado se elimina, su ID también se quita de las listas de restauración. No se permite apagar Agregados o Promociones mientras un pedido abierto use esa función: el guardado informa que primero hay que pagar o cancelar los pedidos afectados. Los pedidos pagados conservan sus snapshots y no dependen de que la función siga encendida.

Los switches de Agregados y Promociones ejecutan sus RPC específicas inmediatamente y no forman parte del guardado general. La interfaz conserva el valor anterior hasta recibir confirmación de la base. Si un pedido abierto usa la función, el switch no cambia y se explica que primero hay que pagar o cancelar el pedido.

Promociones se administran desde Catálogo. La primera versión crea un precio promocional para una variante estándar activa, con nombre y vigencia opcional, en las mismas sedes de la variante original. El POS muestra esa opción con el nombre de promoción y el precio definido; el empleado la selecciona expresamente. No se aplican descuentos automáticos al total ni se combinan promociones. La base valida de nuevo que la promoción esté activa y dentro de vigencia al registrar el pedido pagado. Los pedidos pagados guardan sus importes y nombres históricos; pausar o vencer una promoción no modifica pedidos anteriores. Un pedido abierto que contenga una promoción vencida no se podrá cobrar con ella y debe actualizarse.

## Pendientes

Las estructuras principales, permisos y dependencias por necesidad están documentados en esta especificación. Lo que sigue abierto se enumera por integración o función concreta, no como una decisión genérica pendiente.

En pagos, el webhook y la consulta de cargos de Culqi están desplegados, pero la compatibilidad con CulqiFull POS aún no se ha confirmado. `202612160002_culqi_unassigned_observation_not_in_cashier.sql` está aplicada en producción y excluye los movimientos Culqi sin sede de Caja y pedidos; la bandeja temporal está en la configuración de la integración. Está pendiente: (1) respuesta de Culqi sobre evento POS, consulta API e identificador estable; (2) mostrar también en la interfaz los candidatos del payload del webhook, sin persistirlos; (3) confirmar que webhook y credenciales están configurados y observar una entrega; (4) realizar una operación autorizada y compararla con CulqiPanel; (5) solo después, definir e implementar asignación terminal→sede. No se declara lista para producción antes de completar esos pasos. Reembolsos/correcciones, sincronización de caja, otros productos/proveedores, y reintentos de operación visibles desde B&W siguen pendientes.

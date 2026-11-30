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

## Métodos de pago configurables

El administrador configura los métodos desde tarjetas seleccionables; al abrir una tarjeta aparece su editor. Todos los editores comparten la misma estructura visual, tomando como base el diseño de Efectivo:

1. Un panel único y sencillo, sin un encabezado redundante del tipo «Configurar [método]» ni un subtítulo genérico. El nombre del método aparece como título principal dentro del panel.
2. Debajo del título se muestran las capacidades y el estado del método. Efectivo muestra «Siempre disponible · Manual» como texto informativo; otros métodos muestran los controles de activación y modos manual/automático que correspondan.
3. Una tarjeta interior **Color** contiene el texto «Personaliza cómo aparece este método.» y un switch alineado a la derecha. El selector aparece al encender el switch; apagado, el método queda sin color. Al habilitarlo se usa el componente propio **B&WColorSelector**, con plano de saturación/luminosidad, barra de tono y campo HEX, sin abrir el selector nativo del navegador.
4. En el pie, los botones **Cancelar** y **Aceptar** aparecen alineados a la derecha, en ese orden. Cancelar descarta los cambios locales; Aceptar los aplica al borrador de configuración del restaurante.

Las diferencias propias de cada método se insertan dentro de esta estructura sin alterar su jerarquía: por ejemplo, el campo de nombre de cuenta para una cuenta bancaria, la descripción de la integración automática pendiente o controles de activación para Yape, Plin y bancos. Efectivo siempre está disponible y opera en modo manual; no tiene switch de activación ni muestra la etiqueta «Obligatorio». Yape y Plin empiezan apagados. Hay dos espacios bancarios opcionales como máximo; al inicio ambos aparecen como tarjetas vacías para agregar una cuenta. Una cuenta bancaria configurada muestra el nombre que el restaurante le asignó.

## Horarios de sede y apertura de Caja

El horario semanal se edita en Cuentas → Sedes, dentro del formulario de cada sede. Cada día puede quedar sin definir, cerrado o abierto con uno o más periodos. Un periodo exige entrada y salida; horas iguales o una salida anterior a la entrada son inválidas salvo que se active el control circular para indicar que termina al día siguiente. Los periodos del día no se pueden cruzar.

El cruce de medianoche abre el día siguiente hasta la salida indicada, sin exigirle una segunda entrada cuando ese día no tiene periodos propios. Si el día siguiente sí tiene periodos, la salida nocturna debe coincidir con la primera entrada o quedar entre 0 y 60 minutos antes. Se pueden guardar cambios con la semana aún sin configurar, pero no se puede abrir Caja hasta que exista por lo menos un periodo abierto, completo y válido. Al intentar abrir, el servidor comprueba también que la hora de Lima esté dentro del horario vigente de la sede.

### Editor de Yape y Plin

Yape y Plin usan el mismo editor compacto: el nombre del método encabeza el panel sin repetir «Configurar [método]» ni el subtítulo genérico. El selector de color va primero; debajo aparece el switch que activa el método. Al activarlo se revelan dos filas con switches independientes: **Manual** y **Automático**. Para aceptar o guardar el método activado se requiere que al menos uno de los dos modos esté encendido. Si el método está apagado, no se muestran las filas de modos. El modo Manual habilita el método como opción de cobro manual en el flujo de pedidos después de guardar Configuración. El switch Automático puede configurarse, pero la integración de un proveedor que confirme automáticamente el pago sigue pendiente; activarlo no es evidencia de que un cobro haya sucedido.

| Método | Manual | Automático |
| --- | --- | --- |
| Efectivo | Sí | No |
| Yape | Sí | Pendiente de integración |
| Plin | Sí | Pendiente de integración |
| Cuenta bancaria 1 (opcional) | Sí | Pendiente de Culqi |
| Cuenta bancaria 2 (opcional) | Sí | Pendiente de Culqi |

No existe un método separado llamado «Transferencia bancaria» ni otro llamado «Tarjeta». La transferencia recibida se registra manualmente en la cuenta bancaria seleccionada. El editor muestra la opción automática de las cuentas, pero permanece deshabilitada hasta implementar Culqi. En el futuro solo se habilitará con un dispositivo compatible configurado para liquidar en esa cuenta; guardar esa configuración no será una confirmación de pago.

El restaurante guarda en `restaurants.payment_configuration` un JSON con los nombres de `bank_account_1` y `bank_account_2`, además de los colores opcionales de cada método. Todos los colores empiezan en `null`; el usuario puede elegirlos o dejarlos sin color. No hay colores fijos por tipo de método. Los colores se reflejan también en las opciones de pago del POS. Los cambios se editan dentro de la tarjeta y se aplican al guardar la configuración del restaurante. Cambiar un banco o su color no crea transacciones; los pedidos pagados históricos conservan sus importes y claves, y usan el nombre actual del espacio bancario al mostrarse.

El flujo de pedidos ofrece únicamente métodos habilitados para registro manual. Cada cobro conserva la instantánea histórica de claves/métodos descrita en su spec. Los antiguos valores `bank_transfer` y `card` se migran a `bank_account_1` y `bank_account_2`, respectivamente; si tenían uso activo, se convierten en cuentas con nombres provisionales que el administrador puede editar.

## Opciones de secciones fijas

- **Cuentas:** modo de reinicio de la nota personal del empleado: manual o automático. En automático, intervalo de 7, 15 o 30 días. El contenido se guarda en la base; el momento exacto, la zona horaria, la retención y si se archiva o se borra al reiniciar quedan pendientes.
- **Estadísticas:** activar/desactivar rankings y elegir productos, variantes y agregados más vendidos. La clasificación restante puede basarse en categorías, grupos de categorías o etiquetas, como en Kffe’to. Para el ranking por categorías, se debe elegir y guardar una categoría válida. Una opción independiente permite mostrar separadores visuales por turno en los reportes; no altera datos ni cálculos.
- **Estadísticas — importes extremos:** «Pedido de menor importe» y «Pedido de mayor importe» son métricas calculadas a partir de pedidos Correctos con productos del día o periodo seleccionado. No fijan importes mínimos/máximos ni bloquean cobros. El administrador decide si cada métrica aparece y si la ve el administrador, los empleados y qué roles de empleado pueden verla.
- **Visibilidad de rankings:** opción independiente para que los empleados vean rankings. Desactivada, los rankings quedan visibles para el administrador. Activada, se puede aplicar el mismo conjunto a todos los roles o configurar conjuntos por rol. Si se personaliza por rol, cada rol tiene un control para editar sus rankings permitidos.
- **Flujo de pedidos:** sus ajustes de límites y permisos se administran aquí; todavía quedan por definir otros ajustes propios.
- **Flujo de pedidos — corregir pagos:** el administrador decide si puede corregirlos y si habilita la corrección para empleados. Para empleados, se eligen explícitamente los roles autorizados. Una devolución que deba registrarse se representa como una transacción separada, con el producto/concepto que acuerde cada restaurante.
- **Flujo de pedidos — entrada a colas:** para cada flujo activo (Cocina y Salón), configurar con un checkbox independiente si los pedidos se integran desde Pedido abierto (sin pagar) o desde Pedido pagado. Las colas solo se usan si la necesidad correspondiente está activa.
- **Delivery — entrada a Cocina:** tiene configuración separada del flujo normal para decidir si el pedido Delivery se envía a cocinar al recibir pago virtual. El estado exacto de pago que activa el envío queda pendiente de definir.
- **Catálogo:** habilitar o deshabilitar Agregados, Grupos de categorías y Promociones. Al habilitar Promociones, el administrador las define en Catálogo y los empleados pueden aplicarlas al cobrar un pedido cuando la promoción cumpla sus condiciones.
- **Sistemas de Impresión:** solo aparece si la necesidad está activa. Se divide en Puntos de Impresión, Flujos de impresión y Formatos de ticket; un flujo puede enviar un evento a varios puntos con formatos/rutas distintos.
- **Integración SUNAT/PSE:** configuración administrativa separada de Sistemas de Impresión. El administrador activa las arquitecturas requeridas y configura/autoriza un PSE u otra modalidad de emisión admitida. Credenciales y certificados se mantienen en servidor. La integración registra en el pedido pagado el estado del comprobante (enviado, aceptado o rechazado) y comunica el resultado al usuario. La aceptación puede emitir un evento de negocio capturable por un flujo de impresión; los puntos de impresión no contienen configuración SUNAT ni validan comprobantes.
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
- La app determina qué controles presentar usando las necesidades seleccionadas y las secciones fijas. Las cuatro opciones de asistencia pertenecen a Cuentas > Configuración del restaurante y se muestran allí al administrador.
- No se usará una tabla genérica `configuration_catalog`/`architecture_configurations` como catálogo de ajustes. Los valores se guardan en columnas de `restaurants` o en tablas de dominio específicas, con nombres, tipos y relaciones explícitos.
- Ejemplos: interruptores de delivery propio o proveedor externo y sus datos asociados pueden ser campos de restaurante; los métodos de pago deben persistirse en una estructura propia de pagos, no como necesidad ni arquitectura.
- La app puede ocultar controles irrelevantes, pero el servidor también debe validar permisos y valores antes de guardar.
- La estructura exacta de cada conjunto de ajustes se definirá en su sección funcional antes de implementar SQL.

## Decisiones compartidas

- El logo binario se almacenará en Storage; la base de datos conservará la ruta y metadatos.
- Impresión y formatos de tickets no pertenecen al Catálogo.
- El flujo de impresión de Kffe’to POS no es el flujo predeterminado de B&W.

## Métodos de pago por restaurante

- Los métodos de pago son una configuración del restaurante, no una necesidad ni una arquitectura independiente. Su lista puede cambiarse y versionarse desde Configuración.
- La lista tiene Efectivo obligatorio, Yape, Plin y hasta dos cuentas bancarias opcionales; ya no hay métodos independientes de transferencia bancaria ni tarjeta. El registro actual del pedido pagado conserva hasta diez espacios de importe para pagos divididos. No es necesario ocupar todos los espacios en cada cobro.
- Las cuentas se identifican por las claves estables `bank_account_1` y `bank_account_2`; su nombre y los colores opcionales se guardan en el JSON de pagos del restaurante. No se almacena número de cuenta ni credencial bancaria en esta configuración.
- Cada cuenta bancaria admite registro manual y una modalidad automática que requiere dispositivo Culqi compatible configurado para esa cuenta concreta. El circuito de confirmación Culqi todavía no está implementado; una marca de configuración automática no equivale a un pago confirmado.
- Al crear un restaurante, Yape y Plin quedan desactivados, Efectivo queda activo y ambos espacios bancarios quedan vacíos. La interfaz ofrece una tarjeta «＋» por cada espacio disponible.
- Flujo de pedidos obtiene de esta configuración los métodos que ofrece al cobrar. Una actualización afecta operaciones nuevas, no reinterpreta pedidos pagados históricos.
- Cada pedido pagado conserva junto a su timestamp una copia ordenada de los tipos de método usados. Así se puede interpretar su desglose aunque más adelante cambie la configuración del restaurante.
- El formato del desglose y las reglas de conciliación quedan por detallar en la especificación de Flujo de pedidos. Los métodos se configuran dentro del POS; no requieren una arquitectura ni un catálogo genérico.

## Apariencia y tema personal

- La app incluye tema Claro y tema Oscuro predeterminados. Cada usuario cambia entre ellos con el botón circular del encabezado. En el vocabulario interno de diseño y documentación, estos controles se llaman **`circularesOnHeader`**. La preferencia es personal del navegador, se guarda en `localStorage` y se conserva al cambiar de cuenta en ese navegador.
- El esquema de colores activo es compartido por el restaurante; los usuarios solo eligen cuál de los dos modos usar.
- Los esquemas opcionales guardan valores separados para Claro y Oscuro: fondo, superficies, textos, bordes, botones, acento, tipografía permitida, tamaño de texto y tamaño de botones. Fuentes permitidas: DM Sans, Manrope, Lato, Nunito Sans, Montserrat y Poppins.
- Guardar un esquema lo añade al JSON de `restaurants.appearance`; seleccionarlo cambia el borrador de Configuración y Guardar cambios activa el esquema para el restaurante. Sin esquemas, el POS funciona con sus temas integrados.

## Catálogo

Los interruptores de Agregados, Grupos de categorías y Promociones se guardan por restaurante y gobiernan la disponibilidad real de cada función. Si Agregados está apagado, no se pueden administrar, asignar ni seleccionar agregados en nuevos pedidos; las relaciones existentes y el detalle histórico de pedidos se conservan. Si Grupos de categorías está apagado, las categorías se muestran sin grupos ni filtros de grupo. Promociones todavía es una función pendiente: su interruptor no debe exponer una interfaz ni cambiar pedidos hasta que se implemente el flujo completo.

## Pendientes

Definir qué campos y tablas corresponden a cada ajuste, qué permisos tiene el administrador y qué dependencias entre necesidades opcionales y secciones fijas aplican.

En pagos falta diseñar y conectar Culqi (dispositivo, cuenta de liquidación, confirmación y estados), habilitar con seguridad la modalidad automática y definir si más adelante Yape/Plin tendrán integración automática. Los reintentos y el pago dividido genérico también siguen pendientes.

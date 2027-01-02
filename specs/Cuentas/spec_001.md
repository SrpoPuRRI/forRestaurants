# Black&White POS — Cuentas 001

**Estado:** La interfaz de Cuentas, el configurador de jornadas y Seguimiento están implementados. Las migraciones y funciones de asistencia descritas en esta especificación constan como desplegadas en Supabase producción. Quedan dos verificaciones de uso real por hacer: una jornada que cruza medianoche y el flujo de notas mensuales. La existencia de este documento no sustituye la comprobación del estado remoto si una publicación posterior depende de una migración concreta.
**Tipo:** Sección fija para todos los restaurantes. La autenticación es infraestructura base.

## Propósito

Gestionar las personas que pueden operar un restaurante y las acciones que permite el rol de cada una.

## Decisión de disponibilidad

Cuentas siempre está disponible y no se configura como una necesidad opcional. Los roles son un catálogo global; las necesidades y configuraciones determinan qué roles están disponibles y cada cuenta puede acumular roles simples. El POS controla la navegación y la base valida las acciones protegidas. La migración convierte las cuentas y roles existentes en este modelo.

## Roles acordados

No existen roles mixtos predefinidos. Los permisos de una cuenta se acumulan al asignarle varios roles simples disponibles para su restaurante. Por ejemplo, para que una persona pueda cocinar y cobrar, se le asignan **Cocinero** y **Cajero**; no se crea un rol llamado «Cocinero/cajero».

El catálogo global incluye los roles **Administrador**, **Empleado**, **Cajero**, **Cocinero**, **Mesero**, **Portero**, **Barista**, **Bartender**, **Social Manager** y **Repartidor**. Que existan en el catálogo no significa que todos estén disponibles para cada restaurante.

Todos los restaurantes empiezan con **Administrador** y **Empleado**. Las necesidades y las configuraciones del restaurante determinan cuáles roles adicionales se añaden a su array de roles disponibles:

- **Cocina:** añade **Cocinero**. Si el administrador activa «Tengo una barra separada de la cocina», añade **Barista** y **Bartender**, y habilita el espacio de trabajo **Barra** además de **Cocina**.
- **Salón:** añade **Mesero** y **Portero**; ambos pueden acceder al espacio de trabajo **Salón**.
- **CRM:** añade **Social Manager**, con acceso a la pestaña **CRM**.
- **Delivery:** puede añadir **Repartidor** cuando estén activadas las configuraciones requeridas. Cuáles son esas configuraciones queda pendiente.
- **Sistemas de Impresión:** no añade roles ni espacios de trabajo por sí sola.

Si el restaurante tiene al menos una necesidad opcional distinta de **Sistemas de Impresión**, **Cajero** se incluye en los roles disponibles, además de los roles implicados por las necesidades. Si se quitan todas las necesidades opcionales distintas de Sistemas de Impresión, Cajero se quita de los roles disponibles; **Empleado** representa conceptualmente la capacidad de caja en ese caso.

**Empleado** es un rol especial y exclusivo: no se combina con otros roles. Concede los permisos de todos los roles disponibles para ese restaurante. Si el restaurante solo selecciona Sistemas de Impresión, sus roles disponibles siguen siendo Administrador y Empleado.

### Acceso a espacios de trabajo por rol

El acceso a los espacios de trabajo se acumula como la unión de los roles asignados, sin duplicar pestañas. Cuentas y Estadísticas están disponibles para todas las cuentas, sin importar sus roles. Las demás pestañas se autorizan así:

| Rol | Espacios de trabajo |
| --- | --- |
| Cajero | Flujo de pedidos |
| Cocinero | Cocina y Catálogo |
| Mesero | Flujo de pedidos y Salón |
| Portero | Salón |
| Social Manager | CRM |
| Repartidor | Delivery |
| Barista / Bartender | Barra |

Una cuenta con varios roles recibe la unión de esas pestañas. El rol especial **Empleado** representa la unión de los roles operativos disponibles para el restaurante; si no hay un rol operativo disponible, conserva el acceso base a Flujo de pedidos. Ningún rol de empleado obtiene Configuración del restaurante: solo Administrador puede abrirla. Administrador mantiene su acceso general.

En el formulario de cuenta hay un switch de **Administrador**. Si se activa, se asigna únicamente el rol Administrador. Si se deja apagado, se muestran casillas para elegir uno o varios roles concretos; sus permisos se acumulan. Si se seleccionan todos los roles específicos habilitados para el restaurante, se guarda el rol especial **Empleado**, que reúne el conjunto de permisos disponibles. La misma conversión se valida en el servidor. Cuando no hay roles específicos habilitados, el único rol no administrativo disponible es Empleado. No existe una opción para crear una cuenta sin permisos. Al abrir el alta, la app vuelve a consultar las sedes activas y los roles habilitados para no presentar listas desactualizadas. Los nombres completos pueden repetirse. El nombre de usuario es único entre las cuentas activas: una cuenta desactivada no reserva el nombre y no puede reactivarse.

El catálogo global `roles` no pertenece a restaurantes ni a cuentas y no debe tener claves foráneas hacia ellas. `restaurants` guardará un array con los IDs de rol habilitados según sus necesidades y configuración; `accounts` guardará un array con los IDs asignados a cada cuenta. La app web calcula los permisos efectivos a partir de esos arrays y de la configuración del restaurante. El backend debe validar las mismas reglas al autorizar operaciones.

Ejemplo: Setter crea el restaurante con la necesidad **Cocina**; quedan disponibles **Cocinero** y **Cajero**, porque existe una necesidad distinta de Sistemas de Impresión. En Cuentas, el administrador puede asignar ambos roles a la misma persona. Si además activa «Tengo una barra separada de la cocina», quedan disponibles Barista y Bartender y aparece el espacio de trabajo Barra.

## Alcance implementado en primera versión

- Perfil, alta, edición y baja de acceso a cuentas del restaurante. La interfaz no reactiva una cuenta desactivada.
- El alta presenta nombre completo, usuario y contraseña inicial. Un switch define si la cuenta será Administrador; al activarlo se oculta el flujo de trabajo y la cuenta se crea solo con el rol Administrador. Si queda apagado, el botón destacado **Configurar flujo de trabajo de este colaborador** abre una interfaz independiente compartida con la edición. No alarga el formulario principal. El botón llama la atención mientras falta configuración y adopta un estilo neutro cuando ya está completa. La configuración guarda solo si incluye al menos un rol válido, una sede activa y un turno abierto con una ventana de trabajo válida; además no puede superar 96 horas semanales. El rol de Administrador no necesita sede ni horario.
- En restaurantes con cálculo de honorarios activo, la interfaz compartida muestra la tarifa individual. Dejarla vacía es válido y guarda `null`; al consultar el seguimiento, se indica **Sin tarifa definida**. Con el cálculo apagado, el campo no se presenta.
- En PC y tablets grandes (ancho mínimo 1024 px y alto mínimo 620 px), la interfaz compartida organiza los turnos editables a la izquierda y la vista gráfica semanal de la sede seleccionada a la derecha. La vista muestra los colaboradores ya asignados y solo permite asignar o editar al colaborador que se está creando/editando. Al seleccionar un turno en la gráfica, lo agrega si hace falta y lleva a sus controles de entrada/salida. En pantallas menores, se conserva el flujo de turnos en una columna y no se muestra la gráfica. La sede no se elige mediante un selector fijo: se pulsa **Selecciona una sede para empezar** dentro de **Jornadas disponibles**, lo que abre una interfaz flotante con las sedes; una sede ya elegida se puede cambiar desde su encabezado. **Jornadas disponibles** y **Jornadas asignadas** forman parte del mismo scroll vertical de Roles y permisos; no hay un contenedor con desplazamiento anidado para estas secciones.
- La edición reutiliza esta interfaz independiente. El botón principal de **Guardar cambios** queda deshabilitado hasta que el flujo requerido sea válido para la configuración actual del restaurante. Un administrador puede editar colaboradores y promoverlos; no puede editar a otro administrador. Su propia cuenta administrativa permite cambiar el nombre, pero el rol queda fijo y no puede degradarse.
- La única acción disponible en la app es **Cambiar contraseña** para la cuenta autenticada. No existe una opción, flujo de interfaz ni acción de `staff-admin` para restablecer contraseñas. Si alguien la olvida, la recuperación es un procedimiento manual y engorroso reservado al ingeniero, fuera de la app; ningún empleado ni administrador puede restablecer la contraseña de otra persona o la propia.
- Roles múltiples, permisos por módulo y asignación de sede.
- La tabla de Cuentas no tiene una columna de horarios. Admin conserva la columna **Sede**; los empleados no la ven, y el encabezado de su lista es **Mis compañeros de sede**. En **Acciones**, cada colaborador puede abrir sus propios horarios en una lista de solo lectura. Cajeros y cuentas con el rol especial **Empleado** también pueden abrir en solo lectura los horarios de compañeros activos de su misma sede. La lista distingue el inicio/final del turno del local y el lapso de trabajo asignado a la persona, sin revelar el nombre ni la dirección de la sede. En PC, la lista aparece a la izquierda y una vista semanal a la derecha muestra solo sus turnos; cada botón **Turno N** resalta el registro correspondiente. Si la persona no tiene asignaciones vigentes, la lista lo indica. Admin edita los horarios desde **Editar cuenta**, donde puede asignar periodos de la sede y ajustar la ventana de trabajo. El acceso de lectura se valida también en la base mediante `read_account_work_schedule`; `202612230002_schedule_read_includes_shift_bounds.sql` devuelve ambos rangos por separado.
- Las necesidades y configuraciones del restaurante determinan los IDs de roles habilitados que guarda `restaurants`; Cuentas permite asignar a cada cuenta uno o varios de esos roles en `accounts`.
- El administrador del restaurante puede añadir o quitar necesidades opcionales después de crear el restaurante, sin recrearlo. La edición controla disponibilidad de módulos y roles; no borra registros existentes ni los mueve a otro restaurante.
- Cada sede puede tener una dirección opcional y un horario semanal editable. Un día puede quedar sin definir, cerrado o abierto en uno o varios periodos. Un día marcado como abierto requiere al menos un periodo para habilitar Guardar; la semana completa sí puede permanecer sin definir mientras se configura la sede. Un periodo/turno abierto debe durar al menos 20 minutos. Sus horas avanzan en pasos de 10 minutos, con 23:59 permitido como límite de cierre del día. Al activar «Terminar turno el día siguiente», el selector ofrece primero una hora posterior a las 00:00 (00:10 por el intervalo de 10 minutos); elegir una hora del día de inicio desactiva automáticamente el cruce. Al desactivar el cruce, la salida vuelve a 23:59. Los periodos no pueden cruzarse. Si el día siguiente no tiene horario propio, queda abierto por el periodo nocturno y no requiere otra entrada. Si sí tiene periodos propios, estos deben comenzar entre 20 y 60 minutos después de la salida nocturna. Al guardar el horario, la base valida duración, intervalos, cruces, límite de seis y separación nocturna. Los horarios preexistentes no se reescriben al aplicar la migración; siguen operativos y adoptan las nuevas reglas al guardarlos desde el editor. Caja no puede abrirse hasta que haya al menos un periodo abierto válido.
- Setter pide una sede principal al crear el restaurante. Todo restaurante existente sin sede recibe **Sede principal**; el administrador puede crear más sedes desde Cuentas y no puede eliminar la última.
- Al crear una cuenta que no sea Administrador es obligatorio elegir una sede y asignarle al menos un periodo abierto que el administrador haya configurado para esa sede. El selector de horarios se construye desde los periodos semanales de `location_hours`; no permite inventar días ni horas desde Cuentas.
- En la configuración del colaborador, las jornadas abiertas aparecen agrupadas por día en **Jornadas disponibles**; **Jornadas asignadas** resume solo las que se confirmaron. Al elegir una jornada, se abre un editor temporal compartido con la vista semanal. Los campos usan el selector visual **bnwHour**, con una lista de horas válidas en intervalos de 10 minutos limitada al turno. La salida solo ofrece horas al menos 10 minutos posteriores a la entrada. Las horas posteriores a medianoche se identifican con una marca **+1 día** cuyo contraste se adapta al tema claro u oscuro. **Igualar entrada/salida del turno** copia los límites correspondientes. Cancelar o cerrar descarta cambios de esa jornada; Guardar la asigna al borrador del formulario. Solo al confirmar la creación se persiste la cuenta y sus asignaciones.
- Cada periodo elegido se asigna por su ID y permite configurar una ventana de trabajo propia dentro del horario de la sede. El Admin define **Entrada asignada** y **Salida asignada**; ambas deben quedar dentro del periodo abierto, incluso si cruza medianoche. Los botones **Igualar apertura** y **Igualar cierre** solo copian las horas del local a esos campos: no crean una relación dinámica. Cambiar luego el horario del local no mueve automáticamente la jornada de la persona y el cambio se rechaza si dejaría una asignación fuera del horario válido. La entrada asignada es distinta de la marca de asistencia. Se pueden asignar varios periodos de la sede a una cuenta.
- Una sede puede tener como máximo seis periodos de trabajo por día calendario. Un periodo que cruza medianoche cuenta tanto para el día en que empieza como para el día siguiente. La base de datos valida el límite al guardar el horario semanal, de modo que también protege frente a escrituras directas o concurrentes; la migración `202612180001_location_daily_shift_limit.sql` lo aplica.
- La suma semanal de los tiempos efectivos asignados no puede superar 96 horas por cuenta; es un límite preventivo de producto para evitar configuraciones erróneas. Al superar 48 horas semanales, la app muestra una advertencia solo al Administrador, tanto al consultar como al editar la cuenta. La advertencia informa y no bloquea el guardado.
- Los horarios de trabajo de las cuentas se guardan en `account_shift_assignments`, separados de la configuración semanal de la sede. Al eliminar un periodo, primero se desacoplan las cuentas asignadas y después se elimina el periodo; la cuenta permanece activa y puede quedar sin horarios. La tabla de Cuentas muestra **Sin horario asignado**; esa cuenta no puede marcar asistencia ni usar la app como si estuviera en turno. La creación de un empleado exige al menos un periodo; una cuenta que quedó sin periodos por una eliminación puede seguir editándose mientras conserve su sede, pero debe seleccionar periodos para cambiar de sede o volver a tener horario.
- Al quitar una asignación que ya está en curso, la base cancela esa ocurrencia en el mismo guardado. La persona deja de figurar **Trabajando** y pierde sus permisos operativos; no se espera al fin planificado ni se inventa una salida o un turno completado. Las marcas existentes se conservan y el cálculo de tiempo usa el instante de desasignación como límite, hasta el fin planificado si la eliminación se procesa después del cierre.
- Cada ocurrencia conserva la fecha y hora en que se creó su asignación. Si se asigna a alguien cuando su jornada ya empezó y no se exige marcar entrada, su tiempo se cuenta desde la asignación, nunca desde la hora planificada anterior. Si la entrada sí es obligatoria, el tramo comienza con la marca real de entrada.
- Si una persona se desasigna durante la jornada y luego se vuelve a asignar al mismo turno, el sistema conserva la primera ocurrencia como cancelada y crea una segunda ocurrencia ligada a la nueva asignación. Cada tramo se mide por separado; el lapso entre ambos no cuenta. El mapa muestra un solo turno planificado y suma los minutos de sus tramos, mientras que las notas de cada ocurrencia permanecen independientes.
- Guardar otra vez la misma configuración no reinicia la asignación ni crea otro tramo: las asignaciones que siguen vigentes conservan sus IDs. Solo se crea una ocurrencia nueva al volver a asignar una jornada que sí se quitó.
- Si se intenta mover, acortar o cambiar a día cerrado un periodo de forma que invalide la ventana de alguna cuenta, se rechaza toda la operación y se pide ajustar primero la asignación. Las actualizaciones conservan sus IDs; al eliminar un periodo, primero se desacoplan sus cuentas y después se elimina.
- El alta establece una contraseña inicial válida, pero **ninguna cuenta está obligada a cambiarla al iniciar sesión**. El cambio es una acción voluntaria disponible desde Cuentas. El administrador que entrega las credenciales iniciales debe advertir a la persona que puede cambiarlas; la app no bloquea el acceso ni el trabajo. Para crear o cambiar una contraseña, se aceptan de 6 a 20 caracteres, sin espacios; letras ASCII, números y, opcionalmente, los símbolos comunes `! @ # $ % & * _ - + .`. La app no exige combinar categorías; solo restringe el conjunto de caracteres permitido. **Guardar** permanece deshabilitado hasta que los campos estén completos, las dos contraseñas nuevas coincidan y la nueva cumpla la regla y sea distinta de la actual. Supabase Auth conserva la credencial; la app no la guarda en `accounts`.
- La configuración de Supabase Auth debe tener longitud mínima 6 y ningún requisito de categorías obligatorias. El backend de Auth impone como mínimo 6 caracteres aunque se intente configurar un valor menor.
- Las cuentas se desactivan sin borrar su historial y no se restauran desde la interfaz.
- Las operaciones administrativas protegen al último administrador activo.

El alta todavía usa una contraseña inicial definida por el administrador, no invitación por correo. No hay un historial general de acciones administrativas ni sesiones; sí se conservan avisos auditables de altas y bajas de cuentas en Setter y eventos de cambio de contraseña. Supabase Auth administra el login y los cambios de contraseña. Un eventual restablecimiento requiere intervención manual del ingeniero fuera de la app.

## Nota personal de fin de mes

Cada colaborador tiene una nota mensual de comunicación, separada de las notas permanentes de turno. El colaborador consulta y edita su propia nota; Admin puede leerla y, cuando el reinicio automático está apagado, reiniciarla. El reinicio manual vacía el texto, guarda la hora y el ID del Admin que hizo la acción y deja un aviso verde persistente para el colaborador. El aviso desaparece cuando el colaborador guarda un contenido mensual distinto. La nota mensual no se incluye en el historial de turnos y ningún reinicio modifica las notas de turno.

Configuración admite modo manual o automático. El modo automático ofrece **Cada fin de semana**, **Cada fin de quincena** y **Cada fin de mes**; sus límites se interpretan con fecha local de Lima y el servidor ejecuta cada periodo como máximo una vez por restaurante.

## Asistencia, turnos y mapa de calor

**Estado:** El flujo usa ocurrencias diarias, marcas vinculadas, bloqueo de acceso por turno, notas, seguimiento de asistencia y consulta mensual acotada. Las interfaces están implementadas y las migraciones/funciones constan como desplegadas; quedan las dos pruebas reales enumeradas en **Verificación y dependencias pendientes**.

### Configuración modular de marcas

Entrada y salida se configuran por separado. Cada tipo permite marcar **Por cuenta propia**, **Por compañeros** o por ambas vías. Si ninguna vía permite marcar entrada, el inicio real se imputa a la entrada asignada de la persona, no a la apertura del local. Si ninguna vía permite marcar salida, el fin se imputa a la salida asignada. La autoría (empleado o compañero) es dato de auditoría y no cambia el cálculo.

Para cada acción manual, quien la realiza debe volver a ingresar su propia contraseña. Si un compañero marca por otra cuenta, se valida la contraseña de la cuenta autenticada que realiza la acción. El servidor debe impedir una segunda entrada o salida para la misma ocurrencia; no hay correcciones de turno. Si alguien marcó por error, la persona deja la explicación en su nota mensual para que Admin la considere; la marca original se conserva y no se altera.

Las reglas de configuración determinan si se solicita una marca o si el cálculo usa el límite asignado. Si Entrada se controla, no se permite salida hasta que exista la entrada explícita de esa ocurrencia. Si Entrada no se controla, el inicio asignado a la persona se considera entrada asumida; en ese caso puede marcarse una salida si la configuración lo permite. Si Salida no se controla, el servidor cierra la ocurrencia a la salida asignada.

### Tiempo asignado por turno

Cada periodo de sede que se asigna a una cuenta tiene una ventana de trabajo propia. La interfaz permite elegir la hora de entrada y salida de esa persona, con botones que copian la apertura o cierre del local para facilitar el llenado. Copiar un valor no vincula los campos al horario de la sede. La duración se deriva de la diferencia entre entrada y salida, debe ser positiva y quedar completamente dentro del periodo. La entrada de trabajo determina desde cuándo existe una ocurrencia activa; si el restaurante exige marcar entrada, la persona debe hacerlo desde ese momento. Si no la exige, el servidor imputa el inicio a esa hora asignada.

La suma semanal efectiva de los periodos asignados no puede superar **96 horas**. Al superar **48 horas por semana**, solo Admin ve el aviso **Este trabajador está trabajando más de 48 horas**, al consultar la cuenta o editarla. El aviso es informativo, no bloquea la configuración. El umbral es una regla del producto; no sustituye asesoría ni determinación legal.

Cada asignación admite una entrada y una salida como máximo. No se registran pausas múltiples dentro del mismo turno. Si el Admin quiere descontar un descanso, se recomienda incluirlo en el tiempo asignado y anotarlo para descontarlo al revisar el total, o dividir la jornada en dos periodos separados por el descanso.

Las cuentas Administrador no reciben asignaciones de turnos de trabajo ni se incluyen en las listas de personal que se agrega a un turno. No necesitan figurar como **Trabajando** para operar. Un administrador puede realizar acciones administrativas y marcar la asistencia de empleados en cualquier sede mientras allí haya un turno en curso; no necesita estar asignado a ese turno. La marca corresponde al empleado y a su ocurrencia, y conserva al administrador como autor para auditoría. Nadie puede marcar entrada o salida para una cuenta Administrador: esto evita atribuirle trabajo simultáneo en sedes distintas. La regla no crea una ocurrencia, horas trabajadas ni pago para el administrador.

### Turno activo, acceso al trabajo y salida

El servidor identifica la ocurrencia asignada que está corriendo en ese momento y elige la más cercana según el horario de trabajo calculado para la cuenta. Si ninguna ocurrencia asignada está activa, la cuenta está **Sin turno** y no puede marcar entrada ni salida.

- Si el turno está activo, la entrada puede marcarse únicamente cuando la configuración la permite. Mientras esa entrada requerida siga pendiente, la persona no puede interactuar con el resto de la app: aparece un aviso bloqueante **Marca tu asistencia para poder empezar a trabajar**, con solo **Aceptar**. La persona podrá continuar después de que su entrada quede registrada.
- Si el restaurante no controla entrada, el inicio del turno se considera automáticamente el inicio asignado y no se bloquea por falta de marca.
- La salida manual solo está disponible después de una entrada ya registrada (manual o asumida), y únicamente si la configuración permite marcar salida. Al marcarla, el estado queda **Turno completado** hasta la salida asignada.
- Si no hay salida manual, el tiempo de trabajo asignado es el límite por defecto. Cuando ese límite llega, si salida no se controla el turno termina por imputación; se inmortaliza la nota de turno y la persona pasa a no poder interactuar, con el aviso **No puedes interactuar puesto que no estás en turno**.
- Si salida se controla y el empleado sigue trabajando al llegar al límite asignado, el servidor inicia un aviso de 60 segundos: **El tiempo considerado para este turno para ti ha acabado; marcaremos salida en 60 s. Refresca tu tiempo o marca salida. El tiempo extra que trabajes se contará en la app, pero no asegura que se te pague más; conversa con tu empleador para declarar la decisión que has tomado.** Las dos acciones son **Refrescar estadía** y **Marcar salida**. Si no elige una acción antes de 60 segundos, el servidor registra el cierre automático de la ocurrencia. Si marca salida, debe ingresar su contraseña.
- **Refrescar estadía** evita ese cierre inmediato. El servidor vuelve a mostrar el aviso si pasan 10 minutos sin interacción con la app. La medición de inactividad, el vencimiento de 60 segundos y el cierre se resuelven en servidor mediante `attendance_reconcile`, programado cada 10 segundos; el estado efectivo del cierre puede actualizarse con hasta ese intervalo de demora.
- Si la siguiente ocurrencia asignada empieza en cinco minutos, el servidor cierra la ocurrencia actual obligatoriamente, aunque aún no hayan pasado diez minutos desde la última interacción. Se informa **Marcamos tu salida obligatoriamente puesto que el siguiente turno está a 5 minutos de empezar**, con solo **Aceptar**.

La salida automática por vencimiento o proximidad del siguiente turno es un cierre calculado por el sistema, no una marca manual del empleado; no solicita contraseña. El tiempo extra se cuenta solo mientras la estadía se mantenga activa. El sistema registra las horas, pero no promete que el empleador deba pagarlas.

### Cálculo comparativo

Para cada asignación de cada fecha se calculan:

- **Tiempo hipotético:** la duración asignada a ese periodo.
- **Tiempo real calculado:** intervalo resultante de las horas efectivas disponibles, usando la entrada asignada cuando falta una marca de entrada y la salida asignada cuando falta una marca de salida.
- **Porcentaje cumplido:** tiempo real calculado dividido entre tiempo hipotético.

Cuando hay al menos un extremo marcable, el día se colorea con un degradado de rojo a verde: 0 % es rojo y 100 % es verde intenso. Para un extremo no marcable se usa su límite hipotético. Los valores superiores al 100 % se limitan visualmente a verde intenso; las horas reales conservan el tiempo extra efectivo. Cuando el restaurante no habilita ni Entrada ni Salida, el tiempo computado coincide con el hipotético y no se presenta degradado de cumplimiento.

### Estados de asistencia en Cuentas y mapa de calor

En la lista de Cuentas, Admin puede ver los estados del restaurante y los empleados ven los estados de sus compañeros de sede y el suyo. La consulta de cuentas y el resumen de asistencia limitan los datos de empleados a la sede propia; Admin conserva el ámbito del restaurante. Los estados compartidos son **Sin turno**, **Pendiente**, **Trabajando**, **Turno desasignado** y **Turno completado**. **Pendiente** significa que hay una ocurrencia activa que exige entrada explícita aún no marcada; si el restaurante no controla entrada, el estado pasa a **Trabajando** a la entrada asignada de la persona. **Turno desasignado** indica que se retiró una asignación durante su ventana activa: el estado operativo se cancela de inmediato, no permite entrada/salida ni espacios operativos, y no equivale a una salida marcada o a un turno completado. Una salida marcada antes de la salida asignada conserva **Turno completado** hasta ese límite; entonces pasa a **Sin turno** (o al estado de la siguiente ocurrencia si comienza). Si una entrada era obligatoria y nunca se marcó, la ocurrencia permanece pendiente hasta la salida asignada; después el servidor la sella como **No asistió** en la base, sin inventar marcas de entrada/salida, mientras la lista vuelve a mostrar **Sin turno**. Para fechas pasadas, una asignación que sí tuvo entrada asumida o marcada y quedó cerrada se muestra como completada; una fecha sin marcas conserva **Sin marcas** y una fecha sin turno asignado se muestra como **Sin turno**. Las acciones de marcar entrada/salida solo aparecen junto al estado si la configuración habilita al menos uno de esos tipos y hay una ocurrencia activa que cumpla su secuencia; cada acción respeta su permiso propio. No aparecen botones de marcación en estado **Sin turno** o **Turno desasignado**. Un Admin no necesita tener una ocurrencia propia para actuar: puede marcar la entrada o salida de un empleado según los permisos configurados y atender operaciones en cualquier sede mientras allí exista un turno en curso. Una cuenta Administrador nunca es el destinatario de marcas de asistencia, aunque tenga una ocurrencia residual. No se exponen a compañeros las marcas completas, notas, mapas ni pagos de otra cuenta.

El mapa de calor y el progreso de pago tienen permisos distintos de los estados resumidos: cada empleado puede consultar solo su seguimiento y su propio progreso; Admin puede consultar el de cualquier colaborador del restaurante. Las cuentas Administrador no trabajan: no tienen mapa, notas ni pago por hora, y el servidor rechaza pedir su resumen mensual. Durante el mes en curso, el empleado ve únicamente ese mes; Admin puede elegir periodos históricos. La ventana de Seguimiento separa **Asistencias** (mapa y resumen) de **Comunicación** (notas mensuales y de turno). En móviles y pantallas pequeñas se alternan con pestañas; en pantallas grandes aparecen lado a lado. La fecha no permite seleccionar su texto. Cada fecha representa el turno seleccionado de ese día; no se guarda el color como dato principal, se deriva de las marcas, periodos, asignaciones y notas de turno.

- Si el día tiene un solo turno, la celda representa ese turno y no tiene indicador de rotación.
- Si tiene varios, al abrir se muestra el primer turno del día y un círculo en la esquina superior derecha indica el color del siguiente. Al hacer clic en la celda se rota al siguiente turno, cambia el color principal y el círculo pasa a indicar el turno que sigue; la rotación es circular.
- Las notas no se abren desde el mapa; se consultan desde la lista de Comunicación descrita abajo.
- Si el restaurante permite marcar Entrada o Salida, la celda usa un degradado de rojo (0 % del tiempo planificado trabajado), ámbar (cerca de 50 %) y verde (100 % o más). Si no permite ninguna de las dos, no hay degradado: una ocurrencia cerrada con nota de turno no vacía se muestra morada; si no tiene nota inmortalizada, usa un tono neutro. La nota mensual no cambia el color del día.
- El círculo del siguiente turno tiene borde blanco y contorno oscuro fino para conservar contraste en temas claro y oscuro.
- Al pasar el cursor sobre una celda, aparece una etiqueta flotante que lo sigue dentro del mapa. Si se comparan horas reales e hipotéticas, mide como máximo 36 × 18 px: horas reales a la izquierda e hipotéticas a la derecha. Si no se marcan ni entrada ni salida, mide 18 × 18 px y muestra solo las horas asignadas.

El resumen del mapa muestra horas reales acumuladas en el mes hasta hoy, promedio por día con al menos un turno asignado transcurrido y sumas semanales hasta la fecha actual, incluida la semana parcial en curso. Las ocurrencias futuras creadas para mantener el calendario no cuentan como días trabajados. Los porcentajes de cumplimiento se limitan visualmente al rango 0–100 %.

### Notas mensuales y notas de turno

La pestaña **Comunicación** contiene la nota mensual, la nota del turno actual y el historial desplazable de notas permanentes. En el teléfono se accede desde la pestaña **Comunicación** de Seguimiento; en pantallas grandes aparece al lado de Asistencias. El empleado puede alternar entre **Nota mensual** y **Nota de turno**. Cada editor tiene su propio botón **Guardar**, habilitado solo cuando esa nota tiene cambios. Guardar una nota no guarda ni descarta cambios de la otra. Cerrar Seguimiento con cambios pendientes pide confirmación; si se descartan, no se guarda ningún cambio pendiente. Cambiar de pestaña o de nota conserva los cambios en edición.

- El empleado puede editar su nota mensual. Un Admin puede leerla, pero no editarla; solo puede reiniciarla cuando el reinicio automático está apagado.
- Al reiniciar manualmente, se vacía la nota y se guarda quién y cuándo la reinició. El empleado ve el aviso verde **El administrador auditó y reinició tu nota mensual**. El aviso permanece al recargar y se elimina al guardar un cambio distinto en la nota mensual.
- Cuando el reinicio automático está activado, no se muestra el botón de reinicio manual. Sus opciones son **Cada fin de semana** (domingo), **Cada fin de quincena** (día 15 y último día del mes) y **Cada fin de mes** (último día del mes). La ejecución se realiza en servidor mediante una tarea programada y no borra las notas de turno.
- La nota de turno solo se puede editar mientras la persona trabaja en esa ocurrencia del turno. Al terminar el trabajo, la nota se cierra y pasa a ser un registro permanente: nadie, incluidos empleados y administradores, puede editarla ni borrarla.
- Las notas permanentes de turno solo se consultan desde la lista desplazable de Comunicación. El mapa de Asistencias no abre notas.
- Admin ve únicamente notas inmortalizadas con contenido no vacío. El empleado ve esas mismas notas y, al final de la lista, **Turno actual**, que vuelve a su nota editable si está trabajando.
- Cada nota permanente se identifica en la interfaz como **Día n · Turno m**; el mes ya está indicado en Seguimiento. No se presenta la fecha completa dentro de cada elemento. Seleccionar una nota la abre en modo lectura.
- El historial y su lista muestran únicamente notas con contenido no vacío. El color morado requiere contenido no vacío.

Los botones de guardado son independientes para la nota mensual y la nota del turno actual. Ninguno habilita cambios en notas de turnos ya cerrados; esas notas son inmutables y no se editan ni borran.

### Pago estimado por empleado

En Configuración → Cuentas, un switch del restaurante habilita o deshabilita **Funcionalidad de cálculo de honorarios de los colaboradores**. Debajo de ese switch no se configura ningún monto: cada tarifa por hora se define por separado en la cuenta de cada colaborador. Con la función desactivada se ocultan los campos de tarifa y el resumen **Sin tarifa / Progreso estimado** del mapa para ahorrar espacio; las tarifas guardadas se conservan. Al activarla, Admin puede establecer el monto individual y el mapa muestra el progreso estimado. La tarifa pertenece al colaborador, no al rol; no se deriva ni se comparte por asignar el mismo rol.

El importe acumulado se calcula con las horas trabajadas del periodo mostrado multiplicadas por la tarifa horaria configurada por Admin. La configuración de tarifa solo es visible para Admin; el empleado ve únicamente su propio progreso e importe calculado. Cualquier Admin puede configurar tarifas y ver los cálculos del restaurante. Ningún empleado puede ver la tarifa, el progreso, el mapa ni el cálculo de otro empleado. La opción global y la autorización deben aplicarse tanto en la interfaz como en las consultas/RPC de base de datos.

Este cálculo es una estimación operativa de pago basada en horas y tarifa. El periodo de liquidación exacto, redondeo, tratamiento de descansos, ajustes, adelantos, descuentos y conceptos laborales no están definidos aquí y no deben inferirse como implementados.

### Modelo de datos y límites conocidos

`attendance_objects` agrupa las marcas de una cuenta; `accounts.assistance_id` identifica ese historial. `attendance_records` conserva `restaurant_id`, `location_id`, `event_type`, `occurred_at`, `recorded_at`, `recorded_by` y `method`; el esquema existente también tiene soporte heredado para correcciones. La política vigente prohíbe corregir o borrar una marca de turno: la app y `mark_attendance` deben rechazar correcciones nuevas y mantener las marcas originales. Si hubo un error, se explica en la nota mensual. El actor autenticado revalida su propia contraseña al solicitar una marca manual. Las filas se leen con RLS y los clientes no tienen escritura directa.

`attendance_shift_occurrences` crea una fila por asignación y fecha laboral, guarda sede, periodo, turno, horas planificadas, duración, configuración de marcas y estado; las ocurrencias de medianoche conservan la fecha en que inició el turno. `attendance_records.shift_occurrence_id` enlaza cada nueva entrada/salida a su ocurrencia. Al borrar una asignación, las ocurrencias pendientes o trabajando se cancelan. Si ya empezó la jornada, `cancelled_at` limita el tiempo computado al instante de desasignación; no se altera `checked_out_at`, no se inserta una marca y el estado no se presenta como turno completado. La app refresca el estado del empleado y lo devuelve a Cuenta; las comprobaciones del servidor retiran sus permisos operativos en la misma transacción de la desasignación.

`employee_notes` mantiene la nota mensual y el aviso de reinicio administrativo (`admin_reset_notice_at`, `admin_reset_by`); `employee_shift_notes` guarda una nota por ocurrencia. Solo las RPC autorizadas escriben la nota mensual: un cambio real del empleado quita el aviso; un reinicio manual de Admin guarda el aviso y vacía el texto. `attendance_reset_monthly_note` permite reiniciar únicamente notas de colaboradores con reinicio manual configurado. La tarea `employee_notes_auto_reset` ejecuta los reinicios automáticos por restaurante y registra cada periodo para impedir repeticiones. El servidor permite editar la nota del turno solo mientras la ocurrencia sigue trabajando y la cierra al completar o cancelar el turno. Las notas cerradas no se actualizan ni borran; el reinicio mensual nunca las elimina.

`employee_hourly_rates` guarda la tarifa individual. `restaurants.employee_fee_calculation_enabled` es el switch único del restaurante; al estar apagado, `attendance_month` no devuelve tarifa ni cálculo. RLS limita la lectura de tarifas al Admin del restaurante y a la propia cuenta; la consulta mensual solo entrega el cálculo de la cuenta solicitada y valida que esa cuenta pertenezca al restaurante del Admin.

El modelo anterior `account_schedules` y `accounts.schedule_ids` queda como legado. Las asignaciones nuevas usan `account_shift_assignments` y referencian periodos reales de `location_hours`. Al borrar un periodo, primero se desacoplan las cuentas y luego se elimina el horario. Los horarios recurrentes no son, por sí solos, turnos diarios ni un historial de asignaciones.

### Verificación y dependencias pendientes

Las interfaces de Cuentas, Seguimiento, notas y calendario están implementadas. Las migraciones pendientes se aplicaron y el despliegue de las funciones quedó confirmado. El usuario aún no ha probado estos dos flujos reales:

- Un turno que cruza medianoche, desde la asignación y entrada hasta su cierre, verificando fecha laboral, estado y horas comparadas.
- La nota mensual del empleado: editar, guardar, recargar y confirmar su persistencia y el aviso de reinicio, si existe.

La ejecución programada de `attendance_reconcile` usa `pg_cron` cada 10 segundos y está confirmada en producción. No se permiten correcciones de marcas; un error se explica en la nota mensual. Las marcas históricas anteriores a las ocurrencias permanecen como **Marca histórica sin turno vinculado**.

### Acceso a Caja y pedidos

Las cuentas con permiso efectivo `orders` o `payments` pueden consultar/operar Caja conforme a las reglas de cada acción; el pago requiere `payments`. Empleado reúne permisos de los roles disponibles, pero queda limitado a su sede asignada. Admin puede seleccionar una sede del restaurante. La base valida restaurante, cuenta activa, permiso, sede y Caja abierta; la interfaz no concede acceso por sí sola.

`open_orders` conserva pedidos en curso y `orders` conserva pedidos pagados, líneas y snapshots históricos. Los nuevos pagos enlazan hasta diez filas de `cash_transactions` al pedido y el saldo de métodos manuales se crea en la misma transacción de base de datos que confirma el pago. Véase [Flujo de pedidos](../Flujo%20de%20pedidos/spec_001.md) y [Estadísticas](../Estad%C3%ADsticas/spec_001.md).

## Decisiones cerradas y verificación pendiente

La dirección funcional está acordada: una fila por evento de entrada/salida, eventos originales inmutables y sin correcciones de turno, faltas de marcación imputadas a los límites planificados, cálculo comparativo por ocurrencia, estados resumidos visibles para Admin y compañeros de sede, seguimiento de empleado visible para sí mismo y para Admin sobre colaboradores, y notas independientes por turno y mes. Las cuentas Administrador no reciben asistencia, mapa, notas ni tarifa por hora. El mapa y los cálculos se derivan de los eventos, asignaciones y notas; no son una fuente de verdad separada.

Las marcas nuevas se relacionan con su ocurrencia, sede, turno y fecha laboral; la consulta mensual es acotada y el selector permite consultar fechas sin marcas. `mark_attendance` queda bloqueada para nuevas marcas directas y estas pasan por la función Edge con reautenticación. La migración `202612140001_employee_shift_work_window_and_no_show.sql` fija entrada/salida por empleado y sella como `no_show` las ocurrencias vencidas cuya entrada obligatoria no se marcó. El historial anterior no se reclasifica porque no contiene una relación fiable con turnos.

## Reglas compartidas

- La cuenta entra a Black&White POS sin seleccionar restaurante.
- La membresía de la cuenta determina restaurante, rol y sede.
- Los permisos se aplican en base de datos además de la interfaz.
- Las cuentas de plataforma Setter se especifican separadas de las cuentas de restaurante.

## Pendientes

Para la verificación del flujo de asistencia y seguimiento quedan pendientes únicamente las dos pruebas reales enumeradas arriba. El modelo conserva snapshots de ocurrencias ya creadas, pero no mantiene un historial separado de cambios a las asignaciones recurrentes de sede/horario. La configuración que habilita Repartidor se documenta en Configuración.
## Fotos de perfil y auditoría de contraseñas

Un administrador del restaurante puede cargar, reemplazar o quitar una foto PNG, JPG o WebP de hasta 5 MB para su propia cuenta o la de un empleado. No puede cambiar fotos de otras cuentas administradoras. En **Editar cuenta**, el botón **Foto** abre una interfaz independiente: subir o quitar se aplica inmediatamente y no depende de guardar o cancelar los demás cambios del formulario. Al crear una cuenta, la foto se agrega después desde **Editar cuenta**.

Setter también puede administrar la foto de una cuenta activa. Las imágenes se guardan en el bucket privado `restaurant-assets`, bajo una ruta separada por restaurante y cuenta. La base conserva solo la ruta y las interfaces usan URL firmadas de corta duración. Al reemplazar una foto, primero se guarda el nuevo archivo y se actualiza la ruta; luego se limpia el archivo anterior.

Cuando una cuenta cambia su contraseña, la base compara el hash de autenticación anterior y nuevo y crea un aviso con la cuenta y la hora del cambio. El aviso nunca contiene ni expone la contraseña. En Setter, el operador puede marcarlo como revisado; ese registro queda fechado y deja de aparecer entre los pendientes. Los cambios de correo u otros datos de Auth no generan este aviso.

# Black&White POS — Diseño de la app 001

**Estado:** Decisiones visuales iniciales acordadas  
**Alcance:** Identidad, estructura compartida de la interfaz y navegación del espacio de trabajo.

## Identidad de marca

- Nombre del producto: **Black&White POS**.
- Dirección elegida: **El Conector + Hospitalidad cálida**.
- El símbolo principal toma la ampersand (`&`) como idea de conexión entre restaurantes, equipos y flujos diferentes.
- La marca usa contraste carbón y marfil; terracota destaca acciones y estados activos. La madera y la piedra aportan calidez en superficies secundarias.
- Paleta de referencia: carbón `#1B1B1B`, marfil `#FBF8F2`, madera `#8B6E54`, piedra `#D9D3C8`, terracota `#D77936`.
- Los SVG de exploración están en `assetsIdent/`. Son referencias conceptuales; no sustituyen el arte final de producción.

### Marca del producto y marca del restaurante

- Antes de iniciar sesión, la pantalla identifica **Black&White POS** como el producto que la persona está usando.
- Después de iniciar sesión, el espacio de trabajo debe sentirse propio del restaurante: la marca principal del encabezado pasa a ser el **nombre del restaurante** junto con **su logo**. No debe seguir mostrando «BLACK&WHITE POS» como identidad principal en la navegación interna.
- El nombre y el logo del restaurante deben tener suficiente presencia y tamaño para reconocerse al abrir la app, tanto en escritorio como en móvil. La identidad del producto puede quedar fuera del encabezado de trabajo; no debe competir con la marca del restaurante.
- El logo se presenta dentro de un marco cuadrado y ocupa todo el marco, sin padding, borde ni fondo añadidos por la interfaz. La imagen se ajusta a ese cuadrado; los logos horizontales pueden recortarse, por lo que se recomienda subir un archivo cuadrado.
- En escritorio, el marco mide 88 × 88 px junto al nombre; en móvil, 56 × 56 px junto al nombre. El nombre puede ocupar varias líneas y truncarse con cuidado si es muy largo.
- Si el restaurante no tiene logo, se muestra un monograma con sus iniciales junto al nombre. No se vuelve a mostrar la marca Black&White dentro del espacio de trabajo.
- Estas son las medidas iniciales implementadas; se pueden ajustar tras revisar el resultado visual en dispositivos reales.

## Estructura del espacio de trabajo

El shell muestra la marca del restaurante activo en la parte superior izquierda: logo y nombre del restaurante. La cuenta y el rol se muestran en la barra lateral. La acción **Salir** permanece visible en la parte superior derecha. Esta marca sustituye la identidad «BLACK&WHITE POS» dentro del espacio de trabajo; el login conserva la identidad del producto.

## Orden de los espacios de trabajo

La navegación conserva las cinco secciones fijas y coloca las opcionales activas en posiciones definidas. El orden completo es:

1. **Cuentas**
2. **CRM**, solo si está activo
3. **Estadísticas**
4. **Delivery**, solo si está activo
5. **Flujo de pedidos**
6. **Cocina**, solo si está activa
   - **Barra**, inmediatamente después de Cocina si está activa la configuración de barra separada
7. **Salón**, solo si está activo
8. **Catálogo**
9. **Configuración**, siempre al final

Si una necesidad opcional no está activa, se omite su espacio y se conserva el orden relativo de los demás. Cuando Cocina y Salón están activos, Cocina aparece antes que Salón. Barra se agrupa con Cocina y no altera el orden relativo de estos módulos. Este orden aplica a la navegación del espacio de trabajo en las vistas que la presenten.

Las únicas necesidades opcionales son CRM, Cocina, Salón, Delivery y Sistemas de Impresión. Setter no administra esta lista: muestra las cinco opciones fijas al crear el restaurante. La app POS usa la selección para mostrar al administrador las configuraciones correspondientes a necesidades y secciones. Las secciones fijas nunca se eliminan. Black&White POS respeta los permisos de la cuenta autenticada y las funciones habilitadas.

## Decisiones de navegación

- El usuario inicia sesión en Black&White POS; no selecciona un restaurante en cada acceso. La pertenencia de su cuenta resuelve el restaurante y la sede correspondiente.
- Salón y Cocina son módulos independientes; una cocina puede atender pedidos sin mesas.
- La configuración de tickets e impresoras pertenece a **Configuración**, dentro de dispositivos e impresión; no pertenece a Catálogo.
- En el vocabulario interno de diseño y documentación, los botones circulares colocados en el encabezado se llaman **`circularesOnHeader`**. El primer uso documentado es el botón personal para cambiar entre tema claro y oscuro en la pestaña Cuenta.
- El flujo de impresión existente en Kffe’to POS es una referencia, no el flujo que B&W implementará por defecto.
- La imagen de Kffe’to POS sirve como referencia de jerarquía y controles de navegación, no como identidad visual final.

## Desplazamiento oficial

- El patrón oficial de barra de desplazamiento se llama **bnwScroll** y se aplica a todos los contenedores desplazables de la app. `bnwCssSCroll` se conserva como alias de compatibilidad en componentes existentes.
- La barra es delgada, usa un carril discreto y un indicador redondeado en el tono café del tema. El contenido mantiene desplazamiento suave y evita que el gesto se propague al panel exterior cuando se llega al inicio o al final.
- En navegadores compatibles, el indicador se estiliza con los selectores WebKit de scrollbar; en Firefox se usan scrollbar-width: thin y scrollbar-color. El panel debe seguir siendo desplazable con rueda, trackpad, teclado y tacto; el estilo nunca reemplaza la funcionalidad nativa.
- El editor de horarios de sede es la referencia visual inicial de bnwScroll y lo usa en el diálogo, la lista de horarios y la vista semanal. Los contenedores añadidos dinámicamente reciben el patrón al aparecer.

## Editor de horarios de sede

- El diseño de dos paneles se muestra únicamente en PC y tablets grandes: ancho mínimo de 1024 px y alto mínimo de 620 px. En dispositivos menores el editor conserva una sola columna y no muestra la vista gráfica semanal.
- La interfaz independiente de flujo de trabajo de cuentas reutiliza ese mismo umbral de dispositivo: roles y jornadas comparten el scroll vertical principal, con el resumen gráfico semanal a la derecha. La sede se elige al pulsar la tarjeta «Selecciona una sede para empezar», que abre un selector flotante; ya elegida, el encabezado permite cambiarla. No hay selector desplegable fijo ni una caja exterior separando las jornadas. En pantallas menores, el flujo queda en una sola columna y la vista gráfica no aparece.
- Cuando aparece la vista gráfica, el nombre de la sede y su dirección opcional comparten una fila encima del horario.
- El editor conserva los controles semanales actuales. La vista de la derecha representa los periodos por día y hora, incluye los nombres y jornadas asignadas, y limita su eje vertical al primer inicio y último cierre configurados, incluidos los periodos que pasan a la madrugada.
- La vista semanal y la lista de días se desplazan de forma independiente y usan bnwCssSCroll. En PC y tablets grandes ambas zonas llenan la altura disponible del editor; la lista de días no deja espacio vacío debajo. El diálogo también puede desplazarse cuando su contenido excede la pantalla.
- El título «Horario semanal» permanece, sin subtítulo explicativo. La lista de días se estira para ocupar toda la altura disponible a la izquierda, alineada con el panel gráfico; no debe quedar espacio vacío debajo mientras haya contenido desplazable.
- El diálogo no muestra botón Cancelar ni acciones al pie. En su encabezado muestra Guardar (SVG de disquete) a la izquierda de Cerrar (X). Guardar permanece desactivado y atenuado mientras el formulario coincide con su último estado guardado; cualquier cambio habilita el botón. Si se intenta cerrar con cambios pendientes, se muestra una confirmación para descartarlos. Escape usa la misma confirmación.
- **bnwHour** es el selector de hora para asignar la ventana laboral dentro de un turno: muestra un botón con la hora elegida y abre una lista desplazable de opciones válidas en intervalos de 10 minutos. La entrada solo muestra horas desde la apertura hasta al menos 10 minutos antes del cierre; las opciones de salida comienzan 10 minutos después de la entrada elegida y terminan en el cierre. Los valores que caen en el día siguiente muestran una marca diferenciada, con contraste adaptable a tema claro y oscuro. Ningún texto de `bnwHour` debe poder seleccionarse, incluidos los valores horarios y las etiquetas del menú. La lista no debe impedir que el diálogo siga desplazándose al llegar a sus extremos. Cada periodo abierto de la sede debe durar al menos 20 minutos.
- En el editor de jornada, la duración nunca es un valor prefijado: se calcula como la diferencia entre la entrada y la salida relativas seleccionadas. Al abrir el editor se calcula desde los valores iniciales y se vuelve a calcular al cambiar cualquiera de las horas o usar los controles **+** y **−**. Estos controles ajustan en pasos de 10 minutos, mantienen fija la entrada y mueven la salida dentro de los límites del turno. Cada botón se habilita o deshabilita según si su siguiente paso completo cabe dentro de esos límites.
- Las áreas desplazables enfrentadas del editor de colaborador dejan 10 px de espacio inferior antes del borde de su contenedor, para que el final del contenido no quede pegado al marco.
- El encabezado del diálogo tiene más altura que antes para separar título y acciones. Guardar persiste los datos de la sede y sus horarios con el flujo existente; ante un error se conservan los cambios y Guardar vuelve a estar disponible.

## Pendientes

La actualización visual integral se reserva para **Diseño 3.0**, después de completar los flujos funcionales principales. Se enfocará en la estética y presentación en PC, celular y tablet: responsive, navegación, accesibilidad, contraste, iconografía y recursos finales de marca. Hasta entonces se corrigen defectos concretos de interfaz cuando bloqueen el uso o contradigan una decisión ya documentada; Diseño 3.0 no reemplaza esas correcciones funcionales.

Las necesidades opcionales y sus efectos sobre acceso/configuración están definidos en las especificaciones de Cuentas y Configuración. Su apagado y reactivación se verifica como parte de la prueba integral del flujo, no como una decisión de rediseño visual.

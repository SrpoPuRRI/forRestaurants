# Portafolio web de Black&White POS

**Estado:** sitio y vistas de navegación implementados localmente; publicación/dominio y revisión final pendientes
**Fecha:** 1 de diciembre de 2026

## Objetivo

Crear un sitio web independiente para presentar y vender Black&White POS a restaurantes. Debe comunicar el producto y su identidad con claridad, generar confianza y ofrecer una forma directa de pedir información o una demostración.

El sitio no forma parte de la interfaz operativa del POS ni de Setter. Se desarrollará en el repo separado `F:\PROYECTOS\dosMiniProyectos\portfolio` (la carpeta existente; `protfolio/` fue un error de escritura) y se publicará como un sitio aparte en GitHub Pages. No se modificará el código de producción de Kffe’to POS.

## Publicación y dominio

- GitHub Pages alojará el sitio estático.
- Un subdominio de `bnw.cash` redirigirá a la URL pública del sitio de GitHub Pages mediante una regla de redirección de Cloudflare.
- La redirección debe conservar la ruta y, cuando corresponda, los parámetros de consulta.
- El subdominio exacto y la URL final de GitHub Pages se confirmarán al preparar la publicación.
- La configuración debe quedar separada del dominio principal que usa Black&White POS.

Una entrada DNS por sí sola no redirige una visita web. La redirección se configurará en Cloudflare y requerirá que el registro DNS del subdominio pase por su proxy. No se implementará un script de redirección dentro del POS.

## Contenido y diseño

La navegación principal incluye una vista independiente **Integraciones**. Debe explicar en lenguaje accesible que Black&White es una aplicación web utilizable desde computadoras, tablets y celulares, incluidos dispositivos iOS; resumir el modelo de cobros automáticos mediante los ecosistemas aprobados Culqi, Izipay y Niubiz (B&W registra confirmaciones, no cobra ni sustituye el terminal); y presentar la emisión SUNAT como una conexión de B&W con un PSE autorizado, no como un servicio PSE propio. Plin permanece manual. No se debe presentar como seleccionado un proveedor PSE hasta que se confirme la elección y sus condiciones.

El sitio tendrá como audiencia principal a dueños y administradores de restaurantes que evalúan un sistema POS. El contenido debe explicar el valor del producto con lenguaje directo y mostrar una identidad visual coherente con Black&White. También funcionará como página comercial informativa con opciones y recomendaciones de hardware.

Antes de considerar terminado el sitio, se definirán y revisarán como mínimo:

- nombre, titular y descripción breve del producto;
- propuesta comercial vigente: precio negociable. Referencias públicas: S/ 2,500 por pago único permanente (soporte técnico y acceso a todas las funcionalidades) o S/ 150 mensuales. Explicar ventajas, desventajas y perfiles recomendados; mencionar promociones y ofertas, dejando claro que el importe final se acuerda con el cliente;
- el POS funciona en tablet, PC y móvil; los requisitos mínimos de navegador/dispositivo y las diferencias de impresión deben especificarse antes de prometer compatibilidad;
- tablets usadas o reacondicionadas opcionales a un precio propuesto de S/ 300; informar estado, pruebas realizadas, accesorios incluidos y garantía;
- lista de familias Epson incluidas en el alcance de BPrint, sincronizada con `BPrint/docs/Supported_Printers.md`; la galería de ofertas permanece vacía hasta tener enlaces y precios reales;
- enlaces de compra a impresoras compatibles con precios objetivo de S/ 600–800; se puede obtener una comisión o revender con margen, indicando al cliente de forma clara cualquier comisión o relación comercial;
- contacto: WhatsApp `https://w.app/bnw`, correo `pos@bnw.cash` y perfil público del asesor Amir Flores Valencia;
- caso Kffe’to: exposición dentro de **Cómo trabajamos**, indicando que el POS personalizado costó S/ 6,500 y explicando las necesidades operativas documentadas que inspiraron componentes configurables para Black&White; no atribuir resultados de ventas ni testimonios no documentados;
- documentación pública con índice y capítulos para uso, módulos, arquitectura, seguridad, límites, funciones pendientes y reglas que el producto no permite;
- funcionalidades que ya se pueden ofrecer en el restaurante de prueba, distinguiéndolas de prototipos o módulos pendientes;
- capturas o imágenes del producto y sus textos alternativos;
- llamada a la acción y canal de contacto;
- datos de contacto y enlaces públicos;
- adaptación a móvil, escritorio y accesibilidad básica;
- icono, título, descripción para compartir/buscadores y página de error si hace falta.

No publicar promesas de funciones, datos de clientes ni testimonios sin confirmación del usuario. El caso Kffe’to es una referencia operativa: el precio de su POS personalizado es un dato autorizado por el propietario; no se deben inventar ahorros ni resultados de negocio. La página de documentación debe separar lo implementado, lo parcial, lo pendiente y lo que Black&White no garantiza.

## Flujo de trabajo

1. Preparar el sitio de forma aislada en `protfolio/`, sin mezclar sus archivos con el runtime del POS.
2. Revisar el contenido y los detalles visuales con el usuario.
3. Verificar enlaces, visualización móvil/escritorio, metadatos y publicación de GitHub Pages.
4. Configurar y comprobar la redirección del subdominio en Cloudflare.
5. Documentar la estructura final, el repositorio y la URL de GitHub Pages, el subdominio, la regla de Cloudflare, el flujo de publicación y cualquier limitación.

## Pendientes antes de cerrar

- Confirmar el subdominio que se usará (propuesta: `portafolio.bnw.cash`).
- Revisar la llamada a la acción y los canales de contacto configurados.
- Seleccionar capturas y funcionalidades que se presentarán públicamente.
- Aclarar en la conversación comercial las condiciones concretas de soporte, actualizaciones, respaldos e infraestructura que acompañan cada acuerdo.
- Definir el proceso de revisión, accesorios, garantía y devoluciones para tablets reacondicionadas.
- Validar impresoras físicamente antes de publicarlas como compatibles y definir condiciones de afiliación o reventa.
- Confirmar el nombre del repositorio de GitHub Pages y su URL publicada.
- Verificar que Cloudflare haya activado la zona `bnw.cash` y que el subdominio no interfiera con los registros existentes.

La página no se considera completa hasta revisar estos detalles y comprobar de extremo a extremo la publicación y la redirección.

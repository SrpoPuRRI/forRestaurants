# Datáfonos y terminales de cobro

**Estado:** decisión de alcance de compatibilidad para Black&White. La aceptación del pago y la integración de sus resultados son trabajos distintos: que un equipo cobre no significa que Black&White reciba automáticamente el resultado.

## Ecosistemas de pago dentro del alcance

**Decisión de producto:** Black&White dará soporte exclusivamente a estos tres ecosistemas de pago:

1. **Izipay**.
2. **Culqi**.
3. **Niubiz**.

El alcance incluye los mecanismos de cobro que cada proveedor permita integrar legítimamente con Black&White, tanto si usan un terminal POS del proveedor como si usan sus servicios de pago digitales. La compatibilidad se confirma por producto, modelo y mecanismo concreto; pertenecer a uno de estos ecosistemas no vuelve compatibles automáticamente todos sus equipos o servicios.

### Política de confirmación automática de pagos

Black&White solo soportará pagos automáticos cuando la confirmación provenga de un producto aprobado de uno de los ecosistemas admitidos: **Culqi, Izipay o Niubiz**. La integración debe entregar a Black&White un resultado verificable del pago por un mecanismo autorizado del proveedor, como su API, SDK o webhook, y permitir asociarlo de forma segura a la operación correcta.

Black&White no garantiza ni soporta escuchar, inferir o confirmar automáticamente pagos fuera de esos productos integrados. Esto incluye confiar en notificaciones visibles en el teléfono, capturas de pantalla, comprobantes presentados por el cliente, lectura de SMS/correos o monitoreo no autorizado de movimientos bancarios o billeteras. Esos medios no constituyen confirmación automática soportada.

Por tanto, un abono directo a una cuenta bancaria, Yape o Plin se registra manualmente, salvo que el restaurante lo procese mediante un producto aprobado e integrado de Culqi, Izipay o Niubiz que envíe una confirmación verificable. En ese caso, la confirmación corresponde a esa operación del proveedor; no habilita la escucha de otros abonos directos a la cuenta o billetera.

La lista de ecosistemas aprobados no implica soporte universal para todos sus productos. Cada producto, modalidad y mecanismo debe ser evaluado y aprobado para Black&White antes de ofrecerse como automático. Mientras no exista esa integración aprobada, la interfaz debe mantener el canal automático pendiente o deshabilitado y permitir únicamente el registro manual.

**Exclusión categórica:** cualquier otro ecosistema de pagos queda fuera del producto. Esto incluye expresamente **Bold, VendeMás y Openpay**, además de los demás proveedores no enumerados arriba. No se planificará ni prometerá soporte para ellos.

### Exclusión de plataformas POS de terceros

Quedan fuera del alcance las aplicaciones o plataformas POS de gestión de restaurantes/comercios que pueden ejecutarse en un terminal, integrarse con él o venderse junto con el servicio de pagos. **SuperPOS, Wally y sus equivalentes dentro de cualquiera de los ecosistemas quedan excluidos**: Black&White no promete integrarse con ellos ni darles soporte. Esta exclusión se refiere al software POS de terceros, no al terminal de pago como dispositivo.

**VendeMás/Bold está excluido.** Niubiz vendió VendeMás a Bold; por tanto, ni VendeMás ni Bold forman parte del ecosistema Niubiz soportado por Black&White.

## Terminología del proyecto

- **Black&White** es el POS especializado del restaurante: organiza pedidos, caja, transacciones, personal y operación. Se le llama POS dedicado/especializado por la profundidad de sus funciones de gestión.
- **Datáfono / terminal de pago / POS AllInOne** es el equipo del proveedor que procesa cobros. Aunque sus funciones de gestión sean más limitadas, también puede llamarse POS porque reúne funciones básicas de punto de venta además del cobro.
- **Pago contactless** significa que el cliente acerca una tarjeta, teléfono o reloj compatible al lector NFC del terminal.
- **Tap to Phone** es el nombre de una modalidad en la que un teléfono NFC del comerciante, con una aplicación de aceptación habilitada, actúa como lector. El cliente también acerca su tarjeta a ese teléfono. No se usará esta expresión como nombre genérico para todo pago contactless.
- **Chip de internet** es una SIM (o conectividad móvil equivalente) que permite al equipo conectarse a la red celular —por ejemplo, 4G— sin depender del Wi-Fi del local. No es el chip EMV de una tarjeta bancaria ni la antena NFC.
- **AllInOne** es el nombre interno de la categoría de terminales dedicados que reúnen pantalla, conectividad y aplicación de cobro. Su lector contactless integrado permite aceptar tarjetas acercadas; pueden ofrecer además lectura de chip, banda, QR, impresión de voucher u otras funciones según el modelo y proveedor.

La tecnología NFC no determina por sí sola qué operación financiera se realiza. El proveedor debe habilitar su aplicación, afiliación y procesamiento. Una etiqueta NFC adhesiva común no reemplaza un lector de pagos ni habilita Tap to Phone.

## Categorías de dispositivos

### 1. Android con NFC nativo

Teléfono Android con antena NFC integrada por el fabricante. Puede operar como lector Tap to Phone **solo** si el proveedor de pagos admite ese modelo, su versión de Android y la aplicación correspondiente. La presencia de NFC no garantiza compatibilidad ni aprobación de pagos por sí misma.

Ejemplos conocidos de modelos usados o antiguos con variantes NFC: Samsung Galaxy S7/S7 Edge, Galaxy A5 (2017), Sony Xperia XZ/XZ1/XZ2 y Xiaomi Redmi Note 8 Pro. Las variantes regionales pueden diferir; comprobar el número de modelo y la presencia de NFC antes de comprar. Esta lista orienta la investigación y no constituye una lista de compatibilidad certificada por Black&White.

### 2. `Phone+NFC no native`

Teléfono que no trae NFC integrado y al que se propone añadir un lector o antena NFC externa. Esta categoría describe una posibilidad de hardware, no una compatibilidad confirmada.

**Condición de soporte:** no prometer que un adaptador, antena o accesorio externo habilita Tap to Phone. Solo se considerará compatible cuando un proveedor de pagos y su aplicación soporten expresamente el accesorio, el teléfono y el método de conexión. Los stickers/etiquetas NFC no son antenas lectoras para cobros.

### 3. AllInOne

Terminal dedicado del proveedor con su propio sistema de cobro y lector. Los ecosistemas objetivo están definidos arriba; los modelos deben validarse individualmente. “Garantizar compatibilidad” significa completar pruebas de aceptación, operación y comunicación con Black&White en los escenarios que el proveedor permita; no significa que Black&White pueda controlar un firmware cerrado ni que la integración automática ya exista.

## Modelos identificados para evaluación

| Modelo | Proveedor | Características publicadas relevantes | Objetivo |
| --- | --- | --- | --- |
| **POS Android P2 Lite SE** | Izipay | Android; cobros contactless, chip o banda; Wi-Fi y SIM; voucher por SMS o correo. Publicado desde S/108, dentro de iziPlus y bajo condiciones de alquiler/uso. | Modelo candidato; compatibilidad de Black&White pendiente de integración y QA. |
| **POS Android P2 SE** | Izipay | Android; cobros contactless, chip o banda; Wi-Fi y SIM; permite imprimir o enviar vouchers. Publicado desde S/148, sujeto a iziPlus y sus condiciones. | Modelo candidato; compatibilidad de Black&White pendiente de integración y QA. |
| **CulqiFull P8** | Culqi / BCP | Terminal Android; acepta tarjetas y billeteras digitales; incluye conectividad móvil y admite Wi-Fi; puede imprimir recibo o enviarlo por SMS. El precio y las condiciones dependen del tipo de RUC, banco y promoción vigente. | Modelo candidato; compatibilidad de Black&White pendiente de integración y QA. |
| **POS Max Plus Android** | VendeMás (adquirido por Bold) | Android; pantalla táctil; Wi-Fi y 4G con SIM suministrada; imprime vouchers. Precio y condiciones sujetos a la tienda y afiliación vigentes. | Referencia histórica; excluido categóricamente junto con VendeMás/Bold. |

Los precios anteriores son referencias publicadas consultadas el **29 de noviembre de 2026**, no precios garantizados. Promociones, afiliación, comisión, mínimos de transacción, alquiler/propiedad y condiciones de abono deben reconfirmarse directamente con cada proveedor antes de comprar o recomendar una oferta.

## Alcance de compatibilidad e integración

El objetivo de producto es que Black&White pueda integrarse con los mecanismos de pago de Izipay, Culqi y Niubiz. Para declarar un producto o modelo compatible hay que validar, como mínimo:

1. **Cobro:** iniciar o ejecutar el cobro con el proveedor y verificar los medios anunciados para el modelo.
2. **Resultado verificable:** obtener del proveedor el resultado real —aprobado, rechazado, cancelado o pendiente— y no inferir aprobación a partir de la pantalla, un sonido o una operación manual.
3. **Vinculación:** asociar el resultado al pedido correcto, con identificador de transacción y protección contra duplicados.
4. **Persistencia y recuperación:** guardar el evento en Black&White y poder reconciliar una respuesta tardía, una desconexión o una consulta posterior al proveedor.
5. **Compatibilidad por canal:** documentar si el mecanismo disponible es API, webhook, SDK, aplicación/protocolo local, exportación o registro manual. No asumir que por ser Android el terminal permite instalar software de Black&White o acceder a su aplicación de pagos.

Una prueba de impresión o una transacción exitosa dentro de la app del proveedor no demuestra que Black&White haya recibido el evento. Mientras no exista una integración autorizada para un modelo, el pago puede registrarse manualmente, pero la interfaz no debe presentarlo como confirmado automáticamente por Black&White.

La matriz de QA debe identificar modelo exacto, versión de hardware/firmware disponible, proveedor, conectividad usada (Wi-Fi o SIM), medio probado, mecanismo de integración y resultado. No se extenderá una prueba de un modelo a todos los equipos de una marca sin evidencia.

## Fuentes de referencia

- [Izipay P2 Lite SE](https://www.izipay.pe/POS-Android-P2-Lite-SE/)
- [Izipay P2 SE](https://webdesa.izipay.pe/POS-Android-P2-SE/)
- [CulqiFull: definición y capacidades](https://ayuda.culqi.com/portal/es/kb/articles/que-es-culqifull)
- [CulqiFull: proceso de cobro](https://ayuda.culqi.com/portal/es/kb/articles/c%C3%B3mo-realizo-una-venta-en-culqifull)
- [CulqiFull: conectividad Wi-Fi y chip](https://ayuda.culqi.com/portal/es/kb/articles/para-utilizar-el-equipo-debo-estar-conectado-a-una-red-wifi)
- [VendeMás POS Max Plus (referencia del producto)](https://recursos.vendemas.com.pe/producto/pos-max-plus-android/)
- [Niubiz vendió VendeMás a Bold](https://forbes.pe/negocios/2025-09-26/niubiz-vendio-su-facilitador-de-pagos-vendemas-a-la-fintech-colombiana-bold/)
- [Bold Perú](https://bold.co/es-pe/tarifas)
- [Visa: definición de Tap to Phone](https://usa.visa.com/dam/VCOM/download/about-visa/visa-rules-public.pdf?previousPage=other+articles&source=IMTIEK)
- [Izipay: aplicación de cobro desde celular Android NFC](https://www.izipay.pe/app-izipay/)
- [Samsung: modelos Galaxy con NFC](https://www.samsung.com/uk/support/mobile-devices/what-is-nfc-and-how-do-i-use-it/)
- [Sony: modelos Xperia con NFC](https://www.sony.com/electronics/support/articles/SX691301)
- [Xiaomi Redmi Note 8 Pro: especificaciones NFC](https://www.mi.com/es/redmi-note-8-pro/specs/)

## Relación con Configuración y pagos

La arquitectura funcional de medios de pago —métodos manuales, cuentas bancarias y estados del movimiento— se mantiene en [Configuración 001](Configuraci%C3%B3n/spec_001.md) y [Flujo de pedidos 001](Flujo%20de%20pedidos/spec_001.md). Este documento fija categorías y el alcance de hardware objetivo; no habilita por sí mismo cobros automáticos ni cambia las políticas de pago actuales.

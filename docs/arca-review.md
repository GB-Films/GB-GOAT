# Verificación diferida de facturas con ARCA

El circuito queda apagado por defecto. El lector interno y el cálculo de precios conservan sus controles. La respuesta fiscal sólo afecta el indicador y las advertencias. Nunca cambia pagos, importes, autorizaciones de terceros ni estados de deuda.

## Circuito

- La revisión de Áreas y Presu Ppal prepara una tarea por adjunto o factura compartida de una fila. El proveedor del gasto puede ser diferente del emisor. Se lee el original vinculado al gasto, inclusive en el portal y en registros financieros compartidos activos. No se acepta un CUIT ni una URL enviados por quien abre Pagos.
- El proceso programado toma hasta ocho adjuntos cada cinco minutos. Recupera el PDF por generación después de comprobar la ruta. Los archivos compartidos requieren la aplicación activa correspondiente. Una desvinculación o un cambio en la referencia invalida el resultado anterior. No hay barrido del histórico.
- Para PDFs originales en pesos se lee la fecha de emisión, el CAE o CAEA, tipo, punto, número, emisor y receptor. Se envía a WSCDC el importe total del comprobante con IVA. [Constancia de inscripción](https://www.arca.gob.ar/ws/WSCI/manual_ws_sr_ws_constancia_inscripcion_v3.8.pdf) se consulta por CUIT real y [WSCDC](https://www.arca.gob.ar/ws/WSCDCV1/WSCDC_manual_desarrollador_v.2.pdf) por comprobante. No se sube el PDF a ARCA.
- Sólo se informa inscripción activa con identidad coincidente, clave CUIT activa e impuesto pertinente activo (20, 30 o 32) sin ambigüedad. No se acredita cumplimiento general ni se determina el tratamiento impositivo. Ausencia de impuestos, sólo empleador o datos contradictorios requieren revisar. Un comprobante se marca constatado únicamente con respuesta A correlacionada campo por campo sin errores ni observaciones. Un rechazo funcional se distingue de un fallo técnico.
- No hay OCR. PDF ilegible, receptor ajeno, identidad ambigua o datos indispensables ausentes no pueden dar confirmación completa. Sin fecha o código utilizable se informa el faltante. Un control fiscal satisfactorio no elimina advertencias internas.
- La cola privada arcaReviewJobs conserva referencias y huellas, con reserva de tres minutos. Al finalizar quedan huella y hora. arcaReviewCache sólo contiene claves opacas, estado y tiempos. No se persisten XML, tickets, códigos de autorización ni respuestas completas. La fila expone estados y fechas en invoicePdfChecks con las restricciones existentes. No se cambian las reglas.
- Para nuevas cargas se reutilizan resultados del emisor hasta 24 horas y del comprobante hasta siete días. Al preparar un pago, la consulta se vuelve a encolar si supera 15 minutos. La web llama a manageProviderFinance con hasta diez filas por solicitud. Cada fila exige identidad verificada y alcance de edición. El aviso es informativo y el registro se mantiene independiente. Se cubren el modal de proyecto, transferencias desde la ficha y aplicaciones de pago directo de efectivo agrupado. No se aplica a devoluciones, reintegros o vías externas a esos formularios.
- Ante error transitorio se reintenta luego de 2, 5, 15, 60, 240 y 480 minutos, sujeto a la frecuencia y capacidad del lote. Al agotarlos se conserva el aviso. La próxima preconsulta vencida puede volver a encolar. Una operación simultánea reutiliza la reserva. El estado corresponde al momento indicado, no es una garantía hasta la fecha del pago.

## Interpretación del control

Cada factura conserva por separado el resultado del padrón, el de WSCDC y, cuando hay respuesta, las fechas de esas consultas. La clasificación se calcula por vínculo con la fila. La caché compartida sólo reutiliza el resultado del servicio, nunca la relación con un prestador. El aviso más urgente se muestra primero.

| Clasificación | Criterio |
| --- | --- |
| Pendiente | Consulta en cola o error transitorio con reintentos disponibles. |
| Controles ARCA correctos | Emisor identificado como prestador, inscripción pertinente activa, comprobante constatado y sin discrepancia del registro. |
| Observado | Datos incompletos o discordantes, identificación incierta, inscripción pertinente sin confirmar, observación del comprobante o reintentos agotados. |
| Revisión especial de tercero | Emisor diferente del prestador o autorización de tercero asociada, aun si ambos servicios responden favorablemente. El permiso de cobro por sí solo no aclara el vínculo contractual. |
| Rechazado | Sólo una respuesta R de WSCDC que reproduce inequívocamente el comprobante y no presenta error técnico. Prevalece sobre otras advertencias. |

El padrón refleja la consulta actual. No se reconstruye la situación a la fecha de emisión. El control no decide la deducibilidad, las retenciones o el crédito fiscal de IVA. Las aplicaciones parciales conservan sus saldos. Un pago ya registrado permanece registrado. La revisión previa no bloquea el guardado ni crea movimientos.

La prueba de emulador incluye cuatro PDF C ficticios con dos folios del mismo tercero, una caída temporal del padrón, duplicación de eventos de entrada, tres pagos ya aplicados y un saldo parcial independiente. Los datos y las respuestas simuladas no acreditan el resultado fiscal de ningún proveedor real.

## Activación y aislamiento

1. Verificar certificado y delegaciones de la entidad para ws_sr_constancia_inscripcion y wscdc. Confirmar los códigos admitidos y las respuestas de ambos servicios con el responsable fiscal. Verificar TLS y endpoints desde el entorno destino. Los hosts están fijos, sin redirecciones ni degradación TLS. El transporte real apunta a producción. Las pruebas automatizadas inyectan un transporte simulado.
2. Con autorización independiente, preparar en el gestor de secretos el certificado PEM y su clave privada RSA de al menos 2048 bits bajo GOAT_ARCA_WSAA_CERT_PEM y GOAT_ARCA_WSAA_KEY_PEM. Nunca incluir sus valores en archivos del repositorio. Sólo verifyArcaFiscal declara estas referencias. Usa una identidad dedicada sin permisos de datos. La función privada acepta únicamente la identidad de ejecución de GOAT mediante IAM. reviewArcaBatch procesa la cola y los PDF con la identidad existente y solicita la consulta mediante un token de identidad para la URL fija. Sólo envía el CUIT o los campos fiscales del comprobante.
3. Para el despliegue coordinado, GOAT_ARCA_ENABLED=true debe estar disponible al descubrir las funciones y en la ejecución de verifyArcaFiscal, reviewArcaBatch, reviewAreaExpenseInvoice, reviewBudgetItemInvoice y manageProviderFinance. Habilitar la interfaz con VITE_GOAT_ARCA_ENABLED=true al compilar una vez comprobado el backend. Confirmar Scheduler, permisos mínimos y previsión de carga antes de activar. En caso de pausa, detener el planificador y desactivar la configuración web y de las funciones. Una cola pendiente no equivale a validación.
4. [WSAA](https://www.arca.gob.ar/ws/WSAA/Especificacion_Tecnica_WSAA_1.2.2.pdf) usa loginCms con solicitud técnica firmada en memoria y ticket por servicio. Al reiniciar se pierde el ticket en memoria. Si WSAA rechaza reemitirlo porque continúa vigente, el lote reintenta sin reutilizar archivos ni credenciales externas. Puede ser necesario esperar el vencimiento del ticket previo. No se mantiene una instancia caliente ni se guarda el ticket entre procesos.

## Pruebas sin producción

Ejecutar `node --test functions/arca.test.js`, `npm test`, `npm run lint` y `npm run build`. Para probar cola y permisos usar `firebase emulators:exec --config firebase.portal-test.json --only firestore,storage --project demo-goat-invoice-reader "node tests/expenseInvoicePdf.emulator.mjs"`. La prueba usa certificados efímeros y comprobantes ficticios.

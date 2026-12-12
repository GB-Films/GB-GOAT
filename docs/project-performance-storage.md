# GOAT · Rendimiento y conservación de adjuntos

## Lectura

- El panel de Administración pide por lote el gasto, presupuesto asignado y deuda. El servidor vuelve a comprobar el acceso a cada proyecto antes de usar resultados en memoria. Cada instancia guarda hasta 256 resúmenes por un máximo de 60 segundos. Actualizar fuerza el recálculo. Un resultado ausente se muestra como no disponible.
- Al calcular por primera vez, el servidor sigue leyendo las filas necesarias de Firestore. La mejora reduce la información enviada al navegador. Los colaboradores mantienen las consultas limitadas a su alcance.
- En el detalle se carga un formato de presupuesto por vez. El catálogo completo se solicita cuando hace falta para trabajar, buscar o exportar. Los documentos manuales se consultan al abrir Documentos.
- La vista de colaboradores y la caja personal se actualizan al recibir avisos de cambios, volver a la pestaña o recuperar el foco. Se agrupan avisos durante 220 ms y se verifica el estado cada dos minutos con la pestaña visible. La membresía tiene su propio aviso inmediato. Los accesos se verifican en el servidor.
- Cada cambio observado agrega una lectura de cabecera y una escritura de señal. La señal solo contiene una fecha. Las reglas de prueba permiten obtenerla con correo verificado y acceso vigente al proyecto. Prohíben listar señales y escribirlas desde el navegador.

## Adjuntos

El navegador separa el adjunto de la fila dentro de una transacción. Los comprobantes de pago reemplazados o retirados quedan identificados en la auditoría. El flujo de eliminación de un gasto común impago conserva el área, la subcategoría, el importe, el identificador del proveedor, las cantidades de adjuntos, la huella y los datos de la operación. Los casos protegidos conservan su respaldo.

El evento de Firebase solo considera facturas y otros comprobantes nuevos de una sola fila con marca de origen y generación exacta. Excluye pagos, historial protegido, documentos compartidos, portal, firmas y autorizaciones. Revisa las referencias del proyecto, los registros financieros y el índice de facturas aplicadas. Si el proyecto desapareció o hay dudas de titularidad, versión o recuperación, conserva el archivo.

Se requiere permiso de lectura de la política del bucket y al menos siete días de borrado recuperable. La eliminación se condiciona a la generación y metageneración leídas. El registro técnico usa una huella de la ruta. Firestore y Storage operan por separado. Se debe verificar la papelera si aparece una referencia externa o concurrente que la aplicación no conoce. Los adjuntos antiguos y las subidas que nunca llegaron a vincularse quedan fuera de la limpieza automática.

## Comprobaciones de publicación

La web usa la misma validación que las revisiones de código. El trabajo de publicación depende de su resultado. Incluye el caso de edición en proyectos importados, Caja, permisos por área, facturas, documentos de proveedores y firmas. La integración usa la revisión de GB Sign fijada en `.github/workflows/provider-portal.yml`. Para reproducirla en local, definir `GB_SIGN_TEST_ROOT` con la carpeta de esa revisión y sus dependencias instaladas.

- `npm run test:backend-emulated` ejecuta las pruebas de Functions en un proyecto demo y falla si alguna queda omitida. El ensayo de rendimiento compara la primera consulta, la consulta con caché, la revocación del acceso, una edición, la actualización manual y el vencimiento de la caché. Los recuentos son lecturas observadas por el SDK en el emulador, no una estimación de facturación.
- `npm run test:portal-rules` comprueba las operaciones permitidas y los rechazos con datos ficticios. Las pruebas del portal generan y verifican documentos en los emuladores.
- En Caja, una solicitud con identidad estable admite un reintento adicional ante determinados conflictos de Firestore. Relee permisos y estado dentro de otra transacción. La decisión de saldo, autorización o confirmación previa es definitiva.

## Orden de publicación

1. Confirmar la revisión aprobada y el resultado de las pruebas. Verificar configuración y acceso de los servicios actuales. Mantener `GOAT_EXPENSE_CLEANUP=false` en la primera publicación.
2. Publicar las reglas de Firestore y las funciones `manageProviderFinance`, `projectViewChanged`, `projectHeaderChanged` y `createCashSubdelivery`. Verificar las revisiones activas, los permisos de invocación y los avisos antes de integrar la web a main. No ampliar permisos automáticamente ante un rechazo.
3. Verificar la versión web desplegada y las lecturas con caché vacía y tras una actualización. La rama no requiere una migración ni un barrido histórico.

## Recuperación de archivos

La limpieza queda desactivada por defecto. Las señales de actualización siguen funcionando con la limpieza desactivada.

Antes de habilitarla, ejecutar `node scripts/verifyAttachmentRecovery.cjs` con `GOAT_TEST_BUCKET` apuntando a un bucket de pruebas aislado cuyo nombre empiece con `gb-goat-test-` o `gb-goat-sandbox-`. Se requiere la identidad de ejecución prevista, sin versionado y con borrado recuperable de al menos siete días. El ensayo crea un objeto aleatorio propio de 64 bytes, prueba la eliminación condicional, repite el evento, restaura la generación, compara el contenido y elimina la copia de prueba. El ensayo local en memoria valida la lógica. La prueba en el servicio real verifica también los permisos y la política efectiva.

Sólo después de comprobar la restauración y el acceso del servicio al almacenamiento de destino, activar `GOAT_EXPENSE_CLEANUP=true` en `projectViewChanged` y verificar su revisión. Para detener la limpieza volver a publicar esa función con el valor false. La señal de cambios permanece activa.

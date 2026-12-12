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

## Antes de publicar

1. Validar las reglas y los eventos en un entorno aislado con un bucket de prueba y borrado recuperable. Verificar permisos efectivos de lectura de la política, eliminación condicional, reintento y restauración.
2. Publicar primero las reglas de Firestore, `manageProviderFinance`, `projectViewChanged` y `projectHeaderChanged`. Comprobar los avisos y los permisos antes de habilitar la web. La rama no incluye una migración ni un barrido de archivos históricos.
3. Comparar la carga inicial y las lecturas con el proyecto abierto, incluyendo edición concurrente y tiempos con caché vacía. Para detener la limpieza se puede desactivar el evento de subcolecciones. La vista mantiene la verificación periódica.

# Corrección de caja de un pago

Un administrador puede editar un pago de la empresa y elegir su caja asignada,
Caja General o «Sin caja · pagado por otro medio». La caja asignada aparece primero
en el selector, tanto al cargar como al editar. Abrir la edición conserva el origen
actual hasta elegir otro; también permite conservar una caja de otro responsable.

Cambiar de caja actualiza el movimiento existente. Agregar caja crea un movimiento
vinculado al mismo pago. Quitarla elimina sólo el movimiento de efectivo y conserva
importe, comprobante, autor e identidad del pago. Pago, movimiento y auditoría se
guardan en una transacción. Los pagos de terceros mantienen su flujo de reintegros.

La validación de saldo de la caja asignada considera el importe del pago original
cuando éste se corrige en la misma caja. Una corrección concurrente de caja, responsable
o medio de pago invalida el formulario abierto para evitar sobreescribirla.

Las reglas del flujo administrativo exigen auditoría nueva y coherencia entre el
pago y el movimiento posterior. El cambio de origen requiere el alta, la actualización
o la eliminación del movimiento correspondiente.

Un colaborador con permiso de edición sobre el gasto de Áreas puede elegir «Mi caja
del proyecto» o «Sin caja» al editar un pago propio. El servidor verifica autoría,
permisos, versión y saldo disponible. Agregar o quitar la caja ajusta un único
egreso, conserva el ID del pago y su comprobante, y registra el cambio en auditoría.
Los recibos vigentes o firmados requieren revisión para cambiar los datos del recibo
o quitar la caja. Los pagos compartidos y de terceros conservan su circuito.

## Verificación y publicación

- `npm test`, `npm run lint` y `npm run build`.
- `npm run test:rules`: transiciones sin caja → asignada → general → sin caja →
  asignada, en Presu Ppal y Áreas; rechazos de correcciones incompletas y de colaboradores.
- `npm run test:provider-finance` cubre la asignación y el retiro de caja desde Áreas con datos ficticios,
  incluidos los rechazos, los reintentos y el uso concurrente del saldo.

Para habilitar las correcciones de colaboradores, publicar primero
`manageProviderFinance` y después la interfaz. Se usan las reglas actuales de
Firestore y Storage.

## Anulación de un pago propio

Desde el historial de pagos de una fila de Áreas, un colaborador con permiso de
edición puede corregir o anular los pagos que cargó, aunque otra persona haya creado
la fila. Esto incluye pagos sin caja, con su caja personal del proyecto y adelantos
pendientes de reintegro. El servidor valida la autoría del pago, la versión vigente
y el vínculo con la caja. Un adelanto con reintegros ya registrados puede corregirse
sin reducir el importe por debajo de lo reintegrado. La anulación requiere revisar
primero esos reintegros. Los pagos compartidos y los recibos vigentes o firmados
conservan sus controles.

La anulación retira el pago del saldo activo en una transacción. Si había un
egreso de caja personal vinculado, también lo revierte. El comprobante y los datos
anteriores quedan en la auditoría. Si la fila queda sin
pagos ni movimientos vinculados, Administración puede retirarla con la baja
auditada existente. El comprobante adjunto es opcional en los tres tipos de pago.
Las pruebas de alcance de proyecto verifican su carga, reemplazo por el autor y
conservación del archivo en la auditoría al anular. `npm run test:provider-finance`
cubre los controles de reintegro, caja y recibos firmados.

Publicar primero `manageProviderFinance` y después la interfaz para habilitar
«Eliminar mi pago».

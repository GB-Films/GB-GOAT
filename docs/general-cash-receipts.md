# Efectivo sin proyecto

## Operación

En Proveedores, abrir **Caja General · Efectivo sin proyecto**. El libro muestra egresos por fecha de entrega y moneda. Sólo pueden operarlo las cuentas Google verificadas de Caja General con acceso de equipo vigente y rol global de administrador.

1. Verificar que hubo entrega física fuera de proyectos. Consultar el mes correspondiente y la referencia en tesorería. Los pagos de proyecto, adelantos de caja operativa y transferencias conservan sus circuitos.
2. Seleccionar la ficha personal. Para un fijo mensual indicar el período devengado, aunque se pague en otro mes. Para un socio se puede identificar un pago de deuda. El acuerdo mensual no genera un gasto ni una entrega por sí solo.
3. Indicar concepto, fecha efectiva, importe en ARS o USD y referencia única de la salida. En USD incluir la cotización para el equivalente en pesos. Si la salida ya está registrada en CT usar su código. La carga en GOAT no escribe en CT ni detecta equivalencias entre códigos distintos.
4. Confirmar. Si la respuesta se pierde, actualizar el historial y reusar la misma referencia y los mismos datos. No inventar un segundo código. La clave se normaliza quitando espacios exteriores y convirtiendo a mayúsculas.
5. Si falta el vínculo, la persona ingresa a **Mi proveedor** con la cuenta Google personal registrada. Tras activarse el vínculo, Administración elige **Solicitar firma** en la entrega ya registrada. Si falló la preparación, elegir **Reintentar solicitud**. Estas opciones recuperan la misma entrega.
6. En **Mi proveedor → Documentos → Recibos** la persona revisa el PDF, informa diferencias si corresponde o firma mediante GB Sign. Los archivos y el certificado quedan disponibles tras confirmar la firma en GOAT. Una diferencia no revierte el movimiento.

## Integridad y alcance

- La lista privada en el servidor vincula cuatro fichas concretas con el hash del UID verificado. Los cambios de cuenta requieren revisión. Un nombre o un correo coincidente por sí solo no habilita un destinatario. Una candidatura única, vigente y verificada permite registrar la entrega a la espera de la primera entrada del titular. Sólo el circuito existente del portal puede activar la membresía.
- La transacción crea un registro en `generalCashMovements`, un recibo en `providerCashReceipts` y evidencia en `generalCashAudit`. El movimiento se identifica por el hash de la referencia. Se conserva el contenido preparado para reintentar el mismo PDF. Sólo la confirmación del firmante registra la prueba de firma. No se crea proyecto, partida, saldo de proyecto, deuda ni servicio. El libro no calcula el saldo global de tesorería.
- El historial se consulta por mes de entrega, hasta 500 salidas con rechazo explícito si excede ese límite. Para otro desembolso real se necesita otra referencia. Sin edición ni anulación de egresos en esta versión.
- Acceso por los callables existentes `providerPortal` y `manageProviderPortal`. Las colecciones privadas no conceden acceso directo al cliente. No requiere cambios en reglas, índices compuestos, IAM ni despliegue de GB Sign. Si se autoriza, publicar primero el portal, después el administrador y al final la web.
- Reproducir con Node 22, Java 21, `GB_SIGN_TEST_ROOT` apuntando al checkout de GB Sign y `npm run test:portal`. Con `GOAT_PORTAL_TEST_SUITE=general-cash` se ejecutan sólo los casos nuevos. Usar exclusivamente emuladores.

# Consultas de Administración

`administrationRead` es una función HTTP privada. Tiene cuatro consultas GET, por ID de proyecto. Devuelve JSON con `schemaVersion: 1`. Cada operación exige una concesión explícita para el proyecto. Las consultas de proveedores y autorizaciones exigen además una fila, verifican su área y consultan al proveedor vinculado en el momento de la lectura.

| Consulta | Parámetros adicionales a `projectId` | Resultado |
| --- | --- | --- |
| `project` | Ninguno | ID, nombre, código y estado |
| `provider` | `collection`, `itemId` | ID, nombre, tipo y estado de alta |
| `authorizations` | `collection`, `itemId` | ID, estado y vigencia operativa por gasto. Incluye el estado pendiente como tal |
| `contracts` | Ninguno | IDs y estados de contratos GOAT y de GB Sign con manifiesto de origen comprobado. Los documentos de GB Sign sin vínculo comprobado quedan fuera |

`collection` admite `budgetItems` y `areaExpenses`. La función no devuelve datos bancarios, contenido de declaraciones, recuadros, archivos ni enlaces. Las colecciones de resultados tienen un tope de 100 candidatos por consulta; al superarlo se informa el límite y se evita devolver un historial parcial como si fuera completo. Cada intento que llega al handler registra sujeto, tipo, proyecto y código de resultado en Cloud Logging. No se registran tokens ni los datos de respuesta.

## Aprovisionamiento

1. Elegir una identidad administrada para ejecutar el flujo de Administración, o un proveedor OIDC de la organización que pueda emitir una identidad distinta y verificable para cada equipo o carga. Para federación, restringir el proveedor y el vínculo `roles/iam.workloadIdentityUser` al sujeto concreto del llamante, sobre su propia cuenta de servicio. La cuenta del llamante sólo recibe `roles/run.invoker` en esta función, sin acceso directo a Firestore, Firebase Auth ni Storage. Revisar y probar ambos equipos por separado si se elige ejecución local. El cliente no usa Firebase CLI ni una sesión personal.
2. Aprovisionar una identidad de ejecución distinta para el backend. Limitarla a `datastore.entities.get` y `datastore.entities.list` en las bases necesarias de GOAT y GB Sign, con la restricción a esas bases donde IAM lo permita. El filtro por colección, proyecto y área lo aplica el servicio. No se necesitan permisos de escritura, gestión de Auth ni acceso a archivos.
3. Mantener privada la función. Definir `GOAT_ADMIN_READ_RUNTIME`, `GOAT_ADMIN_READ_AUDIENCE` (origen exacto de Cloud Run, sin barra final) y `GOAT_ADMIN_READ_GRANTS`. Las concesiones se indexan por el `sub` numérico de la cuenta de servicio, no por datos declarados en la consulta. Por ejemplo, con un sujeto y proyecto ficticios:

```json
{"112233445566778899000":{"proyecto-ficticio":{"areas":["Arte"],"kinds":["project","provider","authorizations","contracts"]}}}
```

Usar `fullProject: true` sólo cuando la aprobación abarque el proyecto completo. Los valores predeterminados no autorizan consultas. Configurar primero el origen y el invocador, y comprobar que se deniegue una solicitud sin identidad, con otro sujeto o fuera de los proyectos autorizados. No añadir `allUsers` ni `allAuthenticatedUsers`.

## Cliente para el circuito

Con las dependencias de `functions` instaladas:

```text
node scripts/read-goat-administration.cjs project proyecto-ficticio
node scripts/read-goat-administration.cjs authorizations proyecto-ficticio areaExpenses fila-ficticia
```

`GOAT_ADMIN_READ_URL` lleva el origen privado. En una ejecución administrada el cliente obtiene la identidad del entorno de Google Cloud. Para ejecución federada usa `GOAT_ADMIN_READ_FEDERATION_CONFIG`, que apunta a una configuración `external_account` aprobada, y `GOAT_ADMIN_READ_CALLER`, la cuenta de servicio concreta que genera el token. No se admiten archivos de clave ni perfiles de usuario. La plataforma y la aplicación verifican el token de Google para el mismo origen. Si no hay una identidad aprovisionada, el comando termina antes de consultar GOAT. El modo administrado requiere un entorno con servicio de metadatos.

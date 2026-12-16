# Sistema de Compras — MDF Obras Civiles y Falube

El circuito de compras de las obras: el jefe de obra pide materiales (nota de
pedido) y se la manda a Compras; Compras la divide en subnotas, les pide
cotización a los proveedores por WhatsApp (la IA lee lo que contestan), compara,
pide mejoras y adjudica.

Hasta noviembre de 2026 vivía dentro del Sistema de Costos
(`copidiaz17/sistema-costos`). José pidió separarlo del todo (29/11/2026):
**otro sistema**, con su base, su servidor, su página, sus usuarios y sus obras.
Las contadoras y los socios trabajan en Costos;
jefe de obra y compras, acá. **Nadie cruza**: un socio que quiera mirar Compras
necesita una cuenta de Compras.

## Cómo está armado

- `compras-backend/`: Node + Express 5, Sequelize 6, MySQL. `server.js` crea las
  tablas al arrancar (`sequelize.sync`) y aplica migraciones (`migrations/`).
  Si encuentra la página compilada (`compras-frontend/dist`), la sirve: en
  Render es **un solo servicio** por empresa.
- `compras-frontend/`: Vue 3 **Options API** + Vite.
- Base: MySQL local (XAMPP) para desarrollo (`comprasmdf`); en producción una
  base propia (`compras_mdf`) en el mismo MySQL de Aiven que Costos.
- Deploy: Render, cuenta de las galas (la de Costos llegó al tope de 25
  servicios), desde `master` de este repositorio (público: esa cuenta no tiene
  GitHub conectado). **No se despliega solo al subir código**: sin GitHub
  conectado Render no se entera del push. Hay que desplegar a mano cada uno
  (panel de Render → *Manual Deploy* → *Deploy latest commit*, o la API con
  `POST /v1/services/{id}/deploys`). En producción desde el 30/11/2026:
  `compras-mdf.onrender.com` y `compras-falube.onrender.com`. `render.yaml` y el
  paso a paso en `docs/compras-aparte.md`.

## Roles

`admin` (da de alta usuarios y puede todo), `jefe_obra` (crea notas y obras, y
se las manda a Compras), `compras` (autoriza o devuelve las notas, proveedores,
pedidos, cuadros, adjudicación). `control_gestion` queda como rol pero **ya no
interviene** desde el circuito nuevo (02/12/2026): puede mirar notas y cuadros.
Los de Costos (operador, consulta) no existen acá.

## Con Costos no se comparte nada

Son sistemas **totalmente distintos** (José, 30/11/2026): Compras tiene sus
propias obras (`routes/obras.js`) y sus propios proveedores; no se pasan datos
entre los dos, ni entre MDF y Falube. Al separarlos se copiaron una sola vez los
proveedores que había en Costos (`scripts/traer-de-costos.mjs`). Compras no
ve plata.

En Costos, el lado de la separación es `costos-backend/utils/sistemaCompras.js`
(`COMPRAS_SEPARADO=true` deja afuera a los de compras, les dice a dónde ir con
`COMPRAS_URL` y apaga allá el circuito).

## El circuito (nuevo desde el 02/12/2026, aprobado por José)

Sin Control de Gestión: la nota va del jefe de obra directo a Compras.

```
borrador ──(jefe: "Enviar a Compras")──▶ enviada ──(Compras: "Autorizar y enviar")──▶ en_cotizacion ──(todas las subnotas adjudicadas)──▶ cerrada
                                            │
                                            └─(Compras: "Devolver al jefe", con motivo)──▶ rechazada ──(el jefe corrige y la vuelve a mandar)──▶ enviada
```

- **Subnotas** (`models/Subnota.js`, `utils/subnotas.js`). Al pasar a `enviada`
  la nota se divide en una subnota por rubro (en el orden en que el jefe cargó
  los renglones). Cada renglón queda con `subnota_id`. Código de cada una:
  `<número de nota>-<n>` (`NP-2026-0012-2`); va en el PDF y en el WhatsApp y se
  guarda (no se recalcula), así el que salió impreso sigue sirviendo. Si la nota
  vuelve al jefe, las subnotas se deshacen y se arman de nuevo al reenviarla.
- **Proveedores por subnota**: de entrada **5** (`PROVEEDORES_POR_SUBNOTA`;
  antes 3, José 15/12/2026). Cada uno es una **cotización `por_enviar`**: una
  por subnota y proveedor (índice único `cotizaciones_subnota_proveedor_unico`).
  - Primero van los **por defecto del rubro**, en su orden
    (`proveedores_rubros.por_defecto` y `orden`, migración 2026121501). Van todos,
    aunque sean más de 5.
  - Si son menos de 5, se completa con los demás activos del rubro: primero los
    que tienen teléfono, después los que más subnotas ganaron, y por nombre
    (`proveedoresPorDefecto` en `utils/subnotas.js`).
  - Los elige Compras en **Rubros → Proveedores por defecto**
    (`GET /rubros/:id/proveedores`, `PUT /rubros/:id/por-defecto`, roles `admin` y
    `compras`). Compras ve Rubros desde entonces; crear, renombrar o dar de baja
    un rubro sigue siendo del administrador.
  - Uno de otro rubro elegido como por defecto queda sumado a ese rubro.
  - Editar un proveedor no le saca la marca: `PUT /proveedores/:id` solo saca los
    rubros que ya no están y suma los nuevos.
- **Varios teléfonos por proveedor** (José, 15/12/2026; `proveedor_contactos`,
  `models/ProveedorContacto.js`, `utils/contactosProveedor.js`, migración 2026121502):
  - Cada teléfono tiene un nombre (Gimena, Logística) y uno es el **principal**.
  - **El pedido sale al principal.** `proveedores.telefono` guarda su número, y lo
    siguen usando el envío, el link para mandar a mano y el orden de los propuestos.
  - **La respuesta se reconoce de cualquiera** (`proveedorPorTelefono` en
    `utils/respuestas.js`). Se compara el número de WhatsApp normalizado
    (`claveTelefono`): con los últimos 10 dígitos a secas, "0385 15 688-6705" no
    coincidía con 5493856886705.
  - Un mismo WhatsApp no puede ser de dos proveedores activos (409).
  - La API acepta `contactos: [{ nombre, telefono, principal }]`. El `telefono`
    suelto sigue andando:
    - si ya es uno de los teléfonos del proveedor, ese pasa a ser el principal;
    - si no, el principal cambia de número y los demás quedan.
  - La migración pasó el teléfono que tenía cada proveedor a su contacto principal.
- **Vista previa de Compras** (nota `enviada`, `VistaPreviaSubnotas.vue`): mover
  un renglón, crear, renombrar o borrar (vacía) una subnota, agregar cualquier
  proveedor activo o sacar uno (sin tope: pueden quedar más o menos de 5),
  devolverle la nota al jefe con motivo. Todo antes de autorizar: recién ahí
  salen los pedidos.
- **Autorizar** (`PUT /notas-pedido/:id/autorizar`, roles `compras` y `admin`):
  cada subnota con renglones y al menos un proveedor; la nota pasa a
  `en_cotizacion`, las cotizaciones a `pendiente` y sale un pedido por subnota ×
  proveedor con el PDF de esa subnota (`utils/pedidoCotizacion.js`). Uno que
  falla no corta los demás; la respuesta dice a quién salió, cuál queda para
  mandar a mano y cuál falló y por qué. `POST /notas-pedido/:id/reenviar-pedido`
  reenvía a uno (`cotizacion_id`) o a todos los que no contestaron. Con la nota
  en cotización se puede sumar un proveedor a una subnota (se le manda en el
  momento, o no: `enviar: false`).
- **Estados de la cotización**: `por_enviar` → `pendiente` → `recibida` →
  (`recotizando` → `recibida`) → `adjudicada`. Y el del envío (`envio_estado`):
  `enviado` (con `envio_mensaje_id` de Meta), `fallo` (+ `envio_motivo`),
  `para_mandar_a_mano` (el WhatsApp no está configurado) o `a_mano` (Compras
  avisó que lo mandó).
- **Mandar a mano**: la pantalla ofrece el link `https://wa.me/<549...>?text=...`
  con el texto ya armado (con la lista de materiales y el código), el botón para
  bajar el PDF (`GET /cotizaciones/:id/pdf`) y "Ya lo mandé"
  (`PUT /cotizaciones/:id/enviado-a-mano`).
- **Respuestas** (`utils/respuestas.js`): el proveedor se reconoce por los
  últimos 10 dígitos del teléfono. Sus cotizaciones abiertas (`pendiente` o
  `recotizando`; si no tiene, las `recibida`) de notas en cotización: si es una,
  va ahí; si son varias, se busca el código en el texto y si no, en el documento
  (la IA dice si lo vio); sin código, se lee contra los renglones de todas y cada
  precio va a la cotización de la subnota de su renglón (las condiciones comunes
  van a todas las que tocó; el total final no, porque no se sabe de qué parte
  es). Un "hola" suelto no se manda a leer: queda como observación. Lo que llega
  en el mismo minuto se lee junto (`WHATSAPP_ESPERA_MS`).
- **Subir el presupuesto** si llegó por otro lado (`POST /cotizaciones/:id/importar-archivo`):
  se lee con la IA igual que el WhatsApp y se guarda en la cotización. Antes se
  podían agregar a la nota artículos del presupuesto que no estaban pedidos:
  con las subnotas ya no (quedan anotados en las observaciones).
- **Cargar o corregir a mano** (`PUT /cotizaciones/:id`, `EditorCotizacion.vue`):
  precios y condiciones de cualquier cotización (lo de la IA es una propuesta).
  `importes_con_iva` dice si lo que se escribe lleva IVA; el servidor lo guarda
  siempre igual: precios de renglón **sin IVA** (como siempre) e importes
  (total de lista, descuento, total final, flete) **con IVA**.
- **Cuadros** (`utils/cuadros.js`, `GET /cotizaciones/nota/:id/cuadros`): uno por
  subnota (renglones × proveedores, mejor precio por renglón y, por proveedor,
  total de lista, descuento, total final, pago, entrega, flete, validez, IVA,
  observaciones, modelo y confianza de la lectura) y el resumen de la nota.
  **Gana el menor "para comparar", todo con IVA**: el total final si lo dio;
  si no, la suma de los renglones menos el descuento; más el flete si lo cobra
  aparte. Entre los que cotizaron todo (todos los renglones, o un total final sin
  precios por renglón); una cotización incompleta se marca y no gana por barata.
- **Recotización** (`POST /cotizaciones/:id/pedir-mejora`, `PedirMejora.vue`):
  texto editable ya armado, con el mejor total de los otros **sin nombrarlos**.
  Lo que había contestado queda en `historial` (precios, total final,
  condiciones, fecha y el texto que se le mandó), `ronda` + 1, `recotizando`;
  la respuesta se lee igual y el cuadro dice "Ronda 2: bajó de $X a $Y".
- **Adjudicación por subnota** (`PUT /cotizaciones/:id/adjudicar`): queda en la
  subnota (`adjudicada_cotizacion_id`); adjudicar otra vez la cambia. Con todas
  adjudicadas, la nota pasa a `cerrada`. Reemplaza a la de por rubro del 30/11
  (la tabla `adjudicaciones`, vacía, la borra la migración 2026120201).
- **Pantallas**: la bandeja de Compras (`CuadrosComparativosView.vue`: para
  autorizar, en cotización, cerradas), el detalle de la nota (vista previa o
  estado de cada subnota; el jefe ve el motivo si se la devolvieron), "Pedidos a
  proveedores" (`PedidosCotizacionView.vue`) y los cuadros
  (`CuadroComparativoView.vue`). Se ven también en el celular.
- **Avisos a Compras** (`utils/avisos.js`): "llegó una nota" y "contestó un
  proveedor", por `WHATSAPP_COMPRAS` (UltraMsg si está; si no, Meta como texto,
  que solo se entrega si ese teléfono le escribió al número de la empresa en las
  últimas 24 horas) y `EMAIL_COMPRAS`. Antes iban a Control de Gestión.

Lo que sigue igual de la revisión del 30/11: el **número de nota** lo pone el
servidor al guardar (índice único y reintento); lo corrige solo el
administrador (si la nota está `enviada`, las subnotas toman el código nuevo).
Los renglones se cambian solo en borrador o devuelta.

## La lectura con IA (`utils/leerPresupuesto.js`)

- Primero **`claude-haiku-5-5`**; si vuelve con confianza baja, un JSON que no
  se puede leer, renglones que no pudo aparear o falla, se relee con
  **`claude-sonnet-5-5`**. La cotización guarda el modelo (`lectura_modelo`),
  la confianza y el motivo. Se cambian con `IA_MODELO_RAPIDO` / `IA_MODELO_FINO`.
- Salida estructurada (`output_config.format` con JSON schema) y
  `output_config.effort: "medium"`. **No mandar** `temperature`, `top_p`,
  `top_k`, `budget_tokens` ni un "prefill": esos modelos los rechazan con un 400.
  La respuesta puede empezar con bloques de razonamiento: se lee por tipo de
  bloque. Se mira `stop_reason: "refusal"` antes de leer.
- Lee todo el documento, también lo de afuera de la tabla o escrito a mano:
  total de lista, descuento (% o $; "con el descuento te queda en $X"), total
  final, forma de pago, entrega, validez, flete, IVA, observaciones, confianza.
- Los números vienen como texto y los pasa el servidor
  (`utils/parsearPresupuesto.js`: formato argentino, cantidad por total ÷
  precio, escala ×1000, IVA). Sin `ANTHROPIC_API_KEY`, una planilla Excel se lee
  igual (solo precios); lo demás queda para cargar a mano.
- La lectura de la nota del jefe en foto (`extraerNotaClaude`) sigue con
  `claude-sonnet-4-6`.

## WhatsApp por la API oficial de Meta (`utils/whatsappMeta.js`)

Variables (en Render, cargadas a mano en cada servicio):

| Variable | Qué es |
|---|---|
| `WHATSAPP_TOKEN` | token permanente de un *usuario del sistema* de Meta |
| `WHATSAPP_PHONE_NUMBER_ID` | el id del número que manda (no es el teléfono) |
| `WHATSAPP_API_VERSION` | versión de la Graph API (por defecto `v23.0`; Meta da de baja cada versión a los ~2 años) |
| `WHATSAPP_PLANTILLA_PEDIDO` | nombre de la plantilla del pedido (ej. `pedido_cotizacion`) |
| `WHATSAPP_PLANTILLA_RECOTIZACION` | nombre de la plantilla del pedido de mejora (ej. `pedido_mejora`) |
| `WHATSAPP_PLANTILLA_IDIOMA` | idioma de las dos (por defecto `es_AR`) |
| `WHATSAPP_VERIFY_TOKEN` | una palabra larga cualquiera: la misma en Meta al configurar el webhook |
| `WHATSAPP_APP_SECRET` | el secreto de la app: con él se verifica la firma de cada aviso. **En producción, sin él, el webhook queda cerrado** |
| `WHATSAPP_ESPERA_MS` | cuánto se juntan los mensajes de un proveedor antes de leerlos (60000) |

**Sin configurar no falla**: los pedidos quedan "para mandar a mano". Con
`WHATSAPP_TOKEN` y el número pero sin la plantilla, también (y lo dice). UltraMsg
(`ULTRAMSG_*`, `utils/ultramsg.js`) queda como alternativa si está configurado.

### Cómo se configura en Meta (lo hace José)

1. **Número y app.** En business.facebook.com / developers.facebook.com: una
   app de tipo *Business* con el producto *WhatsApp*, unida a la cuenta de
   WhatsApp Business de la empresa, con un número propio registrado y
   verificado (no puede estar usándose en la app de WhatsApp del teléfono).
   **Cada empresa con su número** (MDF y Falube): las respuestas de los
   proveedores llegan al webhook de ese número, que es el servidor de esa empresa.
2. **Token.** Configuración del negocio → Usuarios del sistema → uno nuevo
   (administrador), asignarle la app y la cuenta de WhatsApp, y generar un token
   **sin vencimiento** con los permisos `whatsapp_business_messaging` y
   `whatsapp_business_management` → `WHATSAPP_TOKEN`. En WhatsApp → *Configuración
   de la API* está el *Identificador del número de teléfono* →
   `WHATSAPP_PHONE_NUMBER_ID`.
3. **Plantillas** (WhatsApp Manager → Plantillas de mensajes → Crear), categoría
   **Utilidad**, idioma **Español (ARG)** (`es_AR`). Las variables, en este orden:
   - `pedido_cotizacion` — Encabezado: **Documento**. Cuerpo:
     `Hola {{1}}, te escribimos de {{2}}. Te pedimos cotización del pedido {{3}} para la obra {{4}}: el detalle está en el PDF. Por favor contestá por este chat con el precio de cada material, la forma de pago, el plazo de entrega y si incluye flete e IVA, mencionando el código del pedido. ¡Gracias!`
     ({{1}} proveedor, {{2}} empresa, {{3}} código de la subnota, {{4}} obra)
   - `pedido_mejora` — sin encabezado. Cuerpo:
     `Hola {{1}}, te escribimos de {{2}} por el pedido {{3}}. {{4}} Podés contestar por este mismo chat. ¡Gracias!`
     ({{4}} es el texto que escribe Compras; Meta no acepta saltos de línea ahí y el sistema los saca)

   Esperar a que queden **aprobadas**. Los nombres van en
   `WHATSAPP_PLANTILLA_PEDIDO` y `WHATSAPP_PLANTILLA_RECOTIZACION`.
4. **Webhook.** En la app → WhatsApp → Configuración → Webhook: URL
   `https://compras-mdf.onrender.com/api/whatsapp/meta` (o `compras-falube`),
   token de verificación = `WHATSAPP_VERIFY_TOKEN`; "Verificar y guardar" y
   suscribirse al campo **messages**. El secreto de la app (Configuración →
   Básica → Clave secreta de la app) → `WHATSAPP_APP_SECRET`. Si las dos empresas
   usan la misma app, el webhook de cada número se puede apuntar a su servicio
   (override por número), o usar una app por empresa.
5. **Render**: cargar las variables en cada servicio (y `ANTHROPIC_API_KEY` para
   leer los presupuestos), y *Manual Deploy*. Al arrancar, el registro dice
   `WHATSAPP (Meta): ✅ configurado`.
6. Probar con una nota de un proveedor de confianza: autorizar, ver que le llegue
   el PDF, que conteste con una foto, y que aparezca en el cuadro.

Meta cobra cada plantilla que se manda (categoría Utilidad); un número nuevo
arranca con un tope de conversaciones por día que sube solo con el uso.

## Comandos

```bash
cd compras-backend && npm test        # 4 suites, 219 pruebas (bases de prueba nuevas)
cd compras-backend && npm test circuito.mjs   # una sola; --ver muestra todo y lo que dijo el servidor
cd compras-backend && node server.js  # local en el 3002 (base comprasmdf)
cd compras-frontend && npm run dev    # la página en el 5175
cd compras-frontend && npm run build  # verificar que compila (no detecta errores de plantilla: mirar la pantalla)

# La mudanza desde Costos (una vez): ensayo, y con --aplicar lo trae
cd compras-backend && node scripts/traer-de-costos.mjs --env .env.mudanza
cd compras-backend && node scripts/crear-admin.mjs "Nombre" email@... --env .env.mudanza
```

Las suites (`pruebas/correr.mjs`, cada una con su base y su servidor):

- `circuito.mjs`: todo el circuito con el WhatsApp **sin configurar** (como
  producción hoy): subnotas, vista previa, devolver, autorizar "a mano",
  respuestas por UltraMsg, carga a mano, subir presupuesto (Haiku → Sonnet),
  cuadros, recotización, adjudicación y cierre.
- `whatsapp.mjs`: con Meta configurado contra un **Meta de mentira**: plantillas
  con el PDF, uno que falla no corta, el webhook (verificación y firma), un
  documento que se baja y se lee, un proveedor con dos subnotas abiertas.
- `migracion.mjs`: una base con el esquema del 30/11 (`esquema-2026-11-30.json`)
  y datos viejos se actualiza sola al arrancar, y la segunda vez no hace nada.
- `mudanza.mjs`: el script de la mudanza desde Costos.

La IA y Meta son simuladores (`pruebas/simuladores.mjs`; el servidor les habla
por `ANTHROPIC_BASE_URL` y `WHATSAPP_GRAPH_URL`): **nada sale a internet**.

## Migraciones

- **2026113001**: los índices únicos de número de nota y (nota, proveedor).
- **2026120201**: el circuito nuevo (estados de la nota y de la cotización, las
  columnas nuevas, el índice único por subnota y proveedor, borra
  `adjudicaciones` si está vacía). **Ojo**: `sync()` corre *antes* que las
  migraciones y agrega los índices que faltan: un índice nuevo sobre una
  columna nueva no puede ir en el modelo (en una base vieja el servidor no
  arrancaría); va en la migración. Y la clave foránea de `cotizaciones.nota_pedido_id`
  se apoyaba en el índice único viejo: antes de sacarlo hay que crear otro.

## Convenciones (las mismas que Costos)

- Todo en español; los comentarios explican por qué. Los mensajes de error los
  lee alguien de la obra, no un programador.
- `<style scoped>` siempre, salvo `Dashboard.css`, que es la hoja de todo el sistema.
- Commits en español, contando qué cambia para el usuario.
- **Los datos de producción no se tocan desde acá** sin el OK de José: un
  servidor local apuntando a una base remota es de solo lectura
  (`utils/guardaEsquema.js`), y las pruebas solo corren contra la base local.
- Las claves (Render, bases, Meta) se cargan a mano en archivos que git ignora
  (`.env`, `.env.mudanza`, `.render-key*`) o en el panel de Render, nunca por chat.

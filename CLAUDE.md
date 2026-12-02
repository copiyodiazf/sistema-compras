# Sistema de Compras — MDF Obras Civiles y Falube

El circuito de compras de las obras: el jefe de obra pide materiales (nota de
pedido), control de gestión la aprueba o la rechaza, y compras cotiza con los
proveedores (también por WhatsApp, con la IA leyendo los presupuestos) y arma
el cuadro comparativo para adjudicar.

Hasta noviembre de 2026 vivía dentro del Sistema de Costos
(`copidiaz17/sistema-costos`). José pidió separarlo del todo (29/11/2026):
**otro sistema**, con su base, su servidor, su página, sus usuarios y sus obras.
Las contadoras y los socios trabajan en Costos;
jefe de obra, control de gestión y compras, acá. **Nadie cruza**: un socio que
quiera mirar Compras necesita una cuenta de Compras.

## Cómo está armado

- `compras-backend/`: Node + Express 5, Sequelize 6, MySQL. `server.js` crea las
  tablas al arrancar (`sequelize.sync`) y aplica migraciones (`migrations/`).
  Si encuentra la página compilada (`compras-frontend/dist`), la sirve: en
  Render es **un solo servicio** por empresa.
- `compras-frontend/`: Vue 3 **Options API** + Vite. Las mismas pantallas que
  tenía el circuito en Costos, más Obras.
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

`admin` (da de alta usuarios y puede todo), `jefe_obra` (crea notas y obras),
`control_gestion` (aprueba o rechaza), `compras` (proveedores, cotizaciones,
cuadros). Los de Costos (operador, consulta) no existen acá.

## Con Costos no se comparte nada

Son sistemas **totalmente distintos** (José, 30/11/2026): Compras tiene sus
propias obras (`routes/obras.js`) y sus propios proveedores; no se pasan datos
entre los dos, ni entre MDF y Falube. Al separarlos se copiaron una sola vez los
proveedores que había en cada Costos (`scripts/traer-de-costos.mjs`). Compras no
ve plata.

En Costos, el lado de la separación es `costos-backend/utils/sistemaCompras.js`
(`COMPRAS_SEPARADO=true` deja afuera a los de compras, les dice a dónde ir con
`COMPRAS_URL` y apaga allá el circuito).

## El circuito, tal como quedó en la revisión del 30/11/2026

- **Número de nota** (`routes/notasPedido.js`). Lo pone el servidor al
  guardar, con un índice único y un reintento. Antes se reservaba al abrir el
  formulario, y dos jefes de obra a la vez guardaban el mismo número. Lo corrige
  solo el administrador, sin repetir otro. Editar una nota no la pasa a una
  obra cerrada.
- **Pedido de cotización** (`utils/pedidoCotizacion.js`). Al aprobar, cada
  proveedor activo con teléfono de los rubros de la nota recibe una cotización
  **pendiente**: ahí se carga lo que contesta por WhatsApp. Sin ella, la lectura
  automática de presupuestos nunca había funcionado, tampoco en Costos.
  - Un envío que falla no deshace la aprobación ni corta los demás. La
    respuesta dice a quién salió y a quién no.
  - `POST /notas-pedido/:id/reenviar-pedido` (botón en la nota) lo manda de
    nuevo a los que no contestaron, o a uno solo.
- **Una cotización por proveedor y nota** (índice único). Guardar precios,
  importar un presupuesto o lo que llega por WhatsApp completan esa misma.
  - Cada precio tiene que ser de un renglón de esa nota.
  - La edición cambia solo fecha, observaciones, IVA y proveedor: ni la nota
    ni el estado.
  - Todo va en una transacción.
- **El WhatsApp** busca al proveedor por los últimos 10 dígitos del teléfono.
  La cotización es la pendiente más reciente; si ya contestó, la recibida más
  reciente, así un segundo archivo completa la misma.
- **Adjudicación por rubro** (`models/Adjudicacion.js`, `utils/adjudicaciones.js`).
  - Una fila por nota y rubro. `PUT /cotizaciones/:id/adjudicar` lleva
    `{ rubro_id }`; sin rubro, adjudica todos los que ese proveedor cotizó.
  - Antes había una sola adjudicación por nota: adjudicar el segundo rubro le
    sacaba la adjudicación al primero.
  - La cotización queda "adjudicada" si se le compra algún rubro. Las notas de
    antes, sin filas, toman la cotización marcada adjudicada.
- **Artículos nuevos de un presupuesto importado.** Se agregan a la nota ya
  aprobada, marcados en observaciones ("Agregado por compras… no estaba en la
  nota aprobada"). Sin rubro válido no se guarda nada.
- **Migración 2026113001.** Agrega los dos índices únicos a una base que ya
  existía. Si hay repetidos, avisa y no los agrega. La tabla `adjudicaciones` la
  crea `sync()`.

## Comandos

```bash
cd compras-backend && npm test        # base de prueba nueva (100 pruebas)
cd compras-backend && node server.js  # local en el 3002 (base comprasmdf)
cd compras-frontend && npm run dev    # la página en el 5175
cd compras-frontend && npm run build  # verificar que compila

# La mudanza desde Costos (una vez): ensayo, y con --aplicar lo trae
cd compras-backend && node scripts/traer-de-costos.mjs --env .env.mudanza
cd compras-backend && node scripts/crear-admin.mjs "Nombre" email@... --env .env.mudanza
```

## Convenciones (las mismas que Costos)

- Todo en español; los comentarios explican por qué. Los mensajes de error los
  lee alguien de la obra, no un programador.
- `<style scoped>` siempre, salvo `Dashboard.css`, que es la hoja de todo el sistema.
- Commits en español, contando qué cambia para el usuario.
- **Los datos de producción no se tocan desde acá** sin el OK de José: un
  servidor local apuntando a una base remota es de solo lectura
  (`utils/guardaEsquema.js`), y las pruebas solo corren contra la base local.
- Las claves (Render, bases) se cargan a mano en archivos que git ignora
  (`.env`, `.env.mudanza`, `.render-key*`), nunca por chat.

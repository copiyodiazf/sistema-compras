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

## Comandos

```bash
cd compras-backend && npm test        # base de prueba nueva (74 pruebas)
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

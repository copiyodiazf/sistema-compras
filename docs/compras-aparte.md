# El Sistema de Compras, aparte del de Costos

> **Estado al 30/11/2026:** en producción. MDF: https://compras-mdf.onrender.com ·
> Falube: https://compras-falube.onrender.com, un servicio cada uno en la cuenta
> de Render de las galas (la de Costos llegó al tope de 25 servicios), con bases
> `compras_mdf` y `compras_falube` en el mismo MySQL de Aiven que Costos. En
> producción el circuito nunca se había usado: la mudanza trajo solo los
> proveedores (51 MDF, 96 Falube); los usuarios de compras de MDF y los rubros y
> el glosario salieron de la copia local de marzo. Falta prender
> `COMPRAS_SEPARADO` en los dos Costos.

Pedido de José (29/11/2026): separar el flujo de las contadoras y los socios
que trabajan en **Costos**, del circuito de
compras (jefe de obra, control de gestión y compras), que pasa a ser el
**Sistema de Compras**. Todo aparte: base, servidor, página y usuarios. Nadie
cruza: un socio que quiera mirar Compras necesita una cuenta de Compras.

## Qué quedó en cada lado

| | Sistema de Costos | Sistema de Compras |
|---|---|---|
| Código | `copidiaz17/sistema-costos` (`costos-backend/`, `costos-frontend/`) | `copiyodiazf/sistema-compras` (`compras-backend/`, `compras-frontend/`) |
| Usuarios | administrador, operador, consulta | administrador, jefe de obra, control de gestión, compras |
| Qué se hace | gastos, cheques, ingresos, flujo, contabilidad… | notas de pedido, aprobación, cotizaciones (también por WhatsApp, leídas con IA), cuadros comparativos, proveedores con rubros, rubros de materiales, glosario |
| Obras | las suyas, como siempre | **las suyas**: las dan de alta el administrador y el jefe de obra (botón Obras), sin depender de Costos |
| Proveedores con CUIT | se comparten con Compras y con la otra empresa | se comparten con Costos |

**Cada sistema maneja sus propias obras** (pedido de José, 29/11/2026: "que
compras cree sus propias obras independientemente de costos"): que una obra de
Compras y una de Costos se llamen igual no las une. En Compras una obra cerrada
deja de ofrecerse para notas nuevas; una con notas no se borra (se cierra).

Lo único que se pasan los dos sistemas, servidor a servidor y con una clave que
tienen los dos (`CLAVE_ENTRE_SISTEMAS`), son los **proveedores con CUIT**:
Compras pide los de Costos al arrancar y cada diez minutos; Costos pide los de
Compras cuando alguien mira el listado o toca «Sincronizar». Un proveedor sin
CUIT no se comparte.

## Cómo se prende

El código de Costos ya viene preparado pero **no cambia nada** hasta que se
cargan estas variables en `costos-<empresa>-backend` (por eso se puede
desplegar antes):

| Variable | Qué hace |
|---|---|
| `COMPRAS_SEPARADO=true` | los de compras ya no entran a Costos (se les dice a dónde ir y si tenían la sesión abierta se les corta); se apagan acá las rutas de compras y el webhook de cotizaciones; en Usuarios no se crean ni se pasan roles de compras; en Proveedores no se ven los rubros de materiales |
| `COMPRAS_URL` | la página de Compras, para decírselo al que entra |
| `COMPRAS_API` | la API de Compras, para traer sus proveedores con CUIT |
| `CLAVE_ENTRE_SISTEMAS` | la clave compartida (la misma en Costos y en Compras) |

**Para volver atrás**: sacar `COMPRAS_SEPARADO` de Costos. Todo vuelve a ser
como antes, con los datos de compras que Costos tenía (lo que se haya cargado
en Compras mientras tanto queda solo en Compras).

## El día de la mudanza (por empresa; primero MDF)

1. **Desplegar Costos** con este código, como siempre: backend primero,
   después frontend. No cambia nada a la vista.
2. **Crear la base de Compras** en Aiven (una base nueva, vacía, por ejemplo
   `compras_mdf`). No la de Costos.
3. **Crear el servicio en Render**: `compras-mdf`, UNO solo (el servidor sirve
   también la página), en la cuenta de Render de las galas: la de Costos llegó
   al tope de 25 servicios del plan Hobby. Su configuración está en
   `render.yaml` (desde la raíz del repo, build que compila la página y el
   servidor, salud en `/api/salud`). Variables:
   - `DB_*` del MySQL de Costos con `DB_NAME=compras_mdf`;
   - `JWT_SECRET` y `CLAVE_ENTRE_SISTEMAS` nuevas (la clave va también en Costos, paso 6);
   - `SMTP_*` y `ANTHROPIC_API_KEY`, los de `costos-mdf-backend` (y los de
     WhatsApp y correos de aviso si algún día se cargan allá);
   - las de la marca (`EMPRESA_*` y `VITE_EMPRESA_*`).

   Al arrancar la primera vez crea las tablas solo. La página queda en
   `https://compras-mdf.onrender.com`.
4. **Traer los datos de Costos** (lo corre José, desde su PC, en `compras-backend`).
   Un `.env` con la base **de Compras** en `DB_*` (más `DB_SSL=true`) y la de
   **Costos** en `COSTOS_DB_HOST`, `COSTOS_DB_PORT`, `COSTOS_DB_NAME`,
   `COSTOS_DB_USER`, `COSTOS_DB_PASSWORD`, `COSTOS_DB_SSL=true`:
   ```
   node scripts/traer-de-costos.mjs             # ensayo: muestra lo que trae, no escribe
   node scripts/traer-de-costos.mjs --aplicar   # lo trae y controla que cuadre
   ```
   La base de Costos **solo se lee** (una transacción de solo lectura). Trae
   los usuarios de compras con **su misma contraseña**, los rubros, el glosario,
   los proveedores con sus rubros, las notas con sus renglones y las
   cotizaciones con sus precios, todo con los mismos números. De las obras trae
   **solo las que tienen notas de pedido**, para que cada nota siga teniendo la
   suya; las demás las da de alta Compras (botón Obras). Si dice que la base de
   Compras ya tiene datos (porque el servidor ya trajo proveedores), repetirlo
   con `--aplicar --vaciar`: antes de que alguien use Compras eso no pierde nada.
5. **Crear el administrador de Compras** (los de Costos no pasan):
   ```
   node scripts/crear-admin.mjs "Nombre y apellido" email@...
   ```
   Muestra una contraseña provisoria una sola vez; al entrar la pide cambiar.
6. **Prender la separación en `costos-mdf-backend`**: `CLAVE_ENTRE_SISTEMAS`
   (la del paso 3), `COMPRAS_API=https://compras-mdf.onrender.com/api`,
   `COMPRAS_URL=https://compras-mdf.onrender.com` y
   `COMPRAS_SEPARADO=true`. Render lo reinicia solo.
7. **UltraMsg**: si algún día se configura el WhatsApp de cotizaciones, el
   webhook va a `https://compras-mdf.onrender.com/api/whatsapp/webhook`. Al
   30/11/2026 Costos MDF en producción no tenía UltraMsg configurado: no hay
   nada que mover.
8. **Avisarles a los de compras** la dirección nueva: entran con el mismo email
   y la misma contraseña.
9. **Controlar**: que alguien de compras entre a Compras y vea sus notas; que
   el jefe de obra dé de alta las obras que faltan (botón Obras); que en Costos le diga a dónde ir; que las contadoras sigan trabajando
   normalmente.

Falube: lo mismo con `compras-falube-*`, si usa el circuito de compras.

## Después

Lo de compras queda en la base de Costos como estaba, sin uso. Cuando Compras
ande unas semanas sin problemas se puede sacar de Costos el código del circuito
(rutas, pantallas, modelos) y, con el OK de José, las tablas.

## Pruebas

- `cd compras-backend && npm test` — arma una base de prueba nueva y un Costos de
  mentira; prueba la regla de los proveedores, el circuito entero por rol (con
  las obras propias) y la mudanza (76 pruebas, 29/11/2026).
- `cd costos-backend && npm test compras-aparte` — Costos con la separación
  prendida (19 pruebas).

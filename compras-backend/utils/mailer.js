import nodemailer from "nodemailer";

function createTransporter() {
  return nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 587),
    secure: Number(process.env.SMTP_PORT) === 465,
    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS,
    },
  });
}

/**
 * Envía un email HTML.
 * @param {string} to - destinatario
 * @param {string} subject - asunto
 * @param {string} htmlBody - cuerpo HTML
 * @param {{ attachments?: Array<{ filename: string, content: Buffer }> }} [extra] - adjuntos (el correo de cheques de los lunes)
 */
export async function sendMail(to, subject, htmlBody, { attachments } = {}) {
  if (!process.env.SMTP_HOST || !process.env.SMTP_USER || !process.env.SMTP_PASS) {
    console.warn("⚠️  SMTP no configurado — email no enviado:", subject);
    return { ok: false, message: "SMTP no configurado" };
  }
  try {
    const transporter = createTransporter();
    const info = await transporter.sendMail({
      from: process.env.SMTP_FROM || process.env.SMTP_USER,
      to,
      subject,
      html: htmlBody,
      ...(attachments?.length ? { attachments } : {}),
    });
    console.log("✅ Email enviado:", info.messageId);
    return { ok: true, messageId: info.messageId };
  } catch (err) {
    console.error("⛔ Error enviando email:", err.message);
    return { ok: false, message: err.message };
  }
}

/**
 * Template HTML para notificar a Control de Gestión.
 * @param {object} nota - NotaPedido con .obra y .items (con .rubro) cargados
 */
export function notifyControlGestion(nota) {
  const obra = nota.obra?.nombre || "Sin obra";
  const fecha = nota.fecha || "";
  const itemsHtml = (nota.items || [])
    .map(
      (i) =>
        `<tr>
          <td style="padding:6px 10px;border:1px solid #e5e7eb;">${i.rubro?.nombre || ""}</td>
          <td style="padding:6px 10px;border:1px solid #e5e7eb;">${i.descripcion}</td>
          <td style="padding:6px 10px;border:1px solid #e5e7eb;">${i.cantidad} ${i.unidad}</td>
          <td style="padding:6px 10px;border:1px solid #e5e7eb;">${i.observaciones || "—"}</td>
        </tr>`
    )
    .join("");

  return `
    <div style="font-family:Arial,sans-serif;max-width:680px;margin:0 auto;color:#1a1a3e;">
      <div style="background:#2D2D7E;padding:20px 24px;border-radius:8px 8px 0 0;">
        <h2 style="color:#fff;margin:0;">MDF Obras Civiles</h2>
        <p style="color:#c7d2fe;margin:4px 0 0;">Nueva Nota de Pedido para revisión</p>
      </div>
      <div style="background:#f5f7ff;padding:24px;border:1px solid #e5e7eb;border-top:none;border-radius:0 0 8px 8px;">
        <p>Se ha enviado la <strong>Nota de Pedido N° ${nota.numero}</strong> para su revisión y aprobación.</p>
        <table style="border-collapse:collapse;width:100%;margin-bottom:20px;">
          <tr><td style="padding:6px 10px;font-weight:bold;width:140px;">Obra:</td><td style="padding:6px 10px;">${obra}</td></tr>
          <tr><td style="padding:6px 10px;font-weight:bold;">Fecha:</td><td style="padding:6px 10px;">${fecha}</td></tr>
          <tr><td style="padding:6px 10px;font-weight:bold;">Estado:</td><td style="padding:6px 10px;color:#b45309;font-weight:bold;">Pendiente de aprobación</td></tr>
        </table>
        <h3 style="color:#2D2D7E;margin-bottom:10px;">Ítems solicitados</h3>
        <table style="border-collapse:collapse;width:100%;">
          <thead>
            <tr style="background:#2D2D7E;color:#fff;">
              <th style="padding:8px 10px;text-align:left;">Rubro</th>
              <th style="padding:8px 10px;text-align:left;">Descripción</th>
              <th style="padding:8px 10px;text-align:left;">Cantidad</th>
              <th style="padding:8px 10px;text-align:left;">Observaciones</th>
            </tr>
          </thead>
          <tbody>${itemsHtml}</tbody>
        </table>
        <p style="margin-top:20px;color:#6b7280;font-size:0.9rem;">
          Ingresá al sistema para aprobar o rechazar esta nota de pedido.
        </p>
      </div>
    </div>
  `;
}

/**
 * Template HTML para notificar a Compras al aprobar una nota.
 * @param {object} nota - NotaPedido con .obra y .items (con .rubro) cargados
 */
export function notifyCompras(nota) {
  const obra = nota.obra?.nombre || "Sin obra";
  const fecha = nota.fecha || "";
  const itemsHtml = (nota.items || [])
    .map(
      (i) =>
        `<tr>
          <td style="padding:6px 10px;border:1px solid #e5e7eb;">${i.rubro?.nombre || ""}</td>
          <td style="padding:6px 10px;border:1px solid #e5e7eb;">${i.descripcion}</td>
          <td style="padding:6px 10px;border:1px solid #e5e7eb;">${i.cantidad} ${i.unidad}</td>
        </tr>`
    )
    .join("");

  return `
    <div style="font-family:Arial,sans-serif;max-width:680px;margin:0 auto;color:#1a1a3e;">
      <div style="background:#065f46;padding:20px 24px;border-radius:8px 8px 0 0;">
        <h2 style="color:#fff;margin:0;">MDF Obras Civiles</h2>
        <p style="color:#a7f3d0;margin:4px 0 0;">Nota de Pedido Aprobada — Gestionar cotizaciones</p>
      </div>
      <div style="background:#f5f7ff;padding:24px;border:1px solid #e5e7eb;border-top:none;border-radius:0 0 8px 8px;">
        <p>La <strong>Nota de Pedido N° ${nota.numero}</strong> ha sido <strong style="color:#15803d;">APROBADA</strong>.</p>
        <table style="border-collapse:collapse;width:100%;margin-bottom:20px;">
          <tr><td style="padding:6px 10px;font-weight:bold;width:140px;">Obra:</td><td style="padding:6px 10px;">${obra}</td></tr>
          <tr><td style="padding:6px 10px;font-weight:bold;">Fecha:</td><td style="padding:6px 10px;">${fecha}</td></tr>
          <tr><td style="padding:6px 10px;font-weight:bold;">Notas Gestión:</td><td style="padding:6px 10px;">${nota.notas_gestion || "—"}</td></tr>
        </table>
        <h3 style="color:#065f46;margin-bottom:10px;">Ítems para cotizar</h3>
        <table style="border-collapse:collapse;width:100%;">
          <thead>
            <tr style="background:#065f46;color:#fff;">
              <th style="padding:8px 10px;text-align:left;">Rubro</th>
              <th style="padding:8px 10px;text-align:left;">Descripción</th>
              <th style="padding:8px 10px;text-align:left;">Cantidad</th>
            </tr>
          </thead>
          <tbody>${itemsHtml}</tbody>
        </table>
        <p style="margin-top:20px;color:#6b7280;font-size:0.9rem;">
          Ingresá al sistema para gestionar las cotizaciones de proveedores.
        </p>
      </div>
    </div>
  `;
}

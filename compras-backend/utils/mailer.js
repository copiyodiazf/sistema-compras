import { empresa, marca } from "../config/empresa.js";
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


const escapar = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

/**
 * El correo a Compras cuando un jefe de obra le manda una nota (circuito nuevo,
 * 02/12/2026: antes iba a Control de Gestión). Con el nombre de la empresa de
 * esta instancia: antes decía "MDF Obras Civiles" escrito a mano.
 * @param {object} nota - NotaPedido con .obra y .items (con .rubro) cargados
 */
export function correoNotaEnviada(nota) {
  const obra = escapar(nota.obra?.nombre || "Sin obra");
  const itemsHtml = (nota.items || [])
    .map(
      (i) =>
        `<tr>
          <td style="padding:6px 10px;border:1px solid #e5e7eb;">${escapar(i.rubro?.nombre || "")}</td>
          <td style="padding:6px 10px;border:1px solid #e5e7eb;">${escapar(i.descripcion)}</td>
          <td style="padding:6px 10px;border:1px solid #e5e7eb;">${Number(i.cantidad).toLocaleString("es-AR")} ${escapar(i.unidad)}</td>
          <td style="padding:6px 10px;border:1px solid #e5e7eb;">${escapar(i.observaciones || "—")}</td>
        </tr>`
    )
    .join("");

  return `
    <div style="font-family:Arial,sans-serif;max-width:680px;margin:0 auto;color:#1a1a3e;">
      <div style="background:${marca.acento};padding:20px 24px;border-radius:8px 8px 0 0;">
        <h2 style="color:#fff;margin:0;">${escapar(empresa.nombre)}</h2>
        <p style="color:#e5e7eb;margin:4px 0 0;">Nueva nota de pedido para Compras</p>
      </div>
      <div style="background:#f5f7ff;padding:24px;border:1px solid #e5e7eb;border-top:none;border-radius:0 0 8px 8px;">
        <p>Llegó la <strong>nota de pedido N° ${escapar(nota.numero)}</strong>. El sistema ya la dividió en subnotas por rubro.</p>
        <table style="border-collapse:collapse;width:100%;margin-bottom:20px;">
          <tr><td style="padding:6px 10px;font-weight:bold;width:140px;">Obra:</td><td style="padding:6px 10px;">${obra}</td></tr>
          <tr><td style="padding:6px 10px;font-weight:bold;">Fecha:</td><td style="padding:6px 10px;">${escapar(nota.fecha || "")}</td></tr>
        </table>
        <h3 style="color:${marca.acento};margin-bottom:10px;">Lo que se pide</h3>
        <table style="border-collapse:collapse;width:100%;">
          <thead>
            <tr style="background:${marca.acento};color:#fff;">
              <th style="padding:8px 10px;text-align:left;">Rubro</th>
              <th style="padding:8px 10px;text-align:left;">Descripción</th>
              <th style="padding:8px 10px;text-align:left;">Cantidad</th>
              <th style="padding:8px 10px;text-align:left;">Observaciones</th>
            </tr>
          </thead>
          <tbody>${itemsHtml}</tbody>
        </table>
        <p style="margin-top:20px;color:#6b7280;font-size:0.9rem;">
          Entrá al sistema para revisar las subnotas y los proveedores, y autorizar los pedidos (o devolvérsela al jefe de obra).
        </p>
      </div>
    </div>
  `;
}

import { Resend } from "resend";

const resend = process.env.RESEND_API_KEY ? new Resend(process.env.RESEND_API_KEY.trim()) : null;
// Tolerate quotes/whitespace pasted into the env var.
const from = (process.env.MAIL_FROM ?? "Curators Row <onboarding@resend.dev>").trim().replace(/^["']|["']$/g, "");

export async function sendMail(to: string, subject: string, html: string) {
  if (!resend) {
    console.log(`[mail:dev] to=${to} subject=${subject}\n${html}\n`);
    return;
  }
  const { error } = await resend.emails.send({ from, to, subject, html });
  if (error) {
    console.error(`[mail] Resend refused (from="${from}", to=${to}): ${error.name}: ${error.message}`);
    throw new Error(`Resend: ${error.message}`);
  }
}

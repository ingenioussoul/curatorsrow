import { Resend } from "resend";

const resend = process.env.RESEND_API_KEY ? new Resend(process.env.RESEND_API_KEY) : null;
const from = process.env.MAIL_FROM ?? "Curators Row <onboarding@resend.dev>";

export async function sendMail(to: string, subject: string, html: string) {
  if (!resend) {
    console.log(`[mail:dev] to=${to} subject=${subject}\n${html}\n`);
    return;
  }
  const { error } = await resend.emails.send({ from, to, subject, html });
  if (error) throw new Error(`Resend: ${error.message}`);
}

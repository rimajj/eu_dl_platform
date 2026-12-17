// Einmalcodes per SMS oder WhatsApp als austauschbare Adapter.
// "console" schreibt den Code ins Log (Entwicklung / Mock). Zugangsdaten: SETUP-CREDENTIALS.md.
import { config } from '../config.js';

export interface OtpSender {
  name: string;
  send(to: string, code: string, locale: string): Promise<void>;
}

const text = (code: string, locale: string) =>
  locale === 'en' ? `Your Chacra Abierta code: ${code} (valid 10 min)`
    : locale === 'de' ? `Ihr Chacra-Abierta-Code: ${code} (10 Min. gültig)`
      : `Su código de Chacra Abierta: ${code} (válido 10 min)`;

export const sentCodes: { to: string; code: string }[] = [];

export const consoleSender: OtpSender = {
  name: 'console',
  async send(to, code, locale) {
    sentCodes.push({ to, code });
    if (sentCodes.length > 50) sentCodes.shift();
    console.log(`[OTP:console] → ${to.replace(/\d(?=\d{3})/g, '*')}: ${text(code, locale)}`);
  },
};

/** Twilio SMS – benötigt TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM */
export const twilioSender: OtpSender = {
  name: 'twilio',
  async send(to, code, locale) {
    const sid = process.env.TWILIO_ACCOUNT_SID, token = process.env.TWILIO_AUTH_TOKEN, from = process.env.TWILIO_FROM;
    if (!sid || !token || !from) throw new Error('Twilio nicht konfiguriert (SETUP-CREDENTIALS.md)');
    const body = new URLSearchParams({ To: to, From: from, Body: text(code, locale) });
    const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
      method: 'POST', body,
      headers: { Authorization: 'Basic ' + Buffer.from(`${sid}:${token}`).toString('base64') },
    });
    if (!r.ok) throw new Error(`Twilio ${r.status}`);
  },
};

/** WhatsApp Cloud API (Meta) – benötigt WHATSAPP_TOKEN, WHATSAPP_PHONE_ID, WHATSAPP_TEMPLATE (Authentifizierungsvorlage) */
export const whatsappSender: OtpSender = {
  name: 'whatsapp_cloud',
  async send(to, code, locale) {
    const token = process.env.WHATSAPP_TOKEN, phoneId = process.env.WHATSAPP_PHONE_ID, tpl = process.env.WHATSAPP_TEMPLATE ?? 'otp_code';
    if (!token || !phoneId) throw new Error('WhatsApp Cloud API nicht konfiguriert (SETUP-CREDENTIALS.md)');
    const r = await fetch(`https://graph.facebook.com/v21.0/${phoneId}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messaging_product: 'whatsapp', to: to.replace(/^\+/, ''), type: 'template',
        template: { name: tpl, language: { code: locale === 'es' ? 'es' : locale === 'de' ? 'de' : 'en' },
          components: [{ type: 'body', parameters: [{ type: 'text', text: code }] }, { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: code }] }] },
      }),
    });
    if (!r.ok) throw new Error(`WhatsApp ${r.status}`);
  },
};

export function otpSender(): OtpSender {
  return config.otpAdapter === 'twilio' ? twilioSender : config.otpAdapter === 'whatsapp_cloud' ? whatsappSender : consoleSender;
}

import crypto from 'node:crypto';
import { formatCzechBusinessSalutation } from '@/lib/czech-salutation';
import { emailBccRecipients, offerBccRecipients, isValidEmailAddress, isValidEmailIdempotencyKey, skippedEmailEnvironment } from '@/lib/email-policy';
import { prisma } from '@/lib/db';
import { decryptTenantCredential } from '@/lib/email-encryption';
import { tenantGmailSender, sendThroughTenantGmail } from '@/lib/integrations/gmail-sender';
import { getManagedNotificationKeyForTemplate, isEmailTemplateEnabledForOrganization } from '@/lib/settings/email-notifications';
import { getTenantContext } from '@/lib/tenant-context';

export type EmailAttachment = {
  filename: string;
  content: Buffer;
  contentType: string;
};

export type EmailDeliveryResult =
  | { status: 'sent'; provider: 'resend' | 'webhook' | 'gmail'; messageId?: string }
  | { status: 'skipped'; provider: 'preview' | 'development' | 'disabled' };

const EMAIL_TIMEOUT_MS = 15_000;
function skippedEmailProvider(): 'preview' | 'development' | null {
  return skippedEmailEnvironment(process.env);
}

function validateEmailAddress(value: string, label = 'E-mail') {
  if (!isValidEmailAddress(value)) {
    throw new Error(`${label} nemá platný formát.`);
  }
}

function validateEmailInput(input: { to: string; bcc?: string[]; subject: string; html: string; idempotencyKey?: string }) {
  validateEmailAddress(input.to, 'E-mail příjemce');
  input.bcc?.forEach((address) => validateEmailAddress(address, 'E-mail skryté kopie'));
  if (!input.subject.trim() || input.subject.length > 200 || /[\r\n]/.test(input.subject)) {
    throw new Error('Předmět e-mailu musí mít 1 až 200 znaků a nesmí obsahovat nový řádek.');
  }
  if (!input.html || Buffer.byteLength(input.html, 'utf8') > 500_000) {
    throw new Error('Obsah e-mailu je prázdný nebo příliš velký.');
  }
  if (input.idempotencyKey && !isValidEmailIdempotencyKey(input.idempotencyKey)) {
    throw new Error('Interní klíč e-mailu nemá platný formát.');
  }
}

type GoogleMailCredentials = {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
};

function googleMailCredentials(): GoogleMailCredentials | null {
  const dedicated = {
    clientId: process.env.GOOGLE_GMAIL_CLIENT_ID,
    clientSecret: process.env.GOOGLE_GMAIL_CLIENT_SECRET,
    refreshToken: process.env.GOOGLE_GMAIL_REFRESH_TOKEN,
  };
  if (dedicated.clientId && dedicated.clientSecret && dedicated.refreshToken) {
    return {
      clientId: dedicated.clientId,
      clientSecret: dedicated.clientSecret,
      refreshToken: dedicated.refreshToken,
    };
  }

  if (process.env.GOOGLE_GMAIL_SEND_ENABLED === 'true') {
    const legacy = {
      clientId: process.env.GOOGLE_DRIVE_CLIENT_ID,
      clientSecret: process.env.GOOGLE_DRIVE_CLIENT_SECRET,
      refreshToken: process.env.GOOGLE_DRIVE_REFRESH_TOKEN,
    };
    if (legacy.clientId && legacy.clientSecret && legacy.refreshToken) {
      return {
        clientId: legacy.clientId,
        clientSecret: legacy.clientSecret,
        refreshToken: legacy.refreshToken,
      };
    }
  }
  return null;
}

export function ensureEmailConfigured() {
  if (skippedEmailProvider()) return;
  const googleConfigured = Boolean(googleMailCredentials());
  if (process.env.NODE_ENV === 'production' && !process.env.RESEND_API_KEY && !process.env.EMAIL_WEBHOOK_URL && !googleConfigured) {
    throw new Error('Odesílání e-mailů není nakonfigurováno.');
  }
}

function escapeHtml(value: string) {
  const entities: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  return value.replace(/[&<>"']/g, (character) => entities[character]);
}

function linkifyEscapedText(escaped: string): string {
  return escaped.replace(
    /(https?:\/\/[^\s<]+)/g,
    (url) => `<a href="${url}" style="color:#0284c7;text-decoration:underline;word-break:break-all">${url}</a>`
  );
}

export async function sendTransactionalEmail(input: {
  to: string;
  bcc?: string | string[];
  subject: string;
  message: string;
  template: string;
  customHtml?: string;
  attachments?: EmailAttachment[];
  idempotencyKey?: string;
  organizationId?: string;
  metadata?: Record<string, unknown>;
  allowPlatformFallback?: boolean;
}): Promise<EmailDeliveryResult> {
  const effectiveOrgId = input.organizationId || getTenantContext()?.organizationId;
  if (
    effectiveOrgId &&
    !input.metadata?.isTest &&
    !input.metadata?.isManual &&
    getManagedNotificationKeyForTemplate(input.template)
  ) {
    const enabled = await isEmailTemplateEnabledForOrganization(effectiveOrgId, input.template).catch(() => true);
    if (!enabled) {
      console.info(`[email] Skipped disabled notification template "${input.template}" for org ${effectiveOrgId}`);
      return { status: 'skipped', provider: 'disabled' };
    }
  }

  const bodyHtml = input.message
    .split(/\r?\n/)
    .map((line) =>
      line
        ? `<p style="margin:0 0 12px;font-size:15px;line-height:1.65;color:#1e293b">${linkifyEscapedText(
            escapeHtml(line)
          )}</p>`
        : '<div style="height:8px"></div>'
    )
    .join('');

  const defaultCardHtml = `<div style="margin:0;background:#f8fafc;padding:28px 16px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;color:#0f172a">
    <div style="max-width:640px;margin:0 auto;border-radius:16px;background:#ffffff;padding:28px 32px;border:1px solid #e2e8f0;box-shadow:0 1px 3px rgba(15,23,42,0.06)">
      ${bodyHtml}
    </div>
  </div>`;

  return sendEmail({
    to: input.to,
    bcc: input.bcc,
    subject: input.subject,
    html: input.customHtml || defaultCardHtml,
    webhookBody: {
      template: input.template,
      subject: input.subject,
      message: input.message,
    },
    attachments: input.attachments,
    idempotencyKey: input.idempotencyKey,
    organizationId: input.organizationId,
    metadata: input.metadata,
    allowPlatformFallback: input.allowPlatformFallback,
  });
}

export async function sendOfferEmail(input: {
  to: string;
  subject?: string | null;
  contactName: string;
  campaignName: string;
  clientMessage?: string | null;
  validUntil?: string | null;
  publicUrl: string;
  locationSelection: boolean;
  logoUrl: string;
  organizationName?: string;
  salespersonName: string;
  salespersonEmail: string;
  salespersonPhone?: string | null;
  salespersonRole?: string | null;
  salespersonPhotoUrl?: string | null;
  idempotencyKey?: string;
  organizationId?: string;
  metadata?: Record<string, unknown>;
}): Promise<EmailDeliveryResult> {
  const subject = input.subject?.trim() || `Nabídka ${input.organizationName || ''} – ${input.campaignName}`;
  const safeSalutation = escapeHtml(formatCzechBusinessSalutation(input.contactName));
  const safeCampaign = escapeHtml(input.campaignName);
  const clientMessage = (input.clientMessage || 'Připravili jsme pro Vás novou nabídku.')
    .trim()
    .replace(/^Dobrý den,\s*[^,\n]+,\s*/i, '');
  const safeMessage = escapeHtml(clientMessage);
  const safeUrl = escapeHtml(input.publicUrl);
  const safeLogoUrl = escapeHtml(input.logoUrl);
  const safeSalespersonName = escapeHtml(input.salespersonName);
  const safeSalespersonEmail = escapeHtml(input.salespersonEmail);
  const safeSalespersonPhone = input.salespersonPhone ? escapeHtml(input.salespersonPhone) : '';
  const safeSalespersonRole = escapeHtml(input.salespersonRole || 'Obchodní kontakt');
  const initials = input.salespersonName.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join('').toUpperCase();
  const salespersonAvatar = input.salespersonPhotoUrl
    ? `<img src="${escapeHtml(input.salespersonPhotoUrl)}" width="64" height="64" alt="${safeSalespersonName}" style="display:block;width:64px;height:64px;border-radius:999px;object-fit:cover;border:2px solid #bae6fd">`
    : `<div style="width:64px;height:64px;border-radius:999px;background:#0f172a;color:#ffffff;font-size:20px;font-weight:700;line-height:64px;text-align:center">${escapeHtml(initials || 'OK')}</div>`;
  const validity = input.validUntil
    ? `<p style="margin:0 0 20px;color:#475569">Nabídka je platná do <strong>${escapeHtml(input.validUntil)}</strong>.</p>`
    : '';
  const phaseNote = input.locationSelection
    ? '<p style="margin:0 0 20px;padding:12px 16px;border-radius:10px;background:#fff7ed;color:#9a3412"><strong>Nezávazná fáze bez cen:</strong> nejprve si vyberete vhodné navigační body. Přesnou cenovou nabídku obdržíte až po jejich odsouhlasení.</p>'
    : '';

  const bccEmails = offerBccRecipients(input, process.env.EMAIL_BCC);

  return sendEmail({
    to: input.to,
    bcc: bccEmails,
    subject,
    html: `<div style="margin:0;background:#f1f5f9;padding:32px 16px;font-family:Arial,sans-serif;color:#0f172a">
      <div style="max-width:640px;margin:0 auto;border-radius:16px;background:#ffffff;padding:32px;box-shadow:0 1px 3px rgba(15,23,42,.12)">
        ${safeLogoUrl ? `<img src="${safeLogoUrl}" width="190" alt="${escapeHtml(input.organizationName || 'Dodavatel nabídky')}" style="display:block;width:190px;max-width:100%;height:auto;margin:0 0 22px">` : `<p style="font-weight:700">${escapeHtml(input.organizationName || 'Dodavatel nabídky')}</p>`}
        <h1 style="margin:0 0 20px;font-size:26px;line-height:1.25">${safeCampaign}</h1>
        <p style="margin:0 0 16px">Dobrý den, ${safeSalutation},</p>
        <p style="margin:0 0 20px;white-space:pre-line;color:#334155">${safeMessage}</p>
        ${phaseNote}
        ${validity}
        <p style="margin:28px 0"><a href="${safeUrl}" style="display:inline-block;border-radius:10px;background:#0f172a;padding:13px 20px;color:#ffffff;text-decoration:none;font-weight:700">Otevřít nabídku</a></p>
        <p style="margin:0;font-size:12px;line-height:1.5;color:#64748b">Pokud tlačítko nefunguje, zkopírujte tento odkaz do prohlížeče:<br><a href="${safeUrl}" style="color:#0369a1;word-break:break-all">${safeUrl}</a></p>
        <div style="margin-top:28px;padding-top:22px;border-top:1px solid #e2e8f0">
          <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
            <td style="padding-right:16px;vertical-align:middle">${salespersonAvatar}</td>
            <td style="vertical-align:middle">
              <p style="margin:0 0 3px;font-size:16px;font-weight:700;color:#0f172a">${safeSalespersonName}</p>
              <p style="margin:0 0 6px;font-size:12px;color:#64748b">${safeSalespersonRole}</p>
              <p style="margin:0;font-size:13px"><a href="mailto:${safeSalespersonEmail}" style="color:#0369a1;text-decoration:none">${safeSalespersonEmail}</a>${safeSalespersonPhone ? ` &nbsp;·&nbsp; <a href="tel:${safeSalespersonPhone.replace(/\s/g, '')}" style="color:#0369a1;text-decoration:none">${safeSalespersonPhone}</a>` : ''}</p>
            </td>
          </tr></table>
        </div>
      </div>
    </div>`,
    webhookBody: {
      template: 'offer',
      subject,
      message: input.clientMessage || '',
      offerUrl: input.publicUrl,
    },
    idempotencyKey: input.idempotencyKey,
    organizationId: input.organizationId,
    metadata: input.metadata,
  });
}

export async function sendTenantTestEmail(input: {
  organizationId: string;
  to: string;
  senderName: string;
  fromEmail: string;
  replyTo?: string;
}): Promise<EmailDeliveryResult> {
  const safeName = escapeHtml(input.senderName);
  const safeFrom = escapeHtml(input.fromEmail);
  const safeReplyTo = input.replyTo ? escapeHtml(input.replyTo) : safeFrom;

  return sendEmail({
    to: input.to,
    subject: `Testovací e-mail – ${input.senderName} (Seepoint OS)`,
    bcc: [],
    requireTenantSender: true,
    html: `
      <div style="font-family:Arial,sans-serif;line-height:1.6;color:#0f172a;max-width:580px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:16px">
        <h2 style="margin-top:0;color:#059669">✓ Testovací e-mail byl úspěšně odeslán</h2>
        <p>Tento e-mail ověřuje odesílání ze schránky vaší organizace prostřednictvím Seepoint OS.</p>
        <table style="width:100%;font-size:13px;margin:20px 0;border-collapse:collapse">
          <tr style="border-bottom:1px solid #f1f5f9"><td style="padding:6px 0;color:#64748b">Odesílatel:</td><td style="padding:6px 0;font-weight:bold">${safeName} &lt;${safeFrom}&gt;</td></tr>
          <tr style="border-bottom:1px solid #f1f5f9"><td style="padding:6px 0;color:#64748b">Odpovědět komu (Reply-To):</td><td style="padding:6px 0;font-weight:bold">${safeReplyTo}</td></tr>
          <tr style="border-bottom:1px solid #f1f5f9"><td style="padding:6px 0;color:#64748b">Příjemce:</td><td style="padding:6px 0;font-weight:bold">${escapeHtml(input.to)}</td></tr>
          <tr><td style="padding:6px 0;color:#64748b">Datum:</td><td style="padding:6px 0">${new Date().toLocaleString('cs-CZ', { timeZone: 'Europe/Prague' })}</td></tr>
        </table>
        <p style="font-size:12px;color:#94a3b8;margin-bottom:0">Odesláno prostřednictvím Seepoint OS.</p>
      </div>
    `,
    webhookBody: { template: 'test' },
    organizationId: input.organizationId,
    metadata: { isTest: true },
  });
}

async function sendEmail(input: {
  to: string;
  bcc?: string | string[];
  subject: string;
  html: string;
  webhookBody: Record<string, unknown>;
  attachments?: EmailAttachment[];
  idempotencyKey?: string;
  organizationId?: string;
  metadata?: Record<string, unknown>;
  requireTenantSender?: boolean;
  allowPlatformFallback?: boolean;
}): Promise<EmailDeliveryResult> {
  const attachments = input.attachments ?? [];
  const attachmentBytes = attachments.reduce((sum, attachment) => sum + attachment.content.byteLength, 0);
  if (attachmentBytes > 20 * 1024 * 1024) throw new Error('Přílohy e-mailu překračují bezpečný limit 20 MB.');
  for (const attachment of attachments) {
    if (!attachment.filename || attachment.filename.length > 180 || /[\r\n]/.test(attachment.filename)) {
      throw new Error('Název přílohy není platný.');
    }
    if (!/^[\w.+-]+\/[\w.+-]+$/.test(attachment.contentType)) {
      throw new Error('Typ přílohy není platný.');
    }
  }

  const defaultFrom = 'SeePOINT <info@seepoint.cz>';
  // A tenant's explicitly authorized Gmail takes precedence over platform transports.
  const gmailSender = input.organizationId ? await tenantGmailSender(input.organizationId) : null;
  if (gmailSender && input.organizationId) {
    const bcc = emailBccRecipients(input);
    validateEmailInput({ ...input, bcc });
    const skipped = skippedEmailProvider();
    if (skipped) return { status: 'skipped', provider: skipped };
    const sent = await sendThroughTenantGmail(input.organizationId, { to: input.to, bcc, subject: input.subject, html: input.html, attachments });
    await prisma.emailLog.create({ data: {
      organizationId: input.organizationId, providerMessageId: sent.messageId,
      recipient: input.to, from: sent.from, subject: input.subject,
      template: String(input.webhookBody.template || 'general'), status: 'SENT',
      metadata: { ...input.metadata, provider: 'gmail' },
    } }).catch(() => console.warn('[email] Gmail sent, but delivery log could not be saved.'));
    return { status: 'sent', provider: 'gmail', messageId: sent.messageId };
  }
  let rawFrom = process.env.EMAIL_FROM?.trim() || defaultFrom;
  const fromName = process.env.EMAIL_FROM_NAME?.trim();
  if (fromName && !rawFrom.includes('<') && !rawFrom.includes('>')) {
    rawFrom = `${fromName} <${rawFrom}>`;
  }
  let from = rawFrom;
  let replyTo: string | undefined = process.env.EMAIL_REPLY_TO?.trim() || undefined;
  let resendApiKey = process.env.RESEND_API_KEY;
  let tenantSenderVerified = false;

  if (input.organizationId) {
    try {
      const emailSettings = await prisma.organizationEmailSettings.findUnique({
        where: { organizationId: input.organizationId },
      });

      if (emailSettings && emailSettings.status === 'VERIFIED') {
        tenantSenderVerified = true;
        from = `${emailSettings.senderName} <${emailSettings.fromEmail}>`;
        replyTo = emailSettings.replyTo || (input.organizationId === 'org_seepoint_default' ? replyTo : emailSettings.fromEmail);
        if (emailSettings.encryptedSendingApiKey) {
          try {
            resendApiKey = decryptTenantCredential(emailSettings.encryptedSendingApiKey);
          } catch (err) {
            console.warn('[email] Failed decrypting tenant sending key, using management key:', err);
          }
        }
      }
    } catch (err) {
      console.warn('[email] Error loading tenant email settings:', err);
    }
  }

  if (input.requireTenantSender && (!tenantSenderVerified || !resendApiKey)) {
    throw new Error('Test vyžaduje ověřenou firemní doménu a dostupné odesílání přes Resend.');
  }

  if (from.length > 320 || /[\r\n]/.test(from)) throw new Error('Adresa odesílatele není platná.');
  const bccList = emailBccRecipients(input, process.env.EMAIL_BCC);
  validateEmailInput({ to: input.to, bcc: bccList, subject: input.subject, html: input.html, idempotencyKey: input.idempotencyKey });

  const skippedProvider = skippedEmailProvider();
  if (skippedProvider) {
    console.info(`[email] Delivery skipped in ${skippedProvider} environment`, { template: input.webhookBody.template });
    return { status: 'skipped', provider: skippedProvider };
  }
  if (!input.allowPlatformFallback && input.organizationId && input.organizationId !== 'org_seepoint_default' && (!tenantSenderVerified || !resendApiKey)) {
    throw new Error('Nejprve nastavte a ověřte odesílatele e-mailů vaší organizace.');
  }
  ensureEmailConfigured();

  if (resendApiKey) {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${resendApiKey}`,
        'content-type': 'application/json',
        ...(input.idempotencyKey ? { 'Idempotency-Key': input.idempotencyKey } : {}),
      },
      signal: AbortSignal.timeout(EMAIL_TIMEOUT_MS),
      body: JSON.stringify({
        from,
        to: [input.to],
        ...(replyTo ? { reply_to: replyTo } : {}),
        ...(bccList.length > 0 ? { bcc: bccList } : {}),
        subject: input.subject,
        html: input.html,
        ...(attachments.length > 0 ? { attachments: attachments.map((attachment) => ({ filename: attachment.filename, content: attachment.content.toString('base64') })) } : {}),
      }),
    });
    if (!response.ok) {
      const result = await response.json().catch(() => null) as { message?: string } | null;
      console.warn('[email] Resend rejected the message', {
        status: response.status,
        message: result?.message ?? response.statusText,
      });
      throw new Error('E-mail se nepodařilo odeslat. Zkuste to prosím znovu.');
    }
    const result = await response.json().catch(() => null) as { id?: string } | null;
    const messageId = result?.id;

    if (input.organizationId) {
      await prisma.emailLog.create({
        data: {
          organizationId: input.organizationId,
          providerMessageId: messageId || null,
          recipient: input.to,
          from,
          subject: input.subject,
          template: String(input.webhookBody?.template || 'general'),
          status: 'SENT',
          metadata: (input.metadata as object) || null,
        },
      }).catch((logErr) => console.warn('[email] Failed recording EmailLog:', logErr));
    }

    return { status: 'sent', provider: 'resend', messageId };
  }

  if (process.env.EMAIL_WEBHOOK_URL) {
    const webhookUrl = new URL(process.env.EMAIL_WEBHOOK_URL);
    if (webhookUrl.protocol !== 'https:') throw new Error('E-mailový webhook musí používat HTTPS.');
    const response = await fetch(webhookUrl, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${process.env.EMAIL_WEBHOOK_SECRET ?? ''}`,
      },
      signal: AbortSignal.timeout(EMAIL_TIMEOUT_MS),
      body: JSON.stringify({
        to: input.to,
        bcc: bccList,
        ...input.webhookBody,
        ...(input.idempotencyKey ? { idempotencyKey: input.idempotencyKey } : {}),
        ...(attachments.length > 0 ? { attachments: attachments.map((attachment) => ({ filename: attachment.filename, contentType: attachment.contentType, contentBase64: attachment.content.toString('base64') })) } : {}),
      }),
    });
    if (!response.ok) throw new Error('E-mail se nepodařilo odeslat přes webhook.');
    const result = await response.json().catch(() => null) as { id?: string; messageId?: string } | null;
    return { status: 'sent', provider: 'webhook', messageId: result?.messageId || result?.id };
  }

  const googleCredentials = googleMailCredentials();
  if (!googleCredentials) {
    throw new Error('Odesílání e-mailů není nakonfigurováno.');
  }

  const tokenResponse = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    signal: AbortSignal.timeout(EMAIL_TIMEOUT_MS),
    body: new URLSearchParams({
      client_id: googleCredentials.clientId,
      client_secret: googleCredentials.clientSecret,
      refresh_token: googleCredentials.refreshToken,
      grant_type: 'refresh_token',
    }),
  });
  const tokenData = await tokenResponse.json() as { access_token?: string; error_description?: string };
  if (!tokenResponse.ok || !tokenData.access_token) {
    console.warn('[email] Google OAuth failed', { status: tokenResponse.status, message: tokenData.error_description || tokenResponse.statusText });
    throw new Error('E-mailovou službu se nepodařilo ověřit.');
  }

  const mimeLines = [
    `From: ${from}`,
    `To: ${input.to}`,
    ...(bccList.length > 0 ? [`Bcc: ${bccList.join(', ')}`] : []),
    `Subject: =?UTF-8?B?${Buffer.from(input.subject).toString('base64')}?=`,
    ...(input.idempotencyKey ? [`X-SeePoint-Idempotency-Key: ${input.idempotencyKey}`] : []),
    'MIME-Version: 1.0',
  ];
  if (attachments.length === 0) {
    mimeLines.push('Content-Type: text/html; charset=UTF-8', '', input.html);
  } else {
    const boundary = `seepoint-${crypto.randomUUID()}`;
    mimeLines.push(
      `Content-Type: multipart/mixed; boundary="${boundary}"`,
      '',
      `--${boundary}`,
      'Content-Type: text/html; charset=UTF-8',
      'Content-Transfer-Encoding: base64',
      '',
      Buffer.from(input.html).toString('base64'),
    );
    for (const attachment of attachments) {
      const safeFilename = attachment.filename.replace(/[^a-zA-Z0-9._-]/g, '_');
      const base64 = attachment.content.toString('base64').replace(/.{1,76}/g, '$&\r\n').trim();
      mimeLines.push(
        `--${boundary}`,
        `Content-Type: ${attachment.contentType}; name="${safeFilename}"`,
        `Content-Disposition: attachment; filename="${safeFilename}"`,
        'Content-Transfer-Encoding: base64',
        '',
        base64,
      );
    }
    mimeLines.push(`--${boundary}--`);
  }
  const mime = mimeLines.join('\r\n');
  const raw = Buffer.from(mime).toString('base64url');
  const gmailResponse = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
    method: 'POST',
    headers: { authorization: `Bearer ${tokenData.access_token}`, 'content-type': 'application/json' },
    signal: AbortSignal.timeout(EMAIL_TIMEOUT_MS),
    body: JSON.stringify({ raw }),
  });
  if (!gmailResponse.ok) {
    const result = await gmailResponse.json().catch(() => null) as { error?: { message?: string } } | null;
    console.warn('[email] Gmail rejected the message', { status: gmailResponse.status, message: result?.error?.message || gmailResponse.statusText });
    throw new Error('E-mail se nepodařilo odeslat. Zkuste to prosím znovu.');
  }
  const gmailResult = await gmailResponse.json().catch(() => null) as { id?: string } | null;
  return { status: 'sent', provider: 'gmail', messageId: gmailResult?.id };
}

export async function sendActivationEmail(email: string, url: string): Promise<EmailDeliveryResult> {
  const safeUrl = escapeHtml(url);
  return sendEmail({
    to: email,
    subject: 'Aktivace účtu a pracovního prostoru SeePoint OS',
    html: `
      <div style="margin:0;background:#f1f5f9;padding:32px 16px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;color:#0f172a">
        <div style="max-width:600px;margin:0 auto;border-radius:20px;background:#ffffff;overflow:hidden;border:1px solid #e2e8f0;box-shadow:0 4px 14px rgba(15,23,42,0.06)">
          <div style="background:linear-gradient(135deg,#0f172a 0%,#3b0764 100%);padding:22px 28px;color:#ffffff">
            <span style="font-size:18px;font-weight:900;color:#ffffff">SeePoint OS</span>
            <span style="display:inline-block;margin-left:8px;padding:3px 10px;border-radius:999px;background:rgba(255,255,255,0.12);font-size:11px;font-weight:700;color:#e2e8f0">
              Pozvánka do systému
            </span>
          </div>
          <div style="padding:28px">
            <h2 style="margin:0 0 12px;color:#0f172a;font-size:22px;font-weight:800">Vítejte v SeePoint OS</h2>
            <p style="margin:0 0 18px;color:#334155;font-size:14.5px;line-height:1.6">
              Byl pro Vás připraven uživatelský přístup do platformy pro správu reklamních nosičů, interaktivních nabídek a terénní realizace. Pro nastavení hesla a aktivaci účtu klikněte na tlačítko níže:
            </p>
            <p style="margin:24px 0">
              <a href="${safeUrl}" style="display:inline-block;border-radius:12px;background:#0284c7;padding:13px 26px;color:#ffffff;text-decoration:none;font-weight:700;font-size:14px">
                Aktivovat účet a nastavit heslo &rarr;
              </a>
            </p>
            <div style="margin:22px 0;padding:16px 18px;border-radius:12px;background:#f8fafc;border:1px solid #e2e8f0">
              <p style="margin:0 0 8px;font-size:11px;font-weight:800;text-transform:uppercase;letter-spacing:0.06em;color:#475569">
                Doporučené první kroky po přihlášení
              </p>
              <p style="margin:0 0 4px;font-size:13px;color:#334155">1. Doplňte logo a fakturační údaje firmy v <strong>Nastavení firmy</strong>.</p>
              <p style="margin:0 0 4px;font-size:13px;color:#334155">2. Nahrajte nebo naimportujte první reklamní nosiče.</p>
              <p style="margin:0;font-size:13px;color:#334155">3. Vytvořte první interaktivní nabídku s mapou a Street View.</p>
            </div>
            <p style="margin:0;font-size:12px;line-height:1.5;color:#64748b">
              Pokud tlačítko nefunguje, zkopírujte tento odkaz do prohlížeče:<br>
              <a href="${safeUrl}" style="color:#0284c7;word-break:break-all">${safeUrl}</a>
            </p>
            <hr style="border:none;border-top:1px solid #f1f5f9;margin:22px 0">
            <p style="font-size:11.5px;color:#94a3b8;margin:0">
              Potřebujete poradit se začátkem? Jsme Vám k dispozici na <a href="mailto:info@seepoint.cz" style="color:#64748b">info@seepoint.cz</a> nebo tel. <strong>+420 777 807 717</strong>.
            </p>
          </div>
        </div>
      </div>
    `,
    webhookBody: { template: 'activation', activationUrl: url },
  });
}

export async function sendPasswordResetEmail(email: string, url: string): Promise<EmailDeliveryResult> {
  const safeUrl = escapeHtml(url);
  return sendEmail({
    to: email,
    subject: 'Obnovení hesla SeePoint',
    html: `
      <div style="font-family:Arial,sans-serif;line-height:1.6;color:#0f172a;max-width:580px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:16px;background:#ffffff">
        <h2 style="margin-top:0;color:#0f172a;font-size:20px;font-weight:800">Obnovení přístupového hesla</h2>
        <p style="color:#334155;font-size:14px">Obdrželi jsme žádost o nastavení nového hesla k Vašemu účtu SeePoint. Pro pokračování klikněte na tlačítko níže:</p>
        <p style="margin:24px 0">
          <a href="${safeUrl}" style="display:inline-block;border-radius:12px;background:#0284c7;padding:12px 24px;color:#ffffff;text-decoration:none;font-weight:700;font-size:14px">Nastavit nové heslo</a>
        </p>
        <p style="margin:0;font-size:12px;line-height:1.5;color:#64748b">
          Pokud tlačítko nefunguje, zkopírujte tento odkaz do prohlížeče:<br>
          <a href="${safeUrl}" style="color:#0284c7;word-break:break-all">${safeUrl}</a>
        </p>
        <hr style="border:none;border-top:1px solid #f1f5f9;margin:24px 0">
        <p style="font-size:11px;color:#94a3b8;margin:0">Pokud jste o obnovu hesla nežádali, Vaše heslo zůstává beze změny a tento e-mail můžete ignorovat.</p>
      </div>
    `,
    webhookBody: { template: 'password-reset', resetUrl: url },
  });
}

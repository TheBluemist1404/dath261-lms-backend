import type { MailMessage } from '../../infrastructure/mail/mailer.js';

interface PasswordResetEmailInput {
  to: string;
  firstName: string | null;
  link: string;
  ttlMinutes: number;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function buildPasswordResetEmail({
  to,
  firstName,
  link,
  ttlMinutes,
}: PasswordResetEmailInput): MailMessage {
  const greeting = firstName?.trim() ? `Hi ${firstName.trim()},` : 'Hi,';
  const text = [
    greeting,
    '',
    'Someone asked to reset the password for your Nodus account.',
    `Open this link to choose a new password. It works once and expires in ${ttlMinutes} minutes:`,
    '',
    link,
    '',
    "If you didn't ask for this, ignore this email. Your password stays the same.",
  ].join('\n');

  const safeLink = escapeHtml(link);
  const html = `<!doctype html>
<html><body style="margin:0;padding:24px;background:#f6f1e7;font-family:Arial,Helvetica,sans-serif;color:#111">
<div style="max-width:520px;margin:0 auto;background:#fff;border:2px solid #111;box-shadow:4px 4px 0 #111;padding:24px">
<h1 style="margin:0 0 16px;font-size:20px">Reset your Nodus password</h1>
<p>${escapeHtml(greeting)}</p>
<p>Someone asked to reset the password for your Nodus account. This link works once and expires in ${ttlMinutes} minutes.</p>
<p style="margin:24px 0"><a href="${safeLink}" style="display:inline-block;background:#111;color:#fff;padding:12px 20px;text-decoration:none;font-weight:bold;border:2px solid #111">Choose a new password</a></p>
<p style="font-size:13px;word-break:break-all">Or paste this link into your browser:<br>${safeLink}</p>
<p style="font-size:13px;color:#555">If you didn't ask for this, ignore this email. Your password stays the same.</p>
</div></body></html>`;

  return { to, subject: 'Reset your Nodus password', text, html };
}

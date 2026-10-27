import fs from 'node:fs';
import path from 'node:path';
import nodemailer from 'nodemailer';

export const DEFAULT_EMAIL_SUBJECT = 'Lab report {{bill_no}}';
export const DEFAULT_EMAIL_BODY = `Dear {{patient_name}},

Your lab report is ready. Please find the PDF attached.

Bill: {{bill_no}}
Institution: {{institution_name}}

Regards
{{lab_name}}`;

export type EmailSettingsOverride = {
  fromName?: string;
  fromAddress?: string;
  appPassword?: string;
  subjectTemplate?: string;
  bodyTemplate?: string;
};

function pickSetting(settings: Record<string, string>, key: string, fallback = '') {
  return String(settings?.[key] ?? fallback ?? '').trim();
}

export function stripAppPassword(value: any) {
  return String(value || '').replace(/\s+/g, '');
}

export function isGmailConfigured(settings: Record<string, string>, override: EmailSettingsOverride = {}) {
  const from = String(override.fromAddress ?? settings['email.fromAddress'] ?? '').trim();
  const pass = stripAppPassword(override.appPassword ?? settings['email.appPassword'] ?? '');
  return !!from && from.includes('@') && !!pass;
}

export function fillEmailTemplate(template: string, vars: Record<string, string>) {
  return String(template || '').replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_, key) => {
    const value = vars[String(key || '')];
    return value == null ? '' : String(value);
  });
}

function validEmail(value: any) {
  const text = String(value || '').trim();
  return text.includes('@') ? text : '';
}

export function normalizeEmailRecipientDefault(value: any): 'patient' | 'consultant_institution' {
  const raw = String(value || '').trim().toLowerCase().replace(/[\s/-]+/g, '_');
  if (raw === 'consultant' || raw === 'institution' || raw === 'consultant_institution' || raw === 'consultant_or_institution') {
    return 'consultant_institution';
  }
  return 'patient';
}

export type EmailRecipientChoice = { key: 'consultant' | 'institution'; label: string; email: string };

export function reportEmailRecipientChoices(report: any): EmailRecipientChoice[] {
  const consultantEmail = validEmail(report?.consultant_email);
  const institutionEmail = validEmail(report?.institution_email);
  const consultantName = String(report?.consultant_name || 'Consultant').trim() || 'Consultant';
  const institutionName = String(report?.institution_name || 'Institution').trim() || 'Institution';
  const choices: EmailRecipientChoice[] = [];
  if (consultantEmail) choices.push({ key: 'consultant', label: consultantName, email: consultantEmail });
  if (institutionEmail && institutionEmail.toLowerCase() !== consultantEmail.toLowerCase()) {
    choices.push({ key: 'institution', label: institutionName, email: institutionEmail });
  } else if (institutionEmail && !consultantEmail) {
    choices.push({ key: 'institution', label: institutionName, email: institutionEmail });
  }
  return choices;
}

export function reportEmailVars(report: any, settings: Record<string, string> = {}) {
  const name = [report?.patient_title, report?.patient_name || report?.name]
    .map((x: any) => String(x || '').trim())
    .filter(Boolean)
    .join(' ')
    .trim() || 'Patient';
  return {
    patient_name: name,
    bill_no: String(report?.bill_no || '').trim(),
    report_title: String(report?.report_title || report?.billing_master_name || report?.template_name || '').trim(),
    lab_name: pickSetting(settings, 'org.name', 'Lab'),
    patient_no: String(report?.patient_no || '').trim(),
    specimen_no: String(report?.specimen_no || '').trim(),
    institution_name: String(report?.institution_name || report?.clinic || '').trim(),
    consultant_name: String(report?.consultant_name || '').trim()
  };
}

export function composeReportEmail(report: any, settings: Record<string, string> = {}) {
  const vars = reportEmailVars(report, settings);
  const subjectTemplate = pickSetting(settings, 'email.subjectTemplate') || DEFAULT_EMAIL_SUBJECT;
  const bodyTemplate = String(settings['email.bodyTemplate'] || '').trim() || DEFAULT_EMAIL_BODY;
  const recipientDefault = normalizeEmailRecipientDefault(settings['email.recipientDefault']);
  const patientEmail = validEmail(report?.patient_email || report?.email);
  const recipients = reportEmailRecipientChoices(report);
  const askWho = recipientDefault === 'consultant_institution' && recipients.length > 1;
  let to = patientEmail;
  if (recipientDefault === 'consultant_institution') {
    if (askWho) to = '';
    else if (recipients.length === 1) to = recipients[0].email;
    else to = validEmail(report?.institution_email) || validEmail(report?.consultant_email) || '';
  }
  return {
    to,
    subject: fillEmailTemplate(subjectTemplate, vars),
    body: fillEmailTemplate(bodyTemplate, vars),
    fromAddress: pickSetting(settings, 'email.fromAddress'),
    fromName: pickSetting(settings, 'email.fromName') || pickSetting(settings, 'org.name'),
    configured: isGmailConfigured(settings),
    patientName: vars.patient_name,
    billNo: vars.bill_no,
    recipientDefault,
    askWho,
    recipients,
    patientEmail,
    consultantEmail: validEmail(report?.consultant_email),
    institutionEmail: validEmail(report?.institution_email),
    consultantName: String(report?.consultant_name || '').trim(),
    institutionName: String(report?.institution_name || '').trim()
  };
}

function isAuthFailure(err: any) {
  const blob = `${err?.code || ''} ${err?.responseCode || ''} ${err?.response || ''} ${err?.message || ''}`;
  return /EAUTH|535|534|Username and Password not accepted|Invalid login|Application-specific password/i.test(blob);
}

function friendlyMailError(err: any) {
  if (isAuthFailure(err)) {
    return 'Gmail rejected the login. Use a Google App Password (Google Account → Security → App passwords), not your normal Gmail password. 2-Step Verification must be on.';
  }
  const blob = `${err?.code || ''} ${err?.message || ''}`;
  if (/ENOTFOUND|ECONNECTION|ETIMEDOUT|ESOCKET|ECONNREFUSED/i.test(blob)) {
    return 'Could not reach Gmail SMTP. Check the internet connection and try again.';
  }
  const raw = String(err?.message || err || 'Unable to send email.').replace(/pass(word)?\s*[=:].*/gi, '').trim();
  return raw.slice(0, 400) || 'Unable to send email.';
}

function fromHeader(fromName: string, fromAddress: string) {
  const address = String(fromAddress || '').trim();
  const name = String(fromName || '').replace(/["<>]/g, '').trim();
  return name ? `"${name}" <${address}>` : address;
}

export async function sendGmail(options: {
  fromAddress: string;
  fromName?: string;
  appPassword: string;
  to: string;
  subject: string;
  body: string;
  attachments?: Array<{ filename: string; path: string }>;
}) {
  const user = String(options.fromAddress || '').trim();
  const pass = stripAppPassword(options.appPassword);
  const to = String(options.to || '').trim();
  if (!user || !user.includes('@') || !pass) {
    throw new Error('Gmail is not configured. Open Settings & Backup, enter the Gmail address and App Password, then Save.');
  }
  if (!to || !to.includes('@')) throw new Error('Enter a valid recipient email address.');

  const mail = {
    from: fromHeader(String(options.fromName || ''), user),
    to,
    subject: String(options.subject || '').trim() || 'Lab report',
    text: String(options.body || ''),
    attachments: (options.attachments || []).filter((item) => item?.path && fs.existsSync(item.path)).map((item) => ({
      filename: String(item.filename || path.basename(item.path)),
      path: item.path
    }))
  };

  const sendWith = async (port: number, secure: boolean) => {
    const transporter = nodemailer.createTransport({
      host: 'smtp.gmail.com',
      port,
      secure,
      auth: { user, pass }
    });
    try {
      await transporter.sendMail(mail);
    } finally {
      transporter.close();
    }
  };

  try {
    await sendWith(465, true);
  } catch (err: any) {
    if (isAuthFailure(err)) throw new Error(friendlyMailError(err));
    try {
      await sendWith(587, false);
    } catch (err2: any) {
      throw new Error(friendlyMailError(err2));
    }
  }
}

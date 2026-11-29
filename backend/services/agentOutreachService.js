// backend/services/agentOutreachService.js
const { pool } = require('../config/db');

const tableColumnsCache = new Map();

async function getTableColumns(tableName) {
  if (tableColumnsCache.has(tableName)) {
    return tableColumnsCache.get(tableName);
  }
  const res = await pool.query(
    `SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1`,
    [tableName]
  );
  const cols = new Set(res.rows.map((r) => r.column_name));
  tableColumnsCache.set(tableName, cols);
  return cols;
}

function isRealPhone(raw) {
  const str = String(raw || '').trim();
  if (!str) return false;
  if (/doğrulan|belirtilmedi|yok|unknown/i.test(str)) return false;
  const digits = str.replace(/\D/g, '');
  return digits.length >= 7;
}

function isRealEmail(raw) {
  const str = String(raw || '').trim();
  if (!str) return false;
  if (/doğrulan|belirtilmedi|yok|unknown/i.test(str)) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(str);
}

function cleanStringArray(arr) {
  return Array.from(
    new Set(
      (Array.isArray(arr) ? arr : [])
        .map((v) => String(v || '').replace(/^#/, '').trim().toLocaleLowerCase('tr-TR'))
        .filter(Boolean)
    )
  );
}

// --- GELECEKTEKİ GERÇEK SMS ADAPTÖRÜ ---
async function sendSmsAdapter({ to, message, requestId, providerName }) {
  // TODO: Gerçek SMS sağlayıcısı (Netgsm / İleti Merkezi / Twilio) burada çağrılacak
  console.log(`[SIMULATED SMS] -> ${to} (${providerName}) [REQ-${requestId || '-'}]: ${message}`);
  return {
    channel: 'SMS',
    status: 'SIMULATED_SENT',
    to,
    message,
    sentAt: new Date().toISOString()
  };
}

// --- GELECEKTEKİ GERÇEK E-POSTA ADAPTÖRÜ ---
async function sendEmailAdapter({ to, subject, message, requestId, providerName }) {
  // TODO: Gerçek E-posta sağlayıcısı (SMTP / Resend / SendGrid) burada çağrılacak
  console.log(`[SIMULATED EMAIL] -> ${to} (${providerName}) [REQ-${requestId || '-'}] | Konu: ${subject}`);
  return {
    channel: 'EMAIL',
    status: 'SIMULATED_SENT',
    to,
    subject,
    message,
    sentAt: new Date().toISOString()
  };
}

// Gönderilen SMS / E-posta mesajlarını Admin "İşlem Log" (notifications) tablosuna kaydet
async function logNotificationToDb({ requestId, recipient, body, status }) {
  try {
    const cols = await getTableColumns('notifications');
    if (cols.size === 0) return;

    const record = {};
    if (cols.has('request_id') && requestId) record.request_id = Number(requestId) || null;
    if (cols.has('recipient_phone')) record.recipient_phone = recipient;
    if (cols.has('recipient_type')) record.recipient_type = 'PROVIDER';
    if (cols.has('message_body')) record.message_body = body;
    if (cols.has('sent_status')) record.sent_status = status;

    const keys = Object.keys(record);
    if (keys.length === 0) return;

    const placeholders = keys.map((_, idx) => `$${idx + 1}`).join(', ');
    await pool.query(
      `INSERT INTO notifications (${keys.join(', ')}) VALUES (${placeholders})`,
      keys.map((k) => record[k])
    );
  } catch (err) {
    console.warn('[AGENT OUTREACH] notifications log yazma uyarısı:', err.message);
  }
}

// Mesaj gönderilen AI öneri sağlayıcısını service_providers tablosuna kaydet veya güncelle
async function saveOrUpdateProvider({ candidate, request }) {
  const cols = await getTableColumns('service_providers');

  const name = String(candidate.name || 'AI Önerilen Sağlayıcı').trim();
  const validPhone = isRealPhone(candidate.phone) ? String(candidate.phone).trim() : null;
  const validEmail = isRealEmail(candidate.email) ? String(candidate.email).trim() : null;
  const location = String(candidate.location || request?.location || '').trim();
  const sourceText = String(candidate.source || 'AI_AGENT').trim();
  const reasonText = String(candidate.reason || '').trim();

  const mergedKeywords = cleanStringArray([
    candidate.matchedTag,
    ...(Array.isArray(request?.tags) ? request.tags : []),
    ...(Array.isArray(candidate.keywords) ? candidate.keywords : [])
  ]);
  const finalKeywords = mergedKeywords.length > 0 ? mergedKeywords : ['genel hizmet'];

  const mergedTags = Array.from(
    new Set(
      [candidate.matchedTag, ...(Array.isArray(request?.tags) ? request.tags : [])]
        .map((t) => String(t || '').replace(/^#/, '').trim())
        .filter(Boolean)
    )
  );

  // 1) Mevcut sağlayıcı kontrolü (telefon > e-posta > firma adı)
  let existing = null;
  if (validPhone) {
    const r = await pool.query('SELECT * FROM service_providers WHERE phone = $1 LIMIT 1', [validPhone]);
    existing = r.rows[0] || null;
  }
  if (!existing && validEmail) {
    const r = await pool.query('SELECT * FROM service_providers WHERE LOWER(email) = LOWER($1) LIMIT 1', [validEmail]);
    existing = r.rows[0] || null;
  }
  if (!existing) {
    const r = await pool.query('SELECT * FROM service_providers WHERE LOWER(name) = LOWER($1) LIMIT 1', [name]);
    existing = r.rows[0] || null;
  }

  if (existing) {
    const updates = [];
    const values = [];

    if (validEmail && !existing.email && cols.has('email')) {
      values.push(validEmail);
      updates.push(`email = $${values.length}`);
    }
    if (validPhone && (!existing.phone || String(existing.phone).startsWith('EPOSTA-')) && cols.has('phone')) {
      values.push(validPhone);
      updates.push(`phone = $${values.length}`);
    }
    if (cols.has('service_keywords')) {
      const nextKeywords = cleanStringArray([...(existing.service_keywords || []), ...finalKeywords]);
      values.push(nextKeywords);
      updates.push(`service_keywords = $${values.length}`);
    }
    if (cols.has('tags') && mergedTags.length > 0) {
      const nextTags = Array.from(new Set([...(existing.tags || []), ...mergedTags]));
      values.push(nextTags);
      updates.push(`tags = $${values.length}`);
    }
    if (location && !existing.address && cols.has('address')) {
      values.push(location);
      updates.push(`address = $${values.length}`);
    }

    if (updates.length > 0) {
      values.push(existing.id);
      const updRes = await pool.query(
        `UPDATE service_providers SET ${updates.join(', ')} WHERE id = $${values.length} RETURNING *`,
        values
      );
      return { provider: updRes.rows[0], providerStatus: 'UPDATED' };
    }
    return { provider: existing, providerStatus: 'EXISTING' };
  }

  // 2) Yeni sağlayıcı kaydı oluştur
  const phoneToStore = validPhone || `EPOSTA-${Date.now().toString().slice(-6)}`;
  const record = {
    name,
    phone: phoneToStore
  };

  if (cols.has('email')) record.email = validEmail;
  if (cols.has('service_keywords')) record.service_keywords = finalKeywords;
  if (cols.has('communication_channels')) {
    const channels = [];
    if (validPhone) channels.push('PHONE', 'SMS', 'WHATSAPP');
    if (validEmail) channels.push('EMAIL');
    record.communication_channels = channels.length ? channels : ['PHONE', 'SMS', 'EMAIL'];
  }
  if (cols.has('priority_score')) record.priority_score = 100;
  if (cols.has('tags')) record.tags = mergedTags;
  if (cols.has('source')) record.source = 'AI_AGENT';
  if (cols.has('address')) record.address = location || null;
  if (cols.has('description')) {
    record.description = [reasonText, sourceText ? `Kaynak: ${sourceText}` : ''].filter(Boolean).join(' | ');
  }

  const keys = Object.keys(record);
  const placeholders = keys.map((_, idx) => `$${idx + 1}`).join(', ');
  const insRes = await pool.query(
    `INSERT INTO service_providers (${keys.join(', ')}) VALUES (${placeholders}) RETURNING *`,
    keys.map((k) => record[k])
  );

  return { provider: insRes.rows[0], providerStatus: 'CREATED' };
}

async function saveProviderAndSendOutreach({ candidate = {}, request = {}, channels = ['SMS', 'EMAIL'], customMessage = '' }) {
  const name = String(candidate.name || '').trim();
  if (!name) {
    const err = new Error('Sağlayıcı firma adı boş olamaz.');
    err.statusCode = 400;
    throw err;
  }

  const requestedChannels = Array.isArray(channels) && channels.length > 0
    ? channels.map((c) => String(c).toUpperCase())
    : ['SMS', 'EMAIL'];

  const wantSms = requestedChannels.includes('SMS');
  const wantEmail = requestedChannels.includes('EMAIL');
  const validPhone = isRealPhone(candidate.phone) ? String(candidate.phone).trim() : null;
  const validEmail = isRealEmail(candidate.email) ? String(candidate.email).trim() : null;

  if (wantSms && !wantEmail && !validPhone) {
    const err = new Error('Geçerli telefon numarası yok. Karttaki "Düzenle" butonundan telefon girip tekrar deneyin.');
    err.statusCode = 400;
    throw err;
  }
  if (wantEmail && !wantSms && !validEmail) {
    const err = new Error('Geçerli e-posta adresi yok. Karttaki "Düzenle" butonundan e-posta girip tekrar deneyin.');
    err.statusCode = 400;
    throw err;
  }
  if (!validPhone && !validEmail) {
    const err = new Error('Mesaj göndermek için geçerli bir telefon veya e-posta adresi gerekli. "Düzenle" ile ekleyebilirsiniz.');
    err.statusCode = 400;
    throw err;
  }

  // 1) Sağlayıcıyı sisteme kaydet (veya güncelle)
  const { provider, providerStatus } = await saveOrUpdateProvider({ candidate, request });

  // 2) Mesaj metnini hazırla
  const reqId = request?.id || '';
  const reqLoc = String(request?.location || candidate.location || 'bölgeniz').trim();
  const reqText = String(request?.raw_text || candidate.matchedTag || 'hizmet talebi').trim();
  const finalMessage = String(customMessage || '').trim() ||
    `Merhaba ${name}, Mobool üzerinden ${reqLoc} bölgesinde "${reqText}" konulu yeni bir müşteri talebi (#REQ-${reqId}) bulunmaktadır. Hizmet verebilirseniz dönüşünüzü rica ederiz.`;

  const dispatches = [];
  const warnings = [];

  // 3) Simülasyon SMS gönderimi + İşlem Log kaydı
  if (wantSms) {
    if (validPhone) {
      const smsRes = await sendSmsAdapter({
        to: validPhone,
        message: finalMessage,
        requestId: reqId,
        providerName: name
      });
      dispatches.push(smsRes);
      await logNotificationToDb({
        requestId: reqId,
        recipient: validPhone,
        body: `[SIMÜLASYON SMS | AI Öneri: ${name}] ${finalMessage}`,
        status: 'SIMULATED_SMS'
      });
    } else {
      warnings.push('Geçerli telefon numarası olmadığı için SMS atlandı.');
    }
  }

  // 4) Simülasyon E-posta gönderimi + İşlem Log kaydı
  if (wantEmail) {
    if (validEmail) {
      const subject = `Mobool Yeni Hizmet Talebi (#REQ-${reqId}) - ${reqLoc}`;
      const emailRes = await sendEmailAdapter({
        to: validEmail,
        subject,
        message: finalMessage,
        requestId: reqId,
        providerName: name
      });
      dispatches.push(emailRes);
      await logNotificationToDb({
        requestId: reqId,
        recipient: validEmail,
        body: `[SIMÜLASYON E-POSTA | Konu: ${subject}] ${finalMessage}`,
        status: 'SIMULATED_EMAIL'
      });
    } else {
      warnings.push('Geçerli e-posta adresi olmadığı için e-posta atlandı.');
    }
  }

  return {
    success: true,
    provider,
    providerStatus,
    dispatches,
    warnings
  };
}

module.exports = { saveProviderAndSendOutreach };
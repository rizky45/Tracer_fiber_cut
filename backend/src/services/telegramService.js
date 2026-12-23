'use strict';

const https = require('https');

/**
 * Native Node 16.20.2 HTTPS sender for Telegram Bot API
 * (Node 16 does not enable global fetch by default).
 */
function sendTelegramMessage(botToken, chatId, text) {
  return new Promise((resolve) => {
    if (!botToken || !chatId) {
      resolve({ ok: false, error: 'Token Bot Telegram atau Chat ID belum dikonfigurasi.' });
      return;
    }

    const body = JSON.stringify({
      chat_id: chatId,
      text: String(text || ''),
      parse_mode: 'HTML',
      disable_web_page_preview: false,
    });

    const req = https.request(
      {
        hostname: 'api.telegram.org',
        port: 443,
        path: `/bot${encodeURIComponent(botToken)}/sendMessage`,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body),
        },
        timeout: 10000,
      },
      (res) => {
        let raw = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          raw += chunk;
        });
        res.on('end', () => {
          try {
            const parsed = JSON.parse(raw);
            if (res.statusCode >= 200 && res.statusCode < 300 && parsed.ok) {
              resolve({ ok: true });
            } else {
              resolve({
                ok: false,
                error: parsed.description || `HTTP ${res.statusCode}`,
              });
            }
          } catch {
            resolve({ ok: false, error: `Respons Telegram tidak valid (HTTP ${res.statusCode}).` });
          }
        });
      }
    );

    req.on('timeout', () => {
      req.destroy(new Error('Timeout menghubungi Telegram API.'));
    });

    req.on('error', (err) => {
      resolve({ ok: false, error: err.message || 'Gagal terhubung ke Telegram API.' });
    });

    req.write(body);
    req.end();
  });
}

module.exports = { sendTelegramMessage };

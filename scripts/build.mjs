#!/usr/bin/env node
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { execFileSync } from 'node:child_process';

const root = path.resolve(import.meta.dirname, '..');
const srcPath = path.join(root, 'src', 'app.src.js');
const outPath = path.join(root, 'app.js');
const apiKeyPath = path.join(root, 'api-key.md');

function readUrlFromApiKey() {
  if (!fs.existsSync(apiKeyPath)) return '';
  const content = fs.readFileSync(apiKeyPath, 'utf8');
  const match = content.match(/https:\/\/script\.google\.com\/macros\/s\/[^\s`]+/);
  return match ? match[0] : '';
}

function encryptAesGcm(plaintext, pin) {
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = crypto.pbkdf2Sync(pin, salt, 100000, 32, 'sha256');
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    data: Buffer.concat([encrypted, tag]).toString('base64')
  };
}

async function main() {
  let gasUrl = readUrlFromApiKey();
  let pin = process.env.KOST_PIN || '';

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    if (!gasUrl) {
      gasUrl = (await rl.question('Masukkan URL Web App Google Apps Script: ')).trim();
    } else {
      console.log('URL ditemukan di api-key.md:', gasUrl);
    }
    if (!pin) {
      pin = (await rl.question('Masukkan ADMIN_PIN (harus sama dengan Code.gs): ')).trim();
    }
  } finally {
    rl.close();
  }

  if (!gasUrl || !pin) {
    console.error('Error: URL dan PIN wajib diisi.');
    process.exit(1);
  }

  const encryptedPayload = encryptAesGcm(gasUrl, pin);
  const src = fs.readFileSync(srcPath, 'utf8');
  const built = src
    .replace('__ENCRYPTED_GAS_URL__', JSON.stringify(encryptedPayload))
    .replace('__PUBLIC_GAS_URL__', JSON.stringify(gasUrl));
  fs.writeFileSync(outPath, built, 'utf8');

  if (!process.argv.includes('--no-obfuscate')) {
    try {
      console.log('Meng-obfuscate app.js...');
      execFileSync(
        'npx',
        [
          '--yes',
          'javascript-obfuscator',
          outPath,
          '--output',
          outPath,
          '--compact',
          'true',
          '--control-flow-flattening',
          'true',
          '--string-array',
          'true',
          '--string-array-encoding',
          'base64'
        ],
        { stdio: 'inherit' }
      );
    } catch {
      console.warn('Peringatan: javascript-obfuscator gagal dijalankan, menggunakan output terenkripsi tanpa obfuscation.');
    }
  }

  console.log('Selesai! app.js siap di-push ke GitHub.');
}

main();

/**
 * Backend Google Apps Script untuk Aplikasi Manajemen Kost
 * Copy-paste seluruh isi file ini ke Extensions -> Apps Script di Google Spreadsheet.
 * 1. Jalankan setupDatabase() sekali secara manual untuk membuat/upgrade sheet.
 * 2. Jalankan setupDailyTrigger() sekali untuk mengaktifkan tagihan & pesan WhatsApp otomatis tiap pagi.
 */

const ADMIN_PIN = '101010';

const SHEETS = {
  KAMAR: 'Kamar',
  PENGHUNI: 'Penghuni',
  PEMBAYARAN: 'Pembayaran',
  PENGELUARAN: 'Pengeluaran',
  MASTER_FASILITAS: 'MasterFasilitas',
  PENGATURAN: 'Pengaturan'
};

const HEADERS = {
  Kamar: ['id_kamar', 'nomor_kamar', 'tipe', 'harga_bulanan', 'status', 'keterangan', 'fasilitas'],
  Penghuni: ['id_penghuni', 'nama', 'no_wa', 'nik', 'id_kamar', 'tgl_masuk', 'tgl_keluar', 'status'],
  Pembayaran: ['id_bayar', 'id_penghuni', 'id_kamar', 'periode', 'nominal', 'tgl_jatuh_tempo', 'tgl_bayar', 'status', 'metode', 'catatan', 'denda'],
  Pengeluaran: ['id_keluar', 'tanggal', 'kategori', 'nominal', 'keterangan'],
  MasterFasilitas: ['id_master', 'nama'],
  Pengaturan: ['key', 'value']
};

const DEFAULT_FASILITAS = [
  'AC',
  'Kamar Mandi Dalam',
  'Kasur',
  'Lemari',
  'Meja & Kursi',
  'WiFi',
  'Water Heater',
  'Jendela Luar',
  'Parkir Motor'
];

/**
 * Jalankan fungsi ini 1x dari editor Apps Script untuk membuat/upgrade sheet & header.
 */
function setupDatabase() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  Object.keys(HEADERS).forEach((name) => {
    let sheet = ss.getSheetByName(name);
    if (!sheet) {
      sheet = ss.insertSheet(name);
    }
    if (sheet.getLastRow() === 0) {
      sheet.appendRow(HEADERS[name]);
      sheet.getRange(1, 1, 1, HEADERS[name].length).setFontWeight('bold').setBackground('#f1f5f9');
      sheet.setFrozenRows(1);
    }
  });

  // Upgrade kolom baru jika sheet lama sudah ada
  const kamarSheet = ss.getSheetByName(SHEETS.KAMAR);
  if (kamarSheet && kamarSheet.getLastColumn() < HEADERS.Kamar.length) {
    kamarSheet.getRange(1, 7).setValue('fasilitas').setFontWeight('bold').setBackground('#f1f5f9');
  }

  const bayarSheet = ss.getSheetByName(SHEETS.PEMBAYARAN);
  if (bayarSheet && bayarSheet.getLastColumn() < HEADERS.Pembayaran.length) {
    bayarSheet.getRange(1, 11).setValue('denda').setFontWeight('bold').setBackground('#f1f5f9');
  }

  const masterSheet = ss.getSheetByName(SHEETS.MASTER_FASILITAS);
  if (masterSheet && masterSheet.getLastRow() <= 1) {
    DEFAULT_FASILITAS.forEach((nama) => {
      masterSheet.appendRow([genId('MST'), nama]);
    });
  }
}

/**
 * Jalankan 1x untuk mengaktifkan otomatisasi tagihan & WhatsApp setiap jam 08:00 pagi.
 */
function setupDailyTrigger() {
  ScriptApp.getProjectTriggers().forEach((t) => {
    if (t.getHandlerFunction() === 'dailyBillingTrigger') {
      ScriptApp.deleteTrigger(t);
    }
  });
  ScriptApp.newTrigger('dailyBillingTrigger')
    .timeBased()
    .everyDays(1)
    .atHour(8)
    .create();
}

function doGet(e) {
  return handleRequest(e.parameter || {});
}

function doPost(e) {
  let body = {};
  try {
    if (e.postData && e.postData.contents) {
      body = JSON.parse(e.postData.contents);
    }
  } catch (err) {
    return jsonResponse({ ok: false, error: 'Payload JSON tidak valid' });
  }
  return handleRequest(body);
}

function handleRequest(params) {
  const action = params.action || '';

  // Endpoint publik khusus halaman scan QR check-in penghuni (tanpa PIN admin)
  if (action === 'getPublicRoomInfo') {
    return jsonResponse(getPublicRoomInfo(params.id_kamar));
  }
  if (action === 'publicCheckin') {
    const pubLock = LockService.getScriptLock();
    try {
      pubLock.waitLock(10000);
      return jsonResponse(publicCheckin(params.payload || {}));
    } catch (err) {
      return jsonResponse({ ok: false, error: err.message || String(err) });
    } finally {
      pubLock.releaseLock();
    }
  }

  const pin = String(params.pin || '');
  if (pin !== ADMIN_PIN) {
    return jsonResponse({ ok: false, error: 'PIN salah atau tidak valid' });
  }

  if (action === 'ping') {
    return jsonResponse({ ok: true, message: 'Terhubung ke Google Spreadsheet' });
  }

  if (action === 'getAll') {
    return jsonResponse({ ok: true, data: getAllData() });
  }

  // Operasi tulis menggunakan LockService & langsung mengembalikan data terbaru (1x request)
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(10000);
    let result;
    switch (action) {
      case 'saveKamar':
        result = saveKamar(params.payload);
        break;
      case 'deleteKamar':
        result = deleteRowById(SHEETS.KAMAR, 'id_kamar', params.id);
        break;
      case 'checkinPenghuni':
        result = checkinPenghuni(params.payload);
        break;
      case 'pindahKamar':
        result = pindahKamar(params.payload);
        break;
      case 'checkoutPenghuni':
        result = checkoutPenghuni(params.id_penghuni, params.tgl_keluar);
        break;
      case 'generateTagihan':
        result = generateTagihan(params.periode);
        break;
      case 'bayarTagihan':
        result = bayarTagihan(params.payload);
        break;
      case 'savePengeluaran':
        result = savePengeluaran(params.payload);
        break;
      case 'deletePengeluaran':
        result = deleteRowById(SHEETS.PENGELUARAN, 'id_keluar', params.id);
        break;
      case 'saveMasterFasilitas':
        result = saveMasterFasilitas(params.payload);
        break;
      case 'deleteMasterFasilitas':
        result = deleteRowById(SHEETS.MASTER_FASILITAS, 'id_master', params.id);
        break;
      case 'saveSettings':
        result = saveSettings(params.payload);
        break;
      case 'resetDatabase':
        result = resetDatabase();
        break;
      case 'sendWa':
        return jsonResponse(sendWaViaWaha(params.payload));
      default:
        return jsonResponse({ ok: false, error: 'Action tidak dikenal: ' + action });
    }

    if (result && result.ok) {
      result.data = getAllData();
    }
    return jsonResponse(result);
  } catch (err) {
    return jsonResponse({ ok: false, error: err.message || String(err) });
  } finally {
    lock.releaseLock();
  }
}

/* ==================== DATA & DENDA HELPERS ==================== */

function getAllData() {
  const today = todayStr();
  const pembayaran = readSheet(SHEETS.PEMBAYARAN).map((b) => {
    if (b.status !== 'Lunas') {
      b.denda = calculateLateFee(b.nominal, b.tgl_jatuh_tempo, today);
    } else {
      b.denda = Number(b.denda || 0);
    }
    return b;
  });

  return {
    kamar: readSheet(SHEETS.KAMAR),
    penghuni: readSheet(SHEETS.PENGHUNI),
    pembayaran: pembayaran,
    pengeluaran: readSheet(SHEETS.PENGELUARAN),
    master_fasilitas: readSheet(SHEETS.MASTER_FASILITAS),
    pengaturan: readSettingsMap()
  };
}

/**
 * Denda telat >= 7 hari: 5% + 1% per hari tambahan setelah hari ke-7.
 */
function calculateLateFee(nominal, tglJatuhTempo, refDateStr) {
  if (!tglJatuhTempo) return 0;
  const due = parseDateUtc(tglJatuhTempo);
  const ref = parseDateUtc(refDateStr || todayStr());
  if (!due || !ref) return 0;
  const diffDays = Math.floor((ref.getTime() - due.getTime()) / 86400000);
  if (diffDays < 7) return 0;
  const pct = 0.05 + (diffDays - 7) * 0.01;
  return Math.round(Number(nominal || 0) * pct);
}

function parseDateUtc(str) {
  const parts = String(str || '').split('-');
  if (parts.length !== 3) return null;
  const y = Number(parts[0]);
  const m = Number(parts[1]) - 1;
  const d = Number(parts[2]);
  if (!y || isNaN(m) || !d) return null;
  return new Date(Date.UTC(y, m, d));
}

function buildDueDateForPeriod(periode, tglMasuk) {
  const parts = periode.split('-');
  const year = Number(parts[0]);
  const month = Number(parts[1]); // 1-12
  const maxDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const masukDay = tglMasuk ? Number(String(tglMasuk).split('-')[2] || 10) : 10;
  const day = Math.min(Math.max(masukDay, 1), maxDay);
  return periode + '-' + String(day).padStart(2, '0');
}

function getSheetOrThrow(name) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
  if (!sheet) {
    throw new Error('Sheet "' + name + '" belum ada. Jalankan setupDatabase() terlebih dahulu.');
  }
  return sheet;
}

function readSheet(name) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
  if (!sheet || sheet.getLastRow() < 2) return [];
  const values = sheet.getDataRange().getValues();
  const headers = values[0];
  const tz = Session.getScriptTimeZone();

  return values.slice(1).map((row) => {
    const obj = {};
    headers.forEach((h, i) => {
      let val = row[i];
      if (val instanceof Date) {
        val = Utilities.formatDate(val, tz, 'yyyy-MM-dd');
      }
      obj[h] = val;
    });
    return obj;
  });
}

function findRowIndexById(sheet, idColumnIndex, idValue) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return -1;
  const ids = sheet.getRange(2, idColumnIndex, lastRow - 1, 1).getValues();
  for (let i = 0; i < ids.length; i++) {
    if (String(ids[i][0]) === String(idValue)) {
      return i + 2;
    }
  }
  return -1;
}

function deleteRowById(sheetName, idField, idValue) {
  const sheet = getSheetOrThrow(sheetName);
  const headers = HEADERS[sheetName];
  const idIdx = headers.indexOf(idField) + 1;
  const rowIdx = findRowIndexById(sheet, idIdx, idValue);
  if (rowIdx === -1) return { ok: false, error: 'Data tidak ditemukan' };
  sheet.deleteRow(rowIdx);
  return { ok: true };
}

function genId(prefix) {
  return prefix + '-' + Date.now().toString(36).toUpperCase() + Math.random().toString(36).substring(2, 5).toUpperCase();
}

function todayStr() {
  return Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
}

/* ==================== PUBLIC QR CHECK-IN ==================== */

function getPublicRoomInfo(idKamar) {
  const kamarList = readSheet(SHEETS.KAMAR);
  const kamar = kamarList.find((k) => String(k.id_kamar) === String(idKamar));
  if (!kamar) return { ok: false, error: 'Kamar tidak ditemukan' };
  const settings = readSettingsMap();
  return {
    ok: true,
    data: {
      kostName: settings.kostName || 'Manajemen Kost',
      tgl_masuk: todayStr(),
      kamar: {
        id_kamar: kamar.id_kamar,
        nomor_kamar: kamar.nomor_kamar,
        tipe: kamar.tipe,
        harga_bulanan: kamar.harga_bulanan,
        status: kamar.status,
        fasilitas: kamar.fasilitas || '',
        keterangan: kamar.keterangan || ''
      }
    }
  };
}

function publicCheckin(p) {
  const nama = String(p.nama || '').trim();
  const noWa = normalizePhone(p.no_wa);
  if (!nama || !noWa) {
    return { ok: false, error: 'Nama dan Nomor WhatsApp wajib diisi' };
  }

  const kamarSheet = getSheetOrThrow(SHEETS.KAMAR);
  const kamarRowIdx = findRowIndexById(kamarSheet, 1, p.id_kamar);
  if (kamarRowIdx === -1) return { ok: false, error: 'Kamar tidak ditemukan' };

  const statusKamar = String(kamarSheet.getRange(kamarRowIdx, 5).getValue());
  if (statusKamar !== 'Kosong') {
    return { ok: false, error: 'Kamar ini sudah terisi atau sedang maintenance' };
  }

  const res = checkinPenghuni({
    id_kamar: p.id_kamar,
    nama: nama,
    no_wa: noWa,
    nik: '',
    tgl_masuk: todayStr(),
    buat_tagihan_pertama: true
  });

  if (res.ok) {
    const settings = readSettingsMap();
    const nomorKamar = kamarSheet.getRange(kamarRowIdx, 2).getValue();
    const harga = Number(kamarSheet.getRange(kamarRowIdx, 4).getValue() || 0);
    if (settings.adminWa && settings.wahaUrl) {
      const text =
        'Check-in QR Baru di ' + (settings.kostName || 'Kost') + '\n' +
        'Kamar: ' + nomorKamar + '\n' +
        'Penghuni: ' + nama + '\n' +
        'No WA: ' + noWa + '\n' +
        'Tagihan awal: Rp ' + harga.toLocaleString('id-ID');
      try {
        sendWaViaWaha({
          waha_url: settings.wahaUrl,
          api_key: settings.wahaKey,
          session: settings.wahaSession || 'default',
          phone: settings.adminWa,
          text: text
        });
      } catch (e) {}
    }
  }
  return res;
}

/* ==================== DOMAIN LOGIC ==================== */

function saveKamar(p) {
  const sheet = getSheetOrThrow(SHEETS.KAMAR);
  if (sheet.getLastColumn() < HEADERS.Kamar.length) {
    sheet.getRange(1, 7).setValue('fasilitas').setFontWeight('bold').setBackground('#f1f5f9');
  }
  const id = p.id_kamar || genId('KMR');
  const fasilitasStr = Array.isArray(p.fasilitas)
    ? p.fasilitas.map((x) => String(x).trim()).filter(Boolean).join(', ')
    : String(p.fasilitas || '').trim();

  const rowData = [
    id,
    String(p.nomor_kamar || '').trim(),
    String(p.tipe || 'Standar').trim(),
    Number(p.harga_bulanan || 0),
    p.status || 'Kosong',
    String(p.keterangan || '').trim(),
    fasilitasStr
  ];

  const rowIdx = p.id_kamar ? findRowIndexById(sheet, 1, p.id_kamar) : -1;
  if (rowIdx > -1) {
    sheet.getRange(rowIdx, 1, 1, rowData.length).setValues([rowData]);
  } else {
    sheet.appendRow(rowData);
  }
  return { ok: true, id_kamar: id };
}

function saveMasterFasilitas(p) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(SHEETS.MASTER_FASILITAS);
  if (!sheet) {
    sheet = ss.insertSheet(SHEETS.MASTER_FASILITAS);
    sheet.appendRow(HEADERS.MasterFasilitas);
    sheet.getRange(1, 1, 1, 2).setFontWeight('bold').setBackground('#f1f5f9');
    sheet.setFrozenRows(1);
  }
  const nama = String((p && p.nama) || '').trim();
  if (!nama) return { ok: false, error: 'Nama fasilitas wajib diisi' };

  const existing = readSheet(SHEETS.MASTER_FASILITAS);
  const dup = existing.find((x) => String(x.nama).toLowerCase() === nama.toLowerCase());
  if (dup) return { ok: true, id_master: dup.id_master, nama: dup.nama };

  const id = genId('MST');
  sheet.appendRow([id, nama]);
  return { ok: true, id_master: id, nama: nama };
}

function checkinPenghuni(p) {
  const kamarSheet = getSheetOrThrow(SHEETS.KAMAR);
  const penghuniSheet = getSheetOrThrow(SHEETS.PENGHUNI);

  const kamarRowIdx = findRowIndexById(kamarSheet, 1, p.id_kamar);
  if (kamarRowIdx === -1) return { ok: false, error: 'Kamar tidak ditemukan' };

  const idPenghuni = genId('PGH');
  const tglMasuk = p.tgl_masuk || todayStr();

  penghuniSheet.appendRow([
    idPenghuni,
    String(p.nama || '').trim(),
    normalizePhone(p.no_wa),
    String(p.nik || '').trim(),
    p.id_kamar,
    tglMasuk,
    '',
    'Aktif'
  ]);

  kamarSheet.getRange(kamarRowIdx, 5).setValue('Terisi');

  if (p.buat_tagihan_pertama) {
    const harga = Number(kamarSheet.getRange(kamarRowIdx, 4).getValue() || 0);
    const periode = tglMasuk.substring(0, 7);
    const bayarSheet = getSheetOrThrow(SHEETS.PEMBAYARAN);
    bayarSheet.appendRow([
      genId('BYR'),
      idPenghuni,
      p.id_kamar,
      periode,
      harga,
      tglMasuk,
      '',
      'Belum Lunas',
      '',
      'Tagihan awal check-in',
      0
    ]);
  }

  return { ok: true, id_penghuni: idPenghuni };
}

function pindahKamar(p) {
  const penghuniSheet = getSheetOrThrow(SHEETS.PENGHUNI);
  const kamarSheet = getSheetOrThrow(SHEETS.KAMAR);

  const pRowIdx = findRowIndexById(penghuniSheet, 1, p.id_penghuni);
  if (pRowIdx === -1) return { ok: false, error: 'Penghuni tidak ditemukan' };

  const idKamarLama = String(penghuniSheet.getRange(pRowIdx, 5).getValue());
  const idKamarBaru = String(p.id_kamar_baru || '');
  if (!idKamarBaru || idKamarLama === idKamarBaru) {
    return { ok: false, error: 'Pilih kamar tujuan yang berbeda' };
  }

  const newRoomRowIdx = findRowIndexById(kamarSheet, 1, idKamarBaru);
  if (newRoomRowIdx === -1) return { ok: false, error: 'Kamar tujuan tidak ditemukan' };

  const newRoomStatus = String(kamarSheet.getRange(newRoomRowIdx, 5).getValue());
  if (newRoomStatus !== 'Kosong') {
    return { ok: false, error: 'Kamar tujuan sedang tidak kosong' };
  }

  penghuniSheet.getRange(pRowIdx, 5).setValue(idKamarBaru);
  const oldRoomRowIdx = findRowIndexById(kamarSheet, 1, idKamarLama);
  if (oldRoomRowIdx > -1) {
    kamarSheet.getRange(oldRoomRowIdx, 5).setValue('Kosong');
  }
  kamarSheet.getRange(newRoomRowIdx, 5).setValue('Terisi');

  if (p.update_tagihan) {
    const hargaBaru = Number(kamarSheet.getRange(newRoomRowIdx, 4).getValue() || 0);
    const bayarSheet = getSheetOrThrow(SHEETS.PEMBAYARAN);
    const lastRow = bayarSheet.getLastRow();
    if (lastRow >= 2) {
      const rows = bayarSheet.getRange(2, 1, lastRow - 1, 10).getValues();
      rows.forEach((r, idx) => {
        if (String(r[1]) === String(p.id_penghuni) && String(r[7]) !== 'Lunas') {
          const rIdx = idx + 2;
          bayarSheet.getRange(rIdx, 3).setValue(idKamarBaru);
          bayarSheet.getRange(rIdx, 5).setValue(hargaBaru);
        }
      });
    }
  }

  return { ok: true };
}

function checkoutPenghuni(idPenghuni, tglKeluar) {
  const penghuniSheet = getSheetOrThrow(SHEETS.PENGHUNI);
  const kamarSheet = getSheetOrThrow(SHEETS.KAMAR);

  const rowIdx = findRowIndexById(penghuniSheet, 1, idPenghuni);
  if (rowIdx === -1) return { ok: false, error: 'Penghuni tidak ditemukan' };

  const idKamar = penghuniSheet.getRange(rowIdx, 5).getValue();
  penghuniSheet.getRange(rowIdx, 7).setValue(tglKeluar || todayStr());
  penghuniSheet.getRange(rowIdx, 8).setValue('Keluar');

  const kamarRowIdx = findRowIndexById(kamarSheet, 1, idKamar);
  if (kamarRowIdx > -1) {
    kamarSheet.getRange(kamarRowIdx, 5).setValue('Kosong');
  }

  return { ok: true };
}

function generateTagihan(periode) {
  if (!periode || !/^\d{4}-\d{2}$/.test(periode)) {
    return { ok: false, error: 'Format periode harus YYYY-MM' };
  }

  const penghuniList = readSheet(SHEETS.PENGHUNI).filter((p) => p.status === 'Aktif');
  const kamarMap = {};
  readSheet(SHEETS.KAMAR).forEach((k) => {
    kamarMap[k.id_kamar] = k;
  });

  const existingBills = readSheet(SHEETS.PEMBAYARAN).filter((b) => b.periode === periode);
  const billedPenghuniIds = {};
  existingBills.forEach((b) => {
    billedPenghuniIds[b.id_penghuni] = true;
  });

  const bayarSheet = getSheetOrThrow(SHEETS.PEMBAYARAN);
  let createdCount = 0;

  penghuniList.forEach((p) => {
    if (billedPenghuniIds[p.id_penghuni]) return;
    const kamar = kamarMap[p.id_kamar];
    const nominal = kamar ? Number(kamar.harga_bulanan || 0) : 0;
    const jatuhTempo = buildDueDateForPeriod(periode, p.tgl_masuk);
    bayarSheet.appendRow([
      genId('BYR'),
      p.id_penghuni,
      p.id_kamar,
      periode,
      nominal,
      jatuhTempo,
      '',
      'Belum Lunas',
      '',
      '',
      0
    ]);
    createdCount++;
  });

  return { ok: true, created: createdCount };
}

function bayarTagihan(p) {
  const sheet = getSheetOrThrow(SHEETS.PEMBAYARAN);
  const rowIdx = findRowIndexById(sheet, 1, p.id_bayar);
  if (rowIdx === -1) return { ok: false, error: 'Tagihan tidak ditemukan' };

  const nominal = Number(sheet.getRange(rowIdx, 5).getValue() || 0);
  const tglJatuhTempo = sheet.getRange(rowIdx, 6).getValue();
  const tglJatuhStr = tglJatuhTempo instanceof Date
    ? Utilities.formatDate(tglJatuhTempo, Session.getScriptTimeZone(), 'yyyy-MM-dd')
    : String(tglJatuhTempo || '');
  const tglBayar = p.tgl_bayar || todayStr();
  const denda = calculateLateFee(nominal, tglJatuhStr, tglBayar);

  sheet.getRange(rowIdx, 7).setValue(tglBayar);
  sheet.getRange(rowIdx, 8).setValue('Lunas');
  sheet.getRange(rowIdx, 9).setValue(p.metode || 'Transfer');
  sheet.getRange(rowIdx, 10).setValue(p.catatan || '');
  sheet.getRange(rowIdx, 11).setValue(denda);

  return { ok: true };
}

function savePengeluaran(p) {
  const sheet = getSheetOrThrow(SHEETS.PENGELUARAN);
  const id = p.id_keluar || genId('KLR');
  const rowData = [
    id,
    p.tanggal || todayStr(),
    String(p.kategori || 'Lainnya').trim(),
    Number(p.nominal || 0),
    String(p.keterangan || '').trim()
  ];
  sheet.appendRow(rowData);
  return { ok: true, id_keluar: id };
}

/* ==================== DAILY AUTO BILLING & WHATSAPP ==================== */

function dailyBillingTrigger() {
  const today = todayStr();
  const periode = today.substring(0, 7);
  generateTagihan(periode);

  const settings = readSettingsMap();
  if (!settings.wahaUrl) return;

  const kamarMap = {};
  readSheet(SHEETS.KAMAR).forEach((k) => (kamarMap[k.id_kamar] = k));
  const penghuniMap = {};
  readSheet(SHEETS.PENGHUNI).forEach((p) => (penghuniMap[p.id_penghuni] = p));

  const bayarSheet = getSheetOrThrow(SHEETS.PEMBAYARAN);
  const bills = readSheet(SHEETS.PEMBAYARAN);
  const template = settings.waTemplate ||
    'Halo {nama}, pengingat tagihan {kost} kamar {kamar} periode {periode} sebesar {nominal} (jatuh tempo {jatuh_tempo}). Terima kasih.';

  bills.forEach((b, idx) => {
    if (b.status === 'Lunas') return;
    const denda = calculateLateFee(b.nominal, b.tgl_jatuh_tempo, today);
    if (denda > 0) {
      bayarSheet.getRange(idx + 2, 11).setValue(denda);
    }

    // Kirim WA otomatis pada tanggal jatuh tempo atau saat mulai kena denda hari ke-7
    const due = parseDateUtc(b.tgl_jatuh_tempo);
    const ref = parseDateUtc(today);
    if (!due || !ref) return;
    const diffDays = Math.floor((ref.getTime() - due.getTime()) / 86400000);
    if (diffDays !== 0 && diffDays < 7) return;

    const p = penghuniMap[b.id_penghuni];
    const k = kamarMap[b.id_kamar] || {};
    if (!p || !p.no_wa) return;

    const total = Number(b.nominal || 0) + denda;
    let text = template
      .replace(/\{nama\}/g, p.nama || '')
      .replace(/\{kamar\}/g, k.nomor_kamar || '')
      .replace(/\{periode\}/g, b.periode || '')
      .replace(/\{nominal\}/g, 'Rp ' + total.toLocaleString('id-ID'))
      .replace(/\{jatuh_tempo\}/g, b.tgl_jatuh_tempo || '-')
      .replace(/\{kost\}/g, settings.kostName || 'Kost');

    if (denda > 0) {
      text += '\n(Termasuk denda keterlambatan Rp ' + denda.toLocaleString('id-ID') + ')';
    }

    try {
      sendWaViaWaha({
        waha_url: settings.wahaUrl,
        api_key: settings.wahaKey,
        session: settings.wahaSession || 'default',
        phone: p.no_wa,
        text: text
      });
      Utilities.sleep(5000);
    } catch (e) {}
  });
}

/* ==================== WHATSAPP GATEWAY & SETTINGS ==================== */

function sendWaViaWaha(p) {
  if (!p.waha_url || !p.phone || !p.text) {
    return { ok: false, error: 'Parameter URL WhatsApp, nomor, dan pesan wajib diisi' };
  }
  const url = String(p.waha_url).replace(/\/+$/, '') + '/api/sendText';
  const chatId = normalizePhone(p.phone) + '@c.us';

  const options = {
    method: 'post',
    contentType: 'application/json',
    headers: p.api_key ? { 'X-Api-Key': p.api_key } : {},
    payload: JSON.stringify({
      session: p.session || 'default',
      chatId: chatId,
      text: p.text
    }),
    muteHttpExceptions: true
  };

  const resp = UrlFetchApp.fetch(url, options);
  const code = resp.getResponseCode();
  const body = resp.getContentText();
  if (code >= 200 && code < 300) {
    return { ok: true, response: body };
  }
  return { ok: false, error: 'WhatsApp Gateway HTTP ' + code + ': ' + body };
}

function normalizePhone(phone) {
  let digits = String(phone || '').replace(/\D/g, '');
  if (digits.startsWith('0')) {
    digits = '62' + digits.slice(1);
  }
  return digits;
}

function readSettingsMap() {
  const rows = readSheet(SHEETS.PENGATURAN);
  const map = {};
  rows.forEach((r) => {
    if (r.key) map[r.key] = r.value;
  });
  return map;
}

function saveSettings(p) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(SHEETS.PENGATURAN);
  if (!sheet) {
    sheet = ss.insertSheet(SHEETS.PENGATURAN);
    sheet.appendRow(HEADERS.Pengaturan);
    sheet.getRange(1, 1, 1, 2).setFontWeight('bold').setBackground('#f1f5f9');
    sheet.setFrozenRows(1);
  }
  const allowed = ['kostName', 'adminWa', 'wahaUrl', 'wahaKey', 'wahaSession', 'wahaMode', 'waTemplate'];
  allowed.forEach((k) => {
    if (p[k] === undefined) return;
    const rowIdx = findRowIndexById(sheet, 1, k);
    if (rowIdx > -1) {
      sheet.getRange(rowIdx, 2).setValue(String(p[k]));
    } else {
      sheet.appendRow([k, String(p[k])]);
    }
  });
  return { ok: true };
}

function resetDatabase() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  [SHEETS.KAMAR, SHEETS.PENGHUNI, SHEETS.PEMBAYARAN, SHEETS.PENGELUARAN].forEach((name) => {
    const sheet = ss.getSheetByName(name);
    if (sheet && sheet.getLastRow() > 1) {
      sheet.deleteRows(2, sheet.getLastRow() - 1);
    }
  });
  return { ok: true };
}

function jsonResponse(data) {
  return ContentService
    .createTextOutput(JSON.stringify(data))
    .setMimeType(ContentService.MimeType.JSON);
}

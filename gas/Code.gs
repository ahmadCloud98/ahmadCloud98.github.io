/**
 * Backend Google Apps Script untuk Aplikasi Manajemen Kost
 * Copy-paste seluruh isi file ini ke Extensions -> Apps Script di Google Spreadsheet.
 * Jalankan fungsi setupDatabase() sekali secara manual untuk membuat tab & header otomatis.
 */

const ADMIN_PIN = '123456'; // WAJIB DIGANTI sebelum deploy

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
  Pembayaran: ['id_bayar', 'id_penghuni', 'id_kamar', 'periode', 'nominal', 'tgl_jatuh_tempo', 'tgl_bayar', 'status', 'metode', 'catatan'],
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
 * Jalankan fungsi ini 1x dari editor Apps Script untuk membuat sheet & header.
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

  // Upgrade sheet Kamar lama jika belum punya kolom fasilitas
  const kamarSheet = ss.getSheetByName(SHEETS.KAMAR);
  if (kamarSheet && kamarSheet.getLastColumn() < HEADERS.Kamar.length) {
    kamarSheet.getRange(1, 7).setValue('fasilitas').setFontWeight('bold').setBackground('#f1f5f9');
  }

  // Seed default master fasilitas jika kosong
  const masterSheet = ss.getSheetByName(SHEETS.MASTER_FASILITAS);
  if (masterSheet && masterSheet.getLastRow() <= 1) {
    DEFAULT_FASILITAS.forEach((nama) => {
      masterSheet.appendRow([genId('MST'), nama]);
    });
  }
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
  const pin = String(params.pin || '');

  if (pin !== ADMIN_PIN) {
    return jsonResponse({ ok: false, error: 'PIN salah atau tidak valid' });
  }

  if (action === 'ping') {
    return jsonResponse({ ok: true, message: 'Terhubung ke Google Spreadsheet' });
  }

  if (action === 'getAll') {
    return jsonResponse({
      ok: true,
      data: {
        kamar: readSheet(SHEETS.KAMAR),
        penghuni: readSheet(SHEETS.PENGHUNI),
        pembayaran: readSheet(SHEETS.PEMBAYARAN),
        pengeluaran: readSheet(SHEETS.PENGELUARAN),
        master_fasilitas: readSheet(SHEETS.MASTER_FASILITAS),
        pengaturan: readSettingsMap()
      }
    });
  }

  // Operasi tulis menggunakan LockService agar aman dari bentrokan request
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(10000);
    switch (action) {
      case 'saveKamar':
        return jsonResponse(saveKamar(params.payload));
      case 'deleteKamar':
        return jsonResponse(deleteRowById(SHEETS.KAMAR, 'id_kamar', params.id));
      case 'checkinPenghuni':
        return jsonResponse(checkinPenghuni(params.payload));
      case 'pindahKamar':
        return jsonResponse(pindahKamar(params.payload));
      case 'checkoutPenghuni':
        return jsonResponse(checkoutPenghuni(params.id_penghuni, params.tgl_keluar));
      case 'generateTagihan':
        return jsonResponse(generateTagihan(params.periode, params.tgl_jatuh_tempo));
      case 'bayarTagihan':
        return jsonResponse(bayarTagihan(params.payload));
      case 'savePengeluaran':
        return jsonResponse(savePengeluaran(params.payload));
      case 'deletePengeluaran':
        return jsonResponse(deleteRowById(SHEETS.PENGELUARAN, 'id_keluar', params.id));
      case 'saveMasterFasilitas':
        return jsonResponse(saveMasterFasilitas(params.payload));
      case 'deleteMasterFasilitas':
        return jsonResponse(deleteRowById(SHEETS.MASTER_FASILITAS, 'id_master', params.id));
      case 'saveSettings':
        return jsonResponse(saveSettings(params.payload));
      case 'sendWa':
        return jsonResponse(sendWaViaWaha(params.payload));
      default:
        return jsonResponse({ ok: false, error: 'Action tidak dikenal: ' + action });
    }
  } catch (err) {
    return jsonResponse({ ok: false, error: err.message || String(err) });
  } finally {
    lock.releaseLock();
  }
}

/* ==================== CRUD HELPERS ==================== */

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
      return i + 2; // 1-based row index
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

  // Update status kamar -> Terisi (kolom 5)
  kamarSheet.getRange(kamarRowIdx, 5).setValue('Terisi');

  // Opsional: langsung buat tagihan bulan pertama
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
      'Tagihan awal check-in'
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

  // Update penghuni -> kamar baru, kamar lama -> Kosong, kamar baru -> Terisi
  penghuniSheet.getRange(pRowIdx, 5).setValue(idKamarBaru);
  const oldRoomRowIdx = findRowIndexById(kamarSheet, 1, idKamarLama);
  if (oldRoomRowIdx > -1) {
    kamarSheet.getRange(oldRoomRowIdx, 5).setValue('Kosong');
  }
  kamarSheet.getRange(newRoomRowIdx, 5).setValue('Terisi');

  // Opsional: sesuaikan tagihan yang belum lunas ke kamar & harga baru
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

function generateTagihan(periode, tglJatuhTempo) {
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
    bayarSheet.appendRow([
      genId('BYR'),
      p.id_penghuni,
      p.id_kamar,
      periode,
      nominal,
      tglJatuhTempo || (periode + '-10'),
      '',
      'Belum Lunas',
      '',
      ''
    ]);
    createdCount++;
  });

  return { ok: true, created: createdCount };
}

function bayarTagihan(p) {
  const sheet = getSheetOrThrow(SHEETS.PEMBAYARAN);
  const rowIdx = findRowIndexById(sheet, 1, p.id_bayar);
  if (rowIdx === -1) return { ok: false, error: 'Tagihan tidak ditemukan' };

  sheet.getRange(rowIdx, 7).setValue(p.tgl_bayar || todayStr());
  sheet.getRange(rowIdx, 8).setValue('Lunas');
  sheet.getRange(rowIdx, 9).setValue(p.metode || 'Transfer');
  sheet.getRange(rowIdx, 10).setValue(p.catatan || '');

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

/* ==================== WAHA BRIDGE (OPSIONAL VIA TUNNEL/VPS) ==================== */

function sendWaViaWaha(p) {
  if (!p.waha_url || !p.phone || !p.text) {
    return { ok: false, error: 'Parameter waha_url, phone, dan text wajib diisi' };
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
  return { ok: false, error: 'WAHA HTTP ' + code + ': ' + body };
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
  const allowed = ['kostName', 'wahaUrl', 'wahaKey', 'wahaSession', 'wahaMode', 'waTemplate'];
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

function jsonResponse(data) {
  return ContentService
    .createTextOutput(JSON.stringify(data))
    .setMimeType(ContentService.MimeType.JSON);
}

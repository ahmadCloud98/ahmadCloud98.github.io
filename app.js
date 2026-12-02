const STORAGE_KEY = 'kost_app_config_v1';

const DEFAULT_TEMPLATE =
  'Halo {nama}, pengingat tagihan {kost} kamar {kamar} periode {periode} sebesar {nominal} (jatuh tempo {jatuh_tempo}). Terima kasih.';

let state = {
  kamar: [],
  penghuni: [],
  pembayaran: [],
  pengeluaran: []
};

function getConfig() {
  const raw = localStorage.getItem(STORAGE_KEY);
  const defaults = {
    kostName: 'Manajemen Kost',
    gasUrl: 'https://script.google.com/macros/s/AKfycbyLdgKGOdvNB5MSEABPBX2pZ-JAZSymkhffgXE3lhzj_bSWDay15IQGhssNVRkionM/exec',
    pin: '',
    wahaUrl: 'http://localhost:3000',
    wahaKey: 'kost-secret-key',
    wahaSession: 'default',
    wahaMode: 'direct',
    waTemplate: DEFAULT_TEMPLATE
  };
  if (!raw) return defaults;
  const parsed = JSON.parse(raw);
  return { ...defaults, ...parsed, gasUrl: parsed.gasUrl || defaults.gasUrl };
}

function saveConfig(partial) {
  const next = { ...getConfig(), ...partial };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  return next;
}

/* ==================== API CLIENT (GAS) ==================== */

async function callGas(action, payload = {}) {
  const cfg = getConfig();
  if (!cfg.gasUrl || !cfg.pin) {
    throw new Error('URL Apps Script atau PIN belum diisi');
  }

  // Gunakan text/plain agar browser tidak mengirim preflight OPTIONS ke Google Apps Script
  const res = await fetch(cfg.gasUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ action, pin: cfg.pin, ...payload })
  });

  const data = await res.json();
  if (!data.ok) {
    throw new Error(data.error || 'Gagal memproses permintaan ke server');
  }
  return data;
}

/* ==================== WHATSAPP (WAHA) ==================== */

function normalizePhone(phone) {
  let digits = String(phone || '').replace(/\D/g, '');
  if (digits.startsWith('0')) digits = '62' + digits.slice(1);
  return digits;
}

async function sendWaMessage(phone, text) {
  const cfg = getConfig();
  const cleanPhone = normalizePhone(phone);
  if (!cleanPhone) throw new Error('Nomor WA tidak valid');

  if (cfg.wahaMode === 'gas') {
    await callGas('sendWa', {
      payload: {
        waha_url: cfg.wahaUrl,
        api_key: cfg.wahaKey,
        session: cfg.wahaSession || 'default',
        phone: cleanPhone,
        text
      }
    });
    return;
  }

  // Direct mode (Browser -> WAHA)
  const baseUrl = String(cfg.wahaUrl || '').replace(/\/+$/, '');
  if (!baseUrl) throw new Error('WAHA URL belum diisi di Pengaturan');

  const res = await fetch(`${baseUrl}/api/sendText`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(cfg.wahaKey ? { 'X-Api-Key': cfg.wahaKey } : {})
    },
    body: JSON.stringify({
      session: cfg.wahaSession || 'default',
      chatId: `${cleanPhone}@c.us`,
      text
    })
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`WAHA HTTP ${res.status}: ${errText}`);
  }
}

/* ==================== FORMATTERS & HELPERS ==================== */

function formatRp(num) {
  return 'Rp ' + Number(num || 0).toLocaleString('id-ID');
}

function currentMonth() {
  return new Date().toISOString().slice(0, 7);
}

function todayDate() {
  return new Date().toISOString().slice(0, 10);
}

function showToast(msg, type = 'info') {
  const el = document.getElementById('toast');
  const colors = {
    info: 'bg-slate-800',
    success: 'bg-emerald-600',
    error: 'bg-rose-600'
  };
  el.className = `fixed top-4 right-4 z-50 max-w-sm rounded-lg px-4 py-3 text-sm font-medium text-white shadow-lg ${colors[type] || colors.info}`;
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(window.__toastTimer);
  window.__toastTimer = setTimeout(() => el.classList.add('hidden'), 3500);
}

function openModal(id) {
  document.getElementById(id).classList.remove('hidden');
}

function closeModal(id) {
  document.getElementById(id).classList.add('hidden');
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/* ==================== AUTH & INIT ==================== */

document.addEventListener('DOMContentLoaded', () => {
  const cfg = getConfig();
  document.getElementById('auth-gas-url').value = cfg.gasUrl;
  document.getElementById('filter-bayar-periode').value = currentMonth();

  // Tab navigation
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab-btn').forEach((b) => {
        b.classList.remove('border-indigo-600', 'text-indigo-600');
        b.classList.add('border-transparent', 'text-slate-500');
      });
      btn.classList.add('border-indigo-600', 'text-indigo-600');
      btn.classList.remove('border-transparent', 'text-slate-500');

      const target = btn.dataset.tab;
      document.querySelectorAll('.tab-panel').forEach((p) => p.classList.add('hidden'));
      document.getElementById(`tab-${target}`).classList.remove('hidden');
    });
  });

  if (cfg.gasUrl && cfg.pin) {
    enterApp();
  }
});

document.getElementById('auth-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = document.getElementById('auth-submit-btn');
  const gasUrl = document.getElementById('auth-gas-url').value.trim();
  const pin = document.getElementById('auth-pin').value.trim();

  btn.disabled = true;
  btn.textContent = 'Menghubungkan...';
  saveConfig({ gasUrl, pin });

  try {
    await callGas('ping');
    enterApp();
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Masuk';
  }
});

async function enterApp() {
  document.getElementById('auth-screen').classList.add('hidden');
  document.getElementById('app-screen').classList.remove('hidden');
  document.getElementById('header-kost-name').textContent = getConfig().kostName;
  await refreshData();
}

function logout() {
  saveConfig({ pin: '' });
  document.getElementById('auth-pin').value = '';
  document.getElementById('app-screen').classList.add('hidden');
  document.getElementById('auth-screen').classList.remove('hidden');
}

async function refreshData() {
  try {
    showToast('Memuat data...', 'info');
    const res = await callGas('getAll');
    state = res.data;
    renderAll();
    showToast('Data diperbarui', 'success');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

/* ==================== RENDERING ==================== */

function getMaps() {
  const kamarMap = {};
  state.kamar.forEach((k) => (kamarMap[k.id_kamar] = k));
  const penghuniMap = {};
  state.penghuni.forEach((p) => (penghuniMap[p.id_penghuni] = p));
  return { kamarMap, penghuniMap };
}

function renderAll() {
  renderDashboard();
  renderKamar();
  renderPenghuni();
  renderPembayaran();
  renderPengeluaran();
}

function renderDashboard() {
  const month = currentMonth();
  const totalKamar = state.kamar.length;
  const terisi = state.kamar.filter((k) => k.status === 'Terisi').length;

  const pemasukanBulanIni = state.pembayaran
    .filter((b) => b.status === 'Lunas' && String(b.tgl_bayar || b.periode).startsWith(month))
    .reduce((sum, b) => sum + Number(b.nominal || 0), 0);

  const pengeluaranBulanIni = state.pengeluaran
    .filter((k) => String(k.tanggal || '').startsWith(month))
    .reduce((sum, k) => sum + Number(k.nominal || 0), 0);

  const unpaidAll = state.pembayaran.filter((b) => b.status !== 'Lunas');
  const unpaidThisMonth = unpaidAll.filter((b) => b.periode === month).length;

  document.getElementById('kpi-okupansi').textContent = `${terisi} / ${totalKamar}`;
  document.getElementById('kpi-pemasukan').textContent = formatRp(pemasukanBulanIni);
  document.getElementById('kpi-tunggakan').textContent = unpaidThisMonth;
  document.getElementById('kpi-kas').textContent = formatRp(pemasukanBulanIni - pengeluaranBulanIni);

  const { kamarMap, penghuniMap } = getMaps();
  const listEl = document.getElementById('dashboard-unpaid-list');
  if (unpaidAll.length === 0) {
    listEl.innerHTML = '<p class="p-4 text-sm text-slate-400 text-center">Semua tagihan sudah lunas.</p>';
    return;
  }

  listEl.innerHTML = unpaidAll
    .map((b) => {
      const p = penghuniMap[b.id_penghuni] || {};
      const k = kamarMap[b.id_kamar] || {};
      return `
        <div class="p-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <p class="text-sm font-semibold text-slate-900">${escapeHtml(p.nama || '-')} <span class="text-xs font-normal text-slate-500">(Kamar ${escapeHtml(k.nomor_kamar || '-')})</span></p>
            <p class="text-xs text-slate-500">Periode ${escapeHtml(b.periode)} • Jatuh tempo ${escapeHtml(b.tgl_jatuh_tempo || '-')} • <span class="font-semibold text-amber-600">${formatRp(b.nominal)}</span></p>
          </div>
          <div class="flex items-center gap-2">
            <button onclick="sendSingleBillWa('${b.id_bayar}')" class="px-3 py-1.5 rounded-lg bg-emerald-50 text-emerald-700 text-xs font-semibold hover:bg-emerald-100">Tagih WAHA</button>
            <button onclick="openBayarModal('${b.id_bayar}')" class="px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-700">Bayar</button>
          </div>
        </div>
      `;
    })
    .join('');
}

function renderKamar() {
  const grid = document.getElementById('kamar-grid');
  if (state.kamar.length === 0) {
    grid.innerHTML = '<p class="col-span-full text-center text-sm text-slate-400 py-8">Belum ada data kamar.</p>';
    return;
  }

  const activeByRoom = {};
  state.penghuni.filter((p) => p.status === 'Aktif').forEach((p) => {
    activeByRoom[p.id_kamar] = p;
  });

  const badgeClass = {
    Kosong: 'bg-emerald-50 text-emerald-700',
    Terisi: 'bg-indigo-50 text-indigo-700',
    Maintenance: 'bg-amber-50 text-amber-700'
  };

  grid.innerHTML = state.kamar
    .map((k) => {
      const penghuni = activeByRoom[k.id_kamar];
      return `
        <div class="bg-white rounded-xl border border-slate-200 p-4 flex flex-col justify-between gap-3">
          <div>
            <div class="flex items-start justify-between gap-2">
              <div>
                <h3 class="font-bold text-slate-900">Kamar ${escapeHtml(k.nomor_kamar)}</h3>
                <p class="text-xs text-slate-500">${escapeHtml(k.tipe)}</p>
              </div>
              <span class="px-2.5 py-1 rounded-full text-xs font-semibold ${badgeClass[k.status] || 'bg-slate-100 text-slate-600'}">${escapeHtml(k.status)}</span>
            </div>
            <p class="text-base font-bold text-slate-900 mt-3">${formatRp(k.harga_bulanan)}<span class="text-xs font-normal text-slate-500">/bln</span></p>
            ${penghuni ? `<p class="text-xs text-indigo-600 mt-1 font-medium">Penghuni: ${escapeHtml(penghuni.nama)}</p>` : ''}
            ${k.keterangan ? `<p class="text-xs text-slate-400 mt-1">${escapeHtml(k.keterangan)}</p>` : ''}
          </div>
          <div class="flex items-center justify-between pt-2 border-t border-slate-100 gap-2">
            <div class="flex gap-2">
              <button onclick="openKamarModal('${k.id_kamar}')" class="text-xs font-medium text-slate-600 hover:text-indigo-600">Edit</button>
              <button onclick="deleteKamar('${k.id_kamar}')" class="text-xs font-medium text-rose-600 hover:underline">Hapus</button>
            </div>
            ${k.status === 'Kosong' ? `<button onclick="openCheckinModal('${k.id_kamar}')" class="px-3 py-1.5 rounded-lg bg-indigo-50 text-indigo-700 text-xs font-semibold hover:bg-indigo-100">Check-in</button>` : ''}
          </div>
        </div>
      `;
    })
    .join('');
}

function renderPenghuni() {
  const filter = document.getElementById('filter-penghuni-status').value;
  const { kamarMap } = getMaps();
  const rows = state.penghuni.filter((p) => filter === 'Semua' || p.status === filter);
  const tbody = document.getElementById('penghuni-tbody');

  if (rows.length === 0) {
    tbody.innerHTML = '<tr><td colspan="6" class="px-4 py-8 text-center text-slate-400">Tidak ada data penghuni.</td></tr>';
    return;
  }

  tbody.innerHTML = rows
    .map((p) => {
      const k = kamarMap[p.id_kamar] || {};
      const isAktif = p.status === 'Aktif';
      return `
        <tr>
          <td class="px-4 py-3 font-medium text-slate-900">${escapeHtml(p.nama)}</td>
          <td class="px-4 py-3 text-slate-600">Kamar ${escapeHtml(k.nomor_kamar || '-')}</td>
          <td class="px-4 py-3 text-slate-600">${escapeHtml(p.no_wa)}</td>
          <td class="px-4 py-3 text-slate-600">${escapeHtml(p.tgl_masuk)}</td>
          <td class="px-4 py-3">
            <span class="px-2 py-0.5 rounded-full text-xs font-semibold ${isAktif ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-600'}">${escapeHtml(p.status)}</span>
          </td>
          <td class="px-4 py-3 text-right">
            ${isAktif ? `<button onclick="handleCheckout('${p.id_penghuni}', '${escapeHtml(p.nama)}')" class="text-xs font-semibold text-rose-600 hover:underline">Check-out</button>` : `<span class="text-xs text-slate-400">Keluar ${escapeHtml(p.tgl_keluar)}</span>`}
          </td>
        </tr>
      `;
    })
    .join('');
}

function renderPembayaran() {
  const periodeFilter = document.getElementById('filter-bayar-periode').value;
  const statusFilter = document.getElementById('filter-bayar-status').value;
  const { kamarMap, penghuniMap } = getMaps();

  const rows = state.pembayaran.filter((b) => {
    if (periodeFilter && b.periode !== periodeFilter) return false;
    if (statusFilter !== 'Semua' && b.status !== statusFilter) return false;
    return true;
  });

  const tbody = document.getElementById('pembayaran-tbody');
  if (rows.length === 0) {
    tbody.innerHTML = '<tr><td colspan="6" class="px-4 py-8 text-center text-slate-400">Tidak ada data tagihan untuk filter ini.</td></tr>';
    return;
  }

  tbody.innerHTML = rows
    .map((b) => {
      const p = penghuniMap[b.id_penghuni] || {};
      const k = kamarMap[b.id_kamar] || {};
      const lunas = b.status === 'Lunas';
      return `
        <tr>
          <td class="px-4 py-3 text-slate-600">${escapeHtml(b.periode)}</td>
          <td class="px-4 py-3 font-medium text-slate-900">${escapeHtml(p.nama || '-')}</td>
          <td class="px-4 py-3 text-slate-600">Kamar ${escapeHtml(k.nomor_kamar || '-')}</td>
          <td class="px-4 py-3 font-semibold text-slate-900">${formatRp(b.nominal)}</td>
          <td class="px-4 py-3">
            <span class="px-2 py-0.5 rounded-full text-xs font-semibold ${lunas ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'}">${escapeHtml(b.status)}</span>
          </td>
          <td class="px-4 py-3 text-right space-x-2">
            ${!lunas ? `<button onclick="sendSingleBillWa('${b.id_bayar}')" class="text-xs font-semibold text-emerald-600 hover:underline">WAHA</button>` : ''}
            ${!lunas ? `<button onclick="openBayarModal('${b.id_bayar}')" class="text-xs font-semibold text-indigo-600 hover:underline">Bayar</button>` : `<span class="text-xs text-slate-400">${escapeHtml(b.tgl_bayar)} (${escapeHtml(b.metode)})</span>`}
          </td>
        </tr>
      `;
    })
    .join('');
}

function renderPengeluaran() {
  const tbody = document.getElementById('pengeluaran-tbody');
  if (state.pengeluaran.length === 0) {
    tbody.innerHTML = '<tr><td colspan="5" class="px-4 py-8 text-center text-slate-400">Belum ada pengeluaran tercatat.</td></tr>';
    return;
  }

  tbody.innerHTML = state.pengeluaran
    .slice()
    .reverse()
    .map(
      (k) => `
      <tr>
        <td class="px-4 py-3 text-slate-600">${escapeHtml(k.tanggal)}</td>
        <td class="px-4 py-3 font-medium text-slate-900">${escapeHtml(k.kategori)}</td>
        <td class="px-4 py-3 text-slate-600">${escapeHtml(k.keterangan)}</td>
        <td class="px-4 py-3 font-semibold text-rose-600">${formatRp(k.nominal)}</td>
        <td class="px-4 py-3 text-right">
          <button onclick="deletePengeluaran('${k.id_keluar}')" class="text-xs font-medium text-rose-600 hover:underline">Hapus</button>
        </td>
      </tr>
    `
    )
    .join('');
}

/* ==================== ACTIONS & FORMS ==================== */

function openKamarModal(id = '') {
  const kamar = state.kamar.find((k) => k.id_kamar === id);
  document.getElementById('modal-kamar-title').textContent = kamar ? 'Edit Kamar' : 'Tambah Kamar';
  document.getElementById('kamar-id').value = kamar ? kamar.id_kamar : '';
  document.getElementById('kamar-nomor').value = kamar ? kamar.nomor_kamar : '';
  document.getElementById('kamar-tipe').value = kamar ? kamar.tipe : '';
  document.getElementById('kamar-harga').value = kamar ? kamar.harga_bulanan : '';
  document.getElementById('kamar-status').value = kamar ? kamar.status : 'Kosong';
  document.getElementById('kamar-ket').value = kamar ? kamar.keterangan : '';
  openModal('modal-kamar');
}

document.getElementById('form-kamar').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await callGas('saveKamar', {
      payload: {
        id_kamar: document.getElementById('kamar-id').value,
        nomor_kamar: document.getElementById('kamar-nomor').value,
        tipe: document.getElementById('kamar-tipe').value,
        harga_bulanan: document.getElementById('kamar-harga').value,
        status: document.getElementById('kamar-status').value,
        keterangan: document.getElementById('kamar-ket').value
      }
    });
    closeModal('modal-kamar');
    await refreshData();
  } catch (err) {
    showToast(err.message, 'error');
  }
});

async function deleteKamar(id) {
  if (!confirm('Hapus kamar ini?')) return;
  try {
    await callGas('deleteKamar', { id });
    await refreshData();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

function openCheckinModal(preselectKamarId = '') {
  const emptyRooms = state.kamar.filter((k) => k.status === 'Kosong');
  if (emptyRooms.length === 0) {
    showToast('Tidak ada kamar kosong tersedia', 'error');
    return;
  }
  const select = document.getElementById('checkin-kamar');
  select.innerHTML = emptyRooms
    .map((k) => `<option value="${k.id_kamar}">Kamar ${escapeHtml(k.nomor_kamar)} - ${formatRp(k.harga_bulanan)}</option>`)
    .join('');
  if (preselectKamarId) select.value = preselectKamarId;

  document.getElementById('checkin-nama').value = '';
  document.getElementById('checkin-wa').value = '';
  document.getElementById('checkin-nik').value = '';
  document.getElementById('checkin-tgl').value = todayDate();
  openModal('modal-checkin');
}

document.getElementById('form-checkin').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await callGas('checkinPenghuni', {
      payload: {
        id_kamar: document.getElementById('checkin-kamar').value,
        nama: document.getElementById('checkin-nama').value,
        no_wa: document.getElementById('checkin-wa').value,
        nik: document.getElementById('checkin-nik').value,
        tgl_masuk: document.getElementById('checkin-tgl').value,
        buat_tagihan_pertama: document.getElementById('checkin-tagihan').checked
      }
    });
    closeModal('modal-checkin');
    await refreshData();
  } catch (err) {
    showToast(err.message, 'error');
  }
});

async function handleCheckout(idPenghuni, nama) {
  if (!confirm(`Check-out penghuni "${nama}"? Status kamar akan kembali menjadi Kosong.`)) return;
  try {
    await callGas('checkoutPenghuni', { id_penghuni: idPenghuni, tgl_keluar: todayDate() });
    await refreshData();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function handleGenerateTagihan() {
  const periode = document.getElementById('filter-bayar-periode').value || currentMonth();
  if (!confirm(`Generate tagihan otomatis untuk semua penghuni aktif periode ${periode}?`)) return;
  try {
    const res = await callGas('generateTagihan', { periode, tgl_jatuh_tempo: `${periode}-10` });
    showToast(`Berhasil membuat ${res.created} tagihan baru`, 'success');
    await refreshData();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

function openBayarModal(idBayar) {
  const b = state.pembayaran.find((x) => x.id_bayar === idBayar);
  if (!b) return;
  const { kamarMap, penghuniMap } = getMaps();
  const p = penghuniMap[b.id_penghuni] || {};
  const k = kamarMap[b.id_kamar] || {};

  document.getElementById('bayar-id').value = b.id_bayar;
  document.getElementById('bayar-info').textContent = `${p.nama || '-'} • Kamar ${k.nomor_kamar || '-'} • Periode ${b.periode} (${formatRp(b.nominal)})`;
  document.getElementById('bayar-tgl').value = todayDate();
  document.getElementById('bayar-catatan').value = '';
  openModal('modal-bayar');
}

document.getElementById('form-bayar').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await callGas('bayarTagihan', {
      payload: {
        id_bayar: document.getElementById('bayar-id').value,
        tgl_bayar: document.getElementById('bayar-tgl').value,
        metode: document.getElementById('bayar-metode').value,
        catatan: document.getElementById('bayar-catatan').value
      }
    });
    closeModal('modal-bayar');
    await refreshData();
  } catch (err) {
    showToast(err.message, 'error');
  }
});

function openPengeluaranModal() {
  document.getElementById('keluar-tgl').value = todayDate();
  document.getElementById('keluar-nominal').value = '';
  document.getElementById('keluar-ket').value = '';
  openModal('modal-pengeluaran');
}

document.getElementById('form-pengeluaran').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await callGas('savePengeluaran', {
      payload: {
        tanggal: document.getElementById('keluar-tgl').value,
        kategori: document.getElementById('keluar-kategori').value,
        nominal: document.getElementById('keluar-nominal').value,
        keterangan: document.getElementById('keluar-ket').value
      }
    });
    closeModal('modal-pengeluaran');
    await refreshData();
  } catch (err) {
    showToast(err.message, 'error');
  }
});

async function deletePengeluaran(id) {
  if (!confirm('Hapus catatan pengeluaran ini?')) return;
  try {
    await callGas('deletePengeluaran', { id });
    await refreshData();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

/* ==================== WAHA BILLING MESSAGES ==================== */

function buildBillMessage(bill) {
  const cfg = getConfig();
  const { kamarMap, penghuniMap } = getMaps();
  const p = penghuniMap[bill.id_penghuni] || {};
  const k = kamarMap[bill.id_kamar] || {};

  return (cfg.waTemplate || DEFAULT_TEMPLATE)
    .replaceAll('{nama}', p.nama || '')
    .replaceAll('{kamar}', k.nomor_kamar || '')
    .replaceAll('{periode}', bill.periode || '')
    .replaceAll('{nominal}', formatRp(bill.nominal))
    .replaceAll('{jatuh_tempo}', bill.tgl_jatuh_tempo || '-')
    .replaceAll('{kost}', cfg.kostName || 'Kost');
}

async function sendSingleBillWa(idBayar) {
  const bill = state.pembayaran.find((b) => b.id_bayar === idBayar);
  if (!bill) return;
  const { penghuniMap } = getMaps();
  const p = penghuniMap[bill.id_penghuni] || {};

  try {
    showToast(`Mengirim WA ke ${p.nama}...`, 'info');
    await sendWaMessage(p.no_wa, buildBillMessage(bill));
    showToast(`WA terkirim ke ${p.nama}`, 'success');
  } catch (err) {
    showToast(`Gagal kirim WAHA: ${err.message}`, 'error');
  }
}

async function sendBulkWaReminders() {
  const unpaid = state.pembayaran.filter((b) => b.status !== 'Lunas');
  if (unpaid.length === 0) {
    showToast('Tidak ada tagihan belum lunas', 'info');
    return;
  }
  if (!confirm(`Kirim pengingat WA ke ${unpaid.length} penghuni? (Ada jeda 5 detik antar pesan agar aman dari blokir)`)) return;

  const btn = document.getElementById('btn-bulk-wa');
  btn.disabled = true;
  const { penghuniMap } = getMaps();
  let successCount = 0;

  for (let i = 0; i < unpaid.length; i++) {
    const bill = unpaid[i];
    const p = penghuniMap[bill.id_penghuni] || {};
    btn.textContent = `Mengirim ${i + 1}/${unpaid.length}...`;
    try {
      await sendWaMessage(p.no_wa, buildBillMessage(bill));
      successCount++;
    } catch (err) {
      console.error('Gagal kirim ke', p.nama, err);
    }
    if (i < unpaid.length - 1) {
      await new Promise((r) => setTimeout(r, 5000));
    }
  }

  btn.disabled = false;
  btn.textContent = 'Tagih Semua via WAHA';
  showToast(`Selesai: ${successCount}/${unpaid.length} pesan terkirim`, 'success');
}

/* ==================== SETTINGS ==================== */

function openSettingsModal() {
  const cfg = getConfig();
  document.getElementById('set-kost-name').value = cfg.kostName;
  document.getElementById('set-gas-url').value = cfg.gasUrl;
  document.getElementById('set-waha-url').value = cfg.wahaUrl;
  document.getElementById('set-waha-key').value = cfg.wahaKey;
  document.getElementById('set-waha-session').value = cfg.wahaSession;
  document.getElementById('set-waha-mode').value = cfg.wahaMode;
  document.getElementById('set-wa-template').value = cfg.waTemplate;
  openModal('modal-settings');
}

document.getElementById('form-settings').addEventListener('submit', (e) => {
  e.preventDefault();
  const next = saveConfig({
    kostName: document.getElementById('set-kost-name').value.trim() || 'Manajemen Kost',
    gasUrl: document.getElementById('set-gas-url').value.trim(),
    wahaUrl: document.getElementById('set-waha-url').value.trim(),
    wahaKey: document.getElementById('set-waha-key').value.trim(),
    wahaSession: document.getElementById('set-waha-session').value.trim() || 'default',
    wahaMode: document.getElementById('set-waha-mode').value,
    waTemplate: document.getElementById('set-wa-template').value.trim() || DEFAULT_TEMPLATE
  });
  document.getElementById('header-kost-name').textContent = next.kostName;
  closeModal('modal-settings');
  showToast('Pengaturan disimpan', 'success');
});

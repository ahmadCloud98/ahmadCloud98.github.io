# Aplikasi Manajemen Kost (`github.io` + Google Spreadsheet + WAHA)

Aplikasi web manajemen kost tanpa server backend berbayar:
- **Frontend**: HTML + Tailwind CSS + Vanilla JS (hosting gratis di GitHub Pages `github.io`)
- **Database**: Google Spreadsheet via Google Apps Script (`gas/Code.gs`)
- **WhatsApp Gateway**: WAHA (`waha/docker-compose.yml`)

---

## 1. Setup Database (Google Spreadsheet + Apps Script)
1. Buat Google Spreadsheet baru di Google Drive.
2. Buka menu **Extensions → Apps Script**.
3. Hapus kode bawaan, lalu copy-paste seluruh isi [gas/Code.gs](gas/Code.gs).
4. Ubah `const ADMIN_PIN = '123456';` di baris paling atas dengan PIN Anda sendiri.
5. Pilih fungsi `setupDatabase` di toolbar atas lalu klik **Run** (izinkan akses saat diminta). Ini otomatis membuat 4 sheet: `Kamar`, `Penghuni`, `Pembayaran`, `Pengeluaran`.
6. Klik **Deploy → New deployment**:
   - Type: **Web app**
   - Execute as: **Me**
   - Who has access: **Anyone**
7. Salin **Web app URL** (`https://script.google.com/macros/s/.../exec`).

---

## 2. Setup WAHA (WhatsApp Gateway)
Pastikan Docker sudah terpasang, lalu jalankan di terminal:
```bash
cd waha
cp .env.example .env   # edit API key & password dashboard jika perlu
docker compose up -d
```
1. Buka dashboard WAHA di `http://localhost:3000/dashboard`.
2. Login dengan username/password dari `.env` (default: `admin` / `admin123`).
3. Mulai session `default` lalu **scan QR Code** dengan WhatsApp Anda.

> **Catatan**:
> - Jika akses web app dari Mac/PC yang menjalankan WAHA, gunakan mode **Langsung dari Browser** dengan URL `http://localhost:3000`.
> - Jika ingin kirim WA dari HP atau jarak jauh, ekspos port `3000` dengan **Cloudflare Tunnel (`cloudflared`)** atau VPS, lalu pilih mode **Via Google Apps Script** di menu Pengaturan web app.

---

## 3. Deploy ke GitHub Pages (`github.io`)
1. Push folder `kost` (`index.html`, `app.js`, `README.md`) ke repository GitHub Anda.
2. Masuk ke **Settings → Pages** di repository GitHub.
3. Pada **Build and deployment**, pilih Source: **Deploy from a branch** → Branch `main` / `/ (root)` → **Save**.
4. Buka URL `https://<username>.github.io/<nama-repo>/`, masukkan **Web app URL** Apps Script dan **PIN Admin**.

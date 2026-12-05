# FIRE STBMAC

Aplikasi web full-Go untuk mengelola daftar STB MAC address, dirancang siap deploy di Docker dan Portainer pada port `3001`.

## Fitur Utama

1. **Input Copas & Upload `.txt` Otomatis Deteksi**: Mendeteksi `Portal`, `MAC Addr`, `Exp date`, dan `Channels` secara otomatis dari format blok `===== 1 =====` maupun daftar berulang tanpa pemisah.
2. **Pemisahan Otomatis per Link Portal**: Setiap link portal berbeda otomatis dipisahkan ke bagian masing-masing lengkap dengan garis pemisah, ringkasan jumlah, tombol Copy Portal, Lipat/Buka, dan Hapus Portal.
3. **Pencarian & Filter Lengkap**: Cari berdasarkan MAC address, portal link, tanggal expired, atau jumlah channel; filter berdasarkan status (`Semua`, `Belum Dipakai`, `Sudah Dipakai`, `Aktif`, `Nonaktif`, `Expired`) dan pilihan portal.
4. **Sortir Tanggal Otomatis**: Urutkan berdasarkan `Exp Terdekat` (default berurutan), `Exp Terlama`, `Channels Terbanyak`, atau `Baru Ditambahkan`.
5. **Copy Khusus MAC Address + Penanda Otomatis**: Klik `Copy MAC` menyalin MAC address saja ke clipboard (mendukung HTTP LAN dan HTTPS) sekaligus menandai MAC sebagai `Sudah Dipakai`. Tersedia tombol `Reset Pakai` jika perlu mengembalikan status.
6. **Nonaktifkan & Aktifkan MAC**: Tandai MAC yang bermasalah sebagai `Nonaktif` dan aktifkan kembali kapan saja.
7. **Hapus Fleksibel**: Hapus satu per satu, hapus per portal, atau hapus semua data sekaligus dengan dialog konfirmasi.
8. **Registrasi Admin Pertama Kali**: Saat aplikasi baru pertama kali dijalankan dan belum memiliki admin, halaman otomatis menampilkan formulir pendaftaran akun Admin utama.

## Contoh Format Input yang Didukung

```text
===== 1 =====
Portal  :  http://streaming.birdmox.my.id/c/

MAC Addr:  00:1A:79:34:48:E6

Exp date:  August 1, 2026, 12:00 am

Channels:  10384
```

## Deploy di Portainer (Port 3001)

1. Buka **Portainer** lalu masuk ke menu **Stacks** -> **Add stack**.
2. Beri nama stack `fire-stbmac`.
3. Unggah atau tempel isi `docker-compose.yml` (atau arahkan ke repository/build context proyek ini).
4. Klik **Deploy the stack**.
5. Akses dashboard di `http://<IP-SERVER>:3001`.

### Konfigurasi Environment Opsional

- `PORT`: Port HTTP server (default `3001`).
- `DATA_DIR`: Direktori penyimpanan `store.json` (default `/app/data` di container, `./data` saat lokal).
- `TZ`: Zona waktu (default `Asia/Jakarta`).
- `ADMIN_USER` dan `ADMIN_PASS`: Opsional jika ingin membuat akun admin otomatis tanpa melalui formulir pendaftaran awal.

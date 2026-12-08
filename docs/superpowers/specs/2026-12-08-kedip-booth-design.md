# Desain Kedip Booth Couple

Status: disetujui untuk implementasi

## Tujuan

Memberi pasangan Kedip yang sudah terhubung cara membuat empat foto strip bersama dari dua perangkat. Pengalaman ini ditujukan untuk pasangan jarak jauh; kedua orang melihat kamera satu sama lain dan mengambil foto pada waktu yang tersinkron.

## Cakupan dan hasil yang diharapkan

- Dashboard menampilkan aksi untuk memulai bilik hanya saat akun sudah terhubung dengan pasangan.
- Pembuat bilik mendapat link dan kode room singkat yang dapat dibagikan. Pasangan yang sudah terhubung masuk dari link atau memasukkan kode.
- Room hanya berlaku untuk dua akun dalam pasangan tersebut, berakhir setelah 10 menit, dan tidak dapat dipakai akun lain. Kedua anggota pasangan dapat memuat ulang dan bergabung kembali ke room yang sama selama belum kedaluwarsa.
- Kedua peserta memberi izin kamera dan mikrofon secara eksplisit, melihat pratinjau lokal dan pasangan, dan dapat menonaktifkan mikrofon.
- Video/audio dikirim lewat WebRTC P2P. Supabase Realtime digunakan untuk signaling dan status room, bukan untuk media.
- Setelah satu countdown 3-2-1, kedua perangkat mengambil empat frame dari kamera lokal dan pasangan dengan jarak dua detik, lalu menyusun pratinjau strip di browser. Target selisih waktu tiap pengambilan adalah paling banyak 300 ms.
- Hasil empat foto ditampilkan sebagai satu strip vertikal di browser; setiap panel menampilkan kamera kedua peserta berdampingan. Pada tahap ini foto tidak diunggah atau disimpan setelah halaman ditutup.
- Kegagalan izin, perangkat, atau koneksi ditampilkan sebagai status dan instruksi yang jelas; tidak dianggap sebagai sesi berhasil.

## Bukan cakupan

- Editor filter, stiker, bingkai, atau latar.
- Galeri bersama, upload ke Supabase Storage, unduhan, watermark, atau pembayaran.
- Mode solo, lebih dari dua peserta, atau panggilan yang direkam.
- Mengubah alur login dan penghubungan pasangan yang sudah ada.

## Hal yang harus dihindari

- Jangan kirim atau simpan stream audio/video di backend.
- Jangan izinkan pengguna yang tidak terhubung sebagai pasangan untuk menebak kode lalu masuk ke room.
- Jangan menaruh service-role key, secret TURN permanen, atau rahasia lain di bundle `VITE_`/browser.
- Jangan menyatakan foto tersimpan atau tersinkron ke galeri sebelum fitur penyimpanan dibuat.

## Pendekatan yang dipertimbangkan

1. **WebRTC P2P dengan Supabase Realtime untuk signaling — dipilih.** Selaras dengan PRD dan Supabase yang sudah dipakai. Media tidak melalui aplikasi server, tetapi koneksi langsung membutuhkan penanganan kegagalan jaringan dan TURN untuk jaringan yang membatasi koneksi P2P.
2. **SDK video terkelola.** Dapat mengurangi pekerjaan signaling/TURN, tetapi menambah vendor dan biaya, serta mengubah asumsi arsitektur P2P di PRD.
3. **Demo kamera lokal tanpa pasangan sungguhan.** Cepat dibuat, tetapi tidak memenuhi kebutuhan inti P0 berupa kamera dan jepretan bersama yang tersinkron.

Pilihan pertama dipakai karena privasi dan batasan pada PRD lebih penting daripada mengurangi kompleksitas implementasi. Untuk alpha awal, gunakan ICE server STUN dan tangani kegagalan koneksi secara jelas. Jangan menambah vendor atau kredensial TURN tanpa konfigurasi deployment yang tersedia. Rilis luas diblokir sampai TURN terkelola dikonfigurasi untuk mengatasi NAT/firewall yang gagal pada koneksi langsung.

## Alur layar

```text
Dashboard pasangan terhubung
  -> Buat bilik -> bagikan link/kode
  -> Pasangan membuka link atau memasukkan kode
  -> Keduanya menyetujui kamera/mikrofon
  -> Menghubungkan video P2P
  -> Countdown 3-2-1 -> empat pengambilan tersinkron
  -> Pratinjau strip sementara -> keluar
```

Halaman booth baru menggunakan pola multi-page Vite yang sudah ada. Tampilan mengikuti gaya dashboard Kedip dan menyediakan status room, kode/link, pratinjau dua kamera, kontrol mikrofon, status countdown, dan hasil empat foto.

## Keputusan implementasi yang menjadi batas desain

- Buat halaman `/booth.html` dan tambahkan ke konfigurasi multi-page Vite.
- Tambahkan migrasi Supabase untuk room sementara, kode acak, masa berlaku 10 menit, keanggotaan dua pengguna, dan operasi create/join/close yang diverifikasi server-side. Gunakan pola RPC authenticated-only yang sudah ada untuk data sensitif.
- Batasi pasangan pada satu room aktif; bila salah satu anggota membuat room saat room berstatus waiting, connecting, atau active, kembalikan room yang sama. Pertahankan akses rejoin bagi dua anggota tersebut sampai room ditutup atau kedaluwarsa.
- Gunakan private Supabase Realtime channel untuk signaling; otorisasi channel harus memeriksa bahwa pengguna adalah anggota pasangan dan room masih berlaku. Setelah koneksi terbentuk, gunakan WebRTC DataChannel untuk sinkronisasi waktu dan perintah jepret.
- Negosiasi offset jam dengan beberapa ping/pong, lalu jadwalkan frame capture pada waktu target bersama. Implementasi harus mengukur waktu frame yang benar-benar diambil, bukan hanya waktu tombol/countdown dikirim.
- Foto dikomposisi dari frame video lokal dan remote di browser, dan hanya berada di memori halaman. Tidak ada Storage upload dalam tahap ini.
- Gunakan state room `waiting`, `connecting`, `active`, `closed`, dan `expired`. Batas waktu koneksi awal 30 detik; setelah koneksi terputus, coba ICE restart selama 20 detik sebelum menawarkan coba lagi atau menutup room.
- Jika izin kamera/mikrofon ditolak atau perangkat tidak tersedia, jangan mulai countdown; jelaskan cara mencoba lagi atau mengubah izin, tanpa menutup room sebelum kedaluwarsa.
- Targetkan Chrome, Edge, Firefox, Safari desktop, Android Chrome, dan iOS Safari versi terkini. Jika API kamera atau frame callback tidak tersedia, tunjukkan dukungan yang tidak tersedia atau gunakan fallback berbasis frame video; jangan diam-diam mengambil frame yang tidak valid.
- TURN terkelola dan provisioning kredensial sementara bukan bagian dari alpha karena belum ada provider/konfigurasi yang diberikan. Sebelum rilis luas, pilih provider dan tambahkan provisioning server-side; jangan menaruh secret di frontend.

## Kriteria penerimaan

1. Akun tanpa pasangan tidak dapat membuat atau masuk ke room; akun yang terhubung hanya dapat membuat room untuk pasangannya.
2. Kode invalid atau kedaluwarsa dan pengguna di luar pasangan ditolak oleh server; hanya dua anggota pasangan tersebut yang dapat bergabung kembali, dan tidak ada peserta ketiga.
3. Kedua peserta dapat menyetujui izin, melihat status koneksi, dan mengetahui alasan saat izin/koneksi gagal.
4. Dalam pengujian dua browser/perangkat, empat foto diambil oleh kedua peserta dan perbedaan waktu aktual tiap pasangan frame tidak melebihi 300 ms.
5. Tidak ada media atau foto yang dikirim ke Supabase selama fase booth ini; foto hanya menjadi pratinjau lokal sementara.
6. Ketika koneksi gagal, peserta mendapat batas waktu dan opsi coba lagi; hanya pasangan yang sama dapat menyambung kembali sebelum room kedaluwarsa.
7. `npm test` dan `npm run build` lulus setelah implementasi.

## Pemeriksaan builder

Review desain mengidentifikasi keputusan yang dapat mengubah rencana implementasi: TURN/provider; state room, rejoin, dan timeout; dukungan browser; serta konkurensi room. Keputusan desain di atas menetapkan alpha STUN-only (rilis luas menunggu TURN), state dan batas waktu room, browser modern, dan satu room aktif per pasangan. Detail langkah capture, validasi input, fallback API, dan pembersihan room tetap menjadi keputusan implementasi selama kriteria penerimaan dipenuhi.

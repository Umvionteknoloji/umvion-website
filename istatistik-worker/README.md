# Site istatistikleri ve gizli panel – Cloudflare Worker

`worker.js`, sitedeki sayfa görüntülemelerini ve olayları (form, demo, tanıtım penceresi) çerezsiz olarak
D1 veritabanına kaydeder ve şifreli bir yönetim paneli sunar.

| Ad | Tür | Değer |
|---|---|---|
| DB | D1 veritabanı bağlantısı | umvion-istatistik |
| PANEL_PASSWORD | Secret | panel şifresi |

Panel: https://umvion-istatistik.serdox.workers.dev/panel
Veritabanı tablosu ilk kullanımda otomatik oluşturulur. Kayıtlar 13 ay sonra silinir.

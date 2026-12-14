# Devdex Meet

Sunucusuz, saf WebRTC ile eşler arası oda sohbeti. Kendi backend'i yoktur:
eşleşme (sinyalleşme) [Trystero](https://github.com/dmotz/trystero) ile herkese açık
Nostr relay'leri üzerinden yapılır, mesajlar tarayıcılar arasında doğrudan
WebRTC DataChannel ile gider.

## Yayınlama (GitHub Pages)

1. Dosyaları (`index.html`, `app.js`, `style.css`) repo köküne koy.
2. Settings → Pages → Branch: `main` / root.
3. `https://kullanici.github.io/repo/` adresini aç.

Yerelde denemek için: `npx serve .` (ES module kullandığı için `file://` ile açılmaz).

## Nasıl çalışır

- **Oda oluştur:** rastgele 6 haneli kod üretilir, kod = WebRTC oda adı.
- **Katıl:** aynı koda bağlanan tarayıcılar birbirini bulur. 12 sn içinde kimse yanıt vermezse "oda bulunamadı" denir. Oda sahibinin sayfası açık olmalıdır.
- Oda durumu sunucuda tutulmaz; herkes çıkınca oda kaybolur.

## Sesli / görüntülü sohbet ve ekran paylaşımı

Oda içindeki üç düğmeyle mikrofon, kamera ve ekran paylaşımı ayrı ayrı açılıp kapanır.
Akışlar da WebRTC ile doğrudan eşler arasında gider. Bir görüntüye tıklayınca büyür.

- Mikrofon/kamera için sayfa **HTTPS** (GitHub Pages uygundur) veya `localhost` üzerinde açılmalıdır.
- Ekran paylaşımı telefon tarayıcılarının çoğunda desteklenmez; düğme otomatik gizlenir.
- Ekranla birlikte sistem sesi yalnızca Chrome/Edge'de ve paylaşım penceresinde "ses paylaş" seçiliyse gider.
- Mesh yapısında herkes herkese akış gönderir; kamera açık 5-6 kişiden sonra bant genişliği/CPU zorlanır.

## Notlar

- `app.js` içindeki `APP_ID` değerini kendi benzersiz adınla değiştir (başkalarının odalarıyla karışmasın).
- Kısıtlı NAT/kurumsal ağlarda doğrudan bağlantı kurulamayabilir; Trystero'nun `turnConfig` ayarıyla TURN ekleyebilirsin.
- Her katılımcı herkesle bağlandığı için (mesh) büyük odalarda performans düşer; 10-15 kişiye kadar uygundur.

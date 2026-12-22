/* SAAD landing languages — Arabic (default), English, Turkish.
   Same key/API/engine as www/js/i18n.js (SaadI18n, saad-lang);
   dictionary subset for landing + assistant strings. External
   book/podcast/quote/chat content is exempt (see SKIP). */
(function(){
"use strict";

var KEY="saad-lang";
var ENTRIES=[["اكتشف","Discover","Keşfet"],["مكتبتي","My Library","Kitaplığım"],["البودكاست","Podcasts","Podcast'ler"],["بودكاست","Podcast","Podcast"],["الإعدادات","Settings","Ayarlar"],["الرئيسية","Home","Ana sayfa"],["الكتب","Books","Kitaplar"],["كتاب","book","kitap"],["كتاباً","books","kitap"],["الكتاب","the book","kitap"],["الروايات","Novels","Romanlar"],["أطفال","Children","Çocuklar"],["مجاني","Free","Ücretsiz"],["مجانية","Free","Ücretsiz"],["الكل","All","Tümü"],["كل النسخ","All editions","Tüm baskılar"],["عرض المزيد","Show more","Daha fazla göster"],["بحث","Search","Ara"],["ابحث","Search","Ara"],["ابحث بالعنوان أو المؤلف أو التصنيف أو النبذة","Search by title, author, category, or description","Başlık, yazar, kategori veya açıklamaya göre ara"],["ابحث في رفوف الكتب","Search the book shelves","Kitap raflarında ara"],["المؤلفون","Authors","Yazarlar"],["المؤلف","Author","Yazar"],["مؤلف","author","yazar"],["كاتب","author","yazar"],["الباقات","Packages","Paketler"],["باقات الاشتراك","Subscription packages","Abonelik paketleri"],["اشتراكي","My Subscription","Aboneliğim"],["الاشتراك","Subscription","Abonelik"],["اشتراك","subscription","abonelik"],["المفضلة","Favorites","Favoriler"],["رجوع","Back","Geri"],["العودة","Return","Dön"],["جديدة","New","Yeni"],["جديد","New","Yeni"],["الأحدث","Newest","En yeni"],["لغة الواجهة","Interface language","Arayüz dili"],["العربية","Arabic","Arapça"],["الإنجليزية","English","İngilizce"],["التركية","Turkish","Türkçe"],["اللغة","Language","Dil"],["حفظ","Save","Kaydet"],["إلغاء","Cancel","İptal"],["تأكيد","Confirm","Onayla"],["حذف","Delete","Sil"],["تسجيل الدخول","Sign in","Giriş yap"],["سجّل دخولك","Sign in","Giriş yapın"],["تسجيل الخروج","Sign out","Çıkış yap"],["تحديث","Update","Güncelle"],["التصنيفات","Categories","Kategoriler"],["التصنيف","Category","Kategori"],["تصنيفات الكتب","Book categories","Kitap kategorileri"],["تفاصيل الكتاب","Book details","Kitap ayrıntıları"],["نبذة","About","Hakkında"],["صفحة","page","sayfa"],["تحميل","Download","İndir"],["تشغيل","Play","Oynat"],["إيقاف","Pause","Duraklat"],["إغلاق","Close","Kapat"],["تم","Done","Tamam"],["جارٍ التحميل","Loading","Yükleniyor"],["حاول مرة أخرى","Try again","Tekrar dene"],["إعادة المحاولة","Retry","Tekrar dene"],["دار صفقات كتابية للنشر والتوزيع","Safaqat Kitabiya Publishing & Distribution","Safaqat Kitabiya Yayıncılık ve Dağıtım"],["دار صفقات كتابية","Safaqat Kitabiya","Safaqat Kitabiya"],["صفقات كتابية","Safaqat Kitabiya","Safaqat Kitabiya"],["تطبيق SAAD","SAAD app","SAAD uygulaması"],["فتح تطبيق SAAD","Open the SAAD app","SAAD uygulamasını aç"],["تحميل APK","Download APK","APK indir"],["المتجر","Store","Mağaza"],["المتجر الرئيسي","Main store","Ana mağaza"],["إصدار","edition","baskı"],["إصدارات","editions","baskılar"],["نسخة ورقية","Paper edition","Basılı baskı"],["ورقي","Paper","Basılı"],["إلكتروني في SAAD","Digital in SAAD","SAAD'da dijital"],["رقمي","Digital","Dijital"],["مؤلف موثّق لدى الدار","Verified house author","Doğrulanmış yayınevi yazarı"],["مؤلف موثّق","Verified author","Doğrulanmış yazar"],["موثّق","Verified","Doğrulanmış"],["غير موثّق بعد","Not verified yet","Henüz doğrulanmadı"],["التنقل الرئيسي","Main navigation","Ana gezinme"],["الشريط السفلي","Bottom bar","Alt çubuk"],["تبديل المظهر","Toggle appearance","Görünümü değiştir"],["التبديل إلى الوضع الفاتح الورقي","Switch to light paper mode","Açık kâğıt moduna geç"],["التبديل إلى الوضع الداكن الدافئ","Switch to warm dark mode","Sıcak koyu moda geç"],["الوضع الفاتح الورقي","Light paper mode","Açık kâğıt modu"],["الوضع الداكن الدافئ","Warm dark mode","Sıcak koyu mod"],["المظهر","Appearance","Görünüm"],["اقتراحات البحث","Search suggestions","Arama önerileri"],["جميع الحقوق محفوظة","All rights reserved","Tüm hakları saklıdır"],["اليوم","Today","Bugün"],["دقيقة","minute","dakika"],["ثانية","second","saniye"],["يوم","day","gün"],["متابع","followers","takipçi"],["الأكثر اختياراً","Most chosen","En çok seçilen"],["مختار","Featured","Öne çıkan"],["خصم","discount","indirim"],["السعر","Price","Fiyat"],["ج.م","EGP","EGP"],["معاينة","Preview","Önizleme"],["عرض شبكي","Grid view","Izgara görünümü"],["عرض الرفوف","Shelf view","Raf görünümü"],["رفوف","Shelves","Raflar"],["شبكة","Grid","Izgara"],["إضافة","Add","Ekle"],["اقرأ","Read","Oku"],["الرفوف","Shelves","Raflar"],["نسخ","Copy","Kopyala"],["تعديل","Edit","Düzenle"],["ردّ","Reply","Yanıtla"],["صفحة الكتاب","Book page","Kitap sayfası"],["صفحة المؤلف بالمتجر","Author page in the store","Mağazadaki yazar sayfası"],["باكج","Bundle","Paket"],["عالمي","Global","Küresel"],["تصغير","Zoom out","Uzaklaştır"],["أفقي","Horizontal","Yatay"],["عمودي","Vertical","Dikey"],["وضع ملء الشاشة","Full-screen mode","Tam ekran modu"],["ملاحظة","Note","Not"],["بطاقة","Card","Kart"],["القسم","Section","Bölüm"],["نص","Text","Metin"],["اختياري","optional","isteğe bağlı"],["هذا الجهاز","This device","Bu cihaz"],["جهاز","device","cihaz"],["فهمت","Got it","Anladım"],["قارئ","reader","okuyucu"],["مخفي","Hidden","Gizli"],["منشور","Published","Yayınlandı"],["قراءة","reading","okuma"],["مي","Mai","Mai"],["راوي","Rawi","Rawi"],["إعدادات المساعد","Assistant settings","Asistan ayarları"],["مساعدة القراءة والكتب","Reading & books assistant","Okuma ve kitap asistanı"],["مساعد القراءة والكتب","Reading & books assistant","Okuma ve kitap asistanı"],["رشّح لي كتاباً","Recommend a book","Bana kitap öner"],["رشّح لي كتاباً مميزاً","Recommend a standout book","Bana seçkin bir kitap öner"],["جاهز لمساعدتك","Ready to help you","Size yardım etmeye hazır"],["متاحة لمساعدتك","Available to help you","Size yardım etmeye hazır"],["ترحّب بك في الدار","Welcomes you to the house","Yayınevine hoş geldiniz diyor"],["يرحّب بك في الدار","Welcomes you to the house","Yayınevine hoş geldiniz diyor"],["تبحث وتفكّر لك","Searching and thinking for you","Sizin için arıyor ve düşünüyor"],["يبحث ويفكّر لك","Searching and thinking for you","Sizin için arıyor ve düşünüyor"],["تكتب ردّها الآن","Writing her reply now","Yanıtını yazıyor"],["يكتب ردّه الآن","Writing his reply now","Yanıtını yazıyor"],["تكتب ردّها","Writing her reply","Yanıtını yazıyor"],["يكتب ردّه","Writing his reply","Yanıtını yazıyor"],["أفاتار المساعدة مي","Assistant Mai's avatar","Asistan Mai'nin avatarı"],["أفاتار راوي","Rawi's avatar","Rawi'nin avatarı"],["أفاتار","Avatar","Avatar"],["داخل المحادثة","in the chat","sohbette"],["تقرأ معك","Reading with you","Sizinle okuyor"],["يقرأ معك","Reading with you","Sizinle okuyor"],["قهوة وقراءة","Coffee & reading","Kahve ve okuma"],["تستمع إليك","Listening to you","Sizi dinliyor"],["يستمع إليك","Listening to you","Sizi dinliyor"],["ترحّب بك","Welcoming you","Sizi karşılıyor"],["يرحّب بك","Welcoming you","Sizi karşılıyor"],["إطلالة كاملة","Full view","Tam görünüm"],["تفكّر وتبحث لك","Thinking and searching for you","Sizin için düşünüyor ve arıyor"],["يفكّر ويبحث لك","Thinking and searching for you","Sizin için düşünüyor ve arıyor"],["حسناً، لن أنفّذ شيئاً. أخبرني بما تريد متى شئت","Okay, I won't do anything. Tell me what you'd like whenever you're ready","Tamam, bir şey yapmayacağım. Hazır olduğunuzda ne istediğinizi söyleyin"],["تم التنفيذ","Done","Yapıldı"],["افتح الكتاب داخل التطبيق","Open the book in the app","Kitabı uygulamada aç"],["افتح الكتاب في المتجر","Open the book in the store","Kitabı mağazada aç"],["شراء / إضافة للسلة في المتجر","Buy / add to cart in the store","Mağazada satın al / sepete ekle"],["أضف للسلة","Add to cart","Sepete ekle"],["المكتبة الحية هنا","Live library here","Canlı kitaplık burada"],["المكتبة الحية","Live library","Canlı kitaplık"],["افتح مكتبتي","Open my library","Kitaplığımı aç"],["أنقلك إلى مكتبتك داخل التطبيق؟","Take you to your library in the app?","Uygulamadaki kitaplığınıza götüreyim mi?"],["هذه مكتبتك","Here's your library","İşte kitaplığınız"],["اكتشف الكتب","Discover books","Kitapları keşfet"],["أنقلك إلى صفحة اكتشاف الكتب؟","Take you to the book discovery page?","Kitap keşif sayfasına götüreyim mi?"],["هذه صفحة الاكتشاف","Here's the discovery page","İşte keşif sayfası"],["اشتراكي في التطبيق","My subscription in the app","Uygulamadaki aboneliğim"],["أنقلك إلى إعدادات حسابك داخل التطبيق لمتابعة اشتراكك؟","Take you to your account settings in the app to check your subscription?","Aboneliğinizi kontrol etmek için uygulamadaki hesap ayarlarınıza götüreyim mi?"],["هذه إعدادات حسابك","Here are your account settings","İşte hesap ayarlarınız"],["هذه باقات الاشتراك","Here are the subscription packages","İşte abonelik paketleri"],["باقات الاشتراك في المتجر","Subscription packages in the store","Mağazadaki abonelik paketleri"],["طلباتي وفواتيري في المتجر","My orders & invoices in the store","Mağazadaki siparişlerim ve faturalarım"],["طلباتي وفواتيري","My orders & invoices","Siparişlerim ve faturalarım"],["الطلبات والفواتير في حسابك بالمتجر، أفتحه لك الآن؟","Orders and invoices are in your store account — open it now?","Siparişler ve faturalar mağaza hesabınızda — şimdi açayım mı?"],["فتحت حسابك في المتجر","Opened your store account","Mağaza hesabınızı açtım"],["أنقلك إلى قسم المكتبة الحية في هذه الصفحة؟","Take you to the live library section on this page?","Bu sayfadaki canlı kitaplık bölümüne götüreyim mi?"],["هذه المكتبة الحية","Here's the live library","İşte canlı kitaplık"],["الباقات هنا","Packages here","Paketler burada"],["أنقلك إلى قسم باقات الاشتراك في هذه الصفحة؟","Take you to the subscription packages section on this page?","Bu sayfadaki abonelik paketleri bölümüne götüreyim mi?"],["الاشتراك في المتجر","Subscribe in the store","Mağazada abone ol"],["أفتح صفحة الاشتراك في المتجر؟","Open the subscription page in the store?","Mağazadaki abonelik sayfasını açayım mı?"],["فتحت صفحة الاشتراك","Opened the subscription page","Abonelik sayfasını açtım"],["ما هي باقات الاشتراك؟","What are the subscription packages?","Abonelik paketleri neler?"],["خذني إلى البودكاست","Take me to podcasts","Beni podcast'lere götür"],["خذني إلى مكتبتي","Take me to my library","Beni kitaplığıma götür"],["خذني إلى الإعدادات","Take me to settings","Beni ayarlara götür"],["أرني المكتبة","Show me the library","Kitaplığı göster"],["أين طلباتي وفواتيري؟","Where are my orders and invoices?","Siparişlerim ve faturalarım nerede?"],["إرسال الرسالة","Send message","Mesajı gönder"],["فتح المحادثة صفحة كاملة","Open chat full page","Sohbeti tam sayfa aç"],["إغلاق نافذة المساعدة","Close assistant window","Asistan penceresini kapat"],["نافذة المساعدة","Assistant window","Asistan penceresi"],["اختيار شخصية المساعد","Choose assistant persona","Asistan karakterini seç"],["إظهار المساعد","Show assistant","Asistanı göster"],["الوضعيات الحية","Live poses","Canlı pozlar"],["أغلق المحادثة مع","Close chat with","Sohbeti kapat:"],["افتح المحادثة مع","Open chat with","Sohbeti aç:"],["سجّل دخولك في متجر الدار لاستخدام المساعد","Sign in to the house store to use the assistant","Asistanı kullanmak için yayınevi mağazasına giriş yapın"],["المساعد متاح لصاحب حساب مسجّل فقط","The assistant is available to signed-in account holders only","Asistan yalnızca giriş yapmış hesap sahiplerine açıktır"],["سجّل دخولك من بطاقة حسابك أعلاه، ثم اختر شخصية مساعدك من هنا","Sign in from your account card above, then choose your assistant persona here","Yukarıdaki hesap kartınızdan giriş yapın, sonra asistan karakterinizi buradan seçin"],["أوافق ونفّذ","I agree, do it","Kabul ediyorum, yap"],["نعم، نفّذ","Yes, do it","Evet, yap"],["تنفيذ الإجراء","Perform action","Eylemi gerçekleştir"],["هل أنفّذ الآن","Shall I do it now","Şimdi yapayım mı"],["اسأل","Ask","Sor"],["عن كتاب أو اشتراك","about a book or subscription","bir kitap veya abonelik hakkında"],["اكتب سؤالك للمساعد","Write your question to the assistant","Sorunuzu asistana yazın"],["طلباتك وفواتيرك وسلتك في حسابك بمتجر الدار. أفتحه لك مباشرة؟","Your orders, invoices and cart are in your house store account. Open it directly?","Siparişleriniz, faturalarınız ve sepetiniz yayınevi mağaza hesabınızda. Doğrudan açayım mı?"],["أنقلك إلى مكتبتك أو صفحة الاكتشاف داخل التطبيق؟","Take you to your library or the discovery page in the app?","Uygulamada kitaplığınıza veya keşif sayfasına götüreyim mi?"],["المكتبة الحية في هذه الصفحة تعرض إصدارات الدار الحالية. أنقلك إليها؟","The live library on this page shows the house's current editions. Take you there?","Bu sayfadaki canlı kitaplık yayınevinin güncel eserlerini gösteriyor. Oraya götüreyim mi?"],["المقولات الموثقة تظهر أعلى الصفحة وتتبدل كل دقيقتين","Verified quotes appear at the top of the page and change every two minutes","Doğrulanmış alıntılar sayfanın üstünde görünür ve her iki dakikada değişir"],["هذه إصدارات مجانية من كتالوج الدار","Here are free editions from the house catalog","İşte yayınevi kataloğundan ücretsiz eserler"],["وجدت لك في كتالوج الدار ما يقارب طلبك. اختر كتاباً وسأنفّذ فتحه بعد تأكيدك","I found close matches in the house catalog. Pick a book and I'll open it after your confirmation","Yayınevi kataloğunda yakın eşleşmeler buldum. Bir kitap seçin, onayınızdan sonra açacağım"],["أرشّح لك من إصدارات الدار الحالية","I recommend from the house's current editions","Yayınevinin güncel eserlerinden öneriyorum"],["العفو، أنا معك. نكمل في إيش؟","You're welcome, I'm with you. What shall we continue with?","Rica ederim, yanınızdayım. Neyle devam edelim?"],["بخير الحمد لله، مبسوط إني معك. أنت كيفك اليوم؟","I'm well, thank God, and happy to be with you. How are you today?","Çok şükür iyiyim ve yanınızda olmaktan mutluyum. Siz bugün nasılsınız?"],["فهمتك. حدّد لي أكثر عن","Got it. Tell me more about","Anladım. Şunun hakkında daha fazla anlatın:"],["وأمشي معك خطوة بخطوة، أو اكتب اسم كتاب أعرضه لك هنا مباشرة","and I'll walk with you step by step, or type a book title and I'll show it here directly","adım adım sizinle ilerleyeyim veya bir kitap adı yazın, burada doğrudan göstereyim"],["من كتالوج الدار","from the house catalog","yayınevi kataloğundan"],["تجاوز إلى المحتوى الرئيسي","Skip to main content","Ana içeriğe geç"],["المزايا","Features","Özellikler"],["الرفوف الحية","Live shelves","Canlı raflar"],["كيف يبدأ","How it starts","Nasıl başlar"],["تبديل المظهر الفاتح والداكن","Toggle light/dark appearance","Açık/koyu görünümü değiştir"],["تفعيل استجابة إمالة الجهاز","Enable device tilt response","Cihaz eğim tepkisini etkinleştir"],["استجابة إمالة الجهاز","Device tilt response","Cihaz eğim tepkisi"],["القارئ الرقمي الرسمي لدار صفقات كتابية","The official digital reader of Safaqat Kitabiya","Safaqat Kitabiya'nın resmi dijital okuyucusu"],["مكتبتك المحمية تطفو بين يديك","Your protected library floats in your hands","Korumalı kitaplığınız ellerinizde süzülüyor"],["في تطبيق SAAD","in the SAAD app","SAAD uygulamasında"],["تجربة قراءة عربية محمية من غير تقطيع حروف، وبودكاست عالمي ومكتبة محلية، متصلة لحظياً بحسابك واشتراكك في متجر دار صفقات كتابية","A protected Arabic reading experience with unbroken letters, global podcasts and a local library, instantly connected to your account and subscription in the Safaqat Kitabiya store","Harfleri bölünmeyen korumalı Arapça okuma deneyimi, küresel podcast'ler ve yerel kitaplık; Safaqat Kitabiya mağazasındaki hesabınıza ve aboneliğinize anında bağlı"],["أغلفة من إصدارات الدار","Covers from house editions","Yayınevi eserlerinin kapakları"],["أيقونة تطبيق SAAD","SAAD app icon","SAAD uygulama simgesi"],["تثبيت مباشر وآمن لأندرويد","Direct, safe install for Android","Android için doğrudan güvenli kurulum"],["الدخول السريع للمكتبة المثبّتة","Quick entry to the installed library","Kurulu kitaplığa hızlı giriş"],["إحصائيات حية للمنصة","Live platform stats","Canlı platform istatistikleri"],["إصدار منشور","published editions","yayınlanmış eser"],["مؤلف وكاتب","authors & writers","yazar"],["حماية كاملة","Full protection","Tam koruma"],["قراءة رقمية مشفّرة","Encrypted digital reading","Şifreli dijital okuma"],["عرض ثلاثي الأبعاد لتطبيق SAAD وإصدارات الدار","3D showcase of SAAD and house editions","SAAD ve yayınevi eserlerinin 3B sunumu"],["مجسم أيقونة تطبيق SAAD ثلاثي الأبعاد — اسحب للتدوير","3D SAAD app icon model — drag to rotate","3B SAAD uygulama simgesi modeli — döndürmek için sürükleyin"],["اسحب المجسم لتدويره 360°","Drag the model to rotate it 360°","Modeli 360° döndürmek için sürükleyin"],["قراءة محمية","Protected reading","Korumalı okuma"],["مزامنة موحّدة مع حساب المتجر","Unified sync with your store account","Mağaza hesabınızla birleşik eşitleme"],["بودكاست ومكتبة محلية","Podcasts & local library","Podcast'ler ve yerel kitaplık"],["تشغيل سلس حتى مع ضعف الشبكة","Smooth playback even on weak networks","Zayıf ağda bile akıcı oynatma"],["هندسة قراءة عربية متكاملة","Complete Arabic reading engineering","Eksiksiz Arapça okuma mühendisliği"],["لماذا صُمّم تطبيق SAAD من الجذور؟","Why was SAAD designed from the ground up?","SAAD neden sıfırdan tasarlandı?"],["نظام واحد يجمع متجرك الورقي ومكتبتك الرقمية المحمية، بدون تشتيت وبأداء خفيف على جهازك","One system combining your paper store and protected digital library, without distraction and with light performance on your device","Basılı mağazanızı ve korumalı dijital kitaplığınızı birleştiren tek sistem; dikkat dağıtmayan, cihazınızda hafif performans"],["مزايا تطبيق SAAD","SAAD app features","SAAD uygulama özellikleri"],["القارئ الذكي","Smart reader","Akıllı okuyucu"],["قارئ عربي مريح لملفات الكتب المحمية والمحلية","A comfortable Arabic reader for protected and local book files","Korumalı ve yerel kitap dosyaları için rahat Arapça okuyucu"],["عرض واضح للكتب المحمية وملفات PDF من غير تقطيع حروف، مع وضع ملء الشاشة وتخصيص القراءة العمودية والأفقية وعدسة تركيز مريحة للعين","Clear display of protected books and PDFs with unbroken letters, full-screen mode, vertical/horizontal reading options and an eye-friendly focus lens","Korumalı kitaplar ve PDF'ler harfleri bölünmeden net görüntülenir; tam ekran modu, dikey/yatay okuma seçenekleri ve göze rahat odak merceği"],["حماية ضد التصوير","Screenshot protection","Ekran görüntüsü koruması"],["حفظ آخر صفحة","Save last page","Son sayfayı kaydet"],["الصوت والبودكاست","Audio & podcasts","Ses ve podcast'ler"],["بودكاست عالمي بفقاعة عائمة وتشغيل في الخلفية","Global podcasts with a floating bubble and background playback","Yüzen baloncuk ve arka planda oynatma ile küresel podcast'ler"],["استمع وحمّل حلقاتك المفضلة حتى مع ضعف الشبكة، مع تحكم مباشر من شاشة القفل ومؤقت نوم هادئ","Listen to and download your favorite episodes even on weak networks, with lock-screen controls and a gentle sleep timer","Zayıf ağda bile favori bölümlerinizi dinleyip indirin; kilit ekranı kontrolleri ve sakin uyku zamanlayıcısı ile"],["حساب موحّد","Unified account","Birleşik hesap"],["ملفات شخصية للعائلة ومزامنة فورية مع المتجر","Family profiles and instant store sync","Aile profilleri ve anında mağaza eşitlemesi"],["بمجرد تفعيل اشتراكك على موقع دار صفقات كتابية بنفس بريدك، تنفتح مكتبتك داخل التطبيق فوراً مع ملف آمن للأطفال","Once you activate your subscription on the Safaqat Kitabiya website with the same email, your library opens in the app instantly, with a safe kids profile","Aboneliğinizi aynı e-postayla Safaqat Kitabiya web sitesinde etkinleştirince kitaplığınız uygulamada anında açılır; güvenli çocuk profiliyle"],["انسيابية وخفة","Smooth & light","Akıcı ve hafif"],["تخزين ذكي وفتح سريع عبر الروابط العميقة","Smart storage and fast opening via deep links","Akıllı depolama ve derin bağlantılarla hızlı açılış"],["انتقل مباشرة من أي كتاب في متجر صفقات كتابية إلى صفحته داخل تطبيق SAAD بضغطة واحدة عبر الربط العميق الموثّق","Go straight from any book in the Safaqat Kitabiya store to its page in SAAD with one tap via verified deep linking","Safaqat Kitabiya mağazasındaki herhangi bir kitaptan, doğrulanmış derin bağlantıyla tek dokunuşla SAAD'daki sayfasına gidin"],["خصوصية وأمان","Privacy & security","Gizlilik ve güvenlik"],["حماية حقوق المؤلفين وأمان بيانات القراء","Protecting authors' rights and readers' data","Yazar haklarını ve okuyucu verilerini koruma"],["بيئة قراءة مغلقة تحمي النسخ الرقمية للمؤلفين وتبقي ملاحظاتك وتفضيلاتك مرتبطة بحسابك الآمن في Google","A closed reading environment that protects authors' digital copies and keeps your notes and preferences tied to your secure Google account","Yazarların dijital kopyalarını koruyan ve notlarınızı/tercihlerinizi güvenli Google hesabınıza bağlı tutan kapalı okuma ortamı"],["اسحب أفقياً لاستعراض المزايا","Swipe horizontally to browse features","Özelliklere göz atmak için yatay kaydırın"],["متصل مباشرة بكتالوج المتجر","Connected directly to the store catalog","Mağaza kataloğuna doğrudan bağlı"],["رفوف الإصدارات الحية","Live edition shelves","Canlı eser rafları"],["طريقة عرض الكتب","Book display mode","Kitap görüntüleme modu"],["نوع النسخة","Edition type","Baskı türü"],["ورقي للشراء","Paper for purchase","Satın almak için basılı"],["ترتيب الكتب","Sort books","Kitapları sırala"],["المختارة أولاً","Featured first","Öne çıkanlar önce"],["العنوان أ-ي","Title A–Z","Başlık A–Z"],["السعر: الأقل","Price: lowest","Fiyat: en düşük"],["السعر: الأعلى","Price: highest","Fiyat: en yüksek"],["مؤلفون موثّقون فقط","Verified authors only","Yalnızca doğrulanmış yazarlar"],["جاري تحميل الكتب الحقيقية","Loading real books","Gerçek kitaplar yükleniyor"],["تصفح المكتبة الكاملة في المتجر","Browse the full library in the store","Mağazadaki tam kitaplığa göz at"],["عضوية القراءة الرقمية","Digital reading membership","Dijital okuma üyeliği"],["باقات اشتراك تطبيق SAAD","SAAD app subscription packages","SAAD uygulama abonelik paketleri"],["اشتراك واحد من متجر دار صفقات كتابية يفتح لك الكتب الرقمية المحمية داخل التطبيق مباشرة على أجهزتك","One subscription from the Safaqat Kitabiya store opens protected digital books in the app directly on your devices","Safaqat Kitabiya mağazasından tek abonelik, korumalı dijital kitapları cihazlarınızda uygulamada doğrudan açar"],["اشترك من المتجر","Subscribe from the store","Mağazadan abone ol"],["في أقل من دقيقة","In under a minute","Bir dakikadan kısa sürede"],["ثلاث خطوات وتبدأ القراءة","Three steps and you start reading","Üç adımda okumaya başlayın"],["ثبّت تطبيق SAAD","Install the SAAD app","SAAD uygulamasını kurun"],["حمّل النسخة الرسمية بصيغة APK أو عبر المتاجر المعتمدة فور توفرها وافتح التطبيق على جهازك","Download the official APK or via approved stores when available, and open the app on your device","Resmi APK'yı veya mevcut olduğunda onaylı mağazalardan indirip uygulamayı cihazınızda açın"],["سجّل الدخول بحسابك","Sign in with your account","Hesabınızla giriş yapın"],["استخدم نفس بريدك الإلكتروني المسجّل في متجر دار صفقات كتابية لتتزامن مكتبتك واشتراكك تلقائياً","Use the same email registered in the Safaqat Kitabiya store so your library and subscription sync automatically","Kitaplığınız ve aboneliğiniz otomatik eşitlensin diye Safaqat Kitabiya mağazasında kayıtlı aynı e-postayı kullanın"],["اقرأ واستمع بحرية","Read and listen freely","Özgürce okuyun ve dinleyin"],["افتح أي كتاب من الرفوف الحية هنا أو من داخل التطبيق مباشرة واستمتع بتجربة قراءة هادئة ومحمية","Open any book from the live shelves here or directly in the app and enjoy a calm, protected reading experience","Buradaki canlı raflardan veya doğrudan uygulamada herhangi bir kitabı açıp sakin, korumalı okuma deneyiminin tadını çıkarın"],["جاهز للانتقال إلى تطبيق SAAD؟","Ready to move to the SAAD app?","SAAD uygulamasına geçmeye hazır mısınız?"],["حمّل النسخة الأحدث مباشرة أو افتح التطبيق المثبّت على جهازك الآن","Download the latest version directly or open the installed app on your device now","En son sürümü doğrudan indirin veya cihazınızdaki kurulu uygulamayı şimdi açın"],["الاشتراكات","Subscriptions","Abonelikler"],["إجراءات سريعة للتطبيق","Quick app actions","Hızlı uygulama eylemleri"],["إغلاق النافذة","Close window","Pencereyi kapat"],["تحميل ملف APK المباشر","Download the direct APK file","Doğrudan APK dosyasını indir"],["التثبيت من المتجر البديل","Install from the alternative store","Alternatif mağazadan kur"],["محاولة فتح تطبيق SAAD مرة أخرى","Try opening the SAAD app again","SAAD uygulamasını tekrar açmayı dene"],["صفحة الكتاب في المتجر","Book page in the store","Mağazadaki kitap sayfası"],["تعذّر الاتصال المباشر بكتالوج المتجر حالياً","Couldn't connect directly to the store catalog right now","Mağaza kataloğuna şu anda doğrudan bağlanılamadı"],["فتح المتجر مباشرة","Open the store directly","Mağazayı doğrudan aç"],["لا توجد إصدارات مطابقة لهذا التصنيف حالياً","No editions match this category right now","Bu kategoriye uyan eser yok"],["جرّب اختيار «الكل» أو البحث بكلمة مختلفة","Try choosing All or searching with a different word","Tümü'nü seçmeyi veya farklı kelimeyle aramayı deneyin"],["عرض جميع الإصدارات","Show all editions","Tüm eserleri göster"],["جاري بدء تحميل النسخة الرسمية APK","Starting the official APK download","Resmi APK indirme başlıyor"],["اختر وسيلة التثبيت المتاحة لتطبيق SAAD على جهازك","Choose the available way to install SAAD on your device","Cihazınızda SAAD kurulumu için mevcut yolu seçin"],["إصدار متوفر عبر دار صفقات كتابية للنشر والتوزيع","Edition available via Safaqat Kitabiya Publishing & Distribution","Safaqat Kitabiya Yayıncılık ve Dağıtım üzerinden mevcut eser"],["تم تفعيل استجابة إمالة الجهاز","Device tilt response enabled","Cihaz eğim tepkisi etkinleştirildi"],["تعذر تفعيل مستشعر الإمالة في هذا المتصفح","Couldn't enable the tilt sensor in this browser","Bu tarayıcıda eğim sensörü etkinleştirilemedi"],["النسخة الرسمية المباشرة لأندرويد","Official direct version for Android","Android için resmi doğrudan sürüm"],["متاح عبر المتاجر المعتمدة","Available via approved stores","Onaylı mağazalarda mevcut"],["خيارات التحميل والتثبيت الرسمية","Official download & install options","Resmi indirme ve kurulum seçenekleri"],["باقة اشتراك","Subscription package","Abonelik paketi"],["كتب دار صفقات كتابية في تطبيق SAAD","Safaqat Kitabiya books in the SAAD app","SAAD uygulamasında Safaqat Kitabiya kitapları"],["صفحة التطبيق غير متاحة مؤقتاً","App page temporarily unavailable","Uygulama sayfası geçici olarak kullanılamıyor"],["الانتقال إلى متجر دار صفقات كتابية","Go to the Safaqat Kitabiya store","Safaqat Kitabiya mağazasına git"],["تحميل APK وتثبيت التطبيق الآن","Download APK and install the app now","APK indir ve uygulamayı şimdi kur"],["زيارة المتجر الرسمي","Visit the official store","Resmi mağazayı ziyaret et"],["العودة إلى المتجر","Back to the store","Mağazaya dön"],["أوقفتها إدارة الدار من لوحة التحكم","Paused by house management from the dashboard","Yayınevi yönetimi tarafından panelden durduruldu"],["حتى","up to","en fazla"],["أجهزة بمزامنة فورية","devices with instant sync","cihaz, anında eşitleme ile"],["تطبيق SAAD — مكتبتك الرقمية المحمية في الفضاء الحر","SAAD app — your protected digital library in free space","SAAD uygulaması — özgür alanda korumalı dijital kitaplığınız"],["اقرأ إصدارات دار صفقات كتابية الرقمية المحمية، واسمع البودكاست، وتابع مكتبتك في مكان واحد","Read Safaqat Kitabiya's protected digital editions, listen to podcasts, and follow your library in one place","Safaqat Kitabiya'nın korumalı dijital eserlerini okuyun, podcast dinleyin ve kitaplığınızı tek yerden takip edin"],["شعار تطبيق SAAD","SAAD app logo","SAAD uygulama logosu"],["باقات اشتراك تطبيق SAAD تفتح لك القراءة الرقمية المحمية في التطبيق، والاشتراك يتم من متجر الدار بحسابك الموثّق. أنقلك إليها؟","SAAD subscription packages unlock protected digital reading in the app; subscribing happens in the house store with your verified account. Take you there?","SAAD abonelik paketleri uygulamada korumalı dijital okumayı açar; abonelik doğrulanmış hesabınızla yayınevi mağazasından yapılır. Oraya götüreyim mi?"],["محلي","Local","Yerel"],["أهلاً بيك في دار صفقات كتابية! أنا مي، تحب أرشّحلك كتاب حلو النهارده ولا نتابع طلبك؟","Welcome to Safaqat Kitabiya! I'm Mai — shall I recommend a lovely book today or follow up on your order?","Safaqat Kitabiya'ya hoş geldiniz! Ben Mai — bugün güzel bir kitap önereyim mi, siparişinizi mi takip edelim?"],["حيّاك الله في دار صفقات كتابية! أنا راوي، وش تدوّر عليه اليوم وأدلّك على أقرب رفّ يناسب ذوقك؟","Welcome to Safaqat Kitabiya! I'm Rawi — what are you looking for today? I'll point you to the shelf that fits your taste.","Safaqat Kitabiya'ya hoş geldiniz! Ben Rawi — bugün ne arıyorsunuz? Zevkinize uygun rafa yönlendireyim."],["مساعدتك الأدبية في دار صفقات كتابية — ترشدك بين الروايات والإصدارات والباكجات، وتساعدك في الوصول لاشتراكك وتطبيق SAAD بكل سلاسة","Your literary assistant at Safaqat Kitabiya — guiding you through novels, editions and bundles, and helping you reach your subscription and the SAAD app smoothly","Safaqat Kitabiya'daki edebiyat asistanınız — romanlar, eserler ve paketler arasında yol gösterir, aboneliğinize ve SAAD uygulamasına sorunsuz ulaşmanıza yardım eder"],["راوٍ وقارئ شغوف بإصدارات دار صفقات كتابية — يساعدك في استكشاف المؤلفين والعروض، والوصول السريع لتطبيق SAAD وسلتك","A narrator and passionate reader of Safaqat Kitabiya editions — helping you explore authors and offers, and quickly reach the SAAD app and your cart","Safaqat Kitabiya eserlerinin anlatıcısı ve tutkulu okuyucusu — yazarları ve teklifleri keşfetmenize, SAAD uygulamasına ve sepetinize hızla ulaşmanıza yardım eder"],["تطبيق","app","uygulama"],["فتحت لك","Opened for you","Sizin için açtım"],["أفتح","Open","Aç"]];
var DICT={en:{},tr:{}};
ENTRIES.forEach(function(e){DICT.en[e[0]]=e[1];DICT.tr[e[0]]=e[2]});
var LOCALES={ar:"ar-EG",en:"en-US",tr:"tr-TR"};
function lang(){try{var l=localStorage.getItem(KEY);return["ar","en","tr"].indexOf(l)>=0?l:"ar"}catch(e){return"ar"}}
function locale(){return LOCALES[lang()]||"ar-EG"}
/* longest-phrase-first substring replacement, Arabic-letter boundaries so
   short keys never corrupt longer words / external titles */
var regexCache={};
function phraseRegex(l){
  if(regexCache[l])return regexCache[l];
  var keys=Object.keys(DICT[l]||{}).filter(function(k){return k.length>=3})
    .sort(function(a,b){return b.length-a.length});
  var esc=function(s){return s.replace(/[.*+?^${}()|[\]\\]/g,"\\$&")};
  var re=new RegExp("(^|[^\\u0621-\\u064A\\u066E-\\u06D3\\u064B-\\u0652])("+keys.map(esc).join("|")+")(?![\\u0621-\\u064A\\u066E-\\u06D3\\u064B-\\u0652])","g");
  regexCache[l]=re;return re;
}
function translateString(src){
  if(src==null)return src;
  var l=lang();if(l==="ar")return src;
  var map=DICT[l]||{},s=String(src),trim=s.trim();
  if(map[trim])return s.replace(trim,map[trim]);
  if(!/[\u0600-\u06FF]/.test(s))return s;
  return s.replace(phraseRegex(l),function(m,pre,key){return pre+(map[key]||key)});
}
function formatNumber(n,opts){try{return new Intl.NumberFormat(locale(),opts).format(n)}catch(e){return String(n)}}
function formatDate(d,opts){try{return new Intl.DateTimeFormat(locale(),opts||{dateStyle:"medium"}).format(d instanceof Date?d:new Date(d))}catch(e){return String(d)}}
function formatCurrency(n,currency){try{return new Intl.NumberFormat(locale(),{style:"currency",currency:currency||"EGP"}).format(n)}catch(e){return formatNumber(n)+" "+(currency||"EGP")}}
/* external / user content is exempt: book pages, titles, quotes, chat bubbles */
var SKIP=".reader-pages-host,.reader-viewport,.reader-topbar-title,.reader-topbar-chapter,.dir-auto,.book-card-title,.live-book-title,.shelf-book-title,.podcast-card-title,.episode-row-title,.podcast-show-desc,#sa-quote-inline,.sa-quote-text,.sa-quote-author,.quote-ribbon-text,.quote-ribbon-author,.sa-bubble,[data-i18n-skip],script,style,textarea";
function skipped(el){return !el||el.nodeType!==1||!!el.closest(SKIP)}
var textOriginals=new WeakMap(),textApplied=new WeakMap(),attrOriginals=new WeakMap(),attrApplied=new WeakMap();
var ATTRS=["placeholder","title","aria-label","alt"];
function translate(root){
  var l=lang();
  var scope=root&&root.nodeType===1?root:document.body;if(!scope)return;
  var walker=document.createTreeWalker(scope,NodeFilter.SHOW_TEXT,{acceptNode:function(n){
    return skipped(n.parentElement)?NodeFilter.FILTER_REJECT:NodeFilter.FILTER_ACCEPT}});
  var nodes=[];while(walker.nextNode())nodes.push(walker.currentNode);
  nodes.forEach(function(n){
    if(!textOriginals.has(n)||(textApplied.has(n)&&n.nodeValue!==textApplied.get(n)))textOriginals.set(n,n.nodeValue);
    var src=textOriginals.get(n),v=l==="ar"?src:translateString(src);
    if(n.nodeValue!==v)n.nodeValue=v;
    textApplied.set(n,v);
  });
  var els=scope.querySelectorAll?scope.querySelectorAll("[placeholder],[title],[aria-label],[alt]"):[];
  els.forEach(function(el){
    if(skipped(el)&&!el.closest("#reader-root"))return;
    if(el.closest(".reader-pages-host,.dir-auto,[data-i18n-skip]"))return;
    var orig=attrOriginals.get(el),applied=attrApplied.get(el);
    if(!orig){orig={};applied={};attrOriginals.set(el,orig);attrApplied.set(el,applied)}
    ATTRS.forEach(function(a){
      if(!el.hasAttribute(a))return;
      var cur=el.getAttribute(a);
      if(!(a in orig)||(a in applied&&cur!==applied[a]))orig[a]=cur;
      var v=l==="ar"?orig[a]:translateString(orig[a]);
      if(cur!==v)el.setAttribute(a,v);
      applied[a]=v;
    });
  });
  if(document.title){
    if(!translate._title||document.title!==translate._titleApplied)translate._title=document.title;
    var tv=l==="ar"?translate._title:translateString(translate._title);
    if(document.title!==tv)document.title=tv;
    translate._titleApplied=tv;
  }
}
var applying=false;
function apply(){
  if(applying)return;applying=true;
  try{
    var l=lang();
    document.documentElement.lang=l;
    document.documentElement.dir=l==="ar"?"rtl":"ltr";
    translate(document.body);/* منتقي اللغات أُزيل من الصفحة التعريفية بأمر أحمد 2026-12-23 */
  }finally{applying=false}
}
function setLang(l){
  if(["ar","en","tr"].indexOf(l)<0)return;
  try{localStorage.setItem(KEY,l)}catch(e){}
  apply();
  try{window.dispatchEvent(new CustomEvent("saad:langchange",{detail:{lang:l}}))}catch(e){}
}

/* ---------- منتقي اللغة: كبسولة فاخرة + قائمة منسدلة مخصصة (لا popup أصلي) ---------- */
var LANG_OPTIONS=[
  {code:"ar",label:"العربية",sub:"Arabic"},
  {code:"en",label:"English",sub:"الإنجليزية"},
  {code:"tr",label:"Türkçe",sub:"التركية"}
];
function langLabelText(){return (DICT[lang()]||{})["لغة الواجهة"]||"لغة الواجهة"}
function langSubText(){var l=lang();return l==="en"?"Choose the interface language":(l==="tr"?"Arayüz dilini seçin":"اختر لغة الواجهة")}
function ensureLangStyles(){
  if(document.getElementById("saad-lang-style"))return;
  var st=document.createElement("style");st.id="saad-lang-style";st.setAttribute("data-i18n-skip","");
  st.textContent=[
  /* صفوف الإعدادات: لا عصر عمودي للنص أبداً — الالتفاف بدل الانضغاط */
  ".settings-row{flex-wrap:wrap;row-gap:10px}",
  ".settings-row-main{display:flex;flex:1 1 180px;min-width:min(180px,100%)}",
  ".settings-row-text{flex:1 1 auto;min-width:min(140px,100%)}",
  ".settings-row-text strong,.settings-row-text small{display:block;white-space:normal;word-break:normal;overflow-wrap:break-word;writing-mode:horizontal-tb;line-height:1.4}",
  ".saad-lang-row{flex-direction:column;align-items:stretch;gap:12px}",
  ".saad-lang-head{display:flex;align-items:center;gap:12px;min-width:0;width:100%}",
  ".saad-lang-picker{position:relative;font:inherit}",
  ".saad-lang-picker.is-full{width:100%}",
  ".saad-lang-btn{display:inline-flex;align-items:center;justify-content:space-between;gap:10px;min-height:48px;padding:10px 18px;border-radius:999px;cursor:pointer;font:inherit;font-weight:700;font-size:.95rem;color:var(--sfq-ink,#211417);background:linear-gradient(160deg,var(--sfq-surface-raised,#FFFDFB),var(--sfq-bg-alt,#F4ECE4));border:1px solid rgba(180,83,9,.35);box-shadow:0 6px 18px rgba(163,36,58,.12),inset 0 1px 0 rgba(255,255,255,.7);transition:transform .15s ease,box-shadow .15s ease}",
  ".saad-lang-picker.is-full .saad-lang-btn{width:100%}",
  ".saad-lang-btn:hover{box-shadow:0 8px 22px rgba(163,36,58,.18),inset 0 1px 0 rgba(255,255,255,.7)}",
  ".saad-lang-btn:active{transform:scale(.985)}",
  ".saad-lang-btn:focus-visible,.saad-lang-option:focus-visible{outline:none;box-shadow:var(--sfq-focus-ring,0 0 0 3px rgba(196,50,75,.28))}",
  ".saad-lang-chev{color:var(--sfq-brand,#C4324B);font-size:.85em;transition:transform .2s ease}",
  ".saad-lang-btn[aria-expanded='true'] .saad-lang-chev{transform:rotate(180deg)}",
  ".saad-lang-list{position:absolute;top:calc(100% + 8px);inset-inline-end:0;min-width:min(260px,86vw);z-index:100000;padding:6px;border-radius:22px;background:var(--sfq-surface-raised,#FFFDFB);border:1px solid rgba(180,83,9,.28);box-shadow:0 24px 48px rgba(33,20,23,.22);animation:saad-lang-in .18s cubic-bezier(.22,1,.36,1)}",
  ".saad-lang-picker.is-full .saad-lang-list{position:static;min-width:0;width:100%;margin-top:8px;box-shadow:0 14px 32px rgba(33,20,23,.14)}",
  "@keyframes saad-lang-in{from{opacity:0;transform:translateY(-6px) scale(.98)}to{opacity:1;transform:none}}",
  ".saad-lang-option{display:flex;align-items:center;justify-content:space-between;gap:14px;width:100%;min-height:52px;padding:10px 14px;border:0;border-radius:16px;background:transparent;cursor:pointer;font:inherit;text-align:start;color:var(--sfq-ink,#211417)}",
  ".saad-lang-option:hover{background:var(--sfq-bg-alt,#F4ECE4)}",
  ".saad-lang-option-text{display:flex;flex-direction:column;gap:1px;min-width:0}",
  ".saad-lang-option-text strong{font-size:1rem;line-height:1.35;white-space:normal;word-break:normal}",
  ".saad-lang-option-text small{font-size:.78rem;color:var(--sfq-text-muted,#7A6268);line-height:1.35}",
  ".saad-lang-check{flex-shrink:0;width:26px;height:26px;border-radius:50%;display:inline-flex;align-items:center;justify-content:center;font-size:.85rem;font-weight:800;opacity:0;color:#FFF8F4;background:linear-gradient(150deg,var(--sfq-brand-soft,#D94F67),var(--sfq-brand-strong,#A3243A))}",
  ".saad-lang-option.is-selected{background:linear-gradient(150deg,rgba(217,79,103,.14),rgba(180,83,9,.10));box-shadow:inset 0 0 0 1px rgba(196,50,75,.35)}",
  ".saad-lang-option.is-selected .saad-lang-check{opacity:1}",
  "@media (prefers-reduced-motion:reduce){.saad-lang-list{animation:none}.saad-lang-chev,.saad-lang-btn{transition:none}}"
  ].join("\n");
  (document.head||document.documentElement).appendChild(st);
}
function buildLangPicker(full){
  ensureLangStyles();
  var wrap=document.createElement("div");
  wrap.className="saad-lang-picker"+(full?" is-full":"");wrap.setAttribute("data-i18n-skip","");
  var btn=document.createElement("button");btn.type="button";btn.id="saad-lang-btn";btn.className="saad-lang-btn";
  btn.setAttribute("aria-haspopup","listbox");btn.setAttribute("aria-expanded","false");
  btn.innerHTML='<span class="saad-lang-btn-label"></span><span class="saad-lang-chev" aria-hidden="true">▾</span>';
  var list=document.createElement("div");list.className="saad-lang-list";list.hidden=true;
  list.setAttribute("role","listbox");
  var options=LANG_OPTIONS.map(function(o){
    var opt=document.createElement("button");opt.type="button";opt.className="saad-lang-option";
    opt.setAttribute("role","option");opt.setAttribute("aria-selected","false");opt.lang=o.code;
    opt.innerHTML='<span class="saad-lang-option-text"><strong></strong><small></small></span><span class="saad-lang-check" aria-hidden="true">✓</span>';
    opt.querySelector("strong").textContent=o.label;
    opt.querySelector("small").textContent=o.sub;
    opt.addEventListener("click",function(){closeList();setLang(o.code);syncLangPicker();btn.focus()});
    list.appendChild(opt);return opt;
  });
  wrap.appendChild(btn);wrap.appendChild(list);
  function onDoc(e){if(!wrap.contains(e.target))closeList()}
  function openList(){
    if(!list.hidden)return;list.hidden=false;btn.setAttribute("aria-expanded","true");
    document.addEventListener("pointerdown",onDoc,true);
    var cur=options[LANG_OPTIONS.map(function(o){return o.code}).indexOf(lang())]||options[0];
    cur.focus();
  }
  function closeList(){
    if(list.hidden)return;list.hidden=true;btn.setAttribute("aria-expanded","false");
    document.removeEventListener("pointerdown",onDoc,true);
  }
  btn.addEventListener("click",function(){list.hidden?openList():closeList()});
  wrap.addEventListener("keydown",function(e){
    if(e.key==="Escape"){if(!list.hidden){e.preventDefault();closeList();btn.focus()}return}
    if(e.key==="Tab"){closeList();return}
    var idx=options.indexOf(document.activeElement);
    if(e.key==="ArrowDown"||e.key==="ArrowUp"){
      e.preventDefault();
      if(list.hidden){openList();return}
      var next=e.key==="ArrowDown"?(idx+1)%options.length:(idx-1+options.length)%options.length;
      options[next].focus();
    }else if(e.key==="Home"&&!list.hidden){e.preventDefault();options[0].focus()}
    else if(e.key==="End"&&!list.hidden){e.preventDefault();options[options.length-1].focus()}
  });
  wrap._sync=function(){
    var cur=LANG_OPTIONS.filter(function(o){return o.code===lang()})[0]||LANG_OPTIONS[0];
    var label=btn.querySelector(".saad-lang-btn-label");
    if(label.textContent!==cur.label)label.textContent=cur.label;
    var aria=langLabelText()+": "+cur.label;
    if(btn.getAttribute("aria-label")!==aria)btn.setAttribute("aria-label",aria);
    if(list.getAttribute("aria-label")!==langLabelText())list.setAttribute("aria-label",langLabelText());
    options.forEach(function(opt,i){
      var sel=LANG_OPTIONS[i].code===lang();
      if(opt.getAttribute("aria-selected")!==String(sel))opt.setAttribute("aria-selected",String(sel));
      if(opt.classList.contains("is-selected")!==sel)opt.classList.toggle("is-selected",sel);
    });
  };
  wrap._sync();
  return wrap;
}
function syncLangPicker(){var w=document.querySelector(".saad-lang-picker");if(w&&w._sync)w._sync()}
function injectSwitcher(){
  ensureLangStyles();
  var host=document.querySelector(".header-actions");if(!host)return;
  if(document.getElementById("saad-lang-btn")){syncLangPicker();return}
  host.prepend(buildLangPicker(false));
}

var scheduled=false;
function schedule(){if(scheduled||applying)return;scheduled=true;requestAnimationFrame(function(){scheduled=false;apply()})}
window.SaadI18n={lang:lang,set:setLang,apply:apply,dict:DICT,entries:ENTRIES,t:translateString,
  translateString:translateString,locale:locale,formatNumber:formatNumber,formatDate:formatDate,formatCurrency:formatCurrency};
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",apply);else apply();
new MutationObserver(function(mutations){
  if(applying)return;
  var reader=document.getElementById("reader-root");
  if(reader&&mutations.every(function(m){return reader.contains(m.target)&&m.target.closest&&m.target.closest(".reader-pages-host,.reader-viewport")}))return;
  schedule();
}).observe(document.documentElement,{childList:true,subtree:true,characterData:true,attributes:true,attributeFilter:ATTRS});
window.addEventListener("hashchange",schedule);
window.addEventListener("storage",function(e){if(e.key===KEY)schedule()});

})();

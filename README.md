# SAAD | صفقات كتابية

تطبيق القراءة والبودكاست الرسمي لدار صفقات كتابية (Capacitor 8، Android).

- الحزمة: `com.safaqatkitabiya.saad` — minSdk 24، compile/targetSdk 36.
- البناء: GitHub Actions (`.github/workflows/build-apk.yml`) ينتج APK للتثبيت
  المباشر وAAB لرفعه إلى Google Play، موقّعين بمفاتيح في GitHub Secrets.
  يتطلب Node 22+ وJDK 21 وAndroid SDK Platform 36.
- مجلد `android/` يُولّد وقت البناء (`cap add android`) ولا يُحفظ في المستودع،
  وكذلك `google-services.json` ومفاتيح التوقيع (انظر `.gitignore`).
- سياسة الخصوصية العامة: https://safaqatkitabiya.com/privacy.html
- حذف الحساب: من داخل التطبيق (الإعدادات ← حذف الحساب نهائياً) أو عبر
  https://safaqatkitabiya.com/delete-account.html

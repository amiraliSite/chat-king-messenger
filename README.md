<div align="center">

# ChatKing | چت کینگ 👑

**پیام‌رسان واقعی موبایل و وب با تماس صوتی زنده WebRTC، ساخته‌شده با Vue 3 و Next.js Relay**  
*A Real-Time Mobile & Web Messenger with Live HD Voice Calling, @ID+Password Auth (Zero Phone Number), Vue 3 PWA, Capacitor Android & Next.js 15 WebSocket Relay*

[![Open Mobile Web App](https://img.shields.io/badge/LAUNCH%20APP-Mobile%20PWA-E5B84B?style=for-the-badge&logo=googlechrome&logoColor=0B0F17)](https://amiralisite.github.io/chat-king-messenger/)
[![Download Package](https://img.shields.io/badge/DOWNLOAD-GitHub%20Release-131A26?style=for-the-badge&logo=github&logoColor=E5B84B)](https://github.com/amiraliSite/chat-king-messenger/releases/latest)
[![Vue 3](https://img.shields.io/badge/Vue.js-3.5-42b883?style=for-the-badge&logo=vue.js&logoColor=white)](https://vuejs.org/)
[![Next.js](https://img.shields.io/badge/Next.js-15%20WS%20Relay-0B0F17?style=for-the-badge&logo=nextdotjs&logoColor=E5B84B)](https://nextjs.org/)

</div>

---

## نصب فوری روی موبایل و دانلود · Mobile Install & Download

1. **اجرای مستقیم و نصب به‌صورت اپلیکیشن موبایل (Android & iOS PWA):**  
   لینک زیر را در مرورگر گوشی باز کنید و دکمه **«نصب اپلیکیشن روی موبایل»** (یا در iOS گزینه `Share -> Add to Home Screen`) را بزنید تا آیکون **ChatKing** روی صفحه اصلی گوشی نصب و تمام‌صفحه اجرا شود:  
   🔗 **[https://amiralisite.github.io/chat-king-messenger/](https://amiralisite.github.io/chat-king-messenger/)**
2. **دانلود مستقیم سورس‌کد و پکیج آماده اندروید (GitHub Releases):**  
   📦 **[دانلود آخرین نسخه از GitHub Releases](https://github.com/amiraliSite/chat-king-messenger/releases/latest)**

---

## نمای بخش‌های چت کینگ · Live Screenshots

| ورود بدون شماره موبایل | لیست گفتگوها در موبایل | چت واقعی و پیام صوتی |
| :---: | :---: | :---: |
| ![Auth](docs/screenshots/01-auth-desktop.png) | ![Mobile Chats](docs/screenshots/02-mobile-chats-list.png) | ![Mobile Room](docs/screenshots/03-mobile-chat-room.png) |

| نسخه دسکتاپ دو‌ستونه | تماس صوتی زنده WebRTC | تنظیمات کامل و عکس پروفایل |
| :---: | :---: | :---: |
| ![Desktop Room](docs/screenshots/04-desktop-chat-room.png) | ![Voice Call](docs/screenshots/05-mobile-incoming-call.png) | ![Settings](docs/screenshots/06-mobile-settings.png) |

---

## امکانات حرفه‌ای · Features

- **ثبت‌نام و ورود بدون شماره موبایل (`@آیدی + اسم + رمز عبور`)**: رمزنگاری کلاینتی SHA-256، ثبت عکس پروفایل و همگام‌سازی فوری در شبکه کاربران.
- **چت واقعی همزمان (Real-Time Messaging)**: ارسال متن، ریپلای، ری‌اکشن ایموجی، نمایشگر تایپ (`در حال نوشتن...`)، تیک دریافت و خوانده‌شدن (`✓✓`)، پیام‌های ذخیره‌شده (`Saved Messages`) و صف آفلاین.
- **تماس صوتی زنده واقعی (`WebRTC HD Voice`)**: برقراری تماس دوطرفه با زنگ تماس اختصاصی، قبول/رد تماس، تایمر مکالمه، بی‌صدا کردن میکروفون، اسپیکر، تحلیلگر طیف زنده صدا و تاریخچه تماس‌ها.
- **ارسال پیام صوتی (`Voice Note`) و تصویر (`Photo`)**: ضبط مستقیم صدا با میکروفون گوشی و فشرده‌سازی هوشمند تصاویر برای ارسال سریع.
- **تنظیمات کامل و استایل‌دهی لوکس**: آپلود و تغییر عکس پروفایل، ویرایش نام و بیو، تغییر رمز عبور، تم شب شاهانه / روز روشن، ۴ رنگ اختصاصی (`طلا، یاقوت کبود، زمرد، سرخ`) و دوزبانه (**فارسی RTL / انگلیسی LTR**).
- **معماری دوگانه (`Vue 3 Frontend` + `Next.js 15 WS Relay`)**: به‌طور پیش‌فرض به شبکه ابری زنده متصل است تا بین هر دو گوشی بلافاصله کار کند و همچنین یک سرور کامل **Next.js 15 + WebSocket** در پوشه `nextjs-relay/` برای میزبانی اختصاصی دارد.

---

## ساخت خروجی APK اندروید با Capacitor · Build Android APK

```bash
npm install
CAPACITOR_BUILD=true npm run build
npx cap add android
npx cap sync android
cd android && ./gradlew assembleDebug
```

## اجرای سرور اختصاصی Next.js Relay · Run Next.js Server

```bash
cd nextjs-relay
npm install
npm run dev
# WebSocket endpoint: ws://localhost:3000/ws
```

---

<div align="center">
ساخته‌شده توسط <strong>AMIR KING</strong> · <a href="https://github.com/amiraliSite">GitHub @amiraliSite</a>
</div>

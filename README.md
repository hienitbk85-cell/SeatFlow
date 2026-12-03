# SeatFlow

Trang đặt chỗ ngồi Hội nghị tổng kết năm (chạy trên GitHub Pages với Firebase).

## Thiết lập Firebase
1. Tạo dự án tại https://console.firebase.google.com
2. Build > Firestore Database > Create database (chế độ production).
3. Build > Authentication > Sign-in method: bật **Anonymous** và **Email/Password**.
4. Authentication > Users > Add user: tạo tài khoản quản trị (email + mật khẩu).
5. Firestore > Rules: dán nội dung file `firestore.rules`, bấm Publish.
6. Project settings > Your apps > Web (</>) > copy `firebaseConfig` vào file `firebase-config.js`.
7. Authentication > Settings > Authorized domains: thêm `hienitbk85-cell.github.io`.

## Sử dụng
- Cán bộ: `https://hienitbk85-cell.github.io/SeatFlow/`
- Quản trị: `https://hienitbk85-cell.github.io/SeatFlow/#quan-tri` (đăng nhập bằng email quản trị)

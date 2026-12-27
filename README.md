# EXAM HUB

Web luyện thi THPT: luyện tập, thi thử, ngân hàng đề, phòng luyện, mạng nhện theo chương, sổ tay câu sai.

Chưa có câu hỏi nào sẵn. Đề được nhập ở trang **Quản trị**.

## 1. Bật web (GitHub Pages)
Repo → **Settings → Pages** → Source: *Deploy from a branch* → `main`, thư mục `/ (root)` → **Save**.

Khi `js/config.js` còn trống, web chạy ở **chế độ thử**: dữ liệu chỉ lưu trên máy, ai đăng nhập cũng có trang Quản trị, không xác minh email.

## 2. Nối Firebase (tài khoản thật)
1. Tạo dự án tại https://console.firebase.google.com
2. **Authentication** → bật **Email/Password**.
3. **Firestore Database** → tạo database (production mode) → tab **Rules** → dán toàn bộ `firestore.rules` → **Publish**.
4. **Project settings → Your apps → Web** → chép cấu hình vào `js/config.js`.
5. **Authentication → Settings → Authorized domains** → thêm `aki-1220.github.io`.

## 3. Tạo tài khoản quản trị
Đăng ký, xác minh email, vào trang **Tài khoản** và chép **UID**. Trong Firestore tạo collection `admins`, thêm document có **Document ID = UID** (thêm một field bất kỳ), rồi tải lại web.

## 4. Nhập đề
Xem mẫu trong `mau-de.txt`. Dòng `Môn:`, `Chương:`, `Mức độ:` áp dụng cho các câu bên dưới.

- Môn: Toán, Vật lý, Hóa học, Sinh học, Tiếng Anh
- Mức độ: Nhận biết, Thông hiểu, Vận dụng
- 6 góc mạng nhện môn Toán: Hàm số, Oxyz, Tích phân, Hình không gian, Xác suất – Thống kê, Mũ – Log (gõ đúng tên để cộng vào đúng góc)
- Công thức: đặt giữa hai dấu `$`, ví dụ `$x^2$`

## Giới hạn cần biết
- Đáp án được tải về trình duyệt để chấm, người rành kỹ thuật có thể xem được hoặc tự sửa điểm. Phù hợp để tự ôn, chưa phù hợp thi xếp hạng nghiêm túc.
- Chưa chèn được hình vào câu hỏi.

# EXAM HUB

Web luyện thi THPT: luyện tập, thi thử, ngân hàng đề, phòng luyện, mạng nhện theo chương, sổ tay câu sai.

Có sẵn 1 đề Toán đủ 22 câu (Thi thử → chọn Đề). Đáp án và lời giải của đề này là tự giải, không phải đáp án chính thức. Đề khác nhập ở trang **Quản trị**.

## 1. Bật web (GitHub Pages)
Repo → **Settings → Pages** → Source: *Deploy from a branch* → `main`, thư mục `/ (root)` → **Save**.

Khi `js/config.js` còn trống, web chạy ở **chế độ thử**: dữ liệu chỉ lưu trên máy, ai đăng nhập cũng có trang Quản trị, không xác minh email.

## 2. Nối Firebase (tài khoản thật)
1. Tạo dự án tại https://console.firebase.google.com
2. **Authentication** → bật **Email/Password**.
3. **Firestore Database** → tạo database (production mode) → tab **Rules** → dán toàn bộ `firestore.rules` → **Publish**.
4. **Project settings → Your apps → Web** → chép cấu hình vào `js/config.js`.
5. **Authentication → Settings → Authorized domains** → thêm `aki-1220.github.io`.

Mỗi tài khoản có **mã số** 6 chữ số tăng dần từ 100001 (cấp ở lần đăng nhập đầu sau khi xác minh email), xem ở trang Tài khoản. Cần dùng bản `firestore.rules` mới nhất.

## Đáp án chỉ mở sau khi nộp
Câu hỏi trong ngân hàng nằm ở `questions/` và không kèm đáp án; đáp án và lời giải nằm ở `keys/`. Khi nộp bài (hoặc bấm **Xem đáp án** lúc luyện tập), web gửi câu đã chọn trước, rồi mới đọc được đáp án của đúng những câu đó. Vì vậy nộp bài cần có mạng; mất mạng thì bài được giữ lại và chấm sau.

Sau mỗi lần đổi `firestore.rules` phải dán lại trong Firebase rồi **Publish**. Câu nhập từ bản cũ được tự chuyển sang `keys/` khi tài khoản quản trị mở web.

## 3. Tạo tài khoản quản trị
Đăng ký, xác minh email, vào trang **Tài khoản** và chép **UID**. Trong Firestore tạo collection `admins`, thêm document có **Document ID = UID** (thêm một field bất kỳ), rồi tải lại web.

## 4. Nhập đề
Xem mẫu trong `mau-de.txt`. Dòng `Môn:`, `Chương:`, `Mức độ:` áp dụng cho các câu bên dưới.

- Môn: Toán, Vật lý, Hóa học, Sinh học, Lịch sử, Địa lí
- Mức độ: Nhận biết, Thông hiểu, Vận dụng
- `Đề: tên đề` gom các câu bên dưới thành một đề chọn được ở Thi thử và Phòng luyện
- Hình: ở trang Quản trị, chạm vào dòng câu hỏi rồi bấm **Thêm hình** để tải ảnh từ máy (web tự thu nhỏ và chèn dòng `Hình: img:mã`). Cũng dùng được `Hình: img/abc.png` hoặc link https. Mỗi câu một hình
- Bảng: mỗi hàng một dòng, dạng `| ô 1 | ô 2 |`
- Mạng nhện chia theo chương. Gõ đúng tên chương để câu hỏi cộng vào đúng góc:
  - Toán: Ứng dụng đạo hàm · Vectơ không gian · Thống kê · Nguyên hàm – Tích phân · Tọa độ Oxyz · Xác suất · Lượng giác · Mũ – Lôgarit · Hình không gian · Tọa độ phẳng
  - Vật lý: Vật lí nhiệt · Khí lí tưởng · Từ trường · Vật lí hạt nhân
  - Hóa học: Ester – Lipid · Carbohydrate · Hợp chất nitrogen · Polymer · Pin điện, điện phân · Đại cương kim loại · Kim loại IA, IIA · Chuyển tiếp, phức chất
  - Sinh học: Di truyền phân tử · Di truyền NST · Mở rộng di truyền · Di truyền quần thể · Tiến hóa · Sinh thái quần thể · Sinh thái quần xã · Phục hồi, bảo tồn
  - Lịch sử: Chiến tranh lạnh · ASEAN · Cách mạng, kháng chiến · Đổi mới · Đối ngoại · Hồ Chí Minh
  - Địa lí: Tự nhiên Việt Nam · Dân cư · Cơ cấu kinh tế · Nông, lâm, thủy sản · Công nghiệp · Dịch vụ · Các vùng kinh tế · Biểu đồ, số liệu
- Công thức: đặt giữa hai dấu `$`, ví dụ `$x^2$`

## Quản trị: danh sách câu và điểm
- Lọc theo môn, theo đề, tìm không cần gõ dấu; mỗi lần hiện 50 câu, bấm **Xem thêm** để hiện tiếp.
- Chọn một đề thì có nút **Xóa cả đề**.
- **Điểm học sinh**: điểm thi thử và phòng luyện. Bảng hiện 300 bài mới nhất; **Tải file Excel** lấy tới 5000 bài (đang gõ ô tìm thì chỉ lấy dòng khớp). Luyện tập không ghi. Điểm do máy người thi gửi lên nên chỉ để tham khảo.
- **Câu học sinh sai nhiều nhất**: 20 câu, tính từ 1000 bài thi thử và phòng luyện gần nhất. Chỉ tính bài nộp sau khi dán bản `firestore.rules` mới.
- **Tải các câu đang hiện (.txt)**: sao lưu đề kèm đáp án, lời giải, hình; nhập lại được bằng chính ô Nhập đề. Đề công khai và đề kín ra hai file (file `de-kin` khi nhập lại phải tích **Đề kín**). Giữ file cẩn thận vì có đáp án.
- **Tài khoản học sinh**: danh sách người đã đăng nhập (500 người vào gần nhất), nút **Khóa / Mở khóa**. Ai chưa đăng nhập lại từ khi có mục này thì chưa hiện. Khóa chặn vào web và đọc, ghi dữ liệu; không xóa tài khoản.

## Tài khoản và phòng
- Ô mật khẩu có nút **Hiện / Ẩn**. Đổi tên và đổi mật khẩu ở trang **Tài khoản**.
- Tải lại trang vẫn nhớ phòng đang ở; bấm **Rời phòng** để thoát.
- Phòng đang chờ có nút **Gửi link mời**: người nhận mở link, đăng nhập là vào thẳng phòng, không phải gõ mã.
- Nút quay lại của điện thoại chuyển về trang trước. Đang làm bài thì bài vẫn được giữ, đồng hồ vẫn chạy.
- Trên điện thoại, menu thu vào nút **☰** dưới tên web. Màn làm bài mở toàn màn hình; bấm **☰ Câu hỏi** để xem danh sách câu và nộp bài.
- Chủ phòng hoặc quản trị **Hủy phòng** được khi phòng chưa bắt đầu. Phòng công khai chờ quá 24 giờ bị ẩn khỏi danh sách.
- Lúc tạo phòng chọn được **số phút** (1–180).
- Khi phòng đang chờ, chủ phòng bấm **Mời ra** để bỏ một người; người đó không vào lại phòng này được. Ai bấm **Rời phòng** lúc này thì tên cũng được bỏ.
- Phòng đã thi xem lại bảng điểm ở **Phân tích → Lịch sử làm bài → Xếp hạng**.

## Khi làm bài
- **Luyện tập** chỉ chấm những câu đã làm hoặc đã xem đáp án.
- **Sổ tay câu sai**: bấm **Làm lại** để luyện đúng các câu đang sai (tối đa 40 câu một lượt); làm đúng thì câu rời sổ tay.
- Câu trả lời ngắn mở bàn phím số, có nút **+/−** cho số âm.
- Còn 5 phút đồng hồ chuyển đỏ và web nhắc; còn 1 phút nhắc thêm lần nữa.

## Làm tiếp trên máy khác
Bài đang làm dở (luyện tập, thi thử, phòng thường) được lưu theo tài khoản: gửi lên khi bắt đầu, khi bấm **Lưu và thoát** hoặc chuyển ứng dụng, và khoảng 30 giây sau mỗi lần chọn. Mở web ở máy khác, bấm **Làm tiếp** ở trang Tổng quan. Mỗi tài khoản giữ một bài dở; đồng hồ bài thi vẫn chạy. Bài đã nộp hoặc bỏ ở máy này thì máy kia không nộp đè được. Cần bản `firestore.rules` mới nhất, chưa dán thì bài chỉ lưu trên máy đang làm.

## Báo câu sai
Sau khi **Xem đáp án** lúc luyện tập, hoặc ở trang xem lại bài, có nút **⚠ Báo câu sai**. Quản trị xem ở **Quản trị → Câu học sinh báo sai**, bấm **Sửa câu** rồi **Đã xử lý**. Đề kèm sẵn trong `js/exams.js` phải sửa trong mã nguồn. Cần bản `firestore.rules` mới nhất.

## Thêm vào màn hình chính điện thoại
Android (Chrome): menu ⋮ → **Thêm vào màn hình chính**. iPhone (Safari): nút chia sẻ → **Thêm vào MH chính**.

## Lịch sử làm bài lưu trên máy
Các bài đã làm được giữ lại trên máy, mỗi lần mở web chỉ tải bài mới hoặc mới chấm lại (đỡ tốn mạng và lượt đọc), cứ 7 ngày tải lại toàn bộ một lần.

## Ngân hàng lưu trên máy
Câu hỏi được lưu lại trên máy người dùng và chỉ tải lại khi quản trị thêm, sửa, xóa câu (đỡ tốn lượt đọc của gói miễn phí). Nếu sửa thẳng trong Firebase Console thì máy người dùng cập nhật chậm nhất sau 7 ngày.

## 5. Phòng xếp hạng (chỉ quản trị tạo được)
1. Vào **Quản trị**, dán đề có dòng `Đề: tên đề`, tích **Đề kín cho phòng xếp hạng** rồi lưu. Học sinh không đọc được đề này.
2. Vào **Phòng luyện**, tích **Phòng xếp hạng**, chọn đề kín, tạo phòng. Người thi vào phòng trước khi bấm bắt đầu.
3. Người thi chỉ gửi câu đã chọn. Hết giờ thêm 1 phút thì phòng đóng, đáp án mới mở và điểm mới được chấm.

**Không mất bài:** trong lúc làm, câu đã chọn được tự lưu lên máy chủ (vài giây sau khi chọn). Lỡ tắt máy hay hết pin mà không kịp nộp thì được chấm theo bản lưu cuối, thời gian tính là hết giờ. Vào lại phòng trước khi hết giờ, kể cả trên máy khác, thì làm tiếp được. Đồng hồ trong phòng chỉnh theo giờ máy chủ nên máy sai giờ không ảnh hưởng.

**Trộn đề:** mục **Trộn thứ tự câu và phương án** (tích sẵn) cho mỗi người một thứ tự riêng. Phần có câu nhắc tới câu khác thì giữ thứ tự câu; câu có phương án kiểu "Tất cả đều đúng" thì giữ thứ tự phương án. Trang xem đáp án dùng thứ tự gốc của đề, nên chữ A, B, C, D ở đó có thể khác lúc làm bài (nội dung phương án vẫn ghi đầy đủ).

Cần dán bản `firestore.rules` mới nhất. Người thi xong sẽ biết đáp án, nên mỗi lần thi xếp hạng dùng một đề mới. Đề nằm trong `js/exams.js` là công khai, không dùng làm đề kín được.

## Giới hạn cần biết
- Đề Toán kèm sẵn (`js/exams.js`) vẫn có đáp án trong mã nguồn công khai. Đề muốn giữ kín thì chỉ nhập qua trang Quản trị, không đưa lên GitHub.
- Ngân hàng chỉ chặn việc xem đáp án khi chưa gửi bài. Người rành kỹ thuật vẫn có thể gửi bài trống để lấy đáp án, hoặc tự sửa điểm ở phòng thường. Muốn thi nghiêm túc thì dùng phòng xếp hạng.
- Ảnh tải lên nằm trong Firestore (`images/`), xóa câu hỏi thì ảnh vẫn còn đó.

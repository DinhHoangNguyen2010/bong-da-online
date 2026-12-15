# Bóng Đá Sân 7 – phòng solo online

Gồm: `server.js` (máy chủ HTTP + WebSocket, không cần cài thư viện), `index.html` (game), `package.json`, `render.yaml`.

## Đưa lên Render
1. Tạo một repo GitHub mới, đưa 4 file trong thư mục này lên (index.html, server.js, package.json, render.yaml).
2. Vào render.com, chọn New > Web Service, nối với repo đó.
3. Runtime: Node. Build Command: `npm install`. Start Command: `npm start`. (Nếu dùng render.yaml thì Render tự điền.)
4. Deploy xong, mở địa chỉ `https://ten-app.onrender.com`. Game tự điền sẵn máy chủ `wss://ten-app.onrender.com/ws`.

Gói Free của Render sẽ ngủ sau một thời gian không ai truy cập, lần mở đầu mất khoảng nửa phút để thức dậy.

## Cách chơi
- Chọn nút **Online** ở tab Trận đấu.
- Người thứ nhất bấm **Tạo phòng**, gửi mã 5 ký tự cho bạn. Người thứ hai nhập mã rồi bấm **Vào phòng**. Hoặc cả hai bấm **Ghép nhanh**.
- Chủ phòng là đội đỏ, khách là đội xanh. Mỗi người đá bằng đội hình đã mua của mình. Chỉ số nâng cấp được tính, kỹ năng 1–5 chỉ chủ phòng dùng được.
- Cả hai dùng cùng bộ phím như chơi một mình (mũi tên, E, S, A, W, D, Z, Space).
- Hết trận, chủ phòng bấm **Đá lại** để đá tiếp. Trận online không có token.

## Cách hoạt động
Hai máy tự thử nối trực tiếp với nhau (WebRTC) để giảm trễ, máy chủ Render chỉ dùng để ghép phòng. Nếu không nối trực tiếp được (mạng công ty, NAT chặt) thì game tự chuyển sang đi qua máy chủ. Thanh trên cùng của khách hiện P2P hoặc qua máy chủ.

Chủ phòng chạy toàn bộ trận đấu, khách gửi phím bấm lên và nhận lại vị trí khoảng 25 lần mỗi giây. Máy chủ chỉ ghép phòng và chuyển tin. Vì vậy chủ phòng không có độ trễ, khách có độ trễ bằng ping tới máy chủ.
Đội hình khách do chính máy khách gửi lên, nên chưa chống gian lận.

## Thử mạng chậm
Chạy `LAG=50 JIT=60 node server.js` để giả lập mạng chậm thêm 50 ms mỗi chiều và rung thêm tới 60 ms (chỉ để thử, không đặt hai biến này trên Render).

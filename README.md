# An Bình Lines · Hệ thống quản lý nhà xe

Đồ án khóa luận tốt nghiệp về vận tải hành khách. Hệ thống kết nối website đặt vé của khách với dashboard vận hành dành cho phòng vé, đội xe, tổ lái, quản lý và ban giám đốc. Hai giao diện dùng chung một API và một cơ sở dữ liệu MongoDB.

**Trước khi cài lại Windows**, hoàn thành [danh sách sao lưu](#sao-lưu-trước-khi-cài-lại-windows). **Sau khi cài lại Windows**, làm theo [hướng dẫn chạy local bằng npm](#chạy-local-bằng-npm), gồm các bước cài công cụ, điền env, phục hồi database và mở ba ứng dụng.

- [Công nghệ, kiến trúc và cấu trúc thư mục](#công-nghệ-kiến-trúc-và-cấu-trúc-thư-mục)
- [Vai trò và chức năng](#vai-trò-và-chức-năng)
- [Cấu hình biến môi trường](#cấu-hình-biến-môi-trường)
- [Chạy bằng Docker Compose](#chạy-bằng-docker-compose)
- [Triển khai Atlas, Render và Vercel](#triển-khai-atlas-render-và-vercel)
- [Kiểm tra và xử lý lỗi](#kiểm-tra-và-xử-lý-lỗi)

## Công nghệ, kiến trúc và cấu trúc thư mục

| Lớp | Công nghệ và cách dùng |
| --- | --- |
| Website khách | React 18, Create React App (`react-scripts 5`), React Router DOM 7, Axios, Lucide React và CSS. |
| Dashboard nội bộ | React 18, Create React App, Context và CSS. Menu và trang được chọn theo vai trò. Có manifest và service worker cho bản build. |
| API | Node.js, Express 4, Mongoose 7, dotenv, CORS, compression và Morgan. Express phục vụ REST API và luồng Server-Sent Events (SSE). |
| Xác thực | JWT gửi qua `Authorization: Bearer <token>`, quyền theo vai trò (RBAC), bcryptjs băm mật khẩu, OTP email cho các luồng xác minh tài khoản. |
| Dữ liệu | MongoDB lưu dữ liệu nghiệp vụ. Redis lưu GPS tức thời, mặc định 45 giây. Khi Redis không khả dụng, GPS dùng bộ nhớ của tiến trình Node.js. |
| GPS và bản đồ | Geolocation của trình duyệt, Leaflet, bản đồ OpenStreetMap và định tuyến OSRM. Có quy đổi địa chỉ sang tọa độ và tính khoảng cách để theo dõi tiến độ, điểm đón/trả và lệch tuyến. |
| Chấm công | `face-api.js` và model khuôn mặt có sẵn trong repo, kết hợp camera và GPS. Hệ thống so khớp vector khuôn mặt và kiểm tra vị trí theo nghiệp vụ chấm công. |
| AI | Google Gemini qua `@google/generative-ai`. Chatbot tìm chuyến theo câu tiếng Việt, nhận diện địa điểm, ngày giờ và trả kết quả từ dữ liệu hệ thống. Có trợ lý quầy vé, phân tích cho ban giám đốc và phản hồi dự phòng theo quy tắc ở các luồng hỗ trợ. |
| Thanh toán và email | PayOS/VietQR tạo yêu cầu thanh toán, webhook xác nhận giao dịch, PayOS Payout hỗ trợ luồng hoàn tiền. Email dùng Brevo REST, Resend, Gmail SMTP hoặc SMTP riêng qua Nodemailer. |
| Triển khai | npm workspaces cho ba ứng dụng. Docker Compose và Nginx cho môi trường demo. Mô hình cloud đã ghi nhận gồm MongoDB Atlas, Render và hai dự án Vercel. |

```text
Trình duyệt khách :3000 ─┐
Dashboard nội bộ :3001 ──┼── HTTP/REST và SSE ── Express :8000 ── MongoDB
                         │                             ├── Redis (GPS)
                         │                             └── Gemini / PayOS / email
                         └── Bản đồ, định tuyến, camera và GPS trên trình duyệt
```

```text
HeThongQuanLyNhaXe/
├── backend/
│   ├── server.js                 # Kết nối MongoDB, khởi động API và tác vụ định kỳ
│   ├── app.js                    # Middleware, mount API, health check, webhook
│   ├── config/db.js              # Kết nối MongoDB
│   ├── routes/                   # Endpoint, xác thực và quyền truy cập
│   ├── controllers/              # Xử lý request và các luồng nghiệp vụ
│   ├── services/                 # Đặt vé, giá vé, AI, PayOS, email, giữ ghế, GPS
│   ├── repositories/            # Truy vấn dữ liệu theo nhóm nghiệp vụ
│   ├── models/                  # Schema MongoDB và quan hệ dữ liệu
│   ├── middlewares/             # JWT, phân quyền, cache API và nhật ký
│   ├── public/face-models/       # Model phục vụ qua API khi frontend cần tải dự phòng
│   └── .env                     # Cấu hình backend local, tự tạo hoặc khôi phục
├── frontend/
│   ├── customer-app/
│   │   ├── src/pages/customer/   # Tìm chuyến, vé, hồ sơ, hành trình, AI, hàng hóa
│   │   └── .env                 # URL API và cổng web khách local
│   └── admin-dashboard/
│       ├── src/pages/            # Trang theo vai trò nội bộ
│       ├── src/constants/branches.js
│       ├── public/face-models/   # Model chấm công tải từ dashboard
│       └── .env                 # URL API và cổng dashboard local
├── package.json                 # npm workspaces và các lệnh chạy local
├── docker-compose.yml           # Cấu hình container cho môi trường demo
├── nginx.conf                   # Gateway cho /, /admin/ và /api/
└── TAI_LIEU_CHI_TIET_CSDL_MONGODB.md
```

Luồng phổ biến phía server là `route → controller → service → repository hoặc model`. Hai giao diện lấy URL backend từ `src/config/api.js` trong thư mục ứng dụng tương ứng.

MongoDB mặc định dùng database `bus_management`. `User` lưu tài khoản, còn hồ sơ khách, nhân viên và nhân viên quầy vé bổ sung thông tin theo cùng định danh. Chuyến xe liên kết tuyến, phương tiện và tổ lái. Vé liên kết chuyến với thông tin khách, ghế và thanh toán. Các nhóm dữ liệu còn lại gồm hàng hóa, bảng giá, quy tắc giá, khuyến mãi, chấm công, nghỉ phép, lương, bảo trì, sự cố, báo cáo và cấu hình hệ thống. Xem schema trong `backend/models/` và [tài liệu MongoDB của dự án](TAI_LIEU_CHI_TIET_CSDL_MONGODB.md).

## Vai trò và chức năng

| Actor | Mã vai trò | Chức năng chính |
| --- | --- | --- |
| Khách hàng | `customer` | Đăng ký, đăng nhập, tìm chuyến, chọn ghế và điểm đón/trả, đặt vé, thanh toán VietQR, xem hoặc hủy vé theo điều kiện, dùng điểm/khuyến mãi, đánh giá, theo dõi xe, dùng trợ lý AI, gửi và tra cứu hàng. |
| Nhân viên bán vé | `ticket_agent` | Tìm chuyến, bán vé tại quầy, tra cứu khách/vé, thu tiền mặt hoặc thanh toán không tiền mặt, xử lý vé, chấm công, tổng kết ca, gửi báo cáo và sự cố quầy. |
| Quản lý phòng vé | `ticket_manager` | Quản lý nhân viên trong chi nhánh, theo dõi chấm công và nghỉ phép, xem doanh thu, duyệt báo cáo quầy, xử lý phản hồi/sự cố và gửi đề xuất giá vé. |
| Tài xế | `driver` | Xem lịch và chuyến được giao, chấm công, cập nhật trạng thái chuyến, phát GPS, xem bản đồ và báo sự cố. |
| Phụ xe/tiếp viên | `attendant` | Xem chuyến được phân công, chấm công, kiểm tra vé QR và danh sách khách, xác nhận lên xe, lập báo cáo chuyến. |
| Quản lý điều hành | `ops_manager` | Quản lý tuyến, điểm dừng và lịch chạy, tạo chuyến lẻ hoặc lặp, phân công tổ lái, giám sát GPS và đúng giờ, xử lý sự cố, theo dõi báo cáo chuyến và nhân sự vận hành. |
| Quản lý đội xe | `fleet_manager` | Quản lý danh mục xe, sơ đồ ghế, trạng thái khai thác, bảo trì/sửa chữa, dự báo bảo dưỡng và báo cáo chi phí đội xe. |
| Tổng giám đốc | `general_manager` | Theo dõi doanh thu và nhu cầu, giao chỉ tiêu, quản lý khuyến mãi, giá cơ sở và quy tắc giá, duyệt đề xuất giá, hồ sơ và báo cáo chi phí/doanh thu. |
| Quản trị viên | `admin` | Quản lý tài khoản và vai trò, xem nhật ký và lỗi hệ thống, kiểm tra trạng thái dịch vụ, chỉnh thời gian giữ ghế. |

Trang nội bộ dùng tài khoản nhân sự, đăng nhập bằng email hoặc số điện thoại. Khách đăng nhập ở website khách. Khách vãng lai có thể tìm chuyến và đặt vé theo luồng thanh toán ngay. Phòng vé chia theo ba chi nhánh `sg` (TP. Hồ Chí Minh), `dl` (Đà Lạt), `ct` (Cần Thơ). Nhớ chọn đúng chi nhánh, văn phòng và ca khi tạo nhân viên quầy.

### Các luồng nghiệp vụ chính

1. **Chuẩn bị chuyến.** Đội xe khai báo xe và sơ đồ ghế. Điều hành khai báo tuyến và điểm dừng. Sau khi có xe, tuyến và giá cơ sở theo tuyến/loại xe, điều hành lập lịch, phân xe, tài xế và phụ xe. Khách tìm theo nơi đi, nơi đến và ngày khởi hành.
2. **Chọn ghế, bán vé và thanh toán.** Website và quầy dùng cùng sơ đồ ghế. Ghế được giữ tạm trong tiến trình backend và cập nhật qua SSE. Mặc định giữ 5 phút, thay đổi được trong phần quản trị và ghi vào MongoDB. Vé có trạng thái `pending`, `paid` hoặc `cancelled`. Khi dùng VietQR, frontend tra trạng thái theo mã đơn và backend nhận webhook từ PayOS. Quầy có luồng tiền mặt để thử bán vé local.
3. **Vận hành chuyến.** Tài xế cập nhật trạng thái và gửi GPS. Điều hành và khách theo dõi trên bản đồ theo luồng tương ứng. Phụ xe rà vé QR, xác nhận hành khách lên xe và nộp báo cáo. Backend định kỳ kiểm tra chốt báo cáo còn thiếu và chấm công cuối ngày.
4. **Quản lý giá và hiệu quả.** Phòng vé gửi đề xuất giá, ban giám đốc xét duyệt và cấu hình giá. Phân tích nhu cầu, tỷ lệ lấp đầy và dữ liệu bán vé hỗ trợ điều chỉnh giá, khuyến mãi, chỉ tiêu và báo cáo theo chi nhánh.
5. **Chấm công và nhân sự.** Hồ sơ nhân viên có chi nhánh và mẫu khuôn mặt. Tùy vai trò, hệ thống kiểm tra ca, vị trí chấm công và thông tin chuyến. Dashboard hỗ trợ nghỉ phép, chấm công, lịch làm và tra cứu lương theo vai trò.

### Chi tiết kỹ thuật trong mã nguồn

- **GPS:** `driverGpsService.js` lấy tọa độ từ trình duyệt, dùng khoảng cách Haversine và lộ trình OSRM để cập nhật tiến độ. Backend ưu tiên tọa độ mới từ `redisGpsService.js` khi trả dữ liệu chuyến.
- **Khuôn mặt:** `faceApiHelper.js` và `attendanceController.js` so sánh vector đặc trưng bằng khoảng cách Euclid. Điều kiện vị trí, thời gian và mẫu khuôn mặt phụ thuộc luồng chấm công.
- **Giá vé:** `pricingService.js` ước tính giá đề xuất theo quãng đường, loại xe và tỷ lệ lấp đầy. `tripService.js` kiểm tra bảng giá cơ sở theo cặp tuyến và loại xe khi lập lịch, đồng thời áp dụng quy tắc điều chỉnh giá theo phần trăm hoặc số tiền cố định.
- **Gemini:** `geminiService.js` ưu tiên `gemini-flash-lite-latest` cho chatbot khách, có danh sách model dự phòng trong mã nguồn. Khả năng gọi từng model phụ thuộc khóa và hạn mức của dự án Google.

## Sao lưu trước khi cài lại Windows

- **Mã nguồn:** kiểm tra `git status --short`, lưu các thay đổi chưa commit, lưu tên branch và địa chỉ repo. Sao chép các file còn nằm ngoài Git nếu cần dùng lại. Chờ OneDrive đồng bộ xong hoặc giữ thêm bản trên ổ ngoài.
- **Cấu hình:** lưu riêng `.env` ở thư mục gốc nếu có, `backend/.env`, `frontend/customer-app/.env`, `frontend/admin-dashboard/.env` và các file `.env.local` hoặc `.env.*.local` đang dùng. Bản clone mới thiếu các file này. Lưu bản sao chứa secret trong kho mật khẩu hoặc nơi lưu trữ mã hóa.
- **MongoDB:** máy hiện tại dùng `127.0.0.1:27018/bus_management` cho backend local. Sao lưu database để giữ tài khoản, chuyến, vé, báo cáo và các cấu hình đã nhập. Khi dùng MongoDB trong Docker, dữ liệu nằm trong volume `mongo_data`. Dùng bản dump để chuyển máy.
- **Cloud và dịch vụ ngoài:** giữ quyền truy cập Git, MongoDB Atlas, Render, Vercel, PayOS, Google AI Studio, dịch vụ email và UptimeRobot nếu có. Ghi lại tên project, domain, webhook và cách lấy lại mã xác thực hai bước. Env trên cloud nằm trong dashboard của dịch vụ.
- **Khóa đã xuất hiện trong Git:** `docker-compose.yml` hiện chứa giá trị gán trực tiếp cho các biến JWT, Gemini, Brevo và PayOS. README cũ cũng có mật khẩu demo dùng chung. Thu hồi/thay khóa dịch vụ còn hoạt động, tạo JWT secret mới, đổi mật khẩu demo còn dùng và cập nhật cấu hình các môi trường tương ứng. [Hướng dẫn xử lý thông tin nhạy cảm trong GitHub](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/removing-sensitive-data-from-a-repository).

### Tạo bản dump MongoDB

Cài MongoDB Database Tools và thêm thư mục `bin` của bộ công cụ vào `PATH` để dùng `mongodump` và `mongorestore`. Giữ MongoDB đang chạy. Với database local, tạm dừng các ứng dụng đang ghi dữ liệu trong lúc dump. Thay `E:/Backup/AnBinhLines` bằng thư mục trên ổ ngoài hoặc nơi còn truy cập được sau khi cài Windows. [Cài MongoDB Database Tools](https://www.mongodb.com/docs/database-tools/installation/).

```powershell
$backupDir = 'E:/Backup/AnBinhLines'
New-Item -ItemType Directory -Path $backupDir -Force | Out-Null
$dumpFile = Join-Path $backupDir 'bus_management.archive.gz'

mongodump --uri "mongodb://127.0.0.1:27018/bus_management" --archive="$dumpFile" --gzip
if ($LASTEXITCODE -ne 0) { throw 'Sao lưu MongoDB thất bại.' }

Get-Item -LiteralPath $dumpFile
Get-FileHash -LiteralPath $dumpFile -Algorithm SHA256
```

Nếu MongoDB local đang dùng cổng khác hoặc có xác thực, lấy máy chủ, cổng và tên database từ `backend/.env` rồi sửa lệnh. Với Atlas, lấy mẫu lệnh trong mục **Command Line Tools**, cung cấp database user và nhập mật khẩu khi được hỏi. Giữ `--archive` và `--gzip` nếu dùng lệnh khôi phục bên dưới. Ghi lại phiên bản MongoDB nguồn và thử restore vào một database riêng nếu có thể. Chọn phiên bản đích tương thích trước khi chuyển dump giữa Atlas và MongoDB local. [Hướng dẫn sao lưu và khôi phục MongoDB](https://www.mongodb.com/docs/manual/tutorial/backup-and-restore-tools/), [công cụ dòng lệnh cho Atlas](https://www.mongodb.com/docs/atlas/command-line-tools/).

## Chạy local bằng npm

Các lệnh trong README dùng PowerShell. Chạy từ thư mục chứa `package.json` gốc và `README.md`, trừ khi có ghi khác.

### 1. Cài công cụ và thư viện

Cài Git, **Node.js 22.x** kèm npm, và một trong các lựa chọn MongoDB ở bước 2. Môi trường hiện tại có Node.js `22.18.0` và npm `10.9.3`. Một số dependency hiện tại yêu cầu Node.js từ 20, nên dùng Node.js 22 cho cả Windows, Docker và dịch vụ cloud. Cài Chrome hoặc Edge nếu cần thử camera, GPS và QR.

Sau khi cài, mở lại PowerShell. Lấy lại thư mục dự án từ bản sao lưu hoặc clone repo và chuyển sang branch đã lưu. [Git cho Windows](https://git-scm.com/install/windows), [bộ cài Node.js 22](https://nodejs.org/download/release/latest-v22.x/).

```powershell
git --version
node --version
npm.cmd --version
npm.cmd install
```

`npm.cmd` chạy được trong PowerShell khi chính sách chặn `npm.ps1`. Lệnh `install` ở thư mục gốc cài các workspace và cập nhật lockfile nếu cần. Lockfile gốc hiện thiếu khai báo `compression` trong phần workspace backend, nên dùng `npm.cmd install` cho lần phục hồi này. Backend có lockfile riêng đồng bộ với `backend/package.json`.

### 2. Chọn MongoDB

**MongoDB cài trực tiếp trên Windows.** Nếu Windows Service chạy ở cổng mặc định, đặt `MONGO_URI=mongodb://127.0.0.1:27017/bus_management` trong `backend/.env`. Để chạy riêng ở cổng cũ 27018, mở một cửa sổ PowerShell riêng và giữ tiến trình bên dưới chạy. Cài thêm `mongosh` nếu cần chạy các lệnh kiểm tra database. [Cài MongoDB Community trên Windows](https://www.mongodb.com/docs/manual/tutorial/install-mongodb-on-windows/).

```powershell
$mongoData = Join-Path $env:LOCALAPPDATA 'AnBinhLines/MongoData'
New-Item -ItemType Directory -Path $mongoData -Force | Out-Null
mongod --dbpath "$mongoData" --bind_ip 127.0.0.1 --port 27018
```

**MongoDB qua Docker Desktop.** Mở Docker Desktop, dùng Linux containers và làm theo mục [Docker Compose](#chạy-bằng-docker-compose) để sửa lỗi cấu hình. Sau đó khởi động riêng database và Redis từ thư mục gốc. [Cài Docker Desktop trên Windows](https://docs.docker.com/desktop/setup/install/windows-install/).

```powershell
docker compose up -d mongodb redis
```

Từ Windows, MongoDB nghe ở `127.0.0.1:27018` và Redis ở `127.0.0.1:6379`. Redis là tùy chọn khi chạy backend bằng npm.

**MongoDB Atlas.** Có thể dùng cluster cloud thay cho MongoDB local. Lấy connection string có database `bus_management` và thêm IP của máy vào IP Access List. Để thử độc lập với dữ liệu cloud, dùng database local đã restore. [Kết nối MongoDB Atlas](https://www.mongodb.com/docs/atlas/mongo-shell-connection/).

### 3. Điền env và khôi phục dữ liệu

Tạo hoặc chép lại ba file theo [mẫu cấu hình env](#cấu-hình-biến-môi-trường). Nếu có bản dump, [khôi phục dữ liệu](#khôi-phục-dữ-liệu) trước khi mở backend. Nếu dùng chính database Atlas cũ, trỏ đúng URI và đăng nhập bằng tài khoản đã có trong database đó. Nếu bắt đầu từ database trống, [tạo admin và dữ liệu thử](#tạo-dữ-liệu-cho-database-mới).

### 4. Khởi chạy ba tiến trình

Mở **ba cửa sổ PowerShell** tại thư mục gốc và chạy một lệnh trong mỗi cửa sổ.

| Tiến trình | Lệnh | Địa chỉ |
| --- | --- | --- |
| Backend | `npm.cmd run backend:dev` | `http://localhost:8000/health` |
| Web khách | `npm.cmd run customer:dev` | `http://localhost:3000` |
| Dashboard | `npm.cmd run admin:dev` | `http://localhost:3001` |

Kiểm tra backend đã kết nối MongoDB trước khi thử đăng nhập.

```powershell
Invoke-RestMethod 'http://localhost:8000/health'
Invoke-RestMethod 'http://localhost:8000/api/trips/routes'
```

Endpoint health trả `status: UP`. Danh sách tuyến có thể rỗng khi vừa tạo database. Giữ nguyên cổng 3000/3001 trong các file env để thứ tự mở hai giao diện không làm đổi cổng. Dừng từng tiến trình bằng `Ctrl+C`. Bản build frontend được tạo bằng các lệnh sau.

```powershell
npm.cmd run build --workspace=frontend/customer-app
npm.cmd run build --workspace=frontend/admin-dashboard
```

## Cấu hình biến môi trường

### `backend/.env`

Tạo file ở cùng cấp với `backend/server.js`. Đổi `JWT_SECRET` thành giá trị riêng. Có thể tạo một giá trị mới và dán vào file bằng lệnh sau.

```powershell
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

```dotenv
PORT=8000
MONGO_URI=mongodb://127.0.0.1:27018/bus_management
JWT_SECRET=REPLACE_WITH_YOUR_GENERATED_SECRET
JWT_EXPIRES_IN=2h
FRONTEND_URL=http://localhost:3000
ADMIN_URL=http://localhost:3001
REDIS_URL=redis://127.0.0.1:6379
RENDER_EXTERNAL_URL=http://localhost:8000

# Dịch vụ tùy chọn. Điền giá trị thật khi cần dùng.
GEMINI_API_KEY=
PAYOS_CLIENT_ID=
PAYOS_API_KEY=
PAYOS_CHECKSUM_KEY=
BREVO_API_KEY=
SENDER_EMAIL=
```

| Biến | Ý nghĩa và nơi lấy |
| --- | --- |
| `PORT` | Cổng Express. Mặc định `8000` khi local. Trên Render có thể dùng cổng dịch vụ cấp. |
| `MONGO_URI` | Kết nối MongoDB. Local npm dùng cổng host; backend trong Docker dùng `mongodb:27017`; cloud lấy URI Atlas từ **Connect → Drivers**. |
| `JWT_SECRET`, `JWT_EXPIRES_IN` | Khóa ký JWT tự tạo và thời hạn token (`2h` mặc định trong code). Đổi secret thì đăng nhập lại. Giữ ổn định trong từng môi trường. |
| `FRONTEND_URL`, `ADMIN_URL` | Origin đầy đủ của hai giao diện. `FRONTEND_URL` được dùng làm URL mặc định để PayOS trả người dùng về web khách. |
| `REDIS_URL` | Địa chỉ Redis tùy chọn. Dùng `redis://redis:6379` khi chạy backend trong Compose. |
| `RENDER_EXTERNAL_URL` | URL mà tác vụ heartbeat gọi `/health` mỗi 10 phút. Đặt localhost cho local và URL dịch vụ cho Render. |
| `GEMINI_API_KEY` | Khóa Google Gemini từ [Google AI Studio](https://aistudio.google.com/apikey). Danh sách model và logic dự phòng ở `backend/services/geminiService.js`; `geocodingService.js` cũng dùng khóa này. |
| `PAYOS_CLIENT_ID`, `PAYOS_API_KEY`, `PAYOS_CHECKSUM_KEY` | Lấy cùng một bộ từ kênh thanh toán PayOS. Backend dùng các biến này để tạo yêu cầu thanh toán. Tính năng chi hoàn tiền còn phụ thuộc quyền của tài khoản PayOS. [Tài liệu API PayOS](https://payos.vn/docs/api/). |
| `BREVO_API_KEY`, `SENDER_EMAIL` | Ưu tiên gửi qua Brevo Transactional API. Tạo API key trong Brevo và dùng địa chỉ gửi đã xác minh. `SENDER_EMAIL` cũng đặt được địa chỉ gửi cho SMTP riêng. |
| `RESEND_API_KEY`, `RESEND_FROM` | Tùy chọn gửi qua Resend. Dùng API key và địa chỉ gửi hợp lệ của dự án. |
| `GMAIL_USER`, `GMAIL_APP_PASSWORD` | Tùy chọn gửi qua Gmail SMTP bằng email và App Password của Google. |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` | Tùy chọn SMTP riêng. Mặc định cổng `587`, code bật TLS trực tiếp khi đặt cổng `465`. |

Email thử lần lượt Brevo, Resend, Gmail và SMTP riêng tùy cấu hình. Chọn một nhà cung cấp để thử OTP và email vé. Có thể chạy API, duyệt dữ liệu và bán vé tiền mặt khi bỏ trống các khóa tích hợp. Sau khi đổi biến, khởi động lại backend.

### `frontend/customer-app/.env`

```dotenv
PORT=3000
REACT_APP_API_URL=http://localhost:8000
GENERATE_SOURCEMAP=false
```

### `frontend/admin-dashboard/.env`

```dotenv
PORT=3001
REACT_APP_API_URL=http://localhost:8000
GENERATE_SOURCEMAP=false
```

`REACT_APP_API_URL` là URL gốc của backend, bỏ hậu tố `/api` và dấu `/` cuối. Mã frontend tự ghép đường dẫn API. `GENERATE_SOURCEMAP=false` là tùy chọn của CRA cho bản build. Mỗi frontend có sẵn `.env.production` trong Git với URL mẫu. Khi build trên máy mà cần trỏ về local, đặt biến cho từng phiên PowerShell trước khi build.

```powershell
$env:REACT_APP_API_URL = 'http://localhost:8000'
```

CRA đóng gói các biến `REACT_APP_*` vào JavaScript gửi cho trình duyệt. Đặt khóa riêng ở backend hoặc phần quản lý secret của cloud. Khi đổi URL API, khởi động lại frontend dev hoặc build và deploy lại bản production. File `.env` ở gốc là cấu hình riêng của máy, hai frontend có thư mục làm việc độc lập và backend có file env riêng. Với Docker, đọc cách cấp env cho container ở mục bên dưới.

## Khôi phục dữ liệu

Khởi động MongoDB, dừng backend trong lúc restore và dùng database đích trống. Lệnh dưới dùng archive có namespace `bus_management` và cổng local 27018. Đổi đường dẫn file, tên database nguồn trong `--nsInclude` và cổng theo bản sao lưu của bạn.

```powershell
$dumpFile = 'E:/Backup/AnBinhLines/bus_management.archive.gz'
mongorestore --uri "mongodb://127.0.0.1:27018" --archive="$dumpFile" --gzip --nsInclude="bus_management.*" --stopOnError
if ($LASTEXITCODE -ne 0) { throw 'Khôi phục MongoDB thất bại.' }

mongosh "mongodb://127.0.0.1:27018/bus_management" --eval "printjson({ collections: db.getCollectionNames(), users: db.users.countDocuments(), trips: db.trips.countDocuments(), bookings: db.bookings.countDocuments() })"
```

Để thử vào database riêng, thêm `--nsFrom="bus_management.*" --nsTo="bus_management_restore.*"` và đổi `MONGO_URI` của backend thành URI của database đó. Nếu Atlas vẫn giữ dữ liệu và tài khoản cũ, chỉ cần kết nối lại bằng URI và IP Access List. Đối chiếu số tài liệu của `users`, `trips` và `bookings` trước khi dùng. [Tùy chọn của mongorestore](https://www.mongodb.com/docs/database-tools/mongorestore/).

Khi khởi động, backend nạp cấu hình giữ ghế từ MongoDB và dọn trường `customerCCCD` cũ trong vé/báo cáo chuyến. Vì vậy, giữ nguyên bản dump gốc khi phục hồi dữ liệu từ phiên bản trước. Redis GPS, OTP đang chờ và lượt giữ ghế tạm có thời hạn riêng và sẽ được tạo lại theo hoạt động mới.

## Tạo dữ liệu cho database mới

Repo hiện chưa có lệnh seed toàn bộ hệ thống. Ưu tiên restore bản sao dữ liệu cũ để giữ đầy đủ tài khoản và lịch sử. Nếu chỉ có code, tạo admin đầu tiên bằng service có sẵn. Chạy đoạn PowerShell này từ thư mục gốc khi MongoDB local đã chạy. Đổi cổng trong URI nếu cần, nhập email và số điện thoại thử chưa tồn tại, rồi nhập mật khẩu riêng.

```powershell
$env:ANBINH_BOOTSTRAP_URI = 'mongodb://127.0.0.1:27018/bus_management'
$env:ANBINH_ADMIN_EMAIL = Read-Host 'Email admin local'
$env:ANBINH_ADMIN_PHONE = Read-Host 'Số điện thoại admin local'
$adminPassword = Read-Host 'Mật khẩu admin local' -AsSecureString
$env:ANBINH_ADMIN_PASSWORD = [System.Net.NetworkCredential]::new('', $adminPassword).Password

try {
@'
const { createRequire } = require('node:module');
const requireBackend = createRequire(require.resolve('./backend/package.json'));
const mongoose = requireBackend('mongoose');
const User = require('./backend/models/User');
const userService = require('./backend/services/userService');

async function main() {
  const email = process.env.ANBINH_ADMIN_EMAIL.trim().toLowerCase();
  const phone = process.env.ANBINH_ADMIN_PHONE.trim();
  const password = process.env.ANBINH_ADMIN_PASSWORD || '';
  if (!email || !phone || password.length < 8) {
    throw new Error('Cần email, số điện thoại và mật khẩu từ 8 ký tự.');
  }
  await mongoose.connect(process.env.ANBINH_BOOTSTRAP_URI);
  try {
    if (await User.exists({ role: 'admin' })) {
      throw new Error('Database đã có quản trị viên.');
    }
    await userService.createStaff({
      name: 'Quản trị An Bình',
      email,
      phone,
      password,
      role: 'admin'
    });
    console.log('Đã tạo tài khoản và hồ sơ admin.');
  } finally {
    await mongoose.disconnect();
  }
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
'@ | node
  if ($LASTEXITCODE -ne 0) { throw 'Tạo admin thất bại.' }
} finally {
  Remove-Item Env:ANBINH_BOOTSTRAP_URI, Env:ANBINH_ADMIN_EMAIL, Env:ANBINH_ADMIN_PHONE, Env:ANBINH_ADMIN_PASSWORD -ErrorAction SilentlyContinue
}
```

Sau khi đăng nhập dashboard bằng admin mới:

1. Vào quản lý tài khoản và tạo các vai trò cần thử. Để thử một chuyến từ đầu đến cuối, tạo quản lý đội xe, quản lý điều hành, tổng giám đốc, tài xế, phụ xe và nhân viên bán vé. Gán đúng chi nhánh và văn phòng cho phòng vé.
2. Tạo xe và sơ đồ ghế, tạo tuyến có các điểm đón/trả. Duyệt xe và tuyến trong dashboard theo vai trò có quyền.
3. Vào mục quản lý giá ở dashboard ban giám đốc và lưu giá cơ sở cho đúng tuyến và loại xe vừa tạo. Sau đó dùng tài khoản điều hành lập một chuyến khởi hành trong tương lai và gán xe, tài xế, phụ xe.
4. Mở website khách, tìm đúng tuyến và ngày vừa tạo. Với quầy vé, thử bán một ghế bằng tiền mặt. Để thử tài khoản khách, đăng ký qua luồng OTP trên website khách.
5. Thử GPS và chấm công bằng thiết bị có camera, vị trí và quyền trình duyệt. Đăng ký mẫu khuôn mặt nhân viên trước, chọn đúng ca/vị trí/chuyến theo luồng đang thử.

## Chạy bằng Docker Compose

Docker Desktop cần chạy ở chế độ Linux containers. File [docker-compose.yml](docker-compose.yml) hiện có hai khai báo `mongo_data` trùng nhau dưới `volumes`, nên Compose v2 dừng ở bước đọc YAML. Nếu muốn chạy Docker, chỉnh bản local theo các bước sau.

1. Ở cuối `docker-compose.yml`, giữ **một** khóa `mongo_data:` trong `volumes:`.
2. Để chạy cả stack, đổi `node:18-alpine` thành `node:22-alpine` trong cả ba Dockerfile của `backend`, `frontend/customer-app` và `frontend/admin-dashboard`.
3. Trong service `backend` của Compose, thêm `env_file` và thay **toàn bộ** khối `environment` cũ bằng khối bên dưới. Giữ các phần `build`, `ports`, `restart` và `depends_on` hiện có. Nhập các khóa đã cấp lại vào `backend/.env`.

```yaml
    env_file:
      - ./backend/.env
    environment:
      PORT: "8000"
      MONGO_URI: mongodb://mongodb:27017/bus_management
      REDIS_URL: redis://redis:6379
      RENDER_EXTERNAL_URL: http://localhost:8000
```

Compose lấy biến backend từ `env_file` và dùng khối `environment` để thay các địa chỉ dành riêng cho container. Hai frontend lấy `REACT_APP_API_URL` từ build args trong Compose. URL `http://localhost:8000` ở build args dùng được từ trình duyệt trên máy đang chạy Docker. [Thứ tự ưu tiên biến môi trường Compose](https://docs.docker.com/compose/how-tos/environment-variables/envvars-precedence/).

```powershell
docker compose config --quiet
docker compose up -d --build
docker compose ps
docker compose logs --tail 100 backend
```

| Container | Địa chỉ trên Windows |
| --- | --- |
| `customer-app` | `http://localhost:3000` |
| `admin-dashboard` | `http://localhost:3001` |
| `backend` | `http://localhost:8000/health` |
| `mongodb` / `redis` | `127.0.0.1:27018` / `127.0.0.1:6379` |
| `gateway` | `http://localhost/`, `http://localhost/admin/`, `http://localhost/api/health` |

Ưu tiên thử giao diện ở cổng trực tiếp 3000/3001. Một số màn hình cần truy cập theo đường dẫn gốc của ứng dụng. Nếu chỉ dùng Docker cho database thì chạy `docker compose up -d mongodb redis` sau khi sửa khóa trùng. Script npm `docker:db:up` vẫn gọi thêm các service `mysql` và `rabbitmq` đã vắng mặt trong Compose.

Dùng `docker compose down` để dừng stack và giữ volume. Tùy chọn `-v` xóa volume và database local. Cấu hình Compose hiện dành cho máy phát triển hoặc demo, có publish cổng database ra host.

## Triển khai Atlas, Render và Vercel

Các địa chỉ từng được ghi trong dự án, cần xác nhận lại trong dashboard của từng dịch vụ sau khi khôi phục quyền truy cập.

| Phân hệ | Địa chỉ |
| --- | --- |
| Web khách trên Vercel | [hethongquanlynhaxe-nine.vercel.app](https://hethongquanlynhaxe-nine.vercel.app) |
| Dashboard trên Vercel | [anbinh-admin-five.vercel.app](https://anbinh-admin-five.vercel.app) |
| Backend trên Render | [anbinh-backend.onrender.com/health](https://anbinh-backend.onrender.com/health) |
| Dữ liệu | MongoDB Atlas, database `bus_management` |

1. **Atlas.** Dùng lại cluster cũ hoặc tạo cluster và restore vào database phù hợp. Tạo database user có quyền đọc/ghi cần thiết và thêm các địa chỉ nguồn cần kết nối vào IP Access List. Lấy URI driver và ghi rõ `/bus_management` trước phần query string. [Tài liệu kết nối Atlas](https://www.mongodb.com/docs/manual/connect-to-cluster/).
2. **Render.** Tạo **Web Service** dùng Node.js, kết nối repo và branch cần deploy. Chọn **Root Directory** là `backend`, **Build Command** là `npm ci`, **Start Command** là `npm start` và **Health Check Path** là `/health`. Chọn Node.js 22 và thêm biến backend qua trang **Environment**. `MONGO_URI` trỏ Atlas, `FRONTEND_URL` và `ADMIN_URL` là origin HTTPS của hai dự án Vercel. Dùng cổng Render cấp và cấu hình Redis nếu có dịch vụ Redis riêng. Kiểm tra URL `/health` trước khi deploy frontend. [Render Web Services](https://render.com/docs/web-services), [cấu hình monorepo](https://render.com/docs/monorepo-support).
3. **Vercel.** Import cùng repo thành **hai dự án Create React App**, mỗi dự án trỏ đến đúng thư mục. Cho phép build truy cập file ngoài Root Directory để dùng npm workspaces và lockfile gốc. Dùng cấu hình sau và đặt Node.js 22 cho cả hai dự án. [Cấu hình build trên Vercel](https://vercel.com/docs/builds/configure-a-build).

   | Vercel | Web khách | Dashboard |
   | --- | --- | --- |
   | Root Directory | `frontend/customer-app` | `frontend/admin-dashboard` |
   | Install Command | `cd ../.. && npm install` | `cd ../.. && npm install` |
   | Build Command | `npm run build` | `npm run build` |
   | Output Directory | `build` | `build` |
   | Environment Variable | `REACT_APP_API_URL=https://<backend>.onrender.com` | `REACT_APP_API_URL=https://<backend>.onrender.com` |

   Với web khách, kiểm tra mở trực tiếp và tải lại `/trips`, `/login`. Nếu Vercel trả 404 cho đường dẫn SPA, tạo `frontend/customer-app/vercel.json` theo mẫu sau rồi deploy lại. Dashboard hiện chọn màn hình theo menu nội bộ. [Hướng dẫn rewrite trên Vercel](https://vercel.com/docs/routing/rewrites).

   ```json
   {
     "rewrites": [{ "source": "/(.*)", "destination": "/index.html" }]
   }
   ```

4. **PayOS và email.** Đăng ký webhook `https://<backend>.onrender.com/api/payment/webhook` trong kênh PayOS. Dùng cùng bộ khóa trên Render và trong kênh thanh toán. Nếu thử webhook với backend local, cần một URL HTTPS công khai chuyển tiếp đúng đường dẫn tới máy local. Riêng OTP và email vé cần sender đủ điều kiện của dịch vụ email đã cấu hình. [PayOS API và xác nhận webhook](https://payos.vn/docs/api/).
5. **Kiểm tra sau deploy.** Mở hai giao diện, xem Network để xác nhận cả hai gọi đúng API, đăng nhập bằng tài khoản thử trên đúng database, kiểm tra tìm chuyến, giữ ghế, bán vé quầy và các tích hợp đã cấu hình. Có thể trỏ monitor UptimeRobot vào `/health` nếu tài khoản giám sát vẫn hoạt động.

Môi trường demo nên chạy một tiến trình backend phục vụ cả hai giao diện. OTP, các lượt giữ ghế và kết nối SSE nằm trong bộ nhớ tiến trình. Khi scale nhiều instance, cần thiết kế chia sẻ trạng thái cho các luồng đó.

Trước khi nhận thanh toán thật, cần hoàn tất xác thực chữ ký cho endpoint webhook. Hàm kiểm tra chữ ký đã có trong `backend/services/payosPaymentService.js` và cần được nối vào luồng xử lý webhook hiện tại. [Tài liệu xác thực webhook của PayOS](https://payos.vn/docs/api/).

## Kiểm tra và xử lý lỗi

### Điểm vào API và luồng kiểm tra

| Mục | Endpoint hoặc vị trí |
| --- | --- |
| Trạng thái API | `GET /health`, `GET /api/health` |
| Xác thực | `POST /api/auth/login`, `GET /api/auth/me`, `/api/auth/register/*` cho các bước xác minh đăng ký |
| Tuyến và tìm chuyến | `GET /api/trips/routes`, `GET /api/trips/search?from=...&to=...&date=YYYY-MM-DD` |
| Giữ ghế | `GET /api/trips/seat-lock-config`, `GET /api/trips/:id/seat-locks/stream` |
| Đặt vé và tra mã đơn | `POST /api/bookings/book`, `GET /api/bookings/order/:orderCode` |
| PayOS | `POST /api/payment/webhook` |
| Chatbot | `POST /api/chat` |
| Nhân sự, giá, khuyến mãi, chỉ tiêu và chấm công | Các nhóm `/api/users`, `/api/pricing`, `/api/promotions`, `/api/targets`, `/api/attendance` |
| Vận hành và quản trị | Các nhóm `/api/trips/ops`, `/api/trips/fleet`, `/api/system` |

Backend cũng mount các nhóm API ở đường dẫn bỏ tiền tố `/api` để tương thích các trang hiện có. Xem từng method và quyền truy cập trong `backend/routes/`.

Để kiểm tra sau khi phục hồi, mở health, đăng nhập dashboard, tạo hoặc tìm một chuyến tương lai, mở sơ đồ ghế ở hai cửa sổ và giữ một ghế. Thử bán vé tiền mặt bằng tài khoản quầy, sau đó mở danh sách vé của chuyến. Chỉ thử chuyển tiền khi đã đối chiếu thông tin người nhận và kênh PayOS đang dùng.

### Lỗi thường gặp

| Dấu hiệu | Kiểm tra |
| --- | --- |
| PowerShell chặn `npm.ps1` | Dùng `npm.cmd` như trong hướng dẫn. |
| Backend báo MongoDB connection error | Kiểm tra tiến trình MongoDB và `MONGO_URI`. Windows Service thường dùng 27017, Compose publish 27018. Với Atlas, kiểm tra IP Access List, database user và ký tự đặc biệt trong URI. |
| Health lên nhưng không đăng nhập được | Kiểm tra đúng database và vai trò. Nếu vừa đổi JWT secret, đăng nhập lại. Nếu database mới, restore hoặc tạo admin trước. |
| Web gọi sai API hoặc thấy `ERR_CONNECTION_REFUSED` | Xem request trong Network, kiểm tra `REACT_APP_API_URL` của đúng frontend, cổng backend và URL mẫu trong `.env.production`. Khởi động lại hoặc deploy lại sau khi đổi env. |
| Web khách không tìm thấy chuyến | Kiểm tra ngày giờ Việt Nam, chiều tuyến, trạng thái xe/tuyến, giá cơ sở theo tuyến và đúng loại xe. API tìm chuyến bỏ qua chuyến thiếu bảng giá cơ sở tương ứng. |
| Camera, GPS hoặc QR không hoạt động | Dùng `localhost` hoặc HTTPS, cấp quyền camera/vị trí, kiểm tra model dưới `/face-models/`, kết nối đến CDN và dữ liệu chuyến được phân công. [Quyền camera và secure context](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia). |
| Bản đồ trống hoặc lộ trình tải chậm | Kiểm tra kết nối đến CDN Leaflet, tile OpenStreetMap, OSRM và thiết bị tài xế đang gửi GPS cho chuyến. |
| OTP hoặc email vé không tới | Kiểm tra log backend, API key, sender đã xác minh và thư rác. OTP đăng ký có hiệu lực 3 phút và được lưu bởi backend đang chạy. |
| Thanh toán VietQR chưa đổi trạng thái | Kiểm tra kênh PayOS, URL webhook HTTPS, bộ khóa, mã đơn và log backend. Kiểm tra URL quay về trong luồng thanh toán sau khi đổi domain. |
| Compose báo `mapping key "mongo_data" already defined` | Giữ một khai báo `mongo_data` ở cuối file rồi chạy lại `docker compose config --quiet`. |
| Báo cổng đang được sử dụng | Kiểm tra bằng `Get-NetTCPConnection -LocalPort 3000,3001,8000,27017,27018,6379 -State Listen`. Nếu đổi cổng, cập nhật các URL tương ứng trong env và restart tiến trình. |

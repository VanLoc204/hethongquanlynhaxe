# TÀI LIỆU CHI TIẾT CƠ SỞ DỮ LIỆU MONGODB (`bus_management`) — HỆ THỐNG AN BÌNH LINES

> Tài liệu tổng hợp **đầy đủ 100% các bảng (collections) và từng trường dữ liệu (fields)** được định nghĩa trong `backend/models/` (32 file model ánh xạ sang **31 collections** trên MongoDB — do `Incident.js` chuyển tiếp về `TripIncident.js`), kèm giải thích ý nghĩa nghiệp vụ, khóa tham chiếu (`ref`), chỉ mục (`index`) và gợi ý trả lời câu hỏi phản biện KLTN.

---

## PHẦN 1: TỔNG QUAN KIẾN TRÚC CSDL & TƯ DUY THIẾT KẾ

### 1.1. Ánh xạ từ Mongoose Model sang Collection trong MongoDB
Trong Node.js/Mongoose, tên file Model viết hoa số ít (ví dụ `User`), khi lưu lên MongoDB Atlas sẽ tự động chuyển thành chữ thường số nhiều (`users`), trừ 2 bảng được chỉ định rõ tên collection ở tham số thứ 3:
- `TripIncident.js` (và cầu nối `Incident.js`) → collection **`incidents`**
- `Maintenance.js` → collection **`maintenances`**

Ngoài ra, tất cả các schema bật `{ timestamps: true }` đều tự động có thêm 3 trường hệ thống của MongoDB/Mongoose:
- `_id` (`ObjectId`): Khóa chính duy nhất của mỗi document (trừ các bảng mở rộng 1-1 như `employeeprofiles`, `customerprofiles`, `ticketagentprofiles` dùng chung `_id` với `User._id`).
- `createdAt` (`Date`): Thời điểm tạo bản ghi.
- `updatedAt` (`Date`): Thời điểm cập nhật bản ghi gần nhất.

### 1.2. Kiến trúc lai 3NF + NoSQL Embedding (Điểm ăn điểm khi phản biện)
Hệ thống kết hợp **hai chiến lược** tùy theo bản chất dữ liệu:
1. **Chuẩn hóa 3NF (Tách bảng & tham chiếu `ref`) cho dữ liệu lõi, nhân sự, tài chính, báo cáo:**
   - **Mô hình kế thừa Tài khoản (`users` → 3 bảng Profile 1-1):** `users` chỉ lưu thông tin đăng nhập/vai trò chung (`name`, `phone`, `email`, `password`, `role`, `status`). Thông tin riêng của nhân viên nằm ở `employeeprofiles` (mã NV, chi nhánh, vector Face ID), của quầy vé nằm ở `ticketagentprofiles` (văn phòng, ca sáng/tối), của khách hàng nằm ở `customerprofiles` (điểm tích lũy, hạng thành viên). Cả 3 dùng **Shared Primary Key** (`_id` trùng với `User._id`).
   - **Mô hình kế thừa Chấm công (`attendances` → `agentattendances` & `crewattendances`):** `attendances` lưu ngày, giờ check-in/out, kết quả Face ID, GPS. Thông tin quỹ tiền chốt ca nằm ở `agentattendances` (và dòng tiền chi tiết từng ca ở `shiftsessions`); thông tin chuyến/xe/km thực tế của tài xế & phụ xe nằm ở `crewattendances`.
   - **Báo cáo chi phí đội xe (`monthlyfleetexpensereports`):** Chỉ lưu mảng `_id` tham chiếu sang `maintenances`, không lưu trùng tổng tiền để tránh sai lệch khi sửa phiếu bảo trì.
2. **Nhúng dữ liệu (Embedding) cho dữ liệu con gắn chặt với bản ghi cha hoặc cần lưu vết lịch sử (Snapshot):**
   - `routes.stops[]`, `trips.pickupPoints[]`, `trips.dropoffPoints[]`, `trips.journeyLogs[]`, `trips.liveGps`, `chatlogs.messages[]`.
   - **Snapshot lịch sử:** `tripreports.routeInfo` & `tripreports.passengers[]` chụp lại thông tin chuyến và danh sách hành khách tại thời điểm lập biên bản; `bookings` lưu `pricePerSeat`, `totalAmount`, `originalAmount` tại thời điểm mua để sau này giá vé thay đổi cũng không làm sai lịch sử hóa đơn cũ.

---

## PHẦN 2: SƠ ĐỒ QUAN HỆ GIỮA CÁC NHÓM BẢNG

```mermaid
flowchart LR
    U[users] -->|1-1 Shared _id| EP[employeeprofiles]
    U -->|1-1 Shared _id| CP[customerprofiles]
    U -->|1-1 Shared _id| TAP[ticketagentprofiles]

    R[routes] -->|1-N| T[trips]
    B[buses] -->|1-N| T
    U -->|driverId / assistantId| T
    B <-->|currentMaintenance / busId| M[maintenances]

    T -->|1-N| BK[bookings]
    U -->|userId| BK
    T -->|1-N| TR[tripreports]
    T -->|1-N| INC[incidents]

    U -->|1-N| ATT[attendances]
    ATT -->|1-1| AATT[agentattendances]
    ATT -->|1-1| CATT[crewattendances]
    U -->|1-N| SS[shiftsessions]
    BK -->|ticketsSold / ticketsRefunded| SS

    R -->|1-N| BP[baseprices]
    R -->|applicableRoutes| PRO[promotions]
    U -->|proposerId / reviewedBy| PP[pricingproposals]
```

---

## PHẦN 3: CHI TIẾT ĐẦY ĐỦ TỪNG COLLECTION THEO 6 NHÓM NGHIỆP VỤ

---

### NHÓM 1: NGƯỜI DÙNG, PHÂN QUYỀN & HỒ SƠ MỞ RỘNG (4 collections)

#### 1. `users` (Model `User` — `backend/models/User.js`)
- **Vai trò:** Bảng trung tâm lưu toàn bộ tài khoản đăng nhập (khách hàng + 8 vai trò nhân sự nội bộ), xác thực JWT và phân quyền RBAC.
- **Logic đặc biệt:** Middleware `pre('save')` tự động băm mật khẩu bằng `bcryptjs` (`salt = 10`); có hàm `comparePassword()` để kiểm tra lúc đăng nhập.

| Trường | Kiểu & Ràng buộc | Ý nghĩa & Chức năng sử dụng |
| :--- | :--- | :--- |
| `_id` | `ObjectId` (Primary Key) | Định danh duy nhất của người dùng trong toàn hệ thống. |
| `name` | `String`, `required` | Họ và tên hiển thị. |
| `email` | `String`, `unique`, `sparse`, regex email | Email đăng nhập / nhận hóa đơn điện tử. `sparse: true` cho phép nhiều user không nhập email vẫn không bị lỗi trùng `null`. |
| `phone` | `String`, `required`, `unique` | Số điện thoại (dùng làm khóa đăng nhập chính và tra cứu khách/nhân viên). |
| `password` | `String`, `required` | Mật khẩu đã mã hóa Bcrypt. |
| `role` | `String`, `enum`: `customer`, `driver`, `attendant`, `ticket_agent`, `ticket_manager`, `fleet_manager`, `ops_manager`, `general_manager`, `admin`, `default: 'customer'` | Phân quyền truy cập 9 vai trò (Khách hàng, Tài xế, Phụ xe, NV Bán vé, QL Phòng vé, QL Đội xe, QL Điều hành, Tổng Giám đốc, Admin). |
| `status` | `String`, `enum`: `active`, `inactive`, `suspended`, `default: 'active'` | Trạng thái hoạt động tài khoản (`suspended`: bị khóa). |
| `createdAt`, `updatedAt` | `Date` (`timestamps: true`) | Thời điểm tạo và cập nhật tài khoản. |

---

#### 2. `employeeprofiles` (Model `EmployeeProfile` — `backend/models/EmployeeProfile.js`)
- **Vai trò:** Hồ sơ mở rộng **1-1** của nhân viên nội bộ (không lưu khách hàng), dùng cho quản lý chi nhánh và **điểm danh sinh trắc học Face ID**.

| Trường | Kiểu & Ràng buộc | Ý nghĩa & Chức năng sử dụng |
| :--- | :--- | :--- |
| `_id` | `ObjectId`, `ref: 'User'`, `required` | Dùng chung `_id` với `User._id` (quan hệ 1-1 chuẩn 3NF). |
| `employeeCode` | `String`, `required`, `unique`, `uppercase`, `trim` | Mã nhân viên duy nhất (VD: `TX001`, `NV002`). |
| `branch.branchId` | `String`, `enum`: `sg`, `dl`, `ct`, `default: 'sg'` | Mã chi nhánh trực thuộc (`sg`: TP.HCM, `dl`: Đà Lạt, `ct`: Cần Thơ). |
| `branch.branchName` | `String`, `default: 'Chi nhánh TP. Hồ Chí Minh'` | Tên đầy đủ chi nhánh làm việc. |
| `faceDescriptors` | `[[Number]]`, `select: false`, `default: []` | Mảng các vector đặc trưng khuôn mặt **128 chiều** (tạo bởi `face-api.js`) dùng so khớp Euclid khi chấm công. Đặt `select: false` để query thông thường không trả vector nặng ra ngoài. |
| `faceRegistered` | `Boolean`, `default: false` | Cờ cho biết nhân viên đã đăng ký mẫu Face ID hay chưa. |
| `facePhoto` | `String`, `default: null` | Ảnh khuôn mặt mẫu (URL hoặc Base64) lưu lúc đăng ký Face ID. |
| `createdAt`, `updatedAt` | `Date` (`timestamps: true`) | Thời điểm tạo và cập nhật hồ sơ nhân viên. |

---

#### 3. `customerprofiles` (Model `CustomerProfile` — `backend/models/CustomerProfile.js`)
- **Vai trò:** Hồ sơ mở rộng **1-1** riêng cho khách hàng thành viên, lưu điểm thưởng và hạng thẻ.

| Trường | Kiểu & Ràng buộc | Ý nghĩa & Chức năng sử dụng |
| :--- | :--- | :--- |
| `_id` | `ObjectId`, `ref: 'User'`, `required` | Dùng chung `_id` với `User._id` (quan hệ 1-1). |
| `points` | `Number`, `default: 150` | Số điểm tích lũy hiện có (1 điểm = 1 VNĐ khi trừ tiền vé; tặng sẵn 150 điểm chào mừng khi đăng ký). |
| `membershipTier` | `String`, `enum`: `Bronze`, `Silver`, `Gold`, `Platinum`, `default: 'Bronze'` | Hạng thành viên thân thiết của khách hàng. |
| `createdAt`, `updatedAt` | `Date` (`timestamps: true`) | Thời điểm tạo và cập nhật hồ sơ khách. |

---

#### 4. `ticketagentprofiles` (Model `TicketAgentProfile` — `backend/models/TicketAgentProfile.js`)
- **Vai trò:** Hồ sơ mở rộng **1-1** riêng cho nhân viên bán vé (`ticket_agent`), xác định quầy làm việc và khung giờ ca cố định.

| Trường | Kiểu & Ràng buộc | Ý nghĩa & Chức năng sử dụng |
| :--- | :--- | :--- |
| `_id` | `ObjectId`, `ref: 'User'`, `required` | Dùng chung `_id` với `User._id` (quan hệ 1-1). |
| `assignedOffice` | `String`, `required`, `default: 'Văn phòng Bến xe Miền Đông'` | Văn phòng / điểm bán vé cố định nhân viên phụ trách (dùng để biết vị trí GPS quầy khi chấm công và báo cáo sự cố quầy). |
| `shiftType` | `String`, `enum`: `morning`, `evening`, `default: 'morning'` | Loại ca trực quy định (ca sáng hoặc ca tối). |
| `shiftName` | `String`, `default: 'Ca Sáng (06:30 - 14:30)'` | Tên hiển thị khung giờ ca trực. |
| `createdAt`, `updatedAt` | `Date` (`timestamps: true`) | Thời điểm tạo và cập nhật hồ sơ quầy vé. |

---

### NHÓM 2: VẬN TẢI, TUYẾN ĐƯỜNG, ĐỘI XE & ĐẶT VÉ (6 collections)

#### 5. `routes` (Model `Route` — `backend/models/Route.js`)
- **Vai trò:** Quản lý các tuyến xe hoạt động, danh sách điểm đón/trả/trạm dừng kèm tọa độ GPS để vẽ bản đồ và tìm chuyến.
- **Index:** `{ startPoint: 1, endPoint: 1 }`.

| Trường | Kiểu & Ràng buộc | Ý nghĩa & Chức năng sử dụng |
| :--- | :--- | :--- |
| `_id` | `ObjectId` | Định danh tuyến đường. |
| `startPoint` | `String`, `required` | Tỉnh/Thành phố xuất phát (VD: `TP. Hồ Chí Minh`). |
| `endPoint` | `String`, `required` | Tỉnh/Thành phố đích đến (VD: `Đà Lạt`). |
| `distance` | `String`, `required` | Quãng đường dự kiến (VD: `310 km`). |
| `duration` | `String`, `required` | Thời gian di chuyển dự kiến (VD: `6 giờ 30 phút`). |
| `status` | `String`, `enum`: `pending`, `approved`, `rejected`, `default: 'approved'` | Trạng thái phê duyệt tuyến (chờ duyệt / đang chạy / từ chối). |
| `stops` | `[Object]` (Mảng trạm dừng nhúng) | Danh sách điểm đi, trạm dừng nghỉ, điểm đón/trả dọc tuyến: |
| `stops[].name` | `String`, `required` | Tên bến xe / trạm / văn phòng (VD: `Bến Xe Miền Tây`). |
| `stops[].address` | `String`, `default: ''` | Địa chỉ chi tiết của trạm. |
| `stops[].type` | `String`, `enum`: `start`, `waypoint`, `end`, `pickup`, `dropoff`, `both`, `rest`, `default: 'pickup'` | Vai trò điểm dừng (bến đầu, điểm đón, điểm trả, cả hai, trạm dừng nghỉ...). |
| `stops[].lat` | `Number` | Vĩ độ GPS dùng vẽ bản đồ / định vị. |
| `stops[].lng` | `Number` | Kinh độ GPS dùng vẽ bản đồ / định vị. |
| `stops[].arrivalTimeOffset` | `Number`, `default: 0` | Số phút chênh lệch so với giờ khởi hành để tự tính giờ xe tới từng trạm. |
| `createdAt`, `updatedAt` | `Date` (`timestamps: true`) | Thời điểm tạo và cập nhật tuyến. |

---

#### 6. `buses` (Model `Bus` — `backend/models/Bus.js`)
- **Vai trò:** Quản lý thông tin phương tiện, sơ đồ ghế ngồi/giường nằm nhiều tầng và trạng thái kỹ thuật của xe.
- **Virtual field:** `maintenanceInfo` (tự lấy dữ liệu populate từ `currentMaintenance` mà không lưu trùng vào DB).

| Trường | Kiểu & Ràng buộc | Ý nghĩa & Chức năng sử dụng |
| :--- | :--- | :--- |
| `_id` | `ObjectId` | Định danh xe. |
| `plateNumber` | `String`, `required`, `unique` | Biển số xe (VD: `51B-123.45`), không được trùng. |
| `type` | `String`, `required` | Loại xe (VD: `Limousine 22 Phòng (WC)`, `Xe Giường Nằm 40 Chỗ`). |
| `totalSeats` | `Number`, `required` | Tổng số ghế/giường phục vụ bán vé. |
| `status` | `String`, `enum`: `pending`, `approved`, `rejected`, `default: 'approved'` | Trạng thái duyệt đưa xe vào khai thác. |
| `amenities` | `[String]` | Danh sách tiện ích trên xe (`WiFi`, `Nước suối`, `USB`, `WC`...). |
| `images` | `[String]` | Danh sách link hình ảnh xe. |
| `seatLayout.columns` | `Number` | Số cột của lưới sơ đồ ghế. |
| `seatLayout.lowerFloor` | `Mixed` (Object/Array) | Cấu trúc ma trận ghế tầng dưới để render giao diện chọn ghế. |
| `seatLayout.upperFloor` | `Mixed` (Object/Array) | Cấu trúc ma trận ghế tầng trên (nếu là xe 2 tầng). |
| `activeStatus` | `String`, `enum`: `ready`, `maintenance`, `repairing`, `inactive`, `default: 'ready'` | Trạng thái vận hành hiện tại: sẵn sàng chạy, đang bảo dưỡng, đang sửa chữa, tạm ngừng. |
| `currentMaintenance` | `ObjectId`, `ref: 'Maintenance'`, `default: null` | Trỏ tới phiếu bảo trì/sửa chữa đang diễn ra (nếu xe đang nằm xưởng). |
| `createdAt`, `updatedAt` | `Date` (`timestamps: true`) | Thời điểm tạo và cập nhật xe. |

---

#### 7. `trips` (Model `Trip` — `backend/models/Trip.js`)
- **Vai trò:** Bảng lõi vận hành từng chuyến xe chạy theo ngày/giờ, gắn tuyến + xe + tài xế + phụ xe + ghế đã bán + theo dõi GPS trực tiếp.
- **Virtual field:** `ratings` (`{ average: 5.0, count: 0 }`).
- **Indexes:** `routeId`, `driverId`, `assistantId`, `departureTime`, `pickupPoints.location`, `dropoffPoints.location`, `{ routeId: 1, departureTime: 1 }`, `driver.phone`, `assistant.phone`, `recurringId`, `isRecurring`.

| Trường | Kiểu & Ràng buộc | Ý nghĩa & Chức năng sử dụng |
| :--- | :--- | :--- |
| `_id` | `ObjectId` | Định danh chuyến xe. |
| `routeId` | `ObjectId`, `ref: 'Route'`, `required` | Tuyến đường mà chuyến xe phục vụ. |
| `busId` | `ObjectId`, `ref: 'Bus'`, `required` | Xe được phân công chạy chuyến này. |
| `departureTime` | `Date`, `required` | Ngày giờ khởi hành. |
| `arrivalTime` | `Date`, `required` | Ngày giờ đến dự kiến. |
| `price` | `Number`, `required` | Giá vé niêm yết cơ sở của chuyến (chưa áp rule động nếu có). |
| `pickupPoints` | `[Object]` | Các điểm đón của riêng chuyến (`time`, `location`, `address`, `lat`, `lng`). |
| `dropoffPoints` | `[Object]` | Các điểm trả của riêng chuyến (`time`, `location`, `address`, `lat`, `lng`). |
| `bookedSeats` | `[String]`, `default: []` | Mảng mã ghế đã bị giữ/đặt (VD: `["A1", "A3"]`) để hiển thị nhanh ghế trống trên sơ đồ. |
| `recurringId` | `String`, `default: null`, `index` | Mã nhóm nếu chuyến được sinh hàng loạt theo lịch lặp lại. |
| `isRecurring` | `Boolean`, `default: false`, `index` | Đánh dấu chuyến thuộc chuỗi lịch chạy lặp lại. |
| `driverId` | `ObjectId`, `ref: 'User'`, `default: null` | ID tài xế chính phụ trách chuyến. |
| `driver.name`, `driver.phone` | `String`, `default: ''` | Tên và SĐT tài xế (lưu nhanh để hiển thị/tra cứu mà không cần luôn populate). |
| `assistantId` | `ObjectId`, `ref: 'User'`, `default: null` | ID phụ xe phụ trách chuyến. |
| `assistant.name`, `assistant.phone` | `String`, `default: ''` | Tên và SĐT phụ xe. |
| `needsReplacement` | `Boolean`, `default: false` | Cờ cảnh báo chuyến đang thiếu hoặc cần đổi tài xế/phụ xe gấp (VD do nghỉ phép/vắng ca). |
| `isReliever` | `Boolean`, `default: false` | Đánh dấu chuyến do nhân sự tăng cường / chạy thay đảm nhiệm. |
| `journeyStatus` | `String`, `enum`: `scheduled`, `in_transit`, `completed`, `cancelled`, `default: 'scheduled'` | Trạng thái hành trình: đã lên lịch, đang chạy, đã hoàn thành, đã hủy. |
| `liveGps.lat`, `liveGps.lng` | `Number` | Tọa độ GPS thực tế mới nhất của xe trên đường. |
| `liveGps.speed`, `liveGps.heading` | `Number`, `default: 0` | Tốc độ (km/h) và hướng di chuyển (độ) của xe. |
| `liveGps.status` | `String`, `default: 'moving'` | Trạng thái di chuyển (đang chạy, dừng...). |
| `liveGps.isOffRoute` | `Boolean`, `default: false` | Cờ cảnh báo xe đi lệch lộ trình chuẩn. |
| `liveGps.offRouteDistance` | `Number`, `default: 0` | Khoảng cách lệch tuyến (mét/km). |
| `liveGps.rerouteCoords` | `Array`, `default: []` | Tọa độ tuyến đường vòng/tái định tuyến nếu xe đi lệch. |
| `liveGps.lastUpdated` | `Date` | Thời điểm nhận tín hiệu GPS cuối cùng. |
| `currentStopIndex` | `Number`, `default: -1` | Chỉ số trạm hiện tại xe đã đi qua trên hành trình. |
| `journeyLogs` | `[Object]` | Nhật ký mốc hành trình xe qua trạm (`time`, `location`, `address`, `desc`). |
| `createdAt`, `updatedAt` | `Date` (`timestamps: true`) | Thời điểm tạo và cập nhật chuyến. |

---

#### 8. `bookings` (Model `Booking` — `backend/models/Booking.js`)
- **Vai trò:** Bảng giao dịch đặt vé (cả khách đặt online qua PayOS/AI lẫn nhân viên bán vé tại quầy), theo dõi lên xe, giảm giá, hoàn hủy.

| Trường | Kiểu & Ràng buộc | Ý nghĩa & Chức năng sử dụng |
| :--- | :--- | :--- |
| `_id` | `ObjectId` | Định danh đơn đặt vé. |
| `tripId` | `ObjectId`, `ref: 'Trip'`, `required` | Chuyến xe khách đã đặt. |
| `userId` | `String`, `required` | ID người dùng (`_id` user nếu đã đăng nhập, hoặc `'user_guest'` nếu khách vãng lai). |
| `seats` | `[String]`, `required` | Danh sách mã ghế khách đặt (VD: `["A2"]`). |
| `pickup` | `String`, `required` | Điểm đón khách chọn. |
| `dropoff` | `String`, `required` | Điểm trả khách chọn. |
| `status` | `String`, `enum`: `pending`, `paid`, `cancelled`, `default: 'pending'` | Trạng thái vé: chờ thanh toán, đã thanh toán, đã hủy. *(Lưu ý khi thống kê doanh thu chỉ cộng đơn `paid`)*. |
| `customerName` | `String`, `required` | Họ tên hành khách đi xe. |
| `customerPhone` | `String`, `required` | SĐT hành khách (dùng kiểm tra vé & liên hệ). |
| `customerBirthYear` | `Number`, `required` | Năm sinh hành khách. |
| `customerCCCD` | `String`, `required` | Số CCCD 12 số của hành khách. |
| `customerEmail` | `String` | Email nhận hóa đơn điện tử / vé. |
| `paymentType` | `String`, `enum`: `immediate`, `later`, `default: 'immediate'` | Thanh toán ngay hay giữ vé trả sau (khách vãng lai bắt buộc `immediate`). |
| `paymentExpiresAt` | `Date` | Hạn chót thanh toán nếu giữ vé trả sau. |
| `orderCode` | `Number`, `unique` | Mã đơn 6 chữ số duy nhất gửi sang cổng thanh toán **PayOS** và hiển thị trên hóa đơn. |
| `boarded` | `Boolean`, `default: false` | Phụ xe điểm danh xác nhận khách đã lên xe hay chưa. |
| `boardedAt` | `Date` | Thời điểm khách lên xe. |
| `pricePerSeat` | `Number`, `default: 0` | Giá mỗi ghế thực tế tại thời điểm đặt (đã qua bảng giá & rule giá động). |
| `totalAmount` | `Number`, `default: 0` | Số tiền thực trả cuối cùng sau khi trừ voucher và điểm tích lũy. |
| `originalAmount` | `Number`, `default: 0` | Tiền vé gốc trước khi trừ khuyến mãi/điểm. |
| `pointsUsed` | `Number`, `default: 0` | Số điểm thưởng đã sử dụng cho đơn này. |
| `discountFromPoints` | `Number`, `default: 0` | Số tiền được giảm tương ứng từ điểm tích lũy. |
| `voucherCode` | `String`, `default: ''` | Mã giảm giá đã áp dụng (VD: `BACHKIM15`). |
| `voucherDiscount` | `Number`, `default: 0` | Số tiền giảm trừ nhờ voucher. |
| `cancellationFee` | `Number`, `default: 0` | Phí phạt hủy vé (nếu có). |
| `refundAmount` | `Number`, `default: 0` | Số tiền/điểm hoàn lại cho khách khi hủy vé. |
| `refundMethod` | `String`, `enum`: `payos_payout`, `bank_transfer`, `cash`, `account_balance`, `points`, `null`, `default: null` | Hình thức hoàn tiền (PayOS Payout, chuyển khoản, tiền mặt, cộng điểm...). |
| `bankInfo.bankCode`, `bankName`, `accountNumber`, `accountHolder`, `transactionCode`, `payoutStatus` | `String`, `default: ''` | Thông tin tài khoản ngân hàng nhận tiền hoàn và mã giao dịch hoàn tiền khi khách hủy vé. |
| `cancelledAt` | `Date`, `default: null` | Thời điểm hủy vé. |
| `cancelledBy` | `ObjectId`, `ref: 'User'`, `default: null` | Người thực hiện thao tác hủy vé (khách hoặc nhân viên). |
| `cancellationReason` | `String`, `default: ''` | Lý do hủy vé. |
| `createdAt`, `updatedAt` | `Date` (`timestamps: true`) | Thời điểm tạo và cập nhật booking. |

---

#### 9. `reviews` (Model `Review` — `backend/models/Review.js`)
- **Vai trò:** Lưu đánh giá sao, nhận xét của hành khách và quy trình tiếp nhận/phản hồi từ Quản lý phòng vé.

| Trường | Kiểu & Ràng buộc | Ý nghĩa & Chức năng sử dụng |
| :--- | :--- | :--- |
| `_id` | `ObjectId` | Định danh đánh giá. |
| `tripId` | `ObjectId`, `ref: 'Trip'` | Chuyến xe được đánh giá. |
| `bookingId` | `ObjectId`, `ref: 'Booking'` | Vé tương ứng (dùng lấy tên/thông tin khách ở tầng logic). |
| `userId` | `ObjectId`, `ref: 'User'` | Tài khoản khách đánh giá (nếu có). |
| `rating` | `Number`, `required`, `min: 1`, `max: 5` | Số sao đánh giá (1–5 sao). |
| `comment` | `String`, `required` | Nội dung nhận xét / góp ý của hành khách. |
| `category` | `String`, `default: 'bus_quality'` | Nhóm góp ý (`bus_quality`, `service`, `staff`, `general`, `ticket_counter`). |
| `status` | `String`, `enum`: `pending`, `processing`, `resolved`, `default: 'pending'` | Trạng thái xử lý phản hồi khách hàng. |
| `replyContent` | `String`, `default: ''` | Nội dung trả lời bình luận của nhà xe. |
| `repliedBy` | `ObjectId`, `ref: 'User'` | Nhân sự đã trả lời. |
| `repliedAt` | `Date` | Thời điểm trả lời. |
| `isReplied` | `Boolean`, `default: false` | Cờ đánh dấu đã phản hồi hay chưa. |
| `resolutionNotes` | `String`, `default: ''` | Ghi chú hướng giải quyết nội bộ. |
| `resolvedBy` | `ObjectId`, `ref: 'User'` | Người xác nhận đóng/giải quyết xong góp ý. |
| `resolvedAt` | `Date` | Thời điểm hoàn tất xử lý. |
| `createdAt`, `updatedAt` | `Date` (`timestamps: true`) | Thời điểm tạo và cập nhật đánh giá. |

---

#### 10. `routedemandlogs` (Model `RouteDemandLog` — `backend/models/RouteDemandLog.js`)
- **Vai trò:** Nhật ký lưu hành vi tìm kiếm tuyến đường của khách (đặc biệt các tuyến chưa có hoặc hết vé) kết hợp **Gemini AI chuẩn hóa địa danh** để phục vụ tính năng *Phân tích nhu cầu mở tuyến mới*.
- **Index:** `{ fromNormalized: 1, toNormalized: 1, hasResults: 1, createdAt: -1 }`.

| Trường | Kiểu & Ràng buộc | Ý nghĩa & Chức năng sử dụng |
| :--- | :--- | :--- |
| `_id` | `ObjectId` | Định danh log tìm kiếm. |
| `fromRaw`, `toRaw` | `String`, `default: ''`, `trim` | Chuỗi gốc người dùng gõ vào ô Điểm đi / Điểm đến. |
| `fromNormalized`, `toNormalized` | `String`, `default: 'Toàn quốc'`, `index` | Tên tỉnh/thành đã được AI chuẩn hóa (VD gõ `"Sài Gòn"` → `"TP. Hồ Chí Minh"`). |
| `fromProvince`, `toProvince` | `String`, `default: ''` | Tỉnh/thành phố phân giải từ địa danh con (VD: `"Bảo Lộc"` → `"Lâm Đồng"`). |
| `regionCluster` | `String`, `default: ''`, `index` | Cụm chặng chuẩn hóa để gom nhóm thống kê nhu cầu (VD: `"An Giang ➔ Lâm Đồng"`). |
| `demandType` | `String`, `enum`: `full_route`, `destination_only`, `origin_only`, `default: 'full_route'`, `index` | Phân loại kiểu tìm kiếm: đủ 2 chiều, chỉ tìm nơi đến, hoặc chỉ tìm nơi đi. |
| `searchDate` | `String`, `default: ''` | Ngày khách muốn đi (`YYYY-MM-DD`). |
| `passengers` | `Number`, `default: 1`, `min: 1` | Số lượng khách khách tìm. |
| `tripResultsCount` | `Number`, `default: 0` | Số chuyến tìm thấy trả về cho khách. |
| `hasResults` | `Boolean`, `default: false`, `index` | Có tìm thấy chuyến nào hay không (`false` = nhu cầu chưa được đáp ứng). |
| `isRouteExistingInSystem` | `Boolean`, `default: false`, `index` | `true`: hệ thống đã có tuyến nhưng hết vé/giờ; `false`: nhà xe **chưa mở tuyến này**. |
| `clientIpHash` | `String`, `default: ''`, `select: false` | Mã hash IP/session để chống đếm trùng hoặc spam tìm kiếm. |
| `deviceType` | `String`, `enum`: `desktop`, `mobile`, `tablet`, `default: 'desktop'` | Thiết bị người dùng sử dụng. |
| `createdAt`, `updatedAt` | `Date` (`timestamps: true`) | Thời điểm phát sinh lượt tìm kiếm. |

---

### NHÓM 3: QUẢN LÝ GIÁ VÉ & KHUYẾN MÃI (4 collections)

#### 11. `baseprices` (Model `BasePrice` — `backend/models/BasePrice.js`)
- **Vai trò:** Bảng giá vé cơ sở theo từng cặp `(Tuyến đường, Loại xe)`.
- **Unique Compound Index:** `{ routeId: 1, busType: 1 }` (mỗi tuyến + loại xe chỉ có đúng 1 mức giá gốc).

| Trường | Kiểu & Ràng buộc | Ý nghĩa & Chức năng sử dụng |
| :--- | :--- | :--- |
| `_id` | `ObjectId` | Định danh cấu hình giá gốc. |
| `routeId` | `ObjectId`, `ref: 'Route'`, `required` | Tuyến đường áp dụng. |
| `routeName` | `String`, `required` | Tên tuyến đường hiển thị kèm. |
| `busType` | `String`, `required` | Loại xe áp dụng (VD: `Limousine 9 Chỗ`, `Giường nằm`). |
| `price` | `Number`, `required`, `min: 0` | Giá vé cơ sở (VNĐ). |
| `createdAt`, `updatedAt` | `Date` (`timestamps: true`) | Thời điểm tạo và cập nhật giá. |

---

#### 12. `pricingrules` (Model `PricingRule` — `backend/models/PricingRule.js`)
- **Vai trò:** Các quy tắc điều chỉnh giá vé động (tăng/giảm theo % hoặc số tiền vào cuối tuần, dịp lễ, cao điểm).

| Trường | Kiểu & Ràng buộc | Ý nghĩa & Chức năng sử dụng |
| :--- | :--- | :--- |
| `_id` | `ObjectId` | Định danh quy tắc giá. |
| `name` | `String`, `required` | Tên quy tắc (VD: `Phụ thu cuối tuần T6-CN`). |
| `routeId` | `String`, `default: 'all'` | ID tuyến áp dụng hoặc `'all'` cho toàn bộ tuyến. |
| `routeName` | `String`, `default: 'Tất cả các tuyến'` | Tên tuyến hiển thị. |
| `busType` | `String`, `default: 'all'` | Loại xe áp dụng hoặc `'all'`. |
| `dayOfWeek` | `[Number]`, `default: []` | Mảng các thứ áp dụng (`0`: Chủ nhật, `1`: Thứ 2, ..., `6`: Thứ 7). |
| `adjustmentType` | `String`, `enum`: `percentage`, `flat`, `default: 'percentage'` | Kiểu điều chỉnh: theo phần trăm (`%`) hay cộng/trừ thẳng tiền (`flat`). |
| `adjustmentValue` | `Number`, `required` | Giá trị tăng/giảm (VD: `15` là +15%, `-20000` là giảm 20.000đ). |
| `startDate`, `endDate` | `Date`, `default: null` | Khoảng thời gian hiệu lực của quy tắc (nếu áp cho dịp lễ). |
| `isActive` | `Boolean`, `default: true` | Bật/tắt quy tắc giá. |
| `createdAt`, `updatedAt` | `Date` (`timestamps: true`) | Thời điểm tạo và cập nhật quy tắc. |

---

#### 13. `pricingproposals` (Model `PricingProposal` — `backend/models/PricingProposal.js`)
- **Vai trò:** Lưu các tờ trình đề xuất thay đổi giá vé từ Quản lý phòng vé / điều hành gửi lên Ban Giám Đốc phê duyệt trước khi thành `baseprices` hoặc `pricingrules`.
- **Indexes:** `proposerId`, `proposalCategory`, `status`, `{ status: 1, createdAt: -1 }`, `{ routeId: 1, status: 1 }`, `{ proposalCategory: 1, status: 1 }`.

| Trường | Kiểu & Ràng buộc | Ý nghĩa & Chức năng sử dụng |
| :--- | :--- | :--- |
| `_id` | `ObjectId` | Định danh đề xuất giá. |
| `proposerId` | `ObjectId`, `ref: 'User'`, `required`, `index` | Người lập tờ trình đề xuất. |
| `title` | `String`, `required`, `trim` | Tiêu đề đề xuất (VD: `Đề xuất điều chỉnh giá tuyến Đà Lạt Tết`). |
| `proposalCategory` | `String`, `enum`: `adjustment`, `base_price`, `default: 'adjustment'`, `index` | Đề xuất quy tắc giá động (`adjustment`) hay sửa giá cơ sở (`base_price`). |
| `routeId` | `ObjectId`, `ref: 'Route'`, `required` | Tuyến đường đề xuất điều chỉnh. |
| `busType` | `String`, `default: 'all'` | Loại xe áp dụng. |
| `proposalType` | `String`, `enum`: `percentage`, `fixed_price`, `flat`, `default: 'percentage'` | Hình thức tính giá đề xuất. |
| `currentPrice` | `Number`, `default: 0` | Mức giá hiện tại làm căn cứ so sánh. |
| `proposedPrice` | `Number`, `required` | Giá đề xuất hoặc mức tăng/giảm đề xuất. |
| `effectiveFrom` | `Date`, `required` | Ngày đề xuất bắt đầu hiệu lực. |
| `effectiveTo` | `Date` | Ngày kết thúc hiệu lực (nếu có). |
| `reason` | `String`, `required` | Lý do, thuyết minh gửi Giám đốc duyệt. |
| `status` | `String`, `enum`: `pending`, `approved`, `rejected`, `default: 'pending'`, `index` | Trạng thái duyệt tờ trình. |
| `reviewedBy` | `ObjectId`, `ref: 'User'` | Giám đốc thực hiện duyệt/từ chối. |
| `reviewNote` | `String`, `default: ''` | Ghi chú của Giám đốc khi duyệt/từ chối. |
| `reviewedAt` | `Date` | Thời điểm duyệt. |
| `createdAt`, `updatedAt` | `Date` (`timestamps: true`) | Thời điểm tạo và cập nhật đề xuất. |

---

#### 14. `promotions` (Model `Promotion` — `backend/models/Promotion.js`)
- **Vai trò:** Quản lý các chương trình mã khuyến mãi (Voucher) giảm giá cho khách đặt vé.

| Trường | Kiểu & Ràng buộc | Ý nghĩa & Chức năng sử dụng |
| :--- | :--- | :--- |
| `_id` | `ObjectId` | Định danh khuyến mãi. |
| `code` | `String`, `required`, `unique`, `uppercase`, `trim` | Mã voucher khách nhập (VD: `TRIANVIP`, `BACHKIM15`). |
| `title` | `String`, `required`, `trim` | Tên chương trình khuyến mãi. |
| `description` | `String`, `default: ''` | Mô tả điều kiện áp dụng hiển thị trên UI/AI chatbot. |
| `discountType` | `String`, `enum`: `percentage`, `fixed_amount`, `default: 'fixed_amount'` | Giảm theo % hay giảm thẳng số tiền cố định. |
| `discountValue` | `Number`, `required`, `min: 0` | Giá trị giảm (% hoặc VNĐ). |
| `maxDiscountAmount` | `Number`, `default: 0` | Mức giảm tối đa nếu giảm theo % (`0` = không giới hạn). |
| `minOrderValue` | `Number`, `default: 0` | Giá trị đơn tối thiểu để áp dụng được mã. |
| `usageLimit` | `Number`, `default: 100` | Tổng số lượt sử dụng tối đa của mã. |
| `usedCount` | `Number`, `default: 0` | Số lượt đã sử dụng thực tế (tăng +1 mỗi lần áp dụng khi đặt vé). |
| `startDate`, `endDate` | `Date`, `required` | Thời gian hiệu lực của voucher. |
| `status` | `String`, `enum`: `active`, `inactive`, `expired`, `default: 'active'` | Trạng thái hiệu lực mã khuyến mãi. |
| `applicableRoutes` | `[ObjectId]`, `ref: 'Route'` | Danh sách tuyến được áp dụng (rỗng = mọi tuyến). |
| `createdBy` | `String`, `default: 'Ban Giám Đốc'` | Người/đơn vị ban hành mã. |
| `createdAt`, `updatedAt` | `Date` (`timestamps: true`) | Thời điểm tạo và cập nhật khuyến mãi. |

---

### NHÓM 4: QUẦY VÉ, CHẤM CÔNG, NGHỈ PHÉP & TIỀN LƯƠNG (6 collections)

#### 15. `shiftsessions` (Model `ShiftSession` — `backend/models/ShiftSession.js`)
- **Vai trò:** Quản lý **phiên trực két tiền** của nhân viên bán vé tại quầy: mở ca với tiền đầu ca, ghi nhận từng vé bán/hoàn, chốt ca và đối soát quỹ cuối ngày.

| Trường | Kiểu & Ràng buộc | Ý nghĩa & Chức năng sử dụng |
| :--- | :--- | :--- |
| `_id` | `ObjectId` | Định danh ca trực bán vé. |
| `userId` | `ObjectId`, `ref: 'User'`, `required`, `index` | Nhân viên bán vé mở ca. |
| `startTime` | `Date`, `required` | Thời điểm bắt đầu mở ca quầy vé. |
| `endTime` | `Date` | Thời điểm chốt/đóng ca. |
| `initialCash` | `Number`, `default: 0` | Tiền mặt thực tế kiểm đếm đầu ca. |
| `expectedInitialCash` | `Number`, `default: 0` | Tiền mặt đầu ca dự kiến (bàn giao từ ca trước). |
| `cashRevenue` | `Number`, `default: 0` | Tổng doanh thu thu bằng **tiền mặt** trong ca. |
| `cashlessRevenue` | `Number`, `default: 0` | Tổng doanh thu **chuyển khoản / QR PayOS** thu qua quầy trong ca. |
| `refundCash` | `Number`, `default: 0` | Tổng tiền mặt đã hoàn trả khách hủy vé trong ca. |
| `ticketsSold` | `[ObjectId]`, `ref: 'Booking'` | Danh sách ID các đơn vé bán ra trong ca này. |
| `ticketsRefunded` | `[ObjectId]`, `ref: 'Booking'` | Danh sách ID các đơn vé hoàn hủy trong ca này. |
| `status` | `String`, `enum`: `active`, `closed`, `default: 'active'` | Trạng thái ca (đang trực hay đã chốt ca). |
| `notes` | `String`, `default: ''` | Ghi chú bàn giao của nhân viên quầy vé. |
| `reconciliationStatus` | `String`, `enum`: `pending`, `verified`, `discrepancy`, `default: 'pending'`, `index` | Trạng thái đối soát tiền két: chờ kiểm tra, khớp quỹ, có chênh lệch. |
| `reconciledBy` | `ObjectId`, `ref: 'User'`, `default: null` | Quản lý phòng vé thực hiện đối soát. |
| `reconciledAt` | `Date`, `default: null` | Thời điểm đối soát xong. |
| `reconciliationNotes` | `String`, `default: ''` | Ghi chú của quản lý khi đối soát. |
| `createdAt`, `updatedAt` | `Date` (`timestamps: true`) | Thời điểm tạo và cập nhật ca. |

---

#### 16. `attendances` (Model `Attendance` — `backend/models/Attendance.js`)
- **Vai trò:** Bảng chấm công **lớp cơ sở (chuẩn 3NF)** cho toàn bộ nhân sự, lưu giờ check-in/out, xác thực Face ID, tọa độ GPS.
- **Indexes:** `{ userId: 1, date: 1 }`, `{ date: 1, status: 1 }`, `{ userId: 1, status: 1 }`.

| Trường | Kiểu & Ràng buộc | Ý nghĩa & Chức năng sử dụng |
| :--- | :--- | :--- |
| `_id` | `ObjectId` | Định danh bản ghi chấm công. |
| `userId` | `ObjectId`, `ref: 'User'`, `required`, `index` | Nhân viên chấm công. |
| `date` | `Date`, `required`, `index` | Ngày chấm công (chuẩn hóa `00:00:00` để query theo ngày/tháng). |
| `checkInTime` | `Date`, `default: null` | Giờ vào ca thực tế. |
| `checkOutTime` | `Date`, `default: null` | Giờ tan ca thực tế. |
| `totalHours` | `Number`, `default: 0` | Tổng số giờ làm việc tính được. |
| `status` | `String`, `enum`: `scheduled`, `active`, `closed`, `absent`, `late`, `default: 'scheduled'`, `index` | Trạng thái công (`scheduled`: chờ ca, `active`: đang làm, `closed`: đã tan ca, `late`: đi trễ, `absent`: vắng mặt). |
| `punctuality` | `String`, `enum`: `on_time`, `late`, `early`, `default: 'on_time'` | Đánh giá chuyên cần (đúng giờ / trễ / sớm). |
| `attendanceType` | `String`, `enum`: `standard`, `crew`, `agent`, `default: 'standard'`, `index` | Phân loại đối tượng (`standard`: khối văn phòng/quản lý; `crew`: tổ lái → mở rộng sang `crewattendances`; `agent`: quầy vé → `agentattendances`/`shiftsessions`). |
| `faceVerified` | `Boolean`, `default: false` | Kết quả xác thực khuôn mặt Face ID hợp lệ hay không. |
| `faceDistance` | `Number`, `default: null` | Khoảng cách Euclid so khớp vector mặt (ngưỡng đạt `<= 0.38`). |
| `isLiveVerified` | `Boolean`, `default: false` | Kiểm tra người thật / chống giả mạo ảnh (nhấp nháy mắt liveness). |
| `checkInPhoto` | `String`, `default: null` | Ảnh chụp camera lúc check-in để hậu kiểm. |
| `checkOutPhoto` | `String`, `default: null` | Ảnh chụp camera lúc check-out. |
| `gpsLat`, `gpsLng` | `Number`, `default: null` | Tọa độ GPS thiết bị lúc nhân viên bấm chấm công (kiểm tra bán kính quanh bến xe/văn phòng). |
| `note` | `String`, `default: ''` | Ghi chú nghiệp vụ chấm công. |
| `createdAt`, `updatedAt` | `Date` (`timestamps: true`) | Thời điểm tạo và cập nhật chấm công. |

---

#### 17. `agentattendances` (Model `AgentAttendance` — `backend/models/AgentAttendance.js`)
- **Vai trò:** Bảng mở rộng **1-1** từ `attendances` riêng cho chấm công nhân viên quầy vé.

| Trường | Kiểu & Ràng buộc | Ý nghĩa & Chức năng sử dụng |
| :--- | :--- | :--- |
| `_id` | `ObjectId` | Định danh bản ghi mở rộng. |
| `attendanceId` | `ObjectId`, `ref: 'Attendance'`, `required`, `unique`, `index` | Khóa ngoại 1-1 trỏ về bảng cha `attendances`. |
| `initialCash` | `Number`, `default: 0` | Tiền quỹ đầu ca. |
| `cashCollected` | `Number`, `default: 0` | Tiền mặt thu được trong ca. |
| `cashHandover` | `Number`, `default: 0` | Tiền mặt thực tế bàn giao cuối ca. |
| `cashDiscrepancy` | `Number`, `default: 0` | Chênh lệch thừa/thiếu quỹ. |
| `totalTicketsSold` | `Number`, `default: 0` | Tổng số vé nhân viên bán trong ca. |
| `createdAt`, `updatedAt` | `Date` (`timestamps: true`) | Thời điểm tạo và cập nhật. |

---

#### 18. `crewattendances` (Model `CrewAttendance` — `backend/models/CrewAttendance.js`)
- **Vai trò:** Bảng mở rộng **1-1** từ `attendances` riêng cho **Tài xế & Phụ xe** gắn với chuyến xe thực tế.
- **Indexes:** `attendanceId` (`unique`), `tripId`.

| Trường | Kiểu & Ràng buộc | Ý nghĩa & Chức năng sử dụng |
| :--- | :--- | :--- |
| `_id` | `ObjectId` | Định danh bản ghi mở rộng tổ lái. |
| `attendanceId` | `ObjectId`, `ref: 'Attendance'`, `required`, `unique`, `index` | Khóa ngoại 1-1 trỏ về bảng cha `attendances`. |
| `tripId` | `ObjectId`, `ref: 'Trip'`, `default: null`, `index` | Chuyến xe tổ lái nhận ca điều khiển. |
| `busId` | `ObjectId`, `ref: 'Bus'`, `default: null` | Xe thực hiện chuyến đó. |
| `roleInTrip` | `String`, `enum`: `driver_main`, `attendant`, `default: 'driver_main'` | Vai trò trong chuyến (tài xế chính hay phụ xe). |
| `punctuality` | `String`, `enum`: `on_time`, `late`, `early`, `default: 'on_time'` | Đánh giá xuất bến đúng giờ hay trễ. |
| `actualDeparture` | `Date`, `default: null` | Thời gian xe thực tế lăn bánh. |
| `actualArrival` | `Date`, `default: null` | Thời gian xe thực tế về bến cuối. |
| `actualKm` | `Number`, `default: 0` | Số km thực tế chạy được (dùng tính dự báo bảo trì & lương/thưởng). |
| `createdAt`, `updatedAt` | `Date` (`timestamps: true`) | Thời điểm tạo và cập nhật. |

---

#### 19. `leaverequests` (Model `LeaveRequest` — `backend/models/LeaveRequest.js`)
- **Vai trò:** Quản lý đơn xin nghỉ phép của nhân viên (gửi lên quản lý duyệt; khi duyệt sẽ đánh dấu chuyến cần người thay nếu nhân viên có lịch chạy).

| Trường | Kiểu & Ràng buộc | Ý nghĩa & Chức năng sử dụng |
| :--- | :--- | :--- |
| `_id` | `ObjectId` | Định danh đơn xin nghỉ. |
| `userId` | `ObjectId`, `ref: 'User'`, `required`, `index` | Nhân viên nộp đơn. |
| `type` | `String`, `enum`: `leave`, `maintenance`, `incident`, `default: 'leave'` | Loại đề xuất/đơn từ. |
| `typeName` | `String`, `default: 'Đơn xin nghỉ phép'` | Tên hiển thị loại đơn. |
| `details` | `String` | Thông tin chi tiết bổ sung (nếu có). |
| `startDate`, `endDate` | `Date` | Ngày bắt đầu và ngày kết thúc xin nghỉ. |
| `reason` | `String` | Lý do xin nghỉ phép. |
| `status` | `String`, `enum`: `pending`, `approved`, `rejected`, `default: 'pending'` | Trạng thái duyệt đơn. |
| `createdAt`, `updatedAt` | `Date` (`timestamps: true`) | Thời điểm tạo và cập nhật đơn. |

---

#### 20. `payrolls` (Model `Payroll` — `backend/models/Payroll.js`)
- **Vai trò:** Bảng quyết toán lương hàng tháng của nhân sự (chuẩn 3NF: tên/SĐT lấy qua `employeeId`, tiền hoàn ứng sự cố tính từ `incidents`).
- **Unique Compound Index:** `{ employeeId: 1, month: 1, year: 1 }` (mỗi nhân viên chỉ có 1 bảng lương duy nhất cho 1 tháng/năm).

| Trường | Kiểu & Ràng buộc | Ý nghĩa & Chức năng sử dụng |
| :--- | :--- | :--- |
| `_id` | `ObjectId` | Định danh phiếu lương. |
| `employeeId` | `ObjectId`, `ref: 'User'`, `required` | Nhân viên được trả lương. |
| `month` | `Number`, `required`, `min: 1`, `max: 12` | Tháng tính lương. |
| `year` | `Number`, `required` | Năm tính lương. |
| `baseSalary` | `Number`, `required`, `min: 0` | Lương cơ bản theo công/chức danh. |
| `allowance` | `Number`, `required`, `min: 0` | Các khoản phụ cấp (xăng xe, ăn trưa, trách nhiệm...). |
| `insuranceDeduction` | `Number`, `required`, `min: 0` | Khoản khấu trừ BHXH / BHYT. |
| `netSalary` | `Number`, `required`, `min: 0` | Thực lĩnh cuối cùng nhân viên nhận. |
| `status` | `String`, `enum`: `paid`, `pending`, `default: 'paid'` | Trạng thái chi trả lương. |
| `paymentDate` | `Date`, `default: Date.now` | Ngày chi trả lương. |
| `createdAt`, `updatedAt` | `Date` (`timestamps: true`) | Thời điểm tạo và cập nhật bảng lương. |

---

### NHÓM 5: KỸ THUẬT XE, SỰ CỐ & BIÊN BẢN CHUYẾN ĐI (4 collections)

#### 21. `maintenances` (Model `Maintenance` — `backend/models/Maintenance.js`)
- **Vai trò:** Lưu toàn bộ lịch sử bảo dưỡng định kỳ, sửa chữa sự cố (kể cả quy trình xin Giám đốc duyệt sửa chữa lớn) và nhật ký trạng thái xe (`inactive`/`ready`).
- **Lưu ý tên collection:** Model đặt tường minh collection là **`maintenances`**.

| Trường | Kiểu & Ràng buộc | Ý nghĩa & Chức năng sử dụng |
| :--- | :--- | :--- |
| `_id` | `ObjectId` | Định danh phiếu kỹ thuật/bảo trì. |
| `busId` | `ObjectId`, `ref: 'Bus'`, `required` | Xe được bảo dưỡng/sửa chữa. |
| `type` | `String`, `enum`: `maintenance`, `repairing`, `inactive`, `ready`, `default: 'maintenance'` | Loại phiếu: bảo dưỡng định kỳ, sửa chữa hỏng hóc, ngưng hoạt động, hoặc xuất xưởng sẵn sàng chạy. |
| `description` | `String`, `required` | Nội dung hạng mục bảo dưỡng/sửa chữa. |
| `garage` | `String`, `default: '-'` | Tên gara / xưởng thực hiện. |
| `cost` | `Number`, `default: 0`, `min: 0` | Chi phí nghiệm thu thực tế khi hoàn tất (cộng vào chi phí đội xe). |
| `estimatedCost` | `Number`, `default: 0` | Chi phí dự toán ban đầu khi lập đề xuất sửa chữa. |
| `isMajor` | `Boolean`, `default: false` | Đánh dấu sửa chữa lớn cần Ban Giám Đốc phê duyệt ngân sách. |
| `approvalStatus` | `String`, `enum`: `pending_approval`, `approved`, `rejected`, `default: 'approved'` | Trạng thái phê duyệt phiếu sửa chữa. |
| `proposedBy` | `ObjectId`, `ref: 'User'` | Quản lý đội xe lập phiếu đề xuất. |
| `approvedBy` | `ObjectId`, `ref: 'User'` | Giám đốc phê duyệt. |
| `approvedAt` | `Date` | Thời điểm duyệt. |
| `approvalNote` | `String`, `default: ''` | Ghi chú của người duyệt. |
| `rejectionReason` | `String`, `default: ''` | Lý do từ chối nếu không duyệt. |
| `startDate`, `endDate` | `Date`, `default: Date.now` | Ngày đưa xe vào xưởng và ngày xuất xưởng. |
| `createdAt`, `updatedAt` | `Date` (`timestamps: true`) | Thời điểm tạo và cập nhật phiếu. |

---

#### 22. `counterincidents` (Model `CounterIncident` — `backend/models/CounterIncident.js`)
- **Vai trò:** Quản lý riêng các sự cố phát sinh **tại quầy/phòng vé** (mất mạng, hỏng máy in vé, lệch két tiền...), chuẩn 3NF (lấy văn phòng, chi nhánh từ `reportedBy` qua `User` + `TicketAgentProfile`).

| Trường | Kiểu & Ràng buộc | Ý nghĩa & Chức năng sử dụng |
| :--- | :--- | :--- |
| `_id` | `ObjectId` | Định danh sự cố phòng vé. |
| `incidentCode` | `String`, `unique`, `required` | Mã sự cố quầy (VD: `CI-001`). |
| `title` | `String`, `required` | Tiêu đề tóm tắt sự cố. |
| `category` | `String`, `enum`: `equipment`, `network`, `fund`, `service`, `other`, `default: 'equipment'` | Nhóm sự cố: thiết bị, mạng, quỹ tiền, dịch vụ, khác. |
| `severity` | `String`, `enum`: `urgent`, `high`, `medium`, `low`, `default: 'medium'` | Mức độ nghiêm trọng. |
| `reportedBy` | `ObjectId`, `ref: 'User'`, `required` | Nhân viên quầy vé gửi báo cáo. |
| `details` | `String`, `required` | Mô tả chi tiết tình huống sự cố. |
| `initialAction` | `String`, `default: ''` | Biện pháp xử lý tạm thời tại chỗ. |
| `status` | `String`, `enum`: `open`, `processing`, `resolved`, `closed`, `default: 'open'` | Tiến độ xử lý sự cố. |
| `resolutionNotes` | `String`, `default: ''` | Kết quả khắc phục cuối cùng. |
| `resolvedBy` | `ObjectId`, `ref: 'User'` | Quản lý xử lý/đóng sự cố. |
| `resolvedAt` | `Date` | Thời điểm xử lý xong. |
| `createdAt`, `updatedAt` | `Date` (`timestamps: true`) | Thời điểm tạo và cập nhật. |

---

#### 23. `incidents` (Model `TripIncident` — `backend/models/TripIncident.js`, cầu nối `Incident.js`)
- **Vai trò:** Quản lý sự cố kỹ thuật / giao thông **trên đường chạy của chuyến xe** do tài xế/phụ xe báo cáo, bao gồm cả luồng **cứu hộ xe** lẫn luồng **duyệt hoàn ứng tiền sửa dọc đường**.
- **Lưu ý tên collection:** Model `TripIncident` ánh xạ tường minh vào collection **`incidents`**.

| Trường | Kiểu & Ràng buộc | Ý nghĩa & Chức năng sử dụng |
| :--- | :--- | :--- |
| `_id` | `ObjectId` | Định danh sự cố chuyến xe. |
| `incidentCode` | `String`, `unique`, `required` | Mã sự cố chuyến (VD: `INC-123`). |
| `title` | `String`, `required` | Tiêu đề tóm tắt sự cố. |
| `category` | `String`, `enum`: `vehicle`, `traffic`, `tire`, `engine`, `other`, `default: 'vehicle'` | Phân loại hỏng hóc: thân xe, giao thông, lốp, động cơ, khác. |
| `severity` | `String`, `enum`: `urgent`, `high`, `medium`, `low`, `default: 'medium'` | Mức độ khẩn cấp. |
| `tripId` | `ObjectId`, `ref: 'Trip'`, `required` | Chuyến xe đang gặp sự cố. |
| `scenario` | `String`, `enum`: `self_resolved`, `need_assistance`, `default: 'self_resolved'` | Kịch bản xử lý: tổ lái tự khắc phục/sửa chữa hay cần điều xe cứu viện. |
| `reportedBy` | `ObjectId`, `ref: 'User'`, `required` | Tài xế/phụ xe báo cáo. |
| `location` | `String`, `default: 'Trên tuyến đường'` | Vị trí xảy ra sự cố. |
| `details` | `String`, `required` | Mô tả chi tiết sự cố. |
| `initialAction` | `String`, `default: ''` | Xử lý ban đầu tại hiện trường. |
| `images` | `[String]` | Ảnh chụp hiện trường / hóa đơn sửa xe đính kèm. |
| `reimbursementAmount` | `Number`, `default: 0` | Số tiền tổ lái tự ứng trả để sửa xe dọc đường cần hoàn lại. |
| `reimbursementStatus` | `String`, `enum`: `none`, `pending`, `approved`, `rejected`, `paid`, `default: 'none'` | Trạng thái duyệt & chi trả hoàn ứng chi phí. |
| `reimbursementApprovedBy` | `ObjectId`, `ref: 'User'` | Quản lý duyệt hoàn ứng. |
| `reimbursementApprovedAt` | `Date` | Thời điểm duyệt hoàn ứng. |
| `reimbursementNote` | `String`, `default: ''` | Ghi chú hoàn ứng. |
| `assistanceStatus` | `String`, `enum`: `none`, `pending`, `contacted`, `dispatched`, `resolved`, `default: 'none'` | Tiến độ điều phối cứu viện (chờ → đã liên hệ → đã cử xe cứu hộ → hoàn tất). |
| `assistanceNotes` | `String`, `default: ''` | Ghi chú điều phối cứu viện. |
| `status` | `String`, `enum`: `open`, `processing`, `resolved`, `closed`, `default: 'open'` | Trạng thái xử lý chung của sự cố. |
| `resolutionNotes` | `String`, `default: ''` | Biên bản kết luận xử lý sự cố. |
| `resolvedBy` | `ObjectId`, `ref: 'User'` | Người xác nhận giải quyết xong. |
| `resolvedAt` | `Date` | Thời điểm hoàn tất. |
| `estimatedCost` | `Number`, `default: 0` | Chi phí ước tính khắc phục sự cố. |
| `createdAt`, `updatedAt` | `Date` (`timestamps: true`) | Thời điểm tạo và cập nhật. |

---

#### 24. `tripreports` (Model `TripReport` — `backend/models/TripReport.js`)
- **Vai trò:** Biên bản chốt chuyến đi của phụ xe/tài xế sau khi hoàn thành hành trình (chụp snapshot thông tin chuyến & hành khách thực tế lên xe, kèm chữ ký số xác thực gửi quản lý duyệt).
- **Indexes:** `tripId`, `attendantId`, `approvalStatus`, `submittedAt`, `routeInfo.departureTime`.

| Trường | Kiểu & Ràng buộc | Ý nghĩa & Chức năng sử dụng |
| :--- | :--- | :--- |
| `_id` | `ObjectId` | Định danh biên bản chuyến đi. |
| `reportCode` | `String`, `required`, `unique` | Mã biên bản chuyến duy nhất. |
| `tripId` | `ObjectId`, `ref: 'Trip'`, `required` | Chuyến xe được tổng kết. |
| `routeInfo` | `Object` (Snapshot chuyến) | Lưu `startPoint`, `endPoint`, `routeName`, `departureTime`, `arrivalTime`, `plateNumber`, `busType`, `driverName`, `driverPhone`, `assistantName`, `assistantPhone` tại lúc nộp báo cáo. |
| `attendantId` | `ObjectId`, `ref: 'User'` | Phụ xe nộp biên bản. |
| `submissionType` | `String`, `enum`: `manual`, `auto_midnight`, `default: 'manual'` | Nộp thủ công sau chuyến hay hệ thống tự động chốt lúc nửa đêm. |
| `submittedAt` | `Date`, `default: Date.now` | Thời điểm nộp biên bản. |
| `notes` | `String`, `default: ''` | Ghi chú tình hình chuyến đi. |
| `stats` | `Object` | Tổng hợp nhanh: `totalSeats`, `totalBooked`, `totalBoarded` (đã lên xe), `totalNoShow` (bỏ chuyến), `occupancyRate` (% lấp đầy). |
| `passengers` | `[Object]` | Danh sách hành khách snapshot: `bookingId` (`ref: 'Booking'`), `seats[]`, `customerName`, `customerPhone`, `customerCCCD`, `pickup`, `dropoff`, `boarded`, `boardedAt`, `pricePerSeat`, `totalAmount`. |
| `approvalStatus` | `String`, `enum`: `pending`, `approved`, `rejected`, `default: 'pending'` | Trạng thái Quản lý điều hành duyệt biên bản. |
| `approvedBy` | `ObjectId`, `ref: 'User'` | Người duyệt biên bản. |
| `approvedAt` | `Date` | Thời điểm duyệt. |
| `approvalNotes` | `String`, `default: ''` | Ghi chú của người duyệt. |
| `digitalSignature` | `Object` | Chữ ký số điện tử chống sửa đổi: `isSigned`, `signerName`, `signerRole`, `signerPhone`, `signedAt`, `signatureHash`, `certificateCode`. |
| `createdAt`, `updatedAt` | `Date` (`timestamps: true`) | Thời điểm tạo và cập nhật biên bản. |

---

### NHÓM 6: BÁO CÁO QUẢN TRỊ, CHỈ TIÊU, AI CHAT & THÔNG BÁO (7 collections)

#### 25. `operationaltargets` (Model `OperationalTarget` — `backend/models/OperationalTarget.js`)
- **Vai trò:** Bảng lưu **chỉ tiêu kinh doanh & ngân sách vận hành hàng tháng** do Tổng Giám Đốc thiết lập (đối chiếu với doanh thu thực tế trên Dashboard/Báo cáo).
- **Unique Compound Index:** `{ month: 1, year: 1 }`.

| Trường | Kiểu & Ràng buộc | Ý nghĩa & Chức năng sử dụng |
| :--- | :--- | :--- |
| `_id` | `ObjectId` | Định danh kế hoạch chỉ tiêu. |
| `month` | `Number`, `required`, `min: 1`, `max: 12` | Tháng áp dụng chỉ tiêu. |
| `year` | `Number`, `required` | Năm áp dụng chỉ tiêu. |
| `revenueTarget` | `Number`, `required`, `default: 200000000` | Mục tiêu tổng doanh thu tháng (mặc định 200 triệu VNĐ). |
| `occupancyTarget` | `Number`, `required`, `default: 20` | Mục tiêu tỷ lệ lấp đầy ghế (%). |
| `fuelBudget` | `Number`, `default: 30000000` | Dự toán ngân sách nhiên liệu tháng. |
| `maintenanceBudget` | `Number`, `default: 15000000` | Dự toán ngân sách bảo trì xe tháng. |
| `otherBudget` | `Number`, `default: 5000000` | Dự toán chi phí vận hành khác. |
| `counterTarget` | `Number`, `default: 140000000` | Chỉ tiêu doanh thu bán vé tại quầy. |
| `onlineTarget` | `Number`, `default: 60000000` | Chỉ tiêu doanh thu đặt vé online PayOS. |
| `branchTargets` | `[Object]` | Chia chỉ tiêu từng chi nhánh (`branchId`: `sg`/`dl`/`ct`, `target`: số tiền). |
| `notes` | `String`, `default: 'Chỉ tiêu vận hành định hướng kinh doanh tháng.'` | Ghi chú định hướng kinh doanh. |
| `createdBy` | `ObjectId`, `ref: 'User'` | Lãnh đạo lập chỉ tiêu. |
| `createdAt`, `updatedAt` | `Date` (`timestamps: true`) | Thời điểm tạo và cập nhật. |

---

#### 26. `monthlyticketreports` (Model `MonthlyTicketReport` — `backend/models/MonthlyTicketReport.js`)
- **Vai trò:** Tờ trình báo cáo doanh thu tháng của **Nhân viên bán vé** gửi lên **Quản lý phòng vé** duyệt (số liệu doanh thu thực tế tự tính trực tiếp từ `bookings`/`shiftsessions` để đảm bảo 3NF).
- **Indexes:** `reportCode`, `userId`, `status`, `{ userId: 1, month: 1, year: 1 }`.

| Trường | Kiểu & Ràng buộc | Ý nghĩa & Chức năng sử dụng |
| :--- | :--- | :--- |
| `_id` | `ObjectId` | Định danh báo cáo. |
| `reportCode` | `String`, `required`, `unique`, `trim`, `index` | Mã tờ trình báo cáo tháng. |
| `userId` | `ObjectId`, `ref: 'User'`, `required`, `index` | Nhân viên bán vé lập báo cáo. |
| `month`, `year` | `Number`, `required` | Kỳ tháng/năm của báo cáo. |
| `agentNotes` | `String`, `default: ''` | Giải trình/ghi chú của nhân viên bán vé. |
| `status` | `String`, `enum`: `pending`, `approved`, `rejected`, `default: 'pending'`, `index` | Trạng thái Quản lý phòng vé duyệt. |
| `managerId` | `ObjectId`, `ref: 'User'`, `default: null` | Quản lý phòng vé duyệt báo cáo. |
| `managerNotes` | `String`, `default: ''` | Nhận xét của Quản lý phòng vé. |
| `submittedAt` | `Date`, `default: Date.now` | Thời điểm gửi báo cáo. |
| `reviewedAt` | `Date`, `default: null` | Thời điểm duyệt. |
| `digitalSignature` | `Object` | Chữ ký số xác thực: `isSigned`, `signerName`, `signedAt`, `certCode`, `hash`. |
| `createdAt`, `updatedAt` | `Date` (`timestamps: true`) | Thời điểm tạo và cập nhật. |

---

#### 27. `monthlyarearevenuereports` (Model `MonthlyAreaRevenueReport` — `backend/models/MonthlyAreaRevenueReport.js`)
- **Vai trò:** Tờ trình tổng hợp doanh thu tháng theo **khu vực/chi nhánh** do **Quản lý bán vé** trình lên **Ban Giám Đốc** phê duyệt (chi nhánh suy ra từ `ticketManagerId` → `User` / `EmployeeProfile`).
- **Indexes:** `reportCode`, `ticketManagerId`, `status`, `{ ticketManagerId: 1, month: 1, year: 1 }`.

| Trường | Kiểu & Ràng buộc | Ý nghĩa & Chức năng sử dụng |
| :--- | :--- | :--- |
| `_id` | `ObjectId` | Định danh báo cáo khu vực. |
| `reportCode` | `String`, `required`, `unique`, `trim`, `index` | Mã tờ trình báo cáo khu vực. |
| `ticketManagerId` | `ObjectId`, `ref: 'User'`, `required`, `index` | Quản lý phòng vé khu vực nộp báo cáo. |
| `month`, `year` | `Number`, `required` | Kỳ báo cáo tháng/năm. |
| `ticketManagerNotes` | `String`, `default: ''` | Giải trình doanh thu của Quản lý phòng vé. |
| `status` | `String`, `enum`: `pending`, `approved`, `rejected`, `default: 'pending'`, `index` | Trạng thái Ban Giám Đốc duyệt. |
| `directorId` | `ObjectId`, `ref: 'User'`, `default: null` | Giám đốc phê duyệt. |
| `directorNotes` | `String`, `default: ''` | Ý kiến chỉ đạo của Giám đốc. |
| `submittedAt` | `Date`, `default: Date.now` | Ngày trình báo cáo. |
| `reviewedAt` | `Date`, `default: null` | Ngày Giám đốc ký duyệt. |
| `digitalSignature` | `Object` | Chữ ký số chống sửa dữ liệu kế toán: `isSigned`, `signedAt`, `certCode`, `hash`. |
| `createdAt`, `updatedAt` | `Date` (`timestamps: true`) | Thời điểm tạo và cập nhật. |

---

#### 28. `monthlyfleetexpensereports` (Model `MonthlyFleetExpenseReport` — `backend/models/MonthlyFleetExpenseReport.js`)
- **Vai trò:** Báo cáo chi phí bảo trì đội xe hàng tháng của **Quản lý đội xe** trình **Ban Giám Đốc** duyệt, chuẩn 3NF (chỉ giữ danh sách `_id` các phiếu `Maintenance`).
- **Indexes:** `reportCode`, `fleetManagerId`, `branchId`, `status`, `{ month: 1, year: 1, branchId: 1 }`.

| Trường | Kiểu & Ràng buộc | Ý nghĩa & Chức năng sử dụng |
| :--- | :--- | :--- |
| `_id` | `ObjectId` | Định danh báo cáo chi phí đội xe. |
| `reportCode` | `String`, `required`, `unique`, `trim`, `index` | Mã báo cáo chi phí xe. |
| `fleetManagerId` | `ObjectId`, `ref: 'User'`, `required`, `index` | Quản lý đội xe lập báo cáo. |
| `branchId` | `String`, `default: 'sg'`, `index` | Mã chi nhánh báo cáo (`sg`/`dl`/`ct`). |
| `month`, `year` | `Number`, `required` | Tháng/năm kỳ báo cáo. |
| `maintenanceRecords` | `[ObjectId]`, `ref: 'Maintenance'` | Danh sách ID các phiếu bảo trì/sửa chữa nghiệm thu trong kỳ (chi phí được tổng hợp động từ các phiếu này). |
| `fleetManagerNotes` | `String`, `default: ''` | Giải trình của Quản lý đội xe. |
| `status` | `String`, `enum`: `pending`, `approved`, `rejected`, `default: 'pending'`, `index` | Trạng thái duyệt của Giám đốc. |
| `directorId` | `ObjectId`, `ref: 'User'`, `default: null` | Giám đốc phê duyệt. |
| `directorNotes` | `String`, `default: ''` | Nhận xét của Ban Giám Đốc. |
| `submittedAt` | `Date`, `default: Date.now` | Ngày gửi báo cáo. |
| `reviewedAt` | `Date`, `default: null` | Ngày duyệt. |
| `digitalSignature` | `Object` | Chữ ký số chứng thực: `isSigned`, `signerName`, `signedAt`, `certificateSerial`, `signatureHash`. |
| `createdAt`, `updatedAt` | `Date` (`timestamps: true`) | Thời điểm tạo và cập nhật. |

---

#### 29. `chatlogs` (Model `ChatLog` — `backend/models/ChatLog.js`)
- **Vai trò:** Lưu lịch sử hội thoại giữa người dùng/nhân viên với **Trợ lý ảo Gemini AI**.

| Trường | Kiểu & Ràng buộc | Ý nghĩa & Chức năng sử dụng |
| :--- | :--- | :--- |
| `_id` | `ObjectId` | Định danh phiên chat. |
| `sessionId` | `String`, `required`, `index` | Mã phiên trò chuyện để khôi phục ngữ cảnh liên tục. |
| `userId` | `ObjectId`, `ref: 'User'`, `default: null` | ID người dùng nếu đã đăng nhập (`null` với khách vãng lai). |
| `userName` | `String`, `default: 'Khách vãng lai'` | Tên người chat để hiển thị trong lịch sử. |
| `messages` | `[Object]` (Mảng nhúng `messageSchema`) | Chuỗi tin nhắn hỏi–đáp trong phiên: |
| `messages[].sender` | `String`, `enum`: `user`, `assistant`, `required` | Người gửi là người dùng hay trợ lý AI. |
| `messages[].text` | `String`, `required` | Nội dung tin nhắn. |
| `messages[].timestamp` | `Date`, `default: Date.now` | Thời điểm gửi từng câu thoại. |
| `createdAt`, `updatedAt` | `Date` (`timestamps: true`) | Thời điểm tạo và cập nhật phiên chat. |

---

#### 30. `notifications` (Model `Notification` — `backend/models/Notification.js`)
- **Vai trò:** Lưu thông báo nội bộ gửi tới nhân sự vận hành theo nhóm vai trò.

| Trường | Kiểu & Ràng buộc | Ý nghĩa & Chức năng sử dụng |
| :--- | :--- | :--- |
| `_id` | `ObjectId` | Định danh thông báo. |
| `title` | `String`, `required` | Tiêu đề thông báo. |
| `content` | `String`, `required` | Nội dung chi tiết thông báo. |
| `recipientRole` | `String`, `enum`: `all`, `driver`, `attendant`, `ticket_agent`, `default: 'all'`, `index` | Nhóm người nhận (toàn bộ nhân viên, tài xế, phụ xe hoặc nhân viên quầy vé). |
| `createdAt`, `updatedAt` | `Date` (`timestamps: true`) | Thời điểm phát hành và chỉnh sửa thông báo. |

---

#### 31. `shipments` (Model `Shipment` — `backend/models/Shipment.js`) *(Mô-đun mở rộng / chưa đưa vào phạm vi chính)*
- **Vai trò:** Định nghĩa schema ký gửi hàng hóa liên tỉnh (hiện không dùng ở giao diện chính của đồ án vì tập trung vận tải hành khách; giữ ở mức thiết kế mở rộng).

| Trường | Kiểu & Ràng buộc | Ý nghĩa & Chức năng sử dụng |
| :--- | :--- | :--- |
| `_id` | `ObjectId` | Định danh vận đơn. |
| `shipmentId` | `String`, `required`, `unique` | Mã vận đơn hàng hóa. |
| `senderName`, `senderPhone`, `senderEmail` | `String` | Thông tin người gửi hàng (`Name`, `Phone` bắt buộc). |
| `receiverName`, `receiverPhone` | `String`, `required` | Thông tin người nhận hàng. |
| `fromCity`, `toCity` | `String`, `required` | Thành phố gửi và nhận hàng. |
| `weight` | `Number`, `required` | Khối lượng kiện hàng. |
| `content` | `String` | Mô tả loại hàng hóa bên trong. |
| `fee` | `Number`, `required` | Cước phí vận chuyển. |
| `status` | `String`, `enum`: `Collected`, `In Transit`, `Arrived`, `Delivered`, `Cancelled`, `default: 'Collected'` | Trạng thái hành trình kiện hàng. |
| `paymentStatus` | `String`, `enum`: `pending`, `paid`, `default: 'pending'` | Trạng thái thanh toán cước. |
| `paymentType` | `String`, `enum`: `immediate`, `later`, `default: 'immediate'` | Trả trước hay thu hộ/trả sau. |
| `orderCode` | `Number`, `unique` | Mã thanh toán PayOS cho vận đơn. |
| `history` | `[Object]` | Nhật ký di chuyển (`status`, `time`, `detail`). |
| `createdAt`, `updatedAt` | `Date` (`timestamps: true`) | Thời điểm tạo và cập nhật vận đơn. |

---

## PHẦN 4: LƯU Ý NẾU HỘI ĐỒNG MỞ TRỰC TIẾP MONGODB ATLAS

Khi mở giao diện web MongoDB Atlas (`bus_management`), ngoài các bảng trên có thể còn thấy vài collection lịch sử từ các giai đoạn phát triển trước (như `maintenancerecords`, `customerbankaccounts`, `operationalreports`, `users_backup_*`):
- **Giải thích chuẩn với hội đồng:** Đây là các collection cũ từ giai đoạn thiết kế ban đầu trước khi nhóm thực hiện **chuẩn hóa 3NF**:
  - Thông tin ngân hàng hoàn tiền của khách đã gộp thành `bankInfo` trong ngữ cảnh giao dịch `bookings` để giữ lịch sử giao dịch bất biến theo từng vé hủy.
  - Nghiệm thu bảo trì được hợp nhất về một luồng thống nhất trong **`maintenances`**.
  - Các báo cáo tổng hợp được truy vấn và kết xuất trực tiếp từ **`bookings`**, **`trips`**, **`shiftsessions`**, **`maintenances`** để số liệu luôn đồng bộ thời gian thực, không bị lệch giữa dữ liệu gốc và bảng tổng hợp.

---

## PHẦN 5: GỢI Ý TRẢ LỜI NHANH CÁC CÂU HỎI PHẢN BIỆN VỀ CSDL

1. **Tại sao chọn MongoDB (NoSQL) cho hệ thống quản lý nhà xe?**
   - Hệ thống có nhiều dữ liệu cấu trúc linh hoạt/lồng nhau như: `seatLayout` (sơ đồ ghế khác nhau giữa Limousine 9 chỗ, 22 phòng, 40 giường nằm), `stops[]` (số lượng trạm dừng mỗi tuyến khác nhau), `liveGps` & `journeyLogs[]`, `passengers[]` trong biên bản chuyến đi, và hội thoại `chatlogs.messages[]`. Dùng MongoDB giúp biểu diễn tự nhiên bằng JSON/Document, giảm độ phức tạp JOIN khi hiển thị lịch trình & sơ đồ ghế, đồng thời vẫn dùng Mongoose Schema + `ref` + `unique index` để kiểm soát ràng buộc dữ liệu.

2. **Tại sao dùng MongoDB mà lại tách `users` ra `employeeprofiles`, `customerprofiles`, `ticketagentprofiles` và tách `attendances` ra `agentattendances`, `crewattendances`?**
   - Vì các nhóm người dùng/ca làm việc có **nhiều thuộc tính đặc thù khác nhau** (ví dụ chỉ nhân viên nội bộ mới có vector Face ID 128 chiều; chỉ khách hàng mới có điểm thưởng & hạng thành viên; chỉ tài xế mới có `tripId`, `busId`, `actualKm`; chỉ nhân viên quầy mới có `initialCash`, `cashHandover`). Nếu gộp hết vào 1 bảng thì tài liệu bị phình to, chứa rất nhiều trường `null` dư thừa. Tách theo mô hình **chuẩn hóa 3NF + kế thừa 1-1** (dùng chung `_id` ở Profile hoặc `unique attendanceId` ở bảng chấm công con) giúp bảng chính gọn nhẹ, truy vấn nhanh và dễ mở rộng thêm vai trò mới.

3. **Làm sao tránh 2 khách đặt trùng cùng 1 ghế trên cùng chuyến (`bookings` & `trips`)?**
   - Hệ thống kết hợp 3 lớp: (1) Khóa ghế tạm thời theo thời gian thực qua SSE (`seat-locks`); (2) Trước khi lưu đơn trong `BookingService.createBooking`, backend truy vấn trực tiếp các đơn `status != 'cancelled'` của `tripId` để kiểm tra giao nhau với `seats` khách chọn, nếu trùng trả lỗi `400`; (3) Đồng bộ mã ghế vào `trips.bookedSeats` để hiển thị tức thì trên sơ đồ ghế.

4. **Làm sao tính doanh thu chính xác, không bị cộng nhầm vé chưa trả tiền hay vé đã hủy?**
   - Chỉ tính các bản ghi trong `bookings` có `status: 'paid'` và lấy theo trường **`totalAmount`** (số tiền thực thu cuối cùng sau khi đã trừ `voucherDiscount` và `discountFromPoints`), đối chiếu kết hợp với ca trực tiền mặt/không tiền mặt trong `shiftsessions`. Nhờ lưu snapshot giá tại thời điểm đặt vé (`pricePerSeat`, `originalAmount`, `totalAmount`) nên kể cả sau này quản lý có đổi giá vé trên `baseprices` hoặc `pricingrules` thì doanh thu các tháng cũ vẫn chính xác tuyệt đối.

5. **Cách lưu trữ Face ID chấm công trong MongoDB như thế nào? Có lộ ảnh hay chậm truy vấn không?**
   - Hệ thống không lưu thô dữ liệu nhận diện nặng vào bảng `users` hay `attendances`, mà trích xuất khuôn mặt thành **vector số 128 chiều** lưu ở `employeeprofiles.faceDescriptors` và đặt **`select: false`** để các API danh sách nhân viên thông thường không tải nhầm mảng số lớn này. Khi check-in, chỉ nạp vector của đúng nhân viên đó để so khoảng cách Euclid (`faceDistance <= 0.38`) và lưu ảnh đối soát (`checkInPhoto`) + tọa độ (`gpsLat`, `gpsLng`) vào `attendances`.

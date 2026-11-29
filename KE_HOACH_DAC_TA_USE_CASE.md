# KẾ HOẠCH & BẢNG THEO DÕI TIẾN ĐỘ THIẾT KẾ HỆ THỐNG (KLTN IUH)
> **Đề tài:** Hệ thống quản lý và điều hành nhà xe thông minh An Bình Lines  
> **Sinh viên thực hiện:** Bảo Duy & Văn Lộc  
> **Cập nhật ngày:** 28/11/2026  

---

## 📊 TỔNG HỢP TIẾN ĐỘ TOÀN DỰ ÁN (23 CHỨC NĂNG)

| Hạng mục | Đã hoàn thành | Chưa hoàn thành | Tỷ lệ hoàn thành |
| :--- | :---: | :---: | :---: |
| **1. Đặc tả Use Case** | 19 / 23 | 4 / 23 | **83%** |
| **2. Biểu đồ hoạt động (Activity Diagram)** | 13 / 23 | 10 / 23 | **57%** |
| **3. Biểu đồ tuần tự (Sequence Diagram)** | 13 / 23 | 10 / 23 | **57%** |
| **4. Kịch bản kiểm thử (Test Case)** | 13 / 23 | 10 / 23 | **57%** |

---

## 👨‍💼 PHẦN 1: VĂN LỘC PHỤ TRÁCH (13 CHỨC NĂNG)
> **Phân hệ phụ trách:** Quản lý xe, Quản lý vận tải, Giám đốc, Phụ xe, Quản trị viên, Quản lý phòng vé, Tài xế.

| STT | Tên chức năng (Use Case) | Actor chính | Đặc tả Use Case | Activity Diagram | Sequence Diagram | Test Case | Ghi chú |
| :---: | :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| **1** | Thêm phương tiện mới | Quản lý xe | ✅ Hoàn thành | ✅ Hoàn thành | ✅ Hoàn thành | ✅ Hoàn thành | Quản lý xe |
| **2** | Xem dự báo bảo trì | Quản lý xe | ✅ Hoàn thành | ✅ Hoàn thành | ✅ Hoàn thành | ✅ Hoàn thành | Dự báo bảo trì AI / Odo |
| **3** | Tình trạng và bảo trì xe | Quản lý xe | ✅ Hoàn thành | ✅ Hoàn thành | ✅ Hoàn thành | ✅ Hoàn thành | Quản lý bảo dưỡng xe |
| **4** | Quản lý tuyến đường | Quản lý vận tải | ✅ Hoàn thành | ✅ Hoàn thành | ✅ Hoàn thành | ✅ Hoàn thành | Thêm tuyến đường mới |
| **5** | Quản lý chuyến xe | Quản lý vận tải | ✅ Hoàn thành | ✅ Hoàn thành | ✅ Hoàn thành | ✅ Hoàn thành | Thêm chuyến xe mới |
| **6** | Quản lý nhân sự chuyến | Quản lý vận tải | ✅ Hoàn thành | ✅ Hoàn thành | ✅ Hoàn thành | ✅ Hoàn thành | Phân công tài xế & phụ xe |
| **7** | Quản lý giá vé | Giám đốc | ✅ Hoàn thành | ✅ Hoàn thành | ✅ Hoàn thành | ✅ Hoàn thành | Thiết lập và điều chỉnh giá |
| **8** | Hoạch định doanh thu | Giám đốc | ✅ Hoàn thành | ✅ Hoàn thành | ✅ Hoàn thành | ✅ Hoàn thành | Chỉ tiêu và kế hoạch tháng |
| **9** | Phê duyệt | Giám đốc | ✅ Hoàn thành | ✅ Hoàn thành | ✅ Hoàn thành | ✅ Hoàn thành | Phê duyệt hồ sơ đề xuất |
| **10** | Soát vé | Phụ xe | ✅ Hoàn thành | ✅ Hoàn thành | ✅ Hoàn thành | ✅ Hoàn thành | Quét mã / đối soát vé |
| **11** | Quản lý tài khoản | Quản trị viên | ✅ Hoàn thành | ✅ Hoàn thành | ✅ Hoàn thành | ✅ Hoàn thành | Phân quyền tài khoản hệ thống |
| **12** | Cập nhật hành trình | Tài xế | ✅ Hoàn thành | ✅ Hoàn thành | ✅ Hoàn thành | ✅ Hoàn thành | Cập nhật mốc trạm di chuyển |
| **13** | Báo cáo doanh thu tháng | Quản lý phòng vé | ✅ Hoàn thành | ✅ Hoàn thành | ✅ Hoàn thành | ✅ Hoàn thành | Tổng hợp và đối soát tháng |

> **Tiến độ của Văn Lộc:**
> - Đặc tả Use Case: **13/13 (100% - Hoàn thành)** 🎉
> - Activity Diagram: **13/13 (100% - Hoàn thành)** 🎉
> - Sequence Diagram: **13/13 (100% - Hoàn thành)** 🎉
> - Test Case: **13/13 (100% - Hoàn thành)** 🎉

---

## 🧑‍💻 PHẦN 2: BẢO DUY PHỤ TRÁCH (10 CHỨC NĂNG)
> **Phân hệ phụ trách:** Khách hàng (7 chức năng), Nhân viên bán vé (3 chức năng).

| STT | Tên chức năng (Use Case) | Actor chính | Đặc tả Use Case | Activity Diagram | Sequence Diagram | Test Case | Ghi chú |
| :---: | :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| **14** | Đăng ký | Khách hàng | ✅ Hoàn thành | ⏳ Chưa làm | ⏳ Chưa làm | ⏳ Chưa làm | Đăng ký tài khoản mới |
| **15** | Đăng nhập | Khách hàng | ✅ Hoàn thành | ⏳ Chưa làm | ⏳ Chưa làm | ⏳ Chưa làm | Xác thực người dùng |
| **16** | Đặt vé trực tuyến | Khách hàng | ✅ Hoàn thành | ⏳ Chưa làm | ⏳ Chưa làm | ⏳ Chưa làm | Chọn chuyến, ghế, điểm đón |
| **17** | Thanh toán | Khách hàng | ✅ Hoàn thành | ⏳ Chưa làm | ⏳ Chưa làm | ⏳ Chưa làm | Cổng thanh toán trực tuyến |
| **18** | Hủy vé trực tuyến | Khách hàng | ✅ Hoàn thành | ⏳ Chưa làm | ⏳ Chưa làm | ⏳ Chưa làm | Hủy vé theo chính sách |
| **19** | Tư vấn AI | Khách hàng | ✅ Hoàn thành | ⏳ Chưa làm | ⏳ Chưa làm | ⏳ Chưa làm | Chatbot hỗ trợ thông tin |
| **20** | Quản lý tài khoản | Khách hàng | ⏳ Chưa làm | ⏳ Chưa làm | ⏳ Chưa làm | ⏳ Chưa làm | Thông tin cá nhân & lịch sử |
| **21** | Đặt vé tại quầy | Nhân viên bán vé | ⏳ Chưa làm | ⏳ Chưa làm | ⏳ Chưa làm | ⏳ Chưa làm | Bán vé trực tiếp tại quầy |
| **22** | Báo cáo sự cố phòng vé | Nhân viên bán vé | ⏳ Chưa làm | ⏳ Chưa làm | ⏳ Chưa làm | ⏳ Chưa làm | Ghi nhận sự cố phát sinh |
| **23** | Chấm công ca trực | Nhân viên bán vé | ⏳ Chưa làm | ⏳ Chưa làm | ⏳ Chưa làm | ⏳ Chưa làm | Điểm danh và chốt ca trực |

> **Tiến độ của Bảo Duy:**
> - Đặc tả Use Case: **6/10 (60%)**
> - Activity Diagram: **0/10 (0%)**
> - Sequence Diagram: **0/10 (0%)**
> - Test Case: **0/10 (0%)**

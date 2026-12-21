/**
 * SeatLockService - Singleton Quản lý Khóa Giữ Chỗ Ghế Real-time
 * Thời gian giữ ghế mặc định 5 phút và có thể thay đổi động bởi Admin qua SystemSetting.
 * Hỗ trợ Server-Sent Events (SSE) phát tán tức thì trạng thái tới tất cả client.
 */

const DEFAULT_LOCK_MINUTES = 5;
const MIN_LOCK_MINUTES = 1;
const MAX_LOCK_MINUTES = 60;

class SeatLockService {
  constructor() {
    // Map<tripId, Map<seat, { lockedBy, lockedAt, expiresAt }>>
    this.locks = new Map();
    // Map<tripId, Set<expressResponse>>
    this.subscribers = new Map();
    // Thời gian giữ ghế (phút), đọc từ RAM để đạt tốc độ 0ms và đồng bộ từ DB
    this.lockDurationMinutes = DEFAULT_LOCK_MINUTES;

    // Dọn dẹp các ghế hết hạn giữ chỗ mỗi giây
    setInterval(() => this.cleanupExpired(), 1000);
  }

  getLockDurationMinutes() {
    return this.lockDurationMinutes;
  }

  getLockDurationSeconds() {
    return this.lockDurationMinutes * 60;
  }

  getLockDurationMs() {
    return this.lockDurationMinutes * 60 * 1000;
  }

  /**
   * Nạp cấu hình thời gian giữ ghế từ MongoDB khi server khởi động
   */
  async loadConfigFromDb() {
    try {
      const SystemSetting = require('../models/SystemSetting');
      const setting = await SystemSetting.findOne({ key: 'seatLockDurationMinutes' }).lean();
      if (setting && Number.isFinite(Number(setting.value))) {
        const parsed = Math.round(Number(setting.value));
        if (parsed >= MIN_LOCK_MINUTES && parsed <= MAX_LOCK_MINUTES) {
          this.lockDurationMinutes = parsed;
          console.log(`[SeatLockService] Đã nạp thời gian giữ ghế từ CSDL: ${parsed} phút.`);
          return parsed;
        }
      }
      return this.lockDurationMinutes;
    } catch (err) {
      console.warn('[SeatLockService] Không thể nạp cấu hình giữ ghế từ DB, dùng mặc định:', err.message);
      return this.lockDurationMinutes;
    }
  }

  /**
   * Cập nhật biến thời gian giữ ghế trên RAM và phát tín hiệu SSE tới các client đang mở
   */
  setLockDurationMinutes(minutes) {
    const parsed = Number(minutes);
    if (!Number.isInteger(parsed) || parsed < MIN_LOCK_MINUTES || parsed > MAX_LOCK_MINUTES) {
      throw new Error(`Thời gian giữ ghế phải là số nguyên từ ${MIN_LOCK_MINUTES} đến ${MAX_LOCK_MINUTES} phút.`);
    }

    this.lockDurationMinutes = parsed;

    for (const tripKey of this.subscribers.keys()) {
      this.broadcast(tripKey, 'LOCK_CONFIG_UPDATED', {
        lockDurationMinutes: this.lockDurationMinutes,
        lockDurationSeconds: this.getLockDurationSeconds()
      });
    }

    return this.lockDurationMinutes;
  }

  // Đăng ký client SSE theo dõi chuyến đi
  subscribe(tripId, res) {
    const tripKey = String(tripId);
    if (!this.subscribers.has(tripKey)) {
      this.subscribers.set(tripKey, new Set());
    }
    this.subscribers.get(tripKey).add(res);

    // Gửi ngay danh sách các ghế đang bị khóa hiện tại kèm cấu hình thời gian giữ ghế
    const activeLocks = this.getLockedSeats(tripKey);
    this.sendEventTo(res, 'INITIAL_LOCKS', {
      tripId: tripKey,
      lockedSeats: activeLocks,
      lockDurationMinutes: this.lockDurationMinutes,
      lockDurationSeconds: this.getLockDurationSeconds()
    });

    // Khi client ngắt kết nối
    res.on('close', () => {
      const subs = this.subscribers.get(tripKey);
      if (subs) {
        subs.delete(res);
        if (subs.size === 0) this.subscribers.delete(tripKey);
      }
    });
  }

  // Phát sự kiện tới tất cả client đang mở sơ đồ chuyến xe
  broadcast(tripId, event, data) {
    const tripKey = String(tripId);
    const subs = this.subscribers.get(tripKey);
    if (!subs || subs.size === 0) return;

    const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const client of subs) {
      try {
        client.write(payload);
      } catch (err) {
        // Bỏ qua lỗi kết nối đã đóng
      }
    }
  }

  sendEventTo(res, event, data) {
    try {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    } catch (err) {
      // Bỏ qua
    }
  }

  // Lấy danh sách ghế đang bị khóa (còn hiệu lực) của chuyến
  getLockedSeats(tripId) {
    const tripKey = String(tripId);
    const tripLocks = this.locks.get(tripKey);
    if (!tripLocks) return [];

    const now = Date.now();
    const result = [];
    for (const [seat, lock] of tripLocks.entries()) {
      if (lock.expiresAt > now) {
        result.push({
          seat,
          lockedBy: lock.lockedBy,
          expiresAt: lock.expiresAt,
          remainingSeconds: Math.max(0, Math.round((lock.expiresAt - now) / 1000))
        });
      }
    }
    return result;
  }

  // Khóa giữ chỗ ghế trong 5 phút (300 giây)
  lockSeat(tripId, seat, lockedBy) {
    const tripKey = String(tripId);
    if (!tripKey || !seat || !lockedBy) {
      throw new Error('Thiếu thông tin khóa ghế.');
    }

    const now = Date.now();
    if (!this.locks.has(tripKey)) {
      this.locks.set(tripKey, new Map());
    }
    const tripLocks = this.locks.get(tripKey);
    const existing = tripLocks.get(seat);

    // Nếu ghế đã bị người khác khóa và chưa hết hạn
    if (existing && existing.expiresAt > now && existing.lockedBy !== lockedBy) {
      const remainingSeconds = Math.max(0, Math.round((existing.expiresAt - now) / 1000));
      return {
        success: false,
        message: `Ghế ${seat} đang được người khác giữ chỗ (còn ${remainingSeconds} giây).`,
        locked: true,
        remainingSeconds,
        lockDurationMinutes: this.lockDurationMinutes
      };
    }

    const lockDurationMs = this.getLockDurationMs();
    const lockDurationSeconds = this.getLockDurationSeconds();
    const expiresAt = now + lockDurationMs;

    tripLocks.set(seat, {
      lockedBy,
      lockedAt: now,
      expiresAt
    });

    // Phát broadcast thông báo khóa ghế real-time
    this.broadcast(tripKey, 'LOCK_SEAT', {
      tripId: tripKey,
      seat,
      lockedBy,
      expiresAt,
      remainingSeconds: lockDurationSeconds,
      lockDurationMinutes: this.lockDurationMinutes
    });

    return {
      success: true,
      seat,
      lockedBy,
      expiresAt,
      remainingSeconds: lockDurationSeconds,
      lockDurationMinutes: this.lockDurationMinutes
    };
  }

  // Mở khóa ghế
  unlockSeat(tripId, seat, lockedBy = null) {
    const tripKey = String(tripId);
    const tripLocks = this.locks.get(tripKey);
    if (!tripLocks || !tripLocks.has(seat)) {
      return { success: true, message: 'Ghế không bị khóa.' };
    }

    const existing = tripLocks.get(seat);
    // Nếu có chỉ định lockedBy thì chỉ người khóa mới được mở khóa
    if (lockedBy && existing.lockedBy !== lockedBy) {
      return { success: false, message: 'Không thể mở khóa ghế do người khác đang giữ.' };
    }

    tripLocks.delete(seat);
    if (tripLocks.size === 0) {
      this.locks.delete(tripKey);
    }

    // Phát broadcast mở khóa ghế
    this.broadcast(tripKey, 'UNLOCK_SEAT', {
      tripId: tripKey,
      seat
    });

    return { success: true, seat };
  }

  // Mở khóa nhiều ghế cùng lúc (sau khi đặt vé hoặc hủy chọn)
  unlockSeats(tripId, seats, lockedBy = null) {
    if (!Array.isArray(seats)) return;
    seats.forEach(s => this.unlockSeat(tripId, s, lockedBy));
  }

  // Dọn dẹp định kỳ các ghế đã hết hạn 5 phút
  cleanupExpired() {
    const now = Date.now();
    for (const [tripKey, tripLocks] of this.locks.entries()) {
      for (const [seat, lock] of tripLocks.entries()) {
        if (lock.expiresAt <= now) {
          tripLocks.delete(seat);
          this.broadcast(tripKey, 'UNLOCK_SEAT', {
            tripId: tripKey,
            seat,
            reason: 'EXPIRED'
          });
        }
      }
      if (tripLocks.size === 0) {
        this.locks.delete(tripKey);
      }
    }
  }
}

module.exports = new SeatLockService();


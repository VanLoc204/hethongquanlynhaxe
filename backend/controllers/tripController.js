const tripService = require('../services/tripService');
const Trip = require('../models/Trip');
const Notification = require('../models/Notification');
const Attendance = require('../models/Attendance');
const Route = require('../models/Route');
const RouteDemandLog = require('../models/RouteDemandLog');
const geminiService = require('../services/geminiService');
const redisGpsService = require('../services/redisGpsService');
const geocodingService = require('../services/geocodingService');

const parseTripDate = (val) => {
  if (!val) return val;
  if (val instanceof Date) return val;
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (trimmed.endsWith('Z') || /[+-]\d{2}:?\d{2}$/.test(trimmed)) {
      return new Date(trimmed);
    }
    return new Date(trimmed.replace(' ', 'T') + '+07:00');
  }
  return new Date(val);
};

// @desc    Search trips by origin, destination and date (flexible: by date, from, or to)
// @route   GET /api/trips/search
// @access  Public
exports.searchTrips = async (req, res) => {
  try {
    const { from, to, date, passengers } = req.query;

    const cleanFrom = (from || '').trim();
    const cleanTo = (to || '').trim();

    // Nếu người dùng chọn cả Điểm đi và Điểm đến thì 2 điểm không được trùng nhau
    if (cleanFrom && cleanTo && cleanFrom.toLowerCase() === cleanTo.toLowerCase()) {
      return res.status(400).json({
        success: false,
        message: 'Điểm đến không được trùng với điểm xuất phát.'
      });
    }

    const targetDate = date ? date.trim() : new Date().toISOString().split('T')[0];

    // 1. Thực hiện tìm kiếm trực tiếp lần đầu
    let trips = await tripService.searchTrips({
      from: cleanFrom,
      to: cleanTo,
      date: targetDate
    });

    let aiSemanticInfo = null;
    let networkMatch = null;

    // 2. TẦNG 2: ĐỐI SOÁT NGỮ NGHĨA VÀ ĐỘ PHỦ TUYẾN BẰNG GEMINI AI (100% ZERO-HARDCODE)
    // Kích hoạt khi tìm kiếm CSDL trực tiếp không có kết quả nhưng khách có nhập điểm đi hoặc điểm đến:
    if ((!trips || trips.length === 0) && (cleanFrom || cleanTo)) {
      try {
        // Lấy danh mục tuyến xe và trạm đón/trả động từ CSDL
        const allRoutes = await Route.find({}).select('name startPoint endPoint pickupPoints dropoffPoints').lean();
        const dynamicNetwork = (allRoutes || []).map(r => ({
          routeName: r.name || `${r.startPoint} ➔ ${r.endPoint}`,
          startPoint: r.startPoint,
          endPoint: r.endPoint,
          stops: [
            ...(r.pickupPoints || []).map(p => p.name || p.location),
            ...(r.dropoffPoints || []).map(p => p.name || p.location)
          ].filter(Boolean),
          addresses: [
            ...(r.pickupPoints || []).map(p => p.address),
            ...(r.dropoffPoints || []).map(p => p.address)
          ].filter(Boolean)
        }));

        // Gửi sang Gemini AI đối soát ngữ nghĩa địa lý với mạng lưới nhà xe
        networkMatch = await geminiService.matchSearchWithNetwork(cleanFrom, cleanTo, dynamicNetwork);

        if (networkMatch && networkMatch.isCovered) {
          const effectiveFrom = networkMatch.suggestedFrom || cleanFrom;
          const effectiveTo = networkMatch.suggestedTo || cleanTo;

          if (effectiveFrom !== cleanFrom || effectiveTo !== cleanTo) {
            const aiTrips = await tripService.searchTrips({
              from: effectiveFrom,
              to: effectiveTo,
              date: targetDate
            });

            if (aiTrips && aiTrips.length > 0) {
              trips = aiTrips;
              aiSemanticInfo = {
                originalQuery: `${cleanFrom ? cleanFrom + ' ➔ ' : ''}${cleanTo}`,
                matchedRoute: networkMatch.regionCluster || `${effectiveFrom} ➔ ${effectiveTo}`,
                province: networkMatch.toProvince || effectiveTo,
                city: effectiveTo,
                canonicalLocation: effectiveTo,
                explanation: networkMatch.explanation || `Hệ thống đã nhận diện ${cleanTo || cleanFrom} và tự động hiển thị các chuyến xe phù hợp.`
              };
            }
          }
        }
      } catch (aiSearchErr) {
        console.warn('[AI Semantic Search] Lỗi đối soát ngữ nghĩa Gemini:', aiSearchErr.message);
      }
    }

    // 3. Ghi nhận nhu cầu tìm kiếm của người dùng bất đồng bộ (Non-blocking demand logging)
    if (cleanFrom || cleanTo) {
      setImmediate(async () => {
        try {
          const hasResults = Array.isArray(trips) && trips.length > 0;

          // Phân loại hình thức tìm kiếm
          let demandType = 'full_route';
          if (cleanFrom && !cleanTo) demandType = 'origin_only';
          else if (!cleanFrom && cleanTo) demandType = 'destination_only';

          // Chuẩn hóa Tỉnh/Thành và Vùng địa lý do Gemini AI phân giải
          const fromNorm = networkMatch?.fromCanonical || (cleanFrom ? cleanFrom.trim() : 'Toàn quốc (Bất kỳ)');
          const toNorm = networkMatch?.toCanonical || (cleanTo ? cleanTo.trim() : 'Toàn quốc (Bất kỳ)');
          const fromProv = networkMatch?.fromProvince || '';
          const toProv = networkMatch?.toProvince || '';
          const cluster = networkMatch?.regionCluster || `${fromNorm} ➔ ${toNorm}`;
          const isCovered = Boolean(networkMatch?.isCovered || hasResults);

          const userAgent = req.headers['user-agent'] || '';
          const isMobile = /mobile|iphone|android|ipad/i.test(userAgent);

          await RouteDemandLog.create({
            fromRaw: cleanFrom || 'Toàn quốc',
            toRaw: cleanTo || 'Toàn quốc',
            fromNormalized: fromNorm,
            toNormalized: toNorm,
            fromProvince: fromProv,
            toProvince: toProv,
            regionCluster: cluster,
            demandType,
            searchDate: targetDate,
            passengers: Number(passengers || req.query.passengers) || 1,
            tripResultsCount: Array.isArray(trips) ? trips.length : 0,
            hasResults,
            isRouteExistingInSystem: isCovered,
            deviceType: isMobile ? 'mobile' : 'desktop'
          });
        } catch (logErr) {
          console.warn('[Demand Log] Warning recording route demand:', logErr.message);
        }
      });
    }

    res.status(200).json({
      success: true,
      count: trips.length,
      trips,
      aiSemanticInfo
    });
  } catch (error) {
    console.error('Lỗi tìm kiếm chuyến đi:', error);
    res.status(400).json({
      success: false,
      message: error.message || 'Lỗi hệ thống khi tìm kiếm chuyến đi.'
    });
  }
};

// @desc    Phân tích ngữ nghĩa địa danh / POI sang Tỉnh Thành và Trạm xe gần nhất (AI Semantic Resolver)
// @route   GET /api/trips/resolve-location, POST /api/trips/resolve-location
// @access  Public
exports.resolveSemanticLocation = async (req, res) => {
  try {
    const query = (req.query.query || req.body.query || '').trim();
    if (!query || query.length < 2) {
      return res.status(400).json({
        success: false,
        message: 'Vui lòng nhập tên địa danh hoặc địa điểm (tối thiểu 2 ký tự).'
      });
    }

    let availableLocations = [];
    try {
      const data = await tripService.getSearchLocations();
      availableLocations = [
        ...(data.origins || []).map(o => o.name),
        ...(data.destinations || []).map(d => d.name)
      ];
    } catch (locErr) {
      availableLocations = ['Hồ Chí Minh', 'Đà Lạt', 'Bảo Lộc', 'Cần Thơ', 'Nha Trang', 'Đà Nẵng', 'Vũng Tàu'];
    }

    const result = await geminiService.resolveSemanticLocation(query, availableLocations);

    return res.status(200).json({
      success: true,
      data: result
    });
  } catch (error) {
    console.error('Lỗi phân tích địa danh AI:', error);
    return res.status(500).json({
      success: false,
      message: error.message || 'Lỗi hệ thống khi phân tích địa danh AI.'
    });
  }
};

// @desc    Định vị địa chỉ / địa danh chuẩn xác qua Backend Geocoding Gateway (Không lỗi CORS)
// @route   GET /api/trips/geocode
// @access  Public
exports.geocodeLocation = async (req, res) => {
  try {
    const query = (req.query.query || req.body.query || '').trim();
    if (!query) {
      return res.status(400).json({ success: false, message: 'Thiếu từ khóa tìm kiếm.' });
    }

    const result = await geocodingService.geocodeQuery(query);
    if (!result) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy tọa độ địa điểm này.' });
    }

    return res.status(200).json({
      success: true,
      data: result
    });
  } catch (error) {
    console.error('Lỗi Geocode Gateway:', error.message);
    return res.status(500).json({ success: false, message: 'Lỗi máy chủ khi định vị địa điểm.' });
  }
};

// @desc    Lấy danh sách gợi ý địa điểm tự động (Autocomplete) an toàn không lỗi CORS
// @route   GET /api/trips/location-suggestions
// @access  Public
exports.getLocationSuggestions = async (req, res) => {
  try {
    const query = (req.query.query || '').trim();
    const limit = parseInt(req.query.limit, 10) || 6;
    if (!query || query.length < 2) {
      return res.status(200).json({ success: true, data: [] });
    }

    const suggestions = await geocodingService.getSuggestions(query, limit);
    return res.status(200).json({
      success: true,
      data: suggestions
    });
  } catch (error) {
    console.error('Lỗi gợi ý địa điểm Gateway:', error.message);
    return res.status(200).json({ success: true, data: [] });
  }
};

// @desc    Get upcoming trips that have not departed yet (departureTime > now)
// @route   GET /api/trips/upcoming
// @access  Public
exports.getUpcomingTrips = async (req, res) => {
  try {
    const { from, to, limit = 5 } = req.query;
    const now = new Date();

    let routeFilter = {};
    if (from || to) {
      const Route = require('../models/Route');
      const conditions = [];
      if (from) conditions.push({ startPoint: new RegExp(from.trim(), 'i') });
      if (to) conditions.push({ endPoint: new RegExp(to.trim(), 'i') });
      const matchedRoutes = await Route.find({ $and: conditions }).select('_id');
      routeFilter = { routeId: { $in: matchedRoutes.map(r => r._id) } };
    }

    const Trip = require('../models/Trip');
    const trips = await Trip.find({
      ...routeFilter,
      departureTime: { $gt: now }
    })
      .populate('routeId')
      .populate('busId')
      .sort({ departureTime: 1 })
      .limit(Number(limit))
      .lean();

    res.status(200).json({
      success: true,
      count: trips.length,
      trips
    });
  } catch (error) {
    console.error('Lỗi lấy chuyến sắp đi:', error);
    res.status(500).json({
      success: false,
      message: error.message || 'Lỗi lấy danh sách chuyến xe sắp đi.'
    });
  }
};

// @desc    Get all routes (public view for home search dropdown)
// @route   GET /api/trips/routes
// @access  Public
exports.getPublicRoutes = async (req, res) => {
  try {
    const data = await tripService.getSearchLocations();
    res.status(200).json({
      success: true,
      routes: data.routes,
      origins: data.origins,
      destinations: data.destinations
    });
  } catch (error) {
    console.error('Lỗi lấy danh sách tuyến đường công khai:', error);
    res.status(500).json({
      success: false,
      message: error.message || 'Lỗi hệ thống khi lấy danh sách tuyến đường.'
    });
  }
};


// @desc    Get detailed trip by ID (with seat map info)
// @route   GET /api/trips/:id
// @access  Public
exports.getTripById = async (req, res) => {
  try {
    const { id } = req.params;
    const { trip, reviews } = await tripService.getTripById(id);

    // Ưu tiên đọc GPS trực tiếp từ RAM Redis (Độ trễ 0.1ms)
    const redisGps = await redisGpsService.getLiveGps(id);
    if (redisGps && trip) {
      if (typeof trip.toObject === 'function') {
        const tripObj = trip.toObject();
        tripObj.liveGps = redisGps;
        return res.status(200).json({ success: true, trip: tripObj, reviews });
      } else {
        trip.liveGps = redisGps;
      }
    }

    res.status(200).json({
      success: true,
      trip,
      reviews
    });
  } catch (error) {
    console.error('Lỗi lấy thông tin chi tiết chuyến đi:', error);
    res.status(error.statusCode || 500).json({
      success: false,
      message: error.message || 'Lỗi hệ thống khi lấy chi tiết chuyến đi.'
    });
  }
};


// @desc    Webhook handler for PayOS payments (booking & shipments)
// @route   POST /api/trips/payment/webhook
// @access  Public
exports.payosWebhook = async (req, res) => {
  try {
    const { code, data, description } = req.body;
    console.log('[PayOS Webhook Received]:', JSON.stringify(req.body, null, 2));

    const result = await tripService.payosWebhook({ code, data, description });

    if (result) {
      const typeMsg = result.type === 'booking'
        ? 'Thanh toán thành công qua PayOS Webhook'
        : 'Thanh toán cước phí vận đơn thành công qua PayOS Webhook';

      return res.status(200).json({
        success: true,
        message: typeMsg
      });
    }

    res.status(200).json({
      success: true,
      message: 'Nhận dữ liệu webhook thành công'
    });
  } catch (error) {
    console.error('[PayOS Webhook Error]:', error);
    res.status(500).json({
      success: false,
      message: 'Lỗi xử lý webhook'
    });
  }
};


// @desc    Create a new shipment
// @route   POST /api/trips/shipment/create
// @access  Public
exports.createShipment = async (req, res) => {
  try {
    const {
      senderName,
      senderPhone,
      senderEmail,
      receiverName,
      receiverPhone,
      fromCity,
      toCity,
      weight,
      content,
      fee,
      paymentType
    } = req.body;

    if (!senderName || !senderPhone || !receiverName || !receiverPhone || !fromCity || !toCity || !weight || !fee) {
      return res.status(400).json({
        success: false,
        message: 'Vui lòng cung cấp đầy đủ thông tin gửi hàng.'
      });
    }

    const shipment = await tripService.createShipment({
      senderName,
      senderPhone,
      senderEmail,
      receiverName,
      receiverPhone,
      fromCity,
      toCity,
      weight,
      content,
      fee,
      paymentType
    });

    res.status(201).json({
      success: true,
      message: 'Tạo đơn gửi hàng thành công.',
      shipment
    });
  } catch (error) {
    console.error('Lỗi tạo đơn gửi hàng:', error);
    res.status(400).json({
      success: false,
      message: error.message || 'Lỗi hệ thống khi tạo đơn gửi hàng.'
    });
  }
};

// @desc    Update shipment payment status
// @route   PATCH /api/trips/shipment/:id
// @access  Public
exports.updateShipmentPayment = async (req, res) => {
  try {
    const { id } = req.params;
    const { paymentType } = req.body;

    const shipment = await tripService.updateShipmentPayment(id, { paymentType });

    res.status(200).json({
      success: true,
      message: 'Cập nhật hình thức thanh toán vận đơn thành công.',
      shipment
    });
  } catch (error) {
    console.error('Lỗi cập nhật vận đơn:', error);
    res.status(error.statusCode || 400).json({
      success: false,
      message: error.message || 'Lỗi hệ thống khi cập nhật vận đơn.'
    });
  }
};

// @desc    Track shipment by shipmentId
// @route   GET /api/trips/shipment/track/:id
// @access  Public
exports.trackShipment = async (req, res) => {
  try {
    const { id } = req.params;
    const shipment = await tripService.trackShipment(id);

    res.status(200).json({
      success: true,
      shipment
    });
  } catch (error) {
    console.error('Lỗi tra cứu vận đơn:', error);
    res.status(error.statusCode || 400).json({
      success: false,
      message: error.message || 'Lỗi hệ thống khi tra cứu vận đơn.'
    });
  }
};

// @desc    Get all buses
// @route   GET /api/trips/fleet/buses
// @access  Private (Fleet Manager)
exports.getBuses = async (req, res) => {
  try {
    const buses = await tripService.getBuses();
    res.status(200).json({
      success: true,
      count: buses.length,
      buses
    });
  } catch (error) {
    console.error('Lỗi lấy danh sách xe:', error);
    res.status(500).json({
      success: false,
      message: error.message || 'Lỗi hệ thống khi lấy danh sách xe.'
    });
  }
};

// @desc    Create a new bus
// @route   POST /api/trips/fleet/buses
// @access  Private (Fleet Manager)
exports.createBus = async (req, res) => {
  try {
    const { plateNumber, type, totalSeats, amenities, images, seatLayout } = req.body;

    if (!plateNumber || !type || !totalSeats) {
      return res.status(400).json({
        success: false,
        message: 'Vui lòng cung cấp biển số xe, loại xe và tổng số ghế.'
      });
    }

    const bus = await tripService.createBus({ plateNumber, type, totalSeats, amenities, images, seatLayout });

    res.status(201).json({
      success: true,
      message: 'Thêm phương tiện mới thành công.',
      bus
    });
  } catch (error) {
    console.error('Lỗi tạo phương tiện:', error);
    res.status(400).json({
      success: false,
      message: error.message || 'Lỗi hệ thống khi tạo phương tiện.'
    });
  }
};

// @desc    Update a bus
// @route   PUT /api/trips/fleet/buses/:id
// @access  Private (Fleet Manager)
exports.updateBus = async (req, res) => {
  try {
    const { id } = req.params;
    const { plateNumber, type, totalSeats, amenities, images, status, seatLayout, activeStatus, maintenanceInfo } = req.body;

    const bus = await tripService.updateBus(id, {
      plateNumber,
      type,
      totalSeats,
      amenities,
      images,
      status,
      seatLayout,
      activeStatus,
      maintenanceInfo,
      proposedBy: req.user?.id
    });

    res.status(200).json({
      success: true,
      message: 'Cập nhật thông tin phương tiện thành công.',
      bus
    });
  } catch (error) {
    console.error('Lỗi cập nhật phương tiện:', error);
    res.status(error.statusCode || 400).json({
      success: false,
      message: error.message || 'Lỗi hệ thống khi cập nhật phương tiện.'
    });
  }
};

// @desc    Delete a bus
// @route   DELETE /api/trips/fleet/buses/:id
// @access  Private (Fleet Manager)
exports.deleteBus = async (req, res) => {
  try {
    const { id } = req.params;
    await tripService.deleteBus(id);

    res.status(200).json({
      success: true,
      message: 'Xóa phương tiện thành công.'
    });
  } catch (error) {
    console.error('Lỗi xóa phương tiện:', error);
    res.status(error.statusCode || 400).json({
      success: false,
      message: error.message || 'Lỗi hệ thống khi xóa phương tiện.'
    });
  }
};

// @desc    Get all routes
// @route   GET /api/trips/ops/routes
// @access  Private (Ops Manager)
exports.getRoutes = async (req, res) => {
  try {
    const routes = await tripService.getRoutes();
    res.status(200).json({
      success: true,
      count: routes.length,
      routes
    });
  } catch (error) {
    console.error('Lỗi lấy danh sách tuyến đường:', error);
    res.status(500).json({
      success: false,
      message: error.message || 'Lỗi hệ thống khi lấy danh sách tuyến đường.'
    });
  }
};

// @desc    Create a new route
// @route   POST /api/trips/ops/routes
// @access  Private (Ops Manager)
exports.createRoute = async (req, res) => {
  try {
    const { startPoint, endPoint, distance, duration, stops } = req.body;
    if (!startPoint || !endPoint || !distance || !duration) {
      return res.status(400).json({
        success: false,
        message: 'Vui lòng cung cấp đầy đủ thông tin tuyến đường.'
      });
    }

    const cleanStart = startPoint.trim();
    const cleanEnd = endPoint.trim();

    if (cleanStart.toLowerCase() === cleanEnd.toLowerCase()) {
      return res.status(400).json({
        success: false,
        message: 'Điểm đến không được trùng với điểm xuất phát.'
      });
    }

    // Kiểm tra tuyến đường trùng lặp
    const duplicate = await Route.findOne({
      startPoint: { $regex: new RegExp(`^${cleanStart}$`, 'i') },
      endPoint: { $regex: new RegExp(`^${cleanEnd}$`, 'i') }
    });
    if (duplicate) {
      return res.status(400).json({
        success: false,
        message: `Tuyến đường ${cleanStart} - ${cleanEnd} đã tồn tại trong hệ thống.`
      });
    }

    // Kiểm tra khoảng cách
    const distMatch = (distance || '').match(/(\d+([.,]\d+)?)/);
    const distNum = distMatch ? parseFloat(distMatch[1].replace(',', '.')) : NaN;
    if (isNaN(distNum) || distNum <= 0) {
      return res.status(400).json({
        success: false,
        message: 'Khoảng cách tuyến đường phải là số dương lớn hơn 0.'
      });
    }

    // Kiểm tra thời lượng tuyến đường tối thiểu 15 phút
    const cleanDur = String(duration || '').trim();
    let durMinutes = 0;
    const hMatch = cleanDur.match(/(\d+(\.\d+)?)\s*(giờ|h|tiếng)/i);
    const mMatch = cleanDur.match(/(\d+)\s*(phút|p|m)/i);
    if (hMatch) durMinutes += parseFloat(hMatch[1]) * 60;
    if (mMatch) durMinutes += parseInt(mMatch[1], 10);
    if (!hMatch && !mMatch) {
      const numOnly = cleanDur.match(/(\d+)/);
      if (numOnly) durMinutes = parseInt(numOnly[1], 10);
    }
    if (durMinutes > 0 && durMinutes < 15) {
      return res.status(400).json({
        success: false,
        message: 'Thời gian hành trình dự kiến của tuyến đường phải lớn hơn 15 phút.'
      });
    }

    // Kiểm tra trạm đón/trả
    if (Array.isArray(stops) && stops.length > 0) {
      if (stops.length < 2) {
        return res.status(400).json({
          success: false,
          message: 'Tuyến đường cần tối thiểu 2 trạm (Điểm đón đầu và Điểm trả cuối).'
        });
      }
      const names = new Set();
      for (let i = 0; i < stops.length; i++) {
        const sName = (stops[i].name || '').trim();
        if (!sName) {
          return res.status(400).json({
            success: false,
            message: `Trạm thứ ${i + 1} chưa có tên trạm.`
          });
        }
        if (names.has(sName.toLowerCase())) {
          return res.status(400).json({
            success: false,
            message: `Tên trạm "${sName}" bị trùng lặp trong cùng một tuyến đường.`
          });
        }
        names.add(sName.toLowerCase());
      }
    }

    const status = req.user.role === 'ops_manager' ? 'pending' : 'approved';
    const route = await tripService.createRoute({ startPoint: cleanStart, endPoint: cleanEnd, distance: distance.trim(), duration: duration.trim(), status, stops });

    res.status(201).json({
      success: true,
      message: status === 'pending'
        ? 'Tạo tuyến đường thành công, vui lòng chờ Quản lý nhà xe duyệt.'
        : 'Tạo tuyến đường thành công.',
      route
    });
  } catch (error) {
    console.error('Lỗi tạo tuyến đường:', error);
    res.status(400).json({
      success: false,
      message: error.message || 'Lỗi hệ thống khi tạo tuyến đường.'
    });
  }
};

// @desc    Update a route
// @route   PUT /api/trips/ops/routes/:id
// @access  Private (Ops Manager)
exports.updateRoute = async (req, res) => {
  try {
    const { id } = req.params;
    const { startPoint, endPoint, distance, duration, status, stops } = req.body;

    const cleanStart = startPoint ? startPoint.trim() : '';
    const cleanEnd = endPoint ? endPoint.trim() : '';

    if (cleanStart && cleanEnd && cleanStart.toLowerCase() === cleanEnd.toLowerCase()) {
      return res.status(400).json({
        success: false,
        message: 'Điểm đến không được trùng với điểm xuất phát.'
      });
    }

    if (cleanStart && cleanEnd) {
      const duplicate = await Route.findOne({
        _id: { $ne: id },
        startPoint: { $regex: new RegExp(`^${cleanStart}$`, 'i') },
        endPoint: { $regex: new RegExp(`^${cleanEnd}$`, 'i') }
      });
      if (duplicate) {
        return res.status(400).json({
          success: false,
          message: `Tuyến đường ${cleanStart} - ${cleanEnd} đã tồn tại trong hệ thống.`
        });
      }
    }

    if (distance) {
      const distMatch = distance.match(/(\d+([.,]\d+)?)/);
      const distNum = distMatch ? parseFloat(distMatch[1].replace(',', '.')) : NaN;
      if (isNaN(distNum) || distNum <= 0) {
        return res.status(400).json({
          success: false,
          message: 'Khoảng cách tuyến đường phải là số dương lớn hơn 0.'
        });
      }
    }

    if (Array.isArray(stops) && stops.length > 0) {
      if (stops.length < 2) {
        return res.status(400).json({
          success: false,
          message: 'Tuyến đường cần tối thiểu 2 trạm (Điểm đón đầu và Điểm trả cuối).'
        });
      }
      const names = new Set();
      for (let i = 0; i < stops.length; i++) {
        const sName = (stops[i].name || '').trim();
        if (!sName) {
          return res.status(400).json({
            success: false,
            message: `Trạm thứ ${i + 1} chưa có tên trạm.`
          });
        }
        if (names.has(sName.toLowerCase())) {
          return res.status(400).json({
            success: false,
            message: `Tên trạm "${sName}" bị trùng lặp trong cùng một tuyến đường.`
          });
        }
        names.add(sName.toLowerCase());
      }
    }

    const route = await tripService.updateRoute(id, { startPoint: cleanStart || undefined, endPoint: cleanEnd || undefined, distance: distance ? distance.trim() : undefined, duration: duration ? duration.trim() : undefined, status, stops });

    res.status(200).json({
      success: true,
      message: status
        ? `Đã cập nhật trạng thái phê duyệt tuyến đường thành: ${status}`
        : 'Cập nhật tuyến đường thành công.',
      route
    });
  } catch (error) {
    console.error('Lỗi cập nhật tuyến đường:', error);
    res.status(error.statusCode || 400).json({
      success: false,
      message: error.message || 'Lỗi hệ thống khi cập nhật tuyến đường.'
    });
  }
};

// @desc    Delete a route
// @route   DELETE /api/trips/ops/routes/:id
// @access  Private (Ops Manager)
exports.deleteRoute = async (req, res) => {
  try {
    const { id } = req.params;
    await tripService.deleteRoute(id);

    res.status(200).json({
      success: true,
      message: 'Xóa tuyến đường thành công.'
    });
  } catch (error) {
    console.error('Lỗi xóa tuyến đường:', error);
    res.status(error.statusCode || 400).json({
      success: false,
      message: error.message || 'Lỗi hệ thống khi xóa tuyến đường.'
    });
  }
};

// @desc    Get all trips (ops view)
// @route   GET /api/trips/ops/trips
// @access  Private (Ops Manager)
exports.getTrips = async (req, res) => {
  try {
    const { date, status, routeId } = req.query;
    const trips = await tripService.getTrips({ date, status, routeId });
    res.status(200).json({
      success: true,
      count: trips.length,
      trips
    });
  } catch (error) {
    console.error('Lỗi lấy danh sách chuyến xe:', error);
    res.status(500).json({
      success: false,
      message: error.message || 'Lỗi hệ thống khi lấy danh sách chuyến xe.'
    });
  }
};

// @desc    Create a new trip
// @route   POST /api/trips/ops/trips
// @access  Private (Ops Manager)
exports.createTrip = async (req, res) => {
  try {
    const { routeId, busId, departureTime, arrivalTime, pickupPoints, dropoffPoints, policy, repeatWeekly } = req.body;

    if (!routeId || !busId || !departureTime || !arrivalTime) {
      return res.status(400).json({
        success: false,
        message: 'Vui lòng cung cấp các trường bắt buộc: Tuyến đường, Xe, Giờ đi và Giờ đến.'
      });
    }

    const parsedDep = parseTripDate(departureTime);
    const parsedArr = parseTripDate(arrivalTime);
    const depTime = parsedDep.getTime();
    const arrTime = parsedArr.getTime();
    if (isNaN(depTime) || isNaN(arrTime)) {
      return res.status(400).json({
        success: false,
        message: 'Thời gian khởi hành hoặc thời gian đến không hợp lệ.'
      });
    }
    if (arrTime - depTime < 15 * 60 * 1000) {
      return res.status(400).json({
        success: false,
        message: 'Thời gian đến dự kiến phải sau thời gian khởi hành ít nhất 15 phút.'
      });
    }

    const trip = await tripService.createTrip({ routeId, busId, departureTime: parsedDep, arrivalTime: parsedArr, pickupPoints, dropoffPoints, policy, repeatWeekly });

    res.status(201).json({
      success: true,
      message: 'Tạo chuyến xe thành công.',
      trip
    });
  } catch (error) {
    console.error('Lỗi tạo chuyến xe:', error);
    res.status(error.statusCode || 400).json({
      success: false,
      message: error.message || 'Lỗi hệ thống khi tạo chuyến xe.'
    });
  }
};

// @desc    Update a trip
// @route   PUT /api/trips/ops/trips/:id
// @access  Private (Ops Manager)
exports.updateTrip = async (req, res) => {
  try {
    const { id } = req.params;
    const { 
      routeId, busId, departureTime, arrivalTime, pickupPoints, dropoffPoints, 
      policy, driver, assistant, repeatWeekly, applyOnlyThisTrip, isReliever 
    } = req.body;

    const currentTrip = await Trip.findById(id);
    if (!currentTrip) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy chuyến xe.'
      });
    }

    const effectiveBusId = busId || currentTrip.busId;
    const tripStart = departureTime ? parseTripDate(departureTime) : currentTrip.departureTime;
    const tripEnd = arrivalTime ? parseTripDate(arrivalTime) : currentTrip.arrivalTime;

    // Kiểm tra xung đột trùng lịch thời gian thực cho TẤT CẢ các trường hợp điều động
    if (driver && driver.phone) {
      const overlapTrip = await Trip.findOne({
        _id: { $ne: id },
        'driver.phone': driver.phone,
        journeyStatus: { $ne: 'cancelled' },
        departureTime: { $lt: tripEnd },
        arrivalTime: { $gt: tripStart }
      }).populate('routeId');

      if (overlapTrip) {
        const rName = overlapTrip.routeId ? `${overlapTrip.routeId.startPoint} - ${overlapTrip.routeId.endPoint}` : 'chuyến khác';
        const tTime = new Date(overlapTrip.departureTime).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
        return res.status(400).json({
          success: false,
          message: `Tài xế ${driver.name || driver.phone} đang bận điều khiển tuyến "${rName}" lúc ${tTime} (bị trùng lịch chạy). Không thể phân công!`
        });
      }
    }

    if (assistant && assistant.phone) {
      const overlapTrip = await Trip.findOne({
        _id: { $ne: id },
        'assistant.phone': assistant.phone,
        journeyStatus: { $ne: 'cancelled' },
        departureTime: { $lt: tripEnd },
        arrivalTime: { $gt: tripStart }
      }).populate('routeId');

      if (overlapTrip) {
        const rName = overlapTrip.routeId ? `${overlapTrip.routeId.startPoint} - ${overlapTrip.routeId.endPoint}` : 'chuyến khác';
        const tTime = new Date(overlapTrip.departureTime).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
        return res.status(400).json({
          success: false,
          message: `Phụ xe ${assistant.name || assistant.phone} đang bận phục vụ tuyến "${rName}" lúc ${tTime} (bị trùng lịch chạy). Không thể phân công!`
        });
      }
    }

    // Trường hợp 1: Điều động chạy thay / Tạm thời chỉ cho chuyến này (không thay thế các ngày tiếp theo)
    if (applyOnlyThisTrip) {
      if (driver) currentTrip.driver = driver;
      if (assistant) currentTrip.assistant = assistant;
      currentTrip.needsReplacement = false;
      currentTrip.isReliever = isReliever !== undefined ? isReliever : true;
      await currentTrip.save();

      return res.status(200).json({
        success: true,
        message: 'Bố trí nhân sự chạy thay cho chuyến này thành công (không ảnh hưởng các chuyến khác).',
        trip: currentTrip
      });
    }

    // Trường hợp 2: Điều động cố định (đồng bộ tất cả các chuyến của xe)
    if (driver && driver.phone) {
      const otherTrip = await Trip.findOne({
        _id: { $ne: id },
        'driver.phone': driver.phone,
        busId: { $ne: effectiveBusId }
      }).populate('busId');

      if (otherTrip) {
        return res.status(400).json({
          success: false,
          message: `Tài xế ${driver.name || 'này'} đã được phân công lái xe khác (${otherTrip.busId?.plateNumber || 'biển số khác'}). Một tài xế chỉ được chạy một chiếc xe duy nhất.`
        });
      }
    }

    if (assistant && assistant.phone) {
      const otherTrip = await Trip.findOne({
        _id: { $ne: id },
        'assistant.phone': assistant.phone,
        busId: { $ne: effectiveBusId }
      }).populate('busId');

      if (otherTrip) {
        return res.status(400).json({
          success: false,
          message: `Phụ xe ${assistant.name || 'này'} đã được phân công theo xe khác (${otherTrip.busId?.plateNumber || 'biển số khác'}). Một phụ xe chỉ được đi theo một chiếc xe duy nhất.`
        });
      }
    }

    const trip = await tripService.updateTrip(id, { routeId, busId: effectiveBusId, departureTime, arrivalTime, pickupPoints, dropoffPoints, policy, driver, assistant, repeatWeekly });

    // Điều động 1 lần cho tất cả: Tự động đồng bộ đội ngũ tài xế + phụ xe sang TOÀN BỘ các chuyến xe của phương tiện này
    if ((driver && driver.phone) || (assistant && assistant.phone)) {
      const bulkUpdate = {};
      if (driver && driver.phone) bulkUpdate.driver = driver;
      if (assistant && assistant.phone) bulkUpdate.assistant = assistant;

      await Trip.updateMany(
        { busId: effectiveBusId },
        { $set: bulkUpdate }
      );
    }

    res.status(200).json({
      success: true,
      message: 'Cập nhật chuyến xe và đồng bộ đội ngũ thành công.',
      trip
    });
  } catch (error) {
    console.error('Lỗi cập nhật chuyến xe:', error);
    res.status(error.statusCode || 400).json({
      success: false,
      message: error.message || 'Lỗi hệ thống khi cập nhật chuyến xe.'
    });
  }
};

// @desc    Delete a trip
// @route   DELETE /api/trips/ops/trips/:id
// @access  Private (Ops Manager)
exports.deleteTrip = async (req, res) => {
  try {
    const { id } = req.params;
    await tripService.deleteTrip(id);

    res.status(200).json({
      success: true,
      message: 'Xóa chuyến xe thành công.'
    });
  } catch (error) {
    console.error('Lỗi xóa chuyến xe:', error);
    res.status(error.statusCode || 400).json({
      success: false,
      message: error.message || 'Lỗi hệ thống khi xóa chuyến xe.'
    });
  }
};

// @desc    Auto schedule trips
// @route   POST /api/trips/ops/trips/auto-schedule
// @access  Private (Ops Manager)
exports.autoScheduleTrips = async (req, res) => {
  try {
    const { startDate, endDate, configs } = req.body;
    if (!startDate || !endDate || !configs || !Array.isArray(configs) || configs.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Vui lòng cung cấp Ngày bắt đầu, Ngày kết thúc và Danh sách cấu hình xếp lịch.'
      });
    }

    const result = await tripService.autoScheduleTrips({ startDate, endDate, configs });
    res.status(201).json({
      success: true,
      message: `Xếp lịch tự động thành công. Đã tạo ${result.createdCount} chuyến xe.`,
      createdCount: result.createdCount
    });
  } catch (error) {
    console.error('Lỗi xếp lịch tự động:', error);
    res.status(error.statusCode || 400).json({
      success: false,
      message: error.message || 'Lỗi hệ thống khi xếp lịch tự động.'
    });
  }
};

// @desc    Release booked seats back (called by booking-service on cancellation)
// @route   PATCH /api/trips/:id/release-seats
// @access  Internal (no auth required - internal service call)
exports.releaseSeats = async (req, res) => {
  try {
    const { id } = req.params;
    const { seats } = req.body;
    if (!seats || !Array.isArray(seats)) {
      return res.status(400).json({ success: false, message: 'seats array is required.' });
    }
    const trip = await tripService.getTripModel(id);
    if (!trip) return res.status(404).json({ success: false, message: 'Trip not found.' });
    // Remove the cancelled seats from bookedSeats
    trip.bookedSeats = (trip.bookedSeats || []).filter(s => !seats.includes(s));
    await trip.save();
    console.log(`[Trip] Released seats ${seats.join(',')} for trip ${id}`);
    res.status(200).json({ success: true, releasedSeats: seats, remaining: trip.bookedSeats });
  } catch (err) {
    console.error('[Trip] releaseSeats error:', err.message);
    res.status(500).json({ success: false, message: err.message });
  }
};

// @desc    Update trip journey status (driver portal)
// @route   PATCH /api/trips/:id/update-journey
// @access  Private (Driver)
exports.updateJourneyStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const { action } = req.body; // 'start', 'update', 'complete'

    const trip = await tripService.getTripModel(id);
    if (!trip) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy chuyến xe.'
      });
    }

    // Combine pickup and dropoff points in order
    const stops = [];
    if (trip.pickupPoints && trip.pickupPoints.length > 0) {
      trip.pickupPoints.forEach(p => stops.push({ ...p.toObject(), type: 'pickup' }));
    }
    if (trip.dropoffPoints && trip.dropoffPoints.length > 0) {
      trip.dropoffPoints.forEach(d => stops.push({ ...d.toObject(), type: 'dropoff' }));
    }

    if (stops.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Chuyến xe này không có điểm dừng nào được định nghĩa.'
      });
    }

    const now = new Date();

    if (action === 'reset') {
      trip.journeyStatus = 'scheduled';
      trip.currentStopIndex = -1;
      trip.journeyLogs = [];
      await trip.save();
      await trip.populate('routeId');
      await trip.populate('busId');
      return res.status(200).json({
        success: true,
        message: 'Đã đặt lại trạng thái hành trình về ban đầu (Chưa khởi hành).',
        trip
      });
    }

    if (action === 'cancel') {
      trip.journeyStatus = 'cancelled';
      if (!trip.journeyLogs) trip.journeyLogs = [];
      const curStop = (trip.currentStopIndex >= 0 && stops[trip.currentStopIndex]) ? stops[trip.currentStopIndex] : (stops[0] || {});
      trip.journeyLogs.push({
        time: now,
        location: curStop?.location || 'Bến xe xuất phát',
        address: curStop?.address || 'Xuất bến',
        desc: req.body.reason || 'Quản lý vận tải xác nhận hủy chuyến do quá giờ dự kiến.'
      });
      await trip.save();
      await trip.populate('routeId');
      await trip.populate('busId');
      return res.status(200).json({
        success: true,
        message: 'Đã hủy chuyến xe thành công.',
        trip
      });
    }

    if (action === 'start') {
      if (!req.body.bypassTime) {
        const startTimeLimit = new Date(trip.departureTime.getTime() - 5 * 60 * 1000);
        if (now < startTimeLimit) {
          const diffMs = startTimeLimit - now;
          const diffMins = Math.ceil(diffMs / (60 * 1000));
          return res.status(400).json({
            success: false,
            message: `Chuyến xe chưa đến giờ khởi hành. Bạn chỉ được phép bắt đầu hành trình trước giờ xuất phát tối đa 5 phút (vui lòng chờ thêm ${diffMins} phút).`
          });
        }
      }

      // Kiểm tra bán kính GPS nếu có yêu cầu ràng buộc (enforceDistance)
      if (req.body.enforceDistance && req.body.userLat && req.body.userLng) {
        const startStop = stops[0];
        if (startStop.lat && startStop.lng) {
          const toRad = (deg) => (deg * Math.PI) / 180;
          const R = 6371e3; // metres
          const dLat = toRad(startStop.lat - req.body.userLat);
          const dLon = toRad(startStop.lng - req.body.userLng);
          const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
                    Math.cos(toRad(req.body.userLat)) * Math.cos(toRad(startStop.lat)) *
                    Math.sin(dLon / 2) * Math.sin(dLon / 2);
          const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
          const dist = Math.round(R * c);

          const maxRadius = req.body.maxRadius || 500;
          if (dist > maxRadius) {
            const formattedDist = dist < 1000 ? `${dist}m` : `${(dist / 1000).toFixed(1)}km`;
            return res.status(400).json({
              success: false,
              message: `Xe hiện cách bến xuất phát ${formattedDist} (vượt quá bán kính cho phép ${maxRadius}m). Vui lòng đến gần bến xe để bắt đầu khởi hành.`
            });
          }
        }
      }

      trip.journeyStatus = 'in_transit';
      trip.currentStopIndex = 0;
      trip.journeyLogs = [{
        time: now,
        location: stops[0].location,
        address: stops[0].address,
        desc: `Xe xuất phát từ ${stops[0].location}.`
      }];
    } else if (action === 'update') {
      if (trip.currentStopIndex < 0) {
        return res.status(400).json({
          success: false,
          message: 'Chuyến xe chưa bắt đầu khởi hành.'
        });
      }
      const nextIndex = trip.currentStopIndex + 1;
      if (nextIndex >= stops.length - 1) {
        return res.status(400).json({
          success: false,
          message: 'Đây là điểm cuối, vui lòng chọn kết thúc hành trình.'
        });
      }

      // Kiểm tra bán kính GPS nếu có yêu cầu ràng buộc (enforceDistance)
      if (req.body.enforceDistance && req.body.userLat && req.body.userLng) {
        const targetStop = stops[nextIndex];
        if (targetStop.lat && targetStop.lng) {
          const toRad = (deg) => (deg * Math.PI) / 180;
          const R = 6371e3; // metres
          const dLat = toRad(targetStop.lat - req.body.userLat);
          const dLon = toRad(targetStop.lng - req.body.userLng);
          const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
                    Math.cos(toRad(req.body.userLat)) * Math.cos(toRad(targetStop.lat)) *
                    Math.sin(dLon / 2) * Math.sin(dLon / 2);
          const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
          const dist = Math.round(R * c);

          const maxRadius = req.body.maxRadius || 500;
          if (dist > maxRadius) {
            const formattedDist = dist < 1000 ? `${dist}m` : `${(dist / 1000).toFixed(1)}km`;
            return res.status(400).json({
              success: false,
              message: `Xe hiện cách trạm ${formattedDist} (vượt quá bán kính cho phép ${maxRadius}m). Vui lòng đến gần trạm để xác nhận.`
            });
          }
        }
      }

      trip.currentStopIndex = nextIndex;
      trip.journeyLogs.push({
        time: now,
        location: stops[nextIndex].location,
        address: stops[nextIndex].address,
        desc: `Xe đã đến ${stops[nextIndex].location}.`
      });
    } else if (action === 'complete') {
      // Kiểm tra bán kính GPS nếu có yêu cầu ràng buộc (enforceDistance)
      if (req.body.enforceDistance && req.body.userLat && req.body.userLng) {
        const endStop = stops[stops.length - 1];
        if (endStop.lat && endStop.lng) {
          const toRad = (deg) => (deg * Math.PI) / 180;
          const R = 6371e3; // metres
          const dLat = toRad(endStop.lat - req.body.userLat);
          const dLon = toRad(endStop.lng - req.body.userLng);
          const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
                    Math.cos(toRad(req.body.userLat)) * Math.cos(toRad(endStop.lat)) *
                    Math.sin(dLon / 2) * Math.sin(dLon / 2);
          const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
          const dist = Math.round(R * c);

          const maxRadius = req.body.maxRadius || 500;
          if (dist > maxRadius) {
            const formattedDist = dist < 1000 ? `${dist}m` : `${(dist / 1000).toFixed(1)}km`;
            return res.status(400).json({
              success: false,
              message: `Xe hiện cách bến đích ${formattedDist} (vượt quá bán kính cho phép ${maxRadius}m). Vui lòng đến gần bến đích để hoàn thành chuyến.`
            });
          }
        }
      }

      trip.journeyStatus = 'completed';
      trip.currentStopIndex = stops.length - 1;
      const endStop = stops[stops.length - 1];
      if (endStop && endStop.lat && endStop.lng) {
        trip.liveGps = {
          lat: endStop.lat,
          lng: endStop.lng,
          speed: 0,
          heading: 0,
          lastUpdated: now,
          isOffRoute: false
        };
      }
      if (!trip.journeyLogs) trip.journeyLogs = [];
      trip.journeyLogs.push({
        time: now,
        location: endStop?.location || 'Bến đích',
        address: endStop?.address || 'Cập bến an toàn',
        desc: req.body.desc || `Xe đã đến bến đích an toàn tại ${endStop?.location || 'bến đích'}.`
      });
    } else {
      return res.status(400).json({
        success: false,
        message: 'Hành động không hợp lệ. Hỗ trợ: start, update, complete, reset'
      });
    }

    await trip.save();
    await trip.populate('routeId');
    await trip.populate('busId');

    res.status(200).json({
      success: true,
      message: 'Cập nhật hành trình thành công.',
      trip
    });
  } catch (error) {
    console.error('Lỗi cập nhật hành trình:', error);
    res.status(500).json({
      success: false,
      message: error.message || 'Lỗi hệ thống khi cập nhật hành trình.'
    });
  }
};

// @desc    Get all maintenance records
// @route   GET /api/trips/fleet/maintenance-records
// @access  Private (Fleet Manager)
exports.getMaintenanceRecords = async (req, res) => {
  try {
    const records = await tripService.getMaintenanceRecords();
    res.status(200).json({
      success: true,
      records
    });
  } catch (error) {
    console.error('Lỗi lấy danh sách lịch sử bảo trì:', error);
    res.status(500).json({
      success: false,
      message: 'Lỗi hệ thống khi lấy danh sách lịch sử bảo trì.'
    });
  }
};

// @desc    Get fleet predictive maintenance analytics and forecast
// @route   GET /api/trips/fleet/forecast
// @access  Private
exports.getFleetForecast = async (req, res) => {
  try {
    const fleetAnalytics = await tripService.getFleetForecast();
    res.status(200).json({
      success: true,
      fleetAnalytics
    });
  } catch (error) {
    console.error('Lỗi tính toán dự báo bảo trì đội xe:', error);
    res.status(500).json({
      success: false,
      message: error.message || 'Lỗi hệ thống khi phân tích dự báo đội xe.'
    });
  }
};

// @desc    Get bus status change audit logs
// @route   GET /api/trips/fleet/status-logs
// @access  Private
exports.getBusStatusLogs = async (req, res) => {
  try {
    const logs = await tripService.getBusStatusLogs();
    res.status(200).json({
      success: true,
      logs
    });
  } catch (error) {
    console.error('Lỗi lấy nhật ký điều chuyển trạng thái xe:', error);
    res.status(500).json({
      success: false,
      message: error.message || 'Lỗi hệ thống khi lấy nhật ký trạng thái xe.'
    });
  }
};

// @desc    Create a bus status change log
// @route   POST /api/trips/fleet/status-logs
// @access  Private (Fleet Manager / Ops Manager / Admin)
exports.createBusStatusLog = async (req, res) => {
  try {
    const { busId, plateNumber, busType, fromStatus, toStatus, details, garage, cost, approvalStatus, time } = req.body;
    if (!plateNumber || !toStatus) {
      return res.status(400).json({
        success: false,
        message: 'Thiếu thông tin biển số hoặc trạng thái đích.'
      });
    }

    const log = await tripService.createBusStatusLog({
      busId,
      plateNumber,
      busType,
      fromStatus,
      toStatus,
      details,
      garage,
      cost: Number(cost) || 0,
      approvalStatus: approvalStatus || 'approved',
      time: time || new Date()
    });

    res.status(201).json({
      success: true,
      message: 'Ghi nhật ký điều chuyển trạng thái xe thành công.',
      log
    });
  } catch (error) {
    console.error('Lỗi tạo nhật ký điều chuyển trạng thái xe:', error);
    res.status(500).json({
      success: false,
      message: error.message || 'Lỗi hệ thống khi ghi nhật ký trạng thái xe.'
    });
  }
};

// @desc    Create a completed maintenance record
// @route   POST /api/trips/fleet/maintenance-records
// @access  Private (Fleet Manager)
exports.createMaintenanceRecord = async (req, res) => {
  try {
    const { busId, plateNumber, type, description, garage, cost, startDate, endDate } = req.body;
    if (!busId || !description || !garage || cost === undefined) {
      return res.status(400).json({
        success: false,
        message: 'Vui lòng cung cấp đầy đủ thông tin bảo trì.'
      });
    }

    const record = await tripService.createMaintenanceRecord({
      busId,
      plateNumber,
      type,
      description,
      garage,
      cost,
      startDate,
      endDate
    });

    res.status(201).json({
      success: true,
      message: 'Hoàn tất bảo trì phương tiện thành công.',
      record
    });
  } catch (error) {
    console.error('Lỗi lưu lịch sử bảo trì:', error);
    res.status(400).json({
      success: false,
      message: error.message || 'Lỗi hệ thống khi lưu lịch sử bảo trì.'
    });
  }
};

// @desc    Lấy danh sách đề xuất bảo trì chi phí lớn chờ Giám đốc duyệt
// @route   GET /api/trips/fleet/maintenance-approvals
// @access  Private (General Manager, Fleet Manager, Admin)
exports.getMaintenanceApprovals = async (req, res) => {
  try {
    const buses = await tripService.getMaintenanceApprovals();
    res.status(200).json({
      success: true,
      count: buses.length,
      buses
    });
  } catch (error) {
    console.error('Lỗi lấy danh sách duyệt bảo trì:', error);
    res.status(500).json({
      success: false,
      message: 'Lỗi máy chủ khi lấy danh sách phê duyệt bảo dưỡng xe.'
    });
  }
};

// @desc    Giám đốc phê duyệt hoặc từ chối chi phí bảo trì lớn
// @route   PATCH /api/trips/fleet/maintenance-approvals/:id
// @access  Private (General Manager, Admin)
exports.reviewMaintenanceApproval = async (req, res) => {
  try {
    const { id } = req.params;
    const { status, approvalNote, rejectionReason } = req.body;

    if (!['approved', 'rejected'].includes(status)) {
      return res.status(400).json({
        success: false,
        message: 'Trạng thái phê duyệt không hợp lệ (chỉ chấp nhận approved hoặc rejected).'
      });
    }

    const bus = await tripService.reviewMaintenanceApproval(id, {
      status,
      approvalNote,
      rejectionReason,
      reviewerId: req.user.id
    });

    res.status(200).json({
      success: true,
      message: status === 'approved' ? 'Phê duyệt chi phí bảo trì thành công!' : 'Đã từ chối đề xuất chi phí bảo trì.',
      bus
    });
  } catch (error) {
    console.error('Lỗi phê duyệt bảo trì xe:', error);
    res.status(error.statusCode || 400).json({
      success: false,
      message: error.message || 'Lỗi hệ thống khi phê duyệt bảo trì phương tiện.'
    });
  }
};

// ==========================================
// OPS REPORTING & PUNCTUALITY CONTROLLERS
// ==========================================

// @desc    Get Operations & Punctuality Report
// @route   GET /api/trips/ops/reports/punctuality
// @access  Private (Ops Manager, General Manager, Admin)
exports.getPunctualityReport = async (req, res) => {
  try {
    const { timeRange, startDate, endDate, routeId, status } = req.query;

    let start = startDate ? new Date(startDate) : null;
    let end = endDate ? new Date(endDate) : null;

    const now = new Date();
    if (!start || !end) {
      if (timeRange === 'today') {
        start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0);
        end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
      } else if (timeRange === 'week') {
        const firstDayOfWeek = new Date(now);
        const day = now.getDay() || 7;
        firstDayOfWeek.setDate(now.getDate() - day + 1);
        firstDayOfWeek.setHours(0, 0, 0, 0);
        start = firstDayOfWeek;
        end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
      } else if (timeRange === 'month') {
        start = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0);
        end = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999);
      } else {
        // default 30 days
        start = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
        end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
      }
    }

    const query = {
      departureTime: { $gte: start, $lte: end }
    };

    if (routeId && routeId !== 'all') {
      query.routeId = routeId;
    }

    if (status && status !== 'all') {
      if (['on_time', 'delayed', 'cancelled', 'scheduled'].includes(status)) {
        query.punctualityStatus = status;
      } else if (['in_transit', 'completed'].includes(status)) {
        query.journeyStatus = status;
      }
    }

    const trips = await Trip.find(query)
      .populate('routeId')
      .populate('busId')
      .sort({ departureTime: -1 })
      .lean();

    const totalPlannedTrips = trips.length;
    let operatedTrips = 0;
    let completedTrips = 0;
    let inTransitTrips = 0;
    let cancelledTrips = 0;
    let scheduledTrips = 0;
    let onTimeTrips = 0;
    let delayedTrips = 0;
    let totalDelayMinutes = 0;
    let totalBookedSeats = 0;

    const delayReasonMap = {};

    trips.forEach(t => {
      const bookedCount = t.bookedSeats ? t.bookedSeats.length : 0;
      totalBookedSeats += bookedCount;

      if (t.journeyStatus === 'cancelled' || t.punctualityStatus === 'cancelled') {
        cancelledTrips++;
      } else if (t.journeyStatus === 'in_transit') {
        inTransitTrips++;
        operatedTrips++;
      } else if (t.journeyStatus === 'completed') {
        completedTrips++;
        operatedTrips++;
      } else {
        scheduledTrips++;
      }

      const isDelayed = t.punctualityStatus === 'delayed' || (t.delayDepartureMinutes && t.delayDepartureMinutes > 10) || (t.delayArrivalMinutes && t.delayArrivalMinutes > 15);
      const isOnTime = t.punctualityStatus === 'on_time' || (!isDelayed && (t.journeyStatus === 'completed' || t.journeyStatus === 'in_transit'));

      if (isDelayed) {
        delayedTrips++;
        const maxDelay = Math.max(t.delayDepartureMinutes || 0, t.delayArrivalMinutes || 0);
        totalDelayMinutes += maxDelay;

        const reason = t.delayReason || 'Ùn tắc giao thông / Kẹt xe cao điểm';
        delayReasonMap[reason] = (delayReasonMap[reason] || 0) + 1;
      } else if (isOnTime) {
        onTimeTrips++;
      }
    });

    const punctualityRate = operatedTrips > 0 ? Math.round((onTimeTrips / operatedTrips) * 100) : 100;
    const delayRate = operatedTrips > 0 ? Math.round((delayedTrips / operatedTrips) * 100) : 0;
    const cancellationRate = totalPlannedTrips > 0 ? Math.round((cancelledTrips / totalPlannedTrips) * 100) : 0;
    const avgDelayMinutes = delayedTrips > 0 ? Math.round(totalDelayMinutes / delayedTrips) : 0;

    const delayReasonSummary = Object.keys(delayReasonMap).map(key => ({
      reason: key,
      count: delayReasonMap[key]
    })).sort((a, b) => b.count - a.count);

    res.status(200).json({
      success: true,
      data: {
        timeRange: timeRange || 'custom',
        startDate: start,
        endDate: end,
        summary: {
          totalPlannedTrips,
          operatedTrips,
          completedTrips,
          inTransitTrips,
          cancelledTrips,
          scheduledTrips,
          onTimeTrips,
          delayedTrips,
          punctualityRate,
          delayRate,
          cancellationRate,
          avgDelayMinutes,
          totalBookedSeats
        },
        delayReasonSummary,
        trips
      }
    });
  } catch (error) {
    console.error('Lỗi tính toán báo cáo đúng giờ:', error);
    res.status(500).json({
      success: false,
      message: error.message || 'Lỗi hệ thống khi tải báo cáo vận hành & đúng giờ.'
    });
  }
};

// @desc    Update trip delay reasons and punctuality status
// @route   PATCH /api/trips/ops/trips/:id/punctuality
// @access  Private (Ops Manager, Admin)
exports.updateTripPunctuality = async (req, res) => {
  try {
    const { id } = req.params;
    const { delayReason, delayDepartureMinutes, delayArrivalMinutes, punctualityStatus } = req.body;

    const trip = await Trip.findById(id);
    if (!trip) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy chuyến xe.' });
    }

    if (delayReason !== undefined) trip.delayReason = delayReason;
    if (delayDepartureMinutes !== undefined) trip.delayDepartureMinutes = Number(delayDepartureMinutes);
    if (delayArrivalMinutes !== undefined) trip.delayArrivalMinutes = Number(delayArrivalMinutes);
    if (punctualityStatus) trip.punctualityStatus = punctualityStatus;

    if (!punctualityStatus && (trip.delayDepartureMinutes > 10 || trip.delayArrivalMinutes > 15)) {
      trip.punctualityStatus = 'delayed';
    } else if (!punctualityStatus && trip.delayDepartureMinutes <= 10 && trip.delayArrivalMinutes <= 15 && trip.journeyStatus === 'completed') {
      trip.punctualityStatus = 'on_time';
    }

    await trip.save();
    await trip.populate('routeId');
    await trip.populate('busId');

    res.status(200).json({
      success: true,
      message: 'Cập nhật tình trạng trễ và nguyên nhân thành công.',
      trip
    });
  } catch (error) {
    console.error('Lỗi cập nhật trễ chuyến:', error);
    res.status(500).json({ success: false, message: error.message || 'Lỗi hệ thống khi cập nhật trễ chuyến.' });
  }
};

// @desc    Update live GPS coordinates from driver PWA device
// @route   PUT /api/trips/:id/live-gps
// @access  Public / Private (Driver)
exports.updateLiveGps = async (req, res) => {
  try {
    const { id } = req.params;
    const { lat, lng, speed, heading, status, currentStopIndex, isOffRoute, offRouteDistance, rerouteCoords } = req.body;

    const trip = await Trip.findById(id);
    if (!trip) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy chuyến xe.' });
    }

    const liveGpsPayload = {
      lat: Number(lat),
      lng: Number(lng),
      speed: Number(speed) || 0,
      heading: Number(heading) || 0,
      status: status || 'moving',
      isOffRoute: Boolean(isOffRoute),
      offRouteDistance: Number(offRouteDistance) || 0,
      rerouteCoords: Array.isArray(rerouteCoords) ? rerouteCoords : [],
      lastUpdated: new Date()
    };

    // 1. Lưu siêu tốc vào RAM Redis / In-Memory Cache (Độ trễ 0.1ms)
    await redisGpsService.saveLiveGps(id, liveGpsPayload, 45);

    // 2. Cập nhật vị trí GPS tức thời vào MongoDB để toàn bộ hệ thống (Ops, Giám sát) đồng bộ Realtime
    const updateFields = {
      liveGps: liveGpsPayload
    };

    if (trip.journeyStatus === 'scheduled') {
      updateFields.journeyStatus = 'in_transit';
    }

    if (typeof currentStopIndex === 'number' && currentStopIndex >= 0) {
      updateFields.currentStopIndex = currentStopIndex;
    }

    await Trip.updateOne({ _id: id }, { $set: updateFields });

    res.status(200).json({
      success: true,
      message: 'Đã cập nhật vị trí GPS thành công.',
      liveGps: liveGpsPayload,
      journeyStatus: updateFields.journeyStatus || trip.journeyStatus,
      currentStopIndex: updateFields.currentStopIndex ?? trip.currentStopIndex
    });
  } catch (error) {
    console.error('Lỗi cập nhật Live GPS:', error);
    res.status(500).json({ success: false, message: error.message || 'Lỗi cập nhật GPS.' });
  }
};



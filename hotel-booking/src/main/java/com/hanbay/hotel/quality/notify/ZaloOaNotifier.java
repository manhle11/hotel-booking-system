package com.hanbay.hotel.quality.notify;

import org.springframework.stereotype.Component;

/** Kênh mở rộng theo PLAN; chưa có cấu hình OA nên không báo gửi thành công. */
@Component
public class ZaloOaNotifier implements QualityNotifier {
    public String channel() {
        return "ZALO";
    }

    public boolean send(String recipient, String ticketCode) {
        return false;
    }
}

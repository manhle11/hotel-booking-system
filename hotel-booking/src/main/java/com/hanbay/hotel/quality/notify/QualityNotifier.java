package com.hanbay.hotel.quality.notify;

public interface QualityNotifier {
    String channel();

    boolean send(String recipient, String ticketCode);
}

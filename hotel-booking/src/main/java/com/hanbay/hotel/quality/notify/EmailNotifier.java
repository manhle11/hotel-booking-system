package com.hanbay.hotel.quality.notify;

import com.hanbay.hotel.quality.config.QualityProperties;
import lombok.RequiredArgsConstructor;
import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.stereotype.Component;

@Component
@RequiredArgsConstructor
public class EmailNotifier implements QualityNotifier {
    private final JavaMailSender mail;
    private final QualityProperties config;

    public String channel() {
        return "EMAIL";
    }

    public boolean send(String recipient, String ticketCode) {
        var message = new SimpleMailMessage();
        message.setFrom(config.mailFrom());
        message.setTo(recipient);
        message.setSubject("Cảnh báo chất lượng " + ticketCode);
        message.setText("Có phiếu chất lượng " + ticketCode
                + ". Vui lòng đăng nhập PMS để xem và xử lý trong phạm vi được phân quyền.");
        mail.send(message);
        return true;
    }
}

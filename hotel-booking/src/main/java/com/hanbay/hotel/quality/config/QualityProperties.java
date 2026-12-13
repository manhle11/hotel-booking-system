package com.hanbay.hotel.quality.config;

import java.time.Duration;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

@Component
public record QualityProperties(
        @Value("${absa.base-url:http://localhost:8000}") String absaBaseUrl,
        @Value("${absa.timeout:10s}") Duration timeout,
        @Value("${absa.model-version:visobert-absa-hotel@91153b139fdd48e90a097c8b083d9e64a6a25a3d}")
                String modelVersion,
        @Value("${quality.worker.lease:180s}") Duration lease,
        @Value("${quality.notifications.enabled:false}") boolean notificationsEnabled,
        @Value("${quality.notifications.from:${MAIL_FROM:onboarding@resend.dev}}") String mailFrom,
        @Value("${quality.webhook.secret:}") String webhookSecret) {
    public QualityProperties {
        if (timeout.isNegative() || timeout.isZero() || timeout.compareTo(Duration.ofSeconds(10)) > 0)
            throw new IllegalArgumentException("ABSA timeout phải trong (0,10s]");
        if (lease.compareTo(Duration.ofSeconds(60)) < 0) throw new IllegalArgumentException("Lease quality quá ngắn");
    }

    @Override
    public String toString() {
        return "QualityProperties[timeout=" + timeout + ", lease=" + lease + ", modelVersion=" + modelVersion + "]";
    }
}

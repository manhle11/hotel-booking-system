package com.hanbay.hotel.quality.config;

import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.List;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

@Component
public record QualitySurveyProperties(
        @Value("${quality.surveys.enabled:false}") boolean enabled,
        @Value("${quality.surveys.frontend-url:http://localhost:5173}") URI frontendUrl,
        @Value("${quality.surveys.signing-key:}") String signingKey) {
    public QualitySurveyProperties {
        if (enabled) {
            if (signingKey.getBytes(StandardCharsets.UTF_8).length < 32 || signingKey.isBlank()) {
                throw new IllegalArgumentException("Khóa ký khảo sát cần ít nhất 32 byte");
            }
            boolean secure = "https".equals(frontendUrl.getScheme());
            boolean local = "http".equals(frontendUrl.getScheme())
                    && frontendUrl.getHost() != null
                    && List.of("localhost", "127.0.0.1", "[::1]").contains(frontendUrl.getHost());
            if ((!secure && !local)
                    || frontendUrl.getHost() == null
                    || frontendUrl.getUserInfo() != null
                    || frontendUrl.getQuery() != null
                    || frontendUrl.getFragment() != null) {
                throw new IllegalArgumentException("URL khảo sát cần HTTPS hoặc HTTP localhost");
            }
        }
    }

    public String link(String token) {
        return frontendUrl.toASCIIString().replaceFirst("/+$", "") + "/s/#" + token;
    }

    @Override
    public String toString() {
        return "QualitySurveyProperties[enabled=" + enabled + "]";
    }
}

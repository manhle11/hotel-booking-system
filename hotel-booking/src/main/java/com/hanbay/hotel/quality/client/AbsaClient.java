package com.hanbay.hotel.quality.client;

import static com.hanbay.hotel.quality.domain.QualityModels.*;

import com.fasterxml.jackson.annotation.JsonProperty;
import com.hanbay.hotel.quality.config.QualityProperties;
import io.github.resilience4j.circuitbreaker.CircuitBreaker;
import io.github.resilience4j.circuitbreaker.CircuitBreakerConfig;
import io.github.resilience4j.retry.Retry;
import io.github.resilience4j.retry.RetryConfig;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.Timer;
import java.time.Duration;
import java.util.*;
import org.springframework.stereotype.Component;
import org.springframework.web.reactive.function.client.WebClient;

@Component
public class AbsaClient {
    public static final int MAX_TEXTS = 8;
    public static final int MAX_CHARS = 800;

    public record Prediction(String aspect, Sentiment sentiment, Double confidence) {}

    public record Result(List<Prediction> aspects) {}

    public record Response(@JsonProperty("model_version") String modelVersion, List<Result> results) {}

    public static class Unavailable extends RuntimeException {
        private final String code;

        public Unavailable(String code) {
            super(code, null, false, false);
            this.code = code;
        }

        public String code() {
            return code;
        }
    }

    private final WebClient client;
    private final QualityProperties properties;
    private final CircuitBreaker breaker;
    private final Retry retry;
    private final MeterRegistry meters;
    private final Timer successfulRequests;
    private final Timer failedRequests;

    public AbsaClient(WebClient.Builder builder, QualityProperties properties, MeterRegistry meters) {
        this.properties = properties;
        this.meters = meters;
        successfulRequests = requestTimer("success");
        failedRequests = requestTimer("failure");
        client = builder.clone()
                .baseUrl(properties.absaBaseUrl())
                .codecs(c -> c.defaultCodecs().maxInMemorySize(2 * 1024 * 1024))
                .build();
        breaker = CircuitBreaker.of(
                "quality-absa",
                CircuitBreakerConfig.custom()
                        .slidingWindowSize(5)
                        .minimumNumberOfCalls(3)
                        .failureRateThreshold(60)
                        .waitDurationInOpenState(Duration.ofSeconds(30))
                        .permittedNumberOfCallsInHalfOpenState(1)
                        .build());
        retry = Retry.of(
                "quality-absa",
                RetryConfig.custom()
                        .maxAttempts(2)
                        .waitDuration(Duration.ofMillis(100))
                        .retryOnException(e -> e instanceof Unavailable failure
                                && failure.code().equals("ABSA_UNAVAILABLE"))
                        .build());
    }

    private Timer requestTimer(String outcome) {
        return Timer.builder("quality.absa.request")
                .description("Latency of ABSA analysis HTTP attempts, including response validation")
                .tag("outcome", outcome)
                .register(meters);
    }

    public List<Prediction> analyze(String text, java.util.function.BooleanSupplier renew) {
        Map<String, Prediction> merged = new LinkedHashMap<>();
        // A request contains at most 800 UTF-16 chars. Long sentences remain lossless;
        // don't split a surrogate pair. ABSA performs its own token-aware chunking.
        for (int start = 0; start < text.length(); ) {
            if (!renew.getAsBoolean()) throw new Unavailable("ABSA_LEASE_LOST");
            int end = Math.min(text.length(), start + MAX_CHARS);
            if (end < text.length()) {
                int space = text.lastIndexOf(' ', end);
                if (space < end && space > start + MAX_CHARS / 2) end = space + 1;
            }
            if (end < text.length() && Character.isHighSurrogate(text.charAt(end - 1))) end--;
            String part = text.substring(start, end);
            var response = call(List.of(part));
            for (var prediction : response.results().get(0).aspects()) {
                merged.merge(prediction.aspect(), prediction, (a, b) -> a.confidence() >= b.confidence() ? a : b);
            }
            start = end;
        }
        return List.copyOf(merged.values());
    }

    public Response call(List<String> texts) {
        if (texts.isEmpty()
                || texts.size() > MAX_TEXTS
                || texts.stream().mapToInt(String::length).sum() > MAX_CHARS)
            throw new IllegalArgumentException("ABSA request vượt ngân sách xử lý");
        long deadline = System.nanoTime() + properties.timeout().toNanos();
        try {
            return Retry.decorateSupplier(retry, CircuitBreaker.decorateSupplier(breaker, () -> {
                        var remaining = Duration.ofNanos(Math.max(1, deadline - System.nanoTime()));
                        if (remaining.toMillis() < 5) throw new Unavailable("ABSA_TIMEOUT");
                        var sample = Timer.start(meters);
                        boolean succeeded = false;
                        try {
                            Response response = client.post()
                                    .uri("/v1/analyze")
                                    .bodyValue(Map.of("texts", texts))
                                    .exchangeToMono(r -> {
                                        if (r.statusCode().is2xxSuccessful()) return r.bodyToMono(Response.class);
                                        String code = r.statusCode().is5xxServerError()
                                                        || r.statusCode().value() == 429
                                                ? "ABSA_UNAVAILABLE"
                                                : "ABSA_REJECTED";
                                        return r.releaseBody()
                                                .then(reactor.core.publisher.Mono.error(new Unavailable(code)));
                                    })
                                    .timeout(remaining)
                                    .block(remaining.plusMillis(100));
                            validate(response, texts.size());
                            succeeded = true;
                            return response;
                        } catch (Unavailable error) {
                            throw error;
                        } catch (RuntimeException error) {
                            throw new Unavailable("ABSA_UNAVAILABLE");
                        } finally {
                            sample.stop(succeeded ? successfulRequests : failedRequests);
                        }
                    }))
                    .get();
        } catch (io.github.resilience4j.circuitbreaker.CallNotPermittedException error) {
            throw new Unavailable("ABSA_CIRCUIT_OPEN");
        }
    }

    private void validate(Response response, int expected) {
        if (response == null
                || !properties.modelVersion().equals(response.modelVersion())
                || response.results() == null
                || response.results().size() != expected) throw new Unavailable("ABSA_INVALID_RESPONSE");
        for (var result : response.results()) {
            if (result == null || result.aspects() == null || result.aspects().size() > 34)
                throw new Unavailable("ABSA_INVALID_RESPONSE");
            Set<String> seen = new HashSet<>();
            for (var a : result.aspects()) {
                if (a == null
                        || a.aspect() == null
                        || !seen.add(a.aspect())
                        || a.sentiment() == null
                        || a.sentiment() == Sentiment.NONE
                        || a.confidence() == null
                        || !Double.isFinite(a.confidence())
                        || a.confidence() < 0
                        || a.confidence() > 1) throw new Unavailable("ABSA_INVALID_RESPONSE");
            }
        }
    }

    public String circuitState() {
        return breaker.getState().name();
    }

    public Map<String, Object> health() {
        try {
            var result = client.get()
                    .uri("/health")
                    .retrieve()
                    .bodyToMono(Map.class)
                    .timeout(Duration.ofSeconds(2))
                    .block();
            return Map.of(
                    "available",
                    result != null
                            && "ready".equals(result.get("status"))
                            && properties.modelVersion().equals(result.get("model_version")),
                    "modelVersion",
                    properties.modelVersion(),
                    "circuit",
                    circuitState());
        } catch (RuntimeException error) {
            return Map.of("available", false, "modelVersion", properties.modelVersion(), "circuit", circuitState());
        }
    }
}

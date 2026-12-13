package com.hanbay.hotel.quality.monitoring;

import io.micrometer.core.instrument.Gauge;
import io.micrometer.core.instrument.MeterRegistry;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

@Component
@ConditionalOnProperty(name = "quality.enabled", havingValue = "true")
public class QualityMetrics {
    private static final Logger LOGGER = LoggerFactory.getLogger(QualityMetrics.class);
    private final JdbcTemplate jdbc;
    private volatile Snapshot snapshot = new Snapshot(Double.NaN, Double.NaN, Double.NaN);

    public QualityMetrics(JdbcTemplate jdbc, MeterRegistry registry) {
        this.jdbc = jdbc;
        Gauge.builder("quality.review.pending", this, metrics -> metrics.snapshot.pending())
                .description("Reviews with PENDING status, including claimed reviews")
                .register(registry);
        Gauge.builder("quality.review.failed.ratio", this, metrics -> metrics.snapshot.failedRatio())
                .description("Reviews currently FAILED divided by all reviews")
                .register(registry);
        Gauge.builder("quality.aspect.corrected.ratio", this, metrics -> metrics.snapshot.correctedRatio())
                .description("Aspect labels with a human correction divided by stored aspect labels")
                .register(registry);
    }

    @Scheduled(scheduler = "qualityTaskScheduler", cron = "${quality.metrics.cron}")
    public void sample() {
        try {
            snapshot = jdbc.queryForObject(
                    """
                    SELECT reviews.pending, COALESCE(reviews.failed::double precision / NULLIF(reviews.total,0),0),
                           COALESCE(labels.corrected::double precision / NULLIF(labels.total,0),0)
                    FROM (
                        SELECT count(*) FILTER (WHERE status='PENDING') AS pending,
                               count(*) FILTER (WHERE status='FAILED') AS failed, count(*) AS total
                        FROM qm_review
                    ) reviews CROSS JOIN (
                        SELECT count(*) FILTER (WHERE corrected_sentiment IS NOT NULL) AS corrected, count(*) AS total
                        FROM qm_review_aspect
                    ) labels
                    """,
                    (rs, row) -> new Snapshot(rs.getLong(1), rs.getDouble(2), rs.getDouble(3)));
        } catch (DataAccessException error) {
            LOGGER.atWarn()
                    .addKeyValue("quality_event", "metrics_sample_failed")
                    .addKeyValue("exception", error.getClass().getSimpleName())
                    .log("Không lấy được mẫu metric chất lượng");
        }
    }

    private record Snapshot(double pending, double failedRatio, double correctedRatio) {}
}

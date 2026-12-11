package com.hanbay.hotel.quality.service;

import java.sql.ResultSet;
import lombok.RequiredArgsConstructor;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.ConnectionCallback;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.event.TransactionalEventListener;

@Component
@RequiredArgsConstructor
public class QualityAggregation {
    public record Changed() {}

    private final JdbcTemplate jdbc;

    @Value("${quality.enabled:false}")
    private boolean enabled;

    @TransactionalEventListener
    @org.springframework.transaction.annotation.Transactional(
            propagation = org.springframework.transaction.annotation.Propagation.NOT_SUPPORTED)
    public void changed(Changed event) {
        refresh();
    }

    @Scheduled(scheduler = "qualityTaskScheduler", cron = "${quality.aggregation.cron:0 0 * * * *}")
    public void scheduled() {
        if (enabled) refresh();
    }

    public void refresh() {
        try {
            jdbc.execute((ConnectionCallback<Void>) connection -> {
                // One connection holds the advisory lock for the entire concurrent refresh.
                try (var statement = connection.createStatement();
                        ResultSet result = statement.executeQuery("SELECT pg_try_advisory_lock(726538124)")) {
                    result.next();
                    if (!result.getBoolean(1)) return null;
                }
                try (var statement = connection.createStatement()) {
                    statement.execute("SET statement_timeout='10s'");
                    statement.execute("REFRESH MATERIALIZED VIEW CONCURRENTLY mv_qm_aspect_daily");
                } finally {
                    try (var statement = connection.createStatement()) {
                        statement.execute("RESET statement_timeout");
                        statement.execute("SELECT pg_advisory_unlock(726538124)");
                    }
                }
                return null;
            });
        } catch (RuntimeException failure) {
            LoggerFactory.getLogger(getClass())
                    .atWarn()
                    .addKeyValue("quality_event", "aggregation_refresh_failed")
                    .log("Không làm mới được thống kê chất lượng");
        }
    }
}

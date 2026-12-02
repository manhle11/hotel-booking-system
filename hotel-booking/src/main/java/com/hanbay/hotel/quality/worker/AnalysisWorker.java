package com.hanbay.hotel.quality.worker;

import com.hanbay.hotel.quality.client.AbsaClient;
import com.hanbay.hotel.quality.service.QualityAggregation;
import com.hanbay.hotel.quality.service.QualityPmsReviewSync;
import com.hanbay.hotel.quality.worker.AnalysisTransactions.Job;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.atomic.AtomicBoolean;
import lombok.RequiredArgsConstructor;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

@Component
@RequiredArgsConstructor
public class AnalysisWorker {
    private static final Logger LOGGER = LoggerFactory.getLogger(AnalysisWorker.class);
    private final AnalysisTransactions transactions;
    private final AbsaClient absa;
    private final QualityAggregation aggregation;
    private final QualityPmsReviewSync pmsReviews;
    private final AtomicBoolean running = new AtomicBoolean();

    @Value("${quality.enabled:false}")
    private boolean enabled;

    @Scheduled(scheduler = "qualityTaskScheduler", cron = "${quality.worker.cron:*/30 * * * * *}")
    public void scheduled() {
        if (enabled) runOnce();
    }

    public void runOnce() {
        if (!running.compareAndSet(false, true)) return;
        boolean changed = false;
        try {
            syncPmsReviews();
            var group = new ArrayList<Job>();
            int chars = 0;
            for (Job job : transactions.claim()) {
                if (job.text().isBlank()) {
                    changed |= finish(job, List.of());
                    continue;
                }
                int length = job.text().length();
                if (group.size() == AbsaClient.MAX_TEXTS || chars + length > AbsaClient.MAX_CHARS) {
                    changed |= analyzeGroup(group);
                    group.clear();
                    chars = 0;
                }
                if (length > AbsaClient.MAX_CHARS) {
                    changed |= analyzeLong(job);
                } else {
                    group.add(job);
                    chars += length;
                }
            }
            changed |= analyzeGroup(group);
        } finally {
            try {
                if (changed) aggregation.refresh();
            } finally {
                running.set(false);
            }
        }
    }

    private void syncPmsReviews() {
        try {
            pmsReviews.syncBatch();
        } catch (RuntimeException error) {
            LOGGER.atWarn()
                    .addKeyValue("quality_event", "pms_review_sync_failed")
                    .addKeyValue("exception", error.getClass().getSimpleName())
                    .log("Không đồng bộ được đánh giá khách sang Quality; sẽ thử lại ở lượt kế tiếp");
        }
    }

    private boolean analyzeGroup(List<Job> jobs) {
        var active = jobs.stream().filter(transactions::renew).toList();
        if (active.isEmpty()) return false;
        AbsaClient.Response response;
        try {
            response = absa.call(active.stream().map(Job::text).toList());
        } catch (AbsaClient.Unavailable error) {
            active.forEach(job -> fail(job, error.code()));
            return false;
        }
        boolean changed = false;
        for (int i = 0; i < active.size(); i++) {
            changed |= finish(active.get(i), response.results().get(i).aspects());
        }
        return changed;
    }

    private boolean analyzeLong(Job job) {
        try {
            return finish(job, absa.analyze(job.text(), () -> transactions.renew(job)));
        } catch (AbsaClient.Unavailable error) {
            fail(job, error.code());
            return false;
        }
    }

    private boolean finish(Job job, List<AbsaClient.Prediction> predictions) {
        try {
            return transactions.finish(job, predictions);
        } catch (AbsaClient.Unavailable error) {
            fail(job, error.code());
            return false;
        } catch (org.springframework.dao.DataAccessException error) {
            fail(job, "QM_ANALYSIS_WRITE_FAILED");
            return false;
        }
    }

    private void fail(Job job, String code) {
        transactions.fail(job, code);
        LOGGER.atWarn()
                .addKeyValue("quality_event", "analysis_failed")
                .addKeyValue("review_id", job.id())
                .addKeyValue("code", code)
                .log("Lần phân tích review thất bại");
    }
}

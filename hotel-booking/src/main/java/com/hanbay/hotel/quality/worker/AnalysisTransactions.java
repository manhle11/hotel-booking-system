package com.hanbay.hotel.quality.worker;

import com.hanbay.hotel.quality.client.AbsaClient;
import com.hanbay.hotel.quality.config.QualityProperties;
import com.hanbay.hotel.quality.repository.QualityRepository;
import com.hanbay.hotel.quality.rules.RuleEngine;
import com.hanbay.hotel.quality.service.QualityTextSanitizer;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Duration;
import java.util.*;
import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@RequiredArgsConstructor
public class AnalysisTransactions {
    public record Job(UUID id, String text, UUID claim, int retryCount) {}

    private final QualityRepository store;
    private final QualityProperties config;
    private final QualityTextSanitizer sanitizer;
    private final RuleEngine rules;
    private final Clock clock;

    @Transactional
    public List<Job> claim() {
        var now = clock.instant();
        UUID claim = UUID.randomUUID();
        var p = new MapSqlParameterSource()
                .addValue("now", Timestamp.from(now))
                .addValue("until", Timestamp.from(now.plus(config.lease())))
                .addValue("claim", claim);
        return store.jdbc()
                .query(
                        """
                WITH batch AS (SELECT id FROM qm_review WHERE status IN ('PENDING','FAILED')
                    AND next_attempt_at<=:now AND (claim_token IS NULL OR claimed_until<=:now)
                    ORDER BY created_at,id LIMIT 32 FOR UPDATE SKIP LOCKED),
                claimed AS (
                    UPDATE qm_review r SET claim_token=:claim,claimed_until=:until,version=version+1
                    FROM batch b WHERE r.id=b.id RETURNING r.id,r.text_clean,r.retry_count,r.created_at
                )
                SELECT id,text_clean,retry_count FROM claimed ORDER BY created_at,id
                """,
                        p,
                        (rs, n) -> new Job(
                                rs.getObject(1, UUID.class), sanitizer.clean(rs.getString(2)), claim, rs.getInt(3)));
    }

    @Transactional
    public boolean renew(Job job) {
        var now = clock.instant();
        return store.jdbc()
                        .update(
                                "UPDATE qm_review SET claimed_until=:until WHERE id=:id AND claim_token=:claim",
                                jobParams(job).addValue("until", Timestamp.from(now.plus(config.lease()))))
                == 1;
    }

    @Transactional
    public boolean finish(Job job, List<AbsaClient.Prediction> predictions) {
        var p = jobParams(job);
        var current = store.jdbc()
                .queryForList(
                        "SELECT id FROM qm_review WHERE id=:id AND claim_token=:claim AND claimed_until>:now FOR UPDATE",
                        p,
                        UUID.class);
        if (current.isEmpty()) return false;
        Set<String> codes = new HashSet<>();
        for (var prediction : predictions) {
            if (!codes.add(prediction.aspect())
                    || prediction.sentiment() == null
                    || prediction.sentiment().name().equals("NONE")
                    || prediction.confidence() == null
                    || !Double.isFinite(prediction.confidence())
                    || prediction.confidence() < 0
                    || prediction.confidence() > 1) throw new AbsaClient.Unavailable("ABSA_INVALID_RESPONSE");
            int known = store.jdbc()
                    .queryForObject(
                            "SELECT count(*) FROM qm_aspect_catalog WHERE code=:code",
                            Map.of("code", prediction.aspect()),
                            Integer.class);
            if (known != 1) throw new AbsaClient.Unavailable("ABSA_INVALID_RESPONSE");
        }
        // Reanalysis replaces model labels but preserves all human corrections.
        store.jdbc().update("DELETE FROM qm_review_aspect WHERE review_id=:id AND corrected_sentiment IS NULL", p);
        for (var prediction : predictions) {
            store.jdbc()
                    .update(
                            """
                    INSERT INTO qm_review_aspect(review_id,aspect_code,sentiment,confidence,model_version,created_at,updated_at)
                    VALUES (:id,:aspect,:sentiment,:confidence,:model,:now,:now)
                    ON CONFLICT (review_id,aspect_code) DO UPDATE SET sentiment=EXCLUDED.sentiment,
                        confidence=EXCLUDED.confidence,model_version=EXCLUDED.model_version,updated_at=EXCLUDED.updated_at
                    """,
                            p.addValue("aspect", prediction.aspect())
                                    .addValue(
                                            "sentiment", prediction.sentiment().name())
                                    .addValue("confidence", prediction.confidence())
                                    .addValue("model", config.modelVersion()));
        }
        store.jdbc()
                .update(
                        """
                UPDATE qm_review SET status='ANALYZED',analyzed_at=:now,next_attempt_at=NULL,
                    claim_token=NULL,claimed_until=NULL,last_error_code=NULL,updated_at=:now,version=version+1
                WHERE id=:id AND claim_token=:claim
                """,
                        p);
        rules.onReview(job.id());
        return true;
    }

    @Transactional
    public void fail(Job job, String code) {
        int retries = job.retryCount() >= 5 ? 5 : job.retryCount() + 1;
        var next = job.retryCount() >= 5
                ? null
                : Timestamp.from(clock.instant().plus(Duration.ofSeconds(30L << Math.min(job.retryCount(), 5))));
        int changed = store.jdbc()
                .update(
                        """
                UPDATE qm_review SET status='FAILED',retry_count=:retries,next_attempt_at=:next,
                    claim_token=NULL,claimed_until=NULL,last_error_code=:code,version=version+1,updated_at=:now
                WHERE id=:id AND claim_token=:claim AND claimed_until>:now
                """,
                        jobParams(job)
                                .addValue("retries", retries)
                                .addValue("next", next)
                                .addValue("code", code.matches("[A-Z][A-Z0-9_]{0,79}") ? code : "ABSA_UNAVAILABLE"));
        if (changed == 1) rules.onReview(job.id());
    }

    private MapSqlParameterSource jobParams(Job job) {
        return new MapSqlParameterSource()
                .addValue("id", job.id())
                .addValue("claim", job.claim())
                .addValue("now", Timestamp.from(clock.instant()));
    }
}

package com.hanbay.hotel.quality;

import static com.hanbay.hotel.quality.domain.QualityModels.*;
import static org.assertj.core.api.Assertions.assertThat;

import com.hanbay.hotel.quality.rules.RuleEngine;
import com.hanbay.hotel.quality.rules.RuleEngine.Decision;
import com.hanbay.hotel.quality.service.QualityStatisticsService;
import java.time.Clock;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class RuleEngineTest {
    private final RuleEngine engine = new RuleEngine(null, null, Clock.systemUTC());
    private final UUID management = UUID.randomUUID();
    private final UUID housekeeping = UUID.randomUUID();
    private final UUID frontDesk = UUID.randomUUID();
    private final List<Rule> rules = List.of(
            rule(RuleType.LOW_RATING, Map.of("max_rating", 3), false),
            rule(RuleType.CRITICAL_NEGATIVE, Map.of("sla_hours", 24), true),
            rule(RuleType.MULTI_NEGATIVE, Map.of("min_count", 2), true),
            rule(RuleType.FREQUENCY, Map.of(), false));

    @Test
    void lowRatingCreatesTicketEvenWithNoPredictions() {
        assertThat(engine.evaluate(3, List.of(), rules, management))
                .containsExactly(new Decision("LOW_RATING", null, management, Severity.MEDIUM, 24));
        assertThat(engine.evaluate(4, List.of(), rules, management)).isEmpty();
        assertThat(engine.evaluate(null, List.of(), rules, management)).isEmpty();
    }

    @Test
    void combinesCriticalAndMultipleNegativesUsingHumanLabels() {
        var cleanliness = aspect("ROOMS#CLEANLINESS", housekeeping, true, Sentiment.NEGATIVE, null);
        var service = aspect("SERVICE#GENERAL", frontDesk, true, Sentiment.POSITIVE, Sentiment.NEGATIVE);
        var falsePositive = aspect("ROOMS#GENERAL", housekeeping, true, Sentiment.NEGATIVE, Sentiment.NONE);
        assertThat(engine.evaluate(null, List.of(cleanliness, service, falsePositive), rules, management))
                .containsExactly(
                        new Decision("CRITICAL_NEGATIVE", cleanliness.code(), housekeeping, Severity.HIGH, 24),
                        new Decision("CRITICAL_NEGATIVE", service.code(), frontDesk, Severity.HIGH, 24),
                        new Decision("MULTI_NEGATIVE", null, housekeeping, Severity.MEDIUM, 24));
    }

    @Test
    void scoreUsesAllEffectiveSentimentsAndRepresentsMissingDataAsNull() {
        assertThat(QualityStatisticsService.score(3, 1, 1)).isEqualTo(.4);
        assertThat(QualityStatisticsService.score(0, 0, 0)).isNull();
    }

    private static Rule rule(RuleType type, Map<String, Object> params, boolean enabled) {
        return new Rule(UUID.randomUUID(), type.name(), type.name(), type, params, Severity.MEDIUM, enabled);
    }

    private static Aspect aspect(
            String code, UUID department, boolean critical, Sentiment sentiment, Sentiment corrected) {
        return new Aspect(
                UUID.randomUUID(),
                UUID.randomUUID(),
                code,
                code,
                department,
                critical,
                sentiment,
                .9,
                "pinned",
                corrected,
                null,
                null);
    }
}

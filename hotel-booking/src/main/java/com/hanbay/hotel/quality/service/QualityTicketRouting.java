package com.hanbay.hotel.quality.service;

import static com.hanbay.hotel.quality.domain.QualityModels.*;

import com.hanbay.hotel.quality.repository.QualityRepository;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;

@Component
@RequiredArgsConstructor
public class QualityTicketRouting {
    private final QualityRepository store;

    public static Optional<UUID> primaryDepartment(List<Aspect> aspects) {
        return aspects.stream()
                .filter(aspect -> aspect.effective() == Sentiment.NEGATIVE)
                .max(Comparator.comparing(Aspect::critical)
                        .thenComparing(aspect -> aspect.correctedSentiment() == Sentiment.NEGATIVE)
                        .thenComparingDouble(Aspect::confidence))
                .map(Aspect::departmentId);
    }

    public Optional<DepartmentAssignment> suggest(UUID reviewId, String aspectCode) {
        if (aspectCode != null) {
            return store
                    .jdbc()
                    .query(
                            """
                    SELECT d.id,d.name_vi FROM qm_aspect_catalog c JOIN qm_department d ON d.id=c.department_id
                    WHERE c.code=:code AND c.active AND d.active
                    """,
                            Map.of("code", aspectCode),
                            (rs, row) -> new DepartmentAssignment(rs.getObject(1, UUID.class), rs.getString(2)))
                    .stream()
                    .findFirst();
        }
        if (reviewId == null) return Optional.empty();
        return primaryDepartment(store.routingAspects(reviewId))
                .map(department -> new DepartmentAssignment(department, store.departmentName(department)));
    }
}

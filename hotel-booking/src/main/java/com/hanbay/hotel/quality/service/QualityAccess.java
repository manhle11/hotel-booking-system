package com.hanbay.hotel.quality.service;

import static com.hanbay.hotel.quality.domain.QualityModels.*;

import com.hanbay.hotel.common.security.CurrentUserProvider;
import com.hanbay.hotel.quality.exception.QualityException;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

@Component
@RequiredArgsConstructor
public class QualityAccess {
    private final CurrentUserProvider current;
    private final JdbcTemplate jdbc;

    public Scope require() {
        UUID id = current.currentUserId().orElseThrow(QualityException::forbidden);
        var rows = jdbc.query(
                """
                SELECT m.role, m.department_id FROM qm_membership m JOIN users u ON u.id=m.user_id
                JOIN user_roles ur ON ur.user_id=u.id JOIN roles r ON r.id=ur.role_id
                LEFT JOIN qm_department d ON d.id=m.department_id
                WHERE m.user_id=? AND m.active AND u.status='ACTIVE'
                  AND r.code IN ('MANAGER','RECEPTIONIST','HOUSEKEEPER')
                  AND (m.department_id IS NULL OR d.active)
                """,
                (rs, n) -> new Scope(id, Role.valueOf(rs.getString(1)), rs.getObject(2, UUID.class)),
                id);
        return rows.stream().findFirst().orElseThrow(QualityException::forbidden);
    }

    public Scope analytics() {
        var scope = require();
        if (scope.staff()) throw QualityException.forbidden();
        return scope;
    }

    public Scope admin() {
        var scope = require();
        if (scope.role() != Role.QM_ADMIN) throw QualityException.forbidden();
        return scope;
    }

    public void department(Scope scope, UUID department) {
        if (!scope.global() && !department.equals(scope.departmentId())) throw QualityException.forbidden();
    }
}

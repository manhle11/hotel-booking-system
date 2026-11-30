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
                SELECT COALESCE(m.role, 'QM_MANAGER'), m.department_id FROM users u
                LEFT JOIN qm_membership m ON m.user_id=u.id
                LEFT JOIN qm_department d ON d.id=m.department_id
                WHERE u.id=? AND u.status='ACTIVE'
                  AND EXISTS (
                    SELECT 1 FROM user_roles ur JOIN roles r ON r.id=ur.role_id
                    WHERE ur.user_id=u.id AND r.code IN ('MANAGER','RECEPTIONIST','HOUSEKEEPER')
                  )
                  AND NOT EXISTS (
                    SELECT 1 FROM user_roles ur JOIN roles r ON r.id=ur.role_id
                    WHERE ur.user_id=u.id AND r.code='ADMIN'
                  )
                  AND (
                    (m.active AND (m.department_id IS NULL OR d.active))
                    OR (m.user_id IS NULL AND EXISTS (
                      SELECT 1 FROM user_roles ur JOIN roles r ON r.id=ur.role_id
                      WHERE ur.user_id=u.id AND r.code='MANAGER'
                    ))
                  )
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

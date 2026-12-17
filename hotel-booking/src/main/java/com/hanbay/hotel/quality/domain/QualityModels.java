package com.hanbay.hotel.quality.domain;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;

public final class QualityModels {
    private QualityModels() {}

    public enum Role {
        QM_ADMIN,
        QM_MANAGER,
        QM_DEPT_HEAD,
        QM_STAFF
    }

    public enum Source {
        OTA_BOOKING,
        AGODA,
        GOOGLE,
        SURVEY,
        FACEBOOK,
        ZALO,
        MANUAL,
        CSV,
        PMS_REVIEW
    }

    public enum Sentiment {
        POSITIVE,
        NEGATIVE,
        NEUTRAL,
        NONE
    }

    public enum Status {
        OPEN,
        IN_PROGRESS,
        RESOLVED,
        CLOSED
    }

    public enum Severity {
        LOW,
        MEDIUM,
        HIGH,
        CRITICAL
    }

    public enum RuleType {
        LOW_RATING,
        CRITICAL_NEGATIVE,
        MULTI_NEGATIVE,
        FREQUENCY,
        SCORE_DROP
    }

    public record Scope(UUID userId, Role role, UUID departmentId) {
        public boolean global() {
            return role == Role.QM_ADMIN || role == Role.QM_MANAGER;
        }

        public boolean staff() {
            return role == Role.QM_STAFF;
        }
    }

    public record Review(
            UUID id,
            Source source,
            String externalId,
            UUID bookingId,
            UUID roomId,
            String roomNo,
            LocalDate stayDate,
            Integer rating,
            String lang,
            String text,
            String status,
            int retryCount,
            Instant analyzedAt,
            Instant createdAt,
            long version) {}

    public record Aspect(
            UUID id,
            UUID reviewId,
            String code,
            String label,
            UUID departmentId,
            boolean critical,
            Sentiment sentiment,
            double confidence,
            String modelVersion,
            Sentiment correctedSentiment,
            UUID correctedBy,
            Instant correctedAt) {
        public Sentiment effective() {
            return correctedSentiment == null ? sentiment : correctedSentiment;
        }
    }

    public record Catalog(
            String code, int modelIndex, String label, UUID departmentId, boolean critical, boolean active) {}

    public record Score(
            LocalDate day,
            String aspect,
            String label,
            UUID departmentId,
            long pos,
            long neg,
            long neu,
            Double score) {}

    public record Ticket(
            UUID id,
            String code,
            String title,
            UUID reviewId,
            String aspectCode,
            UUID departmentId,
            UUID assigneeId,
            Severity severity,
            Status status,
            Instant slaDueAt,
            String rootCause,
            String actionTaken,
            String dismissalReason,
            String guestReply,
            Instant createdAt,
            Instant resolvedAt,
            long version,
            String contactNote,
            String verificationNote) {}

    public record TicketEvent(UUID id, UUID actorId, String type, Map<String, Object> payload, Instant createdAt) {}

    public record Rule(
            UUID id,
            String code,
            String name,
            RuleType type,
            Map<String, Object> params,
            Severity severity,
            boolean enabled) {}

    public record ReviewSummary(Review review, List<Aspect> aspects, List<Status> ticketStatuses) {}

    public record ReplyDraft(String text, Instant savedAt, long version) {}

    public record ReviewDetail(
            Review review, List<Aspect> aspects, List<Ticket> tickets, String bookingCode, ReplyDraft replyDraft) {}

    public record StaffMember(UUID id, String name) {}

    public record DepartmentAssignment(UUID id, String name) {}

    public record TicketDetail(
            Ticket ticket,
            Review review,
            List<TicketEvent> events,
            List<Status> allowedStatuses,
            Map<UUID, String> staffNames,
            String departmentName,
            DepartmentAssignment suggestedDepartment,
            Aspect reviewAspect,
            boolean canDismiss,
            List<Review> relatedReviews) {}

    public record RoomScore(
            UUID roomId,
            String roomNo,
            int floor,
            long pos,
            long neg,
            long neu,
            Double score,
            long complaints30Days,
            boolean needsInspection) {}

    public record RoomCategoryScore(
            UUID categoryId, String name, long reviews, Double positivePercent, String topIssue) {}

    public record Overview(
            long reviews,
            long negativeReviews,
            double negativePercent,
            Double score,
            long openTickets,
            long overdueTickets,
            List<Score> topNegative) {}

    public record Trend(LocalDate week, long reviews, Double score) {}

    public record Complaint(Score score, UUID reviewId, String excerpt) {}

    public record Dashboard(
            Overview current,
            Overview previous,
            List<Score> heatmap,
            List<Trend> trend,
            List<Complaint> complaints,
            List<Ticket> alerts) {}

    public record TicketImpact(UUID ticketId, Double before, Double after) {}

    public record AspectSummary(
            String code,
            String label,
            UUID departmentId,
            String departmentName,
            boolean critical,
            long pos,
            long neg,
            long neu,
            Double score,
            long openTickets,
            long inProgressTickets,
            long overdueTickets) {}

    public record AspectDetail(
            Catalog aspect,
            List<Score> trend,
            List<Review> reviews,
            List<RoomScore> rooms,
            List<Ticket> tickets,
            List<TicketImpact> impact) {}
}

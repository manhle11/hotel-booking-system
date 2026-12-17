package com.hanbay.hotel.quality.dto;

import static com.hanbay.hotel.quality.domain.QualityModels.*;

import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;

public final class QualityRequests {
    private QualityRequests() {}

    public record CreateReview(
            Source source,
            @Size(max = 255) String externalId,
            UUID bookingId,
            UUID roomId,
            @Size(max = 30) String roomNo,
            LocalDate stayDate,
            @Min(1) @Max(5) Integer rating,
            @Size(max = 15) String lang,
            @Size(max = 16000) String text,
            @Size(max = 150) String guestName,
            LocalDate reviewDate) {
        @Override
        public String toString() {
            return "CreateReview[source=" + source + "]";
        }
    }

    public record NotificationSetting(@NotNull Boolean emailEnabled) {}

    public record Correction(@NotNull Sentiment sentiment) {}

    public record SaveReplyDraft(@NotNull @Size(max = 4000) String text, @NotNull @Min(0) Long version) {
        @Override
        public String toString() {
            return "SaveReplyDraft[version=" + version + "]";
        }
    }

    public record CreateTicket(
            @NotBlank @Size(max = 200) String title,
            UUID reviewId,
            String aspectCode,
            UUID departmentId,
            UUID assigneeId,
            @NotNull Severity severity,
            @Min(1) @Max(720) Integer slaHours,
            Instant slaDueAt,
            @Size(max = 200) String contactNote,
            @Size(max = 50) List<@NotNull UUID> reviewIds) {
        @Override
        public String toString() {
            return "CreateTicket[severity=" + severity + "]";
        }
    }

    public record PatchTicket(
            @NotNull @Min(0) Long version,
            Status status,
            UUID assigneeId,
            Boolean clearAssignee,
            UUID routeDepartmentId,
            @Size(max = 4000) String rootCause,
            @Size(max = 4000) String actionTaken,
            @Size(max = 4000) String guestReply,
            @Size(max = 200) String title,
            Instant slaDueAt,
            @Size(max = 200) String contactNote,
            @Size(max = 4000) String verificationNote) {
        @Override
        public String toString() {
            return "PatchTicket[status=" + status + "]";
        }
    }

    public record Comment(@NotBlank @Size(max = 4000) String text) {
        @Override
        public String toString() {
            return "Comment";
        }
    }

    public record DismissTicket(
            @NotNull @Min(0) Long version,
            @NotBlank @Size(max = 1000) String reason,
            @Valid LabelCorrection correction) {
        @Override
        public String toString() {
            return "DismissTicket[version=" + version + "]";
        }
    }

    public record LabelCorrection(@NotNull UUID aspectId, @NotNull Sentiment sentiment) {}

    public record AspectSetting(
            @NotBlank String code,
            @NotBlank @Size(max = 150) String label,
            @NotNull UUID departmentId,
            boolean critical,
            boolean active) {}

    public record RuleSetting(
            @NotBlank @Size(max = 50) String code,
            @NotBlank @Size(max = 150) String name,
            @NotNull RuleType type,
            @NotNull Map<String, Object> params,
            @NotNull Severity severity,
            boolean enabled) {}

    public record SurveySubmission(
            @Min(1) @Max(5) int rating, @Size(max = 16000) String text, @Pattern(regexp = "vi|en") String lang) {
        @Override
        public String toString() {
            return "SurveySubmission";
        }
    }

    public record SurveyForm(String message, boolean available, List<String> topics) {}
}

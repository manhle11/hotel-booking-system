package com.hanbay.hotel.quality.service;

import java.text.Normalizer;
import java.util.Collection;
import java.util.List;
import java.util.regex.Pattern;
import org.springframework.stereotype.Component;
import org.springframework.web.util.HtmlUtils;

@Component
public class QualityTextSanitizer {
    private static final Pattern EMAIL = Pattern.compile("[\\p{L}\\p{N}_.+%-]+@[\\p{L}\\p{N}_.-]+\\.[\\p{L}]{2,}");
    private static final Pattern PHONE = Pattern.compile("(?<!\\d)(?:\\+\\s*)?\\d(?:[ .()-]*\\d){7,14}(?![ .()-]*\\d)");
    private static final Pattern CAPITALIZED_NAME =
            Pattern.compile("(?<!\\p{L})(?:\\p{Lu}[\\p{Ll}\\p{M}]+[ \\t]+){1,5}\\p{Lu}[\\p{Ll}\\p{M}]+(?!\\p{L})");
    private static final Pattern CONTEXT_NAME = Pattern.compile(
            "(?iu)(?<!\\p{L})(?:tên (?:tôi|mình|khách)(?: là)?|tôi tên(?: là)?|khách hàng)\\s*[:：]?\\s+[\\p{L}]+(?:\\s+[\\p{L}]+){0,3}");
    private static final Pattern TITLE_NAME =
            Pattern.compile("(?<!\\p{L})(?iu:ông|bà|anh|chị|mr\\.?|mrs\\.?|ms\\.?)\\s+\\p{Lu}[\\p{L}\\p{M}]*");
    private static final Pattern SURNAME = Pattern.compile(
            "(?iu)(?<!\\p{L})(?:nguyễn|nguyen|trần|tran|phạm|pham|hoàng|hoang|huỳnh|huynh|phan|vũ|vu|võ|vo|đặng|dang|bùi|bui|ngô|ngo|dương|duong)\\s+[\\p{L}]+(?:\\s+[\\p{L}]+){0,3}");

    public String clean(String input) {
        return clean(input, List.of());
    }

    public String clean(String input, Collection<String> names) {
        if (input == null) return null;
        String value = Normalizer.normalize(
                HtmlUtils.htmlUnescape(input)
                        .replaceAll("\\p{Cf}", "")
                        .replaceAll("[\\p{Cc}&&[^\\n\\t]]", " ")
                        .replaceAll("(?U)\\s+", " ")
                        .trim(),
                Normalizer.Form.NFC);
        value = EMAIL.matcher(value).replaceAll("[EMAIL]");
        value = PHONE.matcher(value).replaceAll("[SỐ ĐIỆN THOẠI]");
        for (String name : names.stream()
                .filter(n -> n != null && n.trim().length() > 1)
                .sorted((a, b) -> Integer.compare(b.length(), a.length()))
                .toList()) {
            value = value.replaceAll(
                    "(?iu)(?<!\\p{L})" + Pattern.quote(Normalizer.normalize(name.trim(), Normalizer.Form.NFC))
                            + "(?!\\p{L})",
                    "[TÊN KHÁCH]");
        }
        value = CONTEXT_NAME.matcher(value).replaceAll("[TÊN KHÁCH]");
        value = TITLE_NAME.matcher(value).replaceAll("[TÊN KHÁCH]");
        value = SURNAME.matcher(value).replaceAll("[TÊN KHÁCH]");
        return CAPITALIZED_NAME.matcher(value).replaceAll("[TÊN KHÁCH]");
    }
}

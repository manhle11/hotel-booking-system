CREATE INDEX idx_qm_review_aspect_negative_review ON qm_review_aspect(review_id)
    WHERE COALESCE(corrected_sentiment, sentiment) = 'NEGATIVE';

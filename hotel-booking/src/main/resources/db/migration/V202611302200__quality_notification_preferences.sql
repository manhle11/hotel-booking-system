CREATE TABLE qm_notification_preferences (
    singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton),
    email_enabled BOOLEAN NOT NULL DEFAULT TRUE
);
INSERT INTO qm_notification_preferences DEFAULT VALUES;

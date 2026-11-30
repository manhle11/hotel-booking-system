import { Alert, Button, Card, Form, Input, Radio, Select, Space, Spin, Typography } from 'antd';
import { useEffect, useState } from 'react';
import { useLocation, useParams } from 'react-router-dom';

import { ApiClientError } from '../../types/api';
import { submitSurvey, verifySurvey } from './api';
import './quality-ingestion.css';

type Locale = 'vi' | 'en';
type Values = { rating: number; text?: string };
type SurveyState =
  { status: 'checking' | 'unavailable' | 'error' | 'sent' } | { status: 'ready'; topics: string[] };

const copy = {
  vi: {
    heading: 'Đánh giá kỳ nghỉ',
    language: 'Ngôn ngữ',
    rating: 'Số sao',
    stars: (value: number) => `${value} sao`,
    required: 'Vui lòng chọn số sao.',
    review: 'Nhận xét',
    suggestions: 'Gợi ý',
    submit: 'Gửi đánh giá',
    checking: 'Đang kiểm tra liên kết',
    unavailable: 'Liên kết đã hết hạn hoặc đã được sử dụng.',
    error: 'Không thể kết nối. Vui lòng thử lại.',
    retry: 'Thử lại',
    sent: 'Cảm ơn bạn đã gửi đánh giá!',
  },
  en: {
    heading: 'Rate your stay',
    language: 'Language',
    rating: 'Rating',
    stars: (value: number) => `${value} ${value === 1 ? 'star' : 'stars'}`,
    required: 'Please choose a rating.',
    review: 'Comments',
    suggestions: 'Suggestions',
    submit: 'Send feedback',
    checking: 'Checking your link',
    unavailable: 'The link has expired or has already been used.',
    error: 'Could not connect. Please try again.',
    retry: 'Try again',
    sent: 'Thank you for your feedback!',
  },
};

const englishTopics: Record<string, string> = {
  Phòng: 'Room',
  'Vệ sinh': 'Cleanliness',
  'Ăn sáng': 'Breakfast',
  'Nhân viên': 'Staff',
  'Vị trí': 'Location',
};

function Survey({ token }: { token: string }) {
  const validToken = /^[A-Za-z0-9_-]{43,128}$/.test(token);
  const [topic, setTopic] = useState<string>();
  const [lang, setLang] = useState<Locale>('vi');
  const [state, setState] = useState<SurveyState>({
    status: validToken ? 'checking' : 'unavailable',
  });
  const [attempt, setAttempt] = useState(0);
  const [sending, setSending] = useState(false);
  const [submitError, setSubmitError] = useState(false);
  const t = copy[lang];

  useEffect(() => {
    if (!validToken) return;
    const controller = new AbortController();
    verifySurvey(token, controller.signal)
      .then((form) => {
        if (!controller.signal.aborted) {
          setState(
            form.available ? { status: 'ready', topics: form.topics } : { status: 'unavailable' },
          );
        }
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setState({
            status:
              error instanceof ApiClientError && error.status === 404 ? 'unavailable' : 'error',
          });
        }
      });
    return () => controller.abort();
  }, [token, attempt, validToken]);

  async function send(values: Values) {
    if (sending) return;
    setSubmitError(false);
    setSending(true);
    try {
      await submitSurvey(token, { ...values, lang });
      setState({ status: 'sent' });
    } catch (error) {
      if (error instanceof ApiClientError && error.status === 404)
        setState({ status: 'unavailable' });
      else setSubmitError(true);
    } finally {
      setSending(false);
    }
  }

  return (
    <main className="quality-survey-shell" lang={lang}>
      <meta name="referrer" content="no-referrer" />
      <Card className="quality-survey-card">
        <Space orientation="vertical" size="middle" className="quality-full-width">
          <div className="quality-survey-language">
            <Select<Locale>
              aria-label={t.language}
              value={lang}
              onChange={setLang}
              options={[
                { value: 'vi', label: 'Tiếng Việt' },
                { value: 'en', label: 'English' },
              ]}
            />
          </div>
          <Typography.Title level={1}>{t.heading}</Typography.Title>
          {state.status === 'checking' && (
            <Space role="status">
              <Spin size="small" /> {t.checking}
            </Space>
          )}
          {state.status === 'unavailable' && (
            <Alert type="warning" title={t.unavailable} showIcon />
          )}
          {state.status === 'error' && (
            <Space orientation="vertical">
              <Alert type="error" title={t.error} showIcon />
              <Button
                onClick={() => {
                  setState({ status: 'checking' });
                  setAttempt((n) => n + 1);
                }}
              >
                {t.retry}
              </Button>
            </Space>
          )}
          {state.status === 'sent' && <Alert type="success" title={t.sent} showIcon />}
          {state.status === 'ready' && (
            <Form<Values> layout="vertical" onFinish={send} name="quality-survey">
              {submitError && <Alert type="error" title={t.error} showIcon />}
              <Form.Item
                label={t.rating}
                name="rating"
                rules={[{ required: true, message: t.required }]}
              >
                <Radio.Group
                  aria-label={t.rating}
                  className="quality-survey-ratings"
                  options={[1, 2, 3, 4, 5].map((value) => ({ value, label: t.stars(value) }))}
                />
              </Form.Item>
              <fieldset className="quality-survey-topics">
                <legend>{t.suggestions}</legend>
                {state.topics.map((option) => (
                  <Button
                    key={option}
                    size="small"
                    htmlType="button"
                    aria-pressed={topic === option}
                    type={topic === option ? 'primary' : 'default'}
                    onClick={() => setTopic((current) => (current === option ? undefined : option))}
                  >
                    {lang === 'en' ? (englishTopics[option] ?? option) : option}
                  </Button>
                ))}
              </fieldset>
              <Form.Item label={t.review} name="text">
                <Input.TextArea
                  maxLength={16000}
                  rows={4}
                  placeholder={
                    topic
                      ? lang === 'en'
                        ? `Tell us about ${englishTopics[topic] ?? topic}…`
                        : `Chia sẻ về ${topic.toLocaleLowerCase('vi')}…`
                      : undefined
                  }
                />
              </Form.Item>
              <Button type="primary" htmlType="submit" block loading={sending}>
                {t.submit}
              </Button>
            </Form>
          )}
        </Space>
      </Card>
    </main>
  );
}

export function PublicSurveyPage() {
  const { token: pathToken } = useParams();
  const { hash } = useLocation();
  const token = pathToken ?? hash.slice(1);
  return <Survey key={token} token={token} />;
}

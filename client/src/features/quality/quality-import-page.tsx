import { useMutation } from '@tanstack/react-query';
import { Alert, Button, Card, Select, Space, Typography } from 'antd';
import { useState } from 'react';

import { ApiClientError } from '../../types/api';
import { importQualityReviews, previewQualityImport, type ImportMapping } from './api';
import './quality-ingestion.css';

const fields = [
  ['text', 'Nhận xét'],
  ['rating', 'Số sao'],
  ['review_date', 'Ngày đánh giá'],
  ['source', 'Nguồn'],
  ['stay_date', 'Ngày lưu trú'],
  ['external_id', 'Mã đánh giá nguồn'],
  ['room_no', 'Số phòng'],
  ['lang', 'Mã ngôn ngữ'],
  ['guest_name', 'Tên khách để che dữ liệu'],
] as const;

const message = (error: unknown) =>
  error instanceof ApiClientError ? error.message : 'Không thể nhập tệp. Vui lòng thử lại.';

export function QualityImportPage() {
  const [file, setFile] = useState<File>();
  const [mapping, setMapping] = useState<ImportMapping>({});
  const preview = useMutation({
    mutationFn: previewQualityImport,
    onSuccess: ({ suggestedMapping }) => setMapping(suggestedMapping),
  });
  const save = useMutation({
    mutationFn: ({ input, columns }: { input: File; columns: ImportMapping }) =>
      importQualityReviews(input, columns),
  });
  const pending = preview.isPending || save.isPending;
  const error = preview.error ?? save.error;

  return (
    <Card>
      <Space orientation="vertical" size="large" className="quality-full-width">
        <Typography.Title level={1}>Nhập đánh giá từ tệp</Typography.Title>
        <label className="quality-import-field">
          Tệp CSV hoặc Excel
          <input
            type="file"
            accept=".csv,.xls,.xlsx"
            disabled={pending}
            onChange={(event) => {
              const selected = event.target.files?.[0];
              setFile(selected);
              setMapping({});
              preview.reset();
              save.reset();
              if (selected) preview.mutate(selected);
            }}
          />
        </label>
        {preview.isPending && (
          <Typography.Text role="status">Đang đọc tiêu đề tệp…</Typography.Text>
        )}
        {error && <Alert type="error" title={message(error)} showIcon />}
        {preview.isError && file && (
          <Button onClick={() => preview.mutate(file)}>Đọc lại tệp</Button>
        )}
        {preview.data && file && (
          <>
            <Typography.Text>
              {preview.data.rows} bản ghi. Chọn cột nhận xét hoặc số sao. Ngày dùng dạng YYYY-MM-DD.
            </Typography.Text>
            <div className="quality-import-grid">
              {fields.map(([field, label]) => (
                <label key={field} className="quality-import-field">
                  {label}
                  <Select<number>
                    aria-label={label}
                    placeholder="Bỏ qua"
                    value={mapping[field]}
                    allowClear
                    disabled={pending}
                    options={preview.data.columns.map((column, index) => ({
                      value: index,
                      label: `${index + 1}. ${column}`,
                      disabled: Object.entries(mapping).some(
                        ([key, selected]) => key !== field && selected === index,
                      ),
                    }))}
                    onChange={(index) => {
                      save.reset();
                      setMapping((previous) => ({ ...previous, [field]: index }));
                    }}
                  />
                </label>
              ))}
            </div>
            <Button
              type="primary"
              loading={save.isPending}
              disabled={pending || (mapping.text === undefined && mapping.rating === undefined)}
              onClick={() => save.mutate({ input: file, columns: mapping })}
            >
              Nhập đánh giá
            </Button>
          </>
        )}
        {save.isSuccess && (
          <Alert type="success" title={`Đã xử lý ${save.data} bản ghi.`} showIcon />
        )}
      </Space>
    </Card>
  );
}
